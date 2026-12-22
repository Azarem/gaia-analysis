// Phase 2: rs1-baserom routine names -> a names spec (plans/mapping/specs/p2-routine-names.json) for `npm run names`.
//
// Source: ../rs1-baserom/db-jp/code/code-asm.json. Every routine entry with a name that is not the generic
// `BankNN_Routine_XXXX` gets that name at its entry offset. The old label is the one extracted/ prints there now
// (a part label `name {` or an inner label `  name:`), so run `npm run extract:lt` first.
// Skipped: the vector routines (their names come from config.json: emulation_reset_/native_nmi_/native_irq_).
// Code parts still named binary_* (pieces that kept the name of the Binary part they were cut from) and have no rs1
// name are renamed to code_XXXXXX, so a label's prefix says what the part is.
//
// usage: node scripts/import/routine-names.mjs
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const rs1 = JSON.parse(readFileSync('../rs1-baserom/db-jp/code/code-asm.json', 'utf8'));
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const config = JSON.parse(readFileSync('jp/config.json', 'utf8'));
const hex6 = n => n.toString(16).toUpperCase().padStart(6, '0');
const off = (bank, addr) => bank * 0x8000 + (addr - 0x8000);

// offset -> label printed in extracted/
const printed = new Map();
for (const f of readdirSync('extracted/system')) {
    let pending = [];
    for (const line of readFileSync(`extracted/system/${f}`, 'utf8').split(/\r?\n/)) {
        const lab = /^([A-Za-z_]\w*) \{$/.exec(line) ?? /^ {2}([A-Za-z_]\w*):$/.exec(line);
        if (lab) { pending.push(lab[1]); continue; }
        const n = /;\s*\{(\d+)\}/.exec(line);
        if (n && pending.length) { for (const p of pending) if (!printed.has(+n[1])) printed.set(+n[1], p); pending = []; }
    }
}

const vectors = new Set(Object.entries(config).filter(([k]) => /^(native|emulation)/.test(k)).map(([, v]) => v));
const spec = [], skipped = [];
const taken = new Set();
for (const e of rs1.entries) {
    if (!e.name || /_Routine_[0-9A-F]{4}$/.test(e.name)) continue;
    const at = off(e.bank, parseInt(e.address, 16));
    const old = printed.get(at);
    // no label printed there (code reached only by falling through): a brand-new name
    const isNew = !old;
    if (old && vectors.has(old)) { skipped.push(`${e.id} ${e.name}: vector ${old} keeps its config name`); continue; }
    if (taken.has(at)) { skipped.push(`${e.id} ${e.name}: ${at} already named`); continue; }
    taken.add(at);
    spec.push({ address: at, old: isNew ? null : old, new: e.name, note: `rs1-baserom ${e.id} (${e.kind})` });
}
for (const g of Object.values(blocks)) for (const b of Object.values(g)) for (const [name, p] of Object.entries(b.parts)) {
    if (p.type !== 'Code' || !name.startsWith('binary_') || taken.has(p.start)) continue;
    spec.push({ address: p.start, old: name, new: `code_${hex6(p.start)}`, note: 'Code part that kept the name of the Binary part it was cut from' });
}
spec.sort((a, b) => a.address - b.address);
writeFileSync('plans/mapping/specs/p2-routine-names.json', JSON.stringify(spec, null, 2) + '\n');
console.log(`${spec.length} names (${spec.filter(s => !s.new.startsWith('code_')).length} from rs1), ${skipped.length} skipped`);
for (const s of skipped) console.log('  skipped ' + s);
