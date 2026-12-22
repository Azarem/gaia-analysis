// Writes jp/labels.json: ROM addresses the code builds from immediate numbers become references, so the text shows the
// label (and its bank) instead of a number that only fits the current layout. Three shapes:
//   1. a long pointer stored in two halves: the word (`LDA #$8000`, `LDX #$C000`) to D and the bank (`LDA #$03`) to D+2,
//      in either order, D in direct page, absolute or indexed absolute (`STA $0002,X` / `STA $0004,X`; DMA `$4302`/`$4304`);
//   2. a call that takes the pointer in X or Y and its bank in A (`LDX #$B131`, `LDA #$02`, `JSR code_0106DF`, the
//      display-object spawners); the bank may pass through XBA;
//   3. a word that points at the start of a data part or file in the bank of the code itself (`LDX #$F355`);
//   4. a block move from ROM: X holds the source word (an immediate, or a table base added with `ADC #$B840` / `TAX`)
//      and MVN's source bank byte is the bank (`MVN #$7F, #$0D`).
// A table base (`ADC #$8000` before TAX/TAY or a store) counts as the word in shapes 1 and 4.
// The word's operand gets the bank (`$02`), or "" for the code's own bank; the bank byte gets `^XXXXXX` (the target), so
// gaia-core writes it as `^label`. A target must be the start of a part or file, a known instruction (shapes 1 and 2), or
// for shapes 1 and 2 a place inside a data part or file (jp/rewrites.json then names it part + offset). Bank $00 in A is
// not taken for shape 2 (the callers pass 0 as a count there), and a word below $8000 is RAM, never a ROM pointer.
// Runs reset at every label, branch, jump and return. The instruction list comes from the extracted text, so run it after
// `npm run extract:lt`; the gate is the byte-identical rebuild afterwards.
// usage: node --env-file=.env.local scripts/analysis/propose-labels.mjs [--write] [--list]
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const rom = readFileSync(process.env.ROM_PATH);
const hex = (n, w = 6) => n.toString(16).toUpperCase().padStart(w, '0');
const loRom = (b, a) => (b & 0x7F) * 0x8000 + (a & 0x7FFF);
const word = a => rom[a] | (rom[a + 1] << 8);

const parts = [];
for (const bs of Object.values(JSON.parse(readFileSync('jp/blocks.json', 'utf8')))) for (const blk of Object.values(bs)) for (const [n, p] of Object.entries(blk.parts)) parts.push({ s: p.start, e: p.end, n, code: /^&?Code/.test(p.type) });
for (const ss of Object.values(JSON.parse(readFileSync('jp/files.json', 'utf8')))) for (const fs of Object.values(ss)) for (const [n, f] of Object.entries(fs)) parts.push({ s: f.start, e: f.end, n, code: false });
const partAt = t => parts.find(p => t >= p.s && t < p.e);

const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith('.asm') ? [join(d, e.name)] : []);
const runs = [], known = new Set();
for (const f of walk('extracted')) {
    let run = [];
    for (const line of readFileSync(f, 'utf8').split('\n')) {
        const m = /^\s{4}([A-Z]{3})\s+(.*?)\s*;\s*\{(\d+)\}/.exec(line);
        if (m) { run.push({ op: m[1], arg: m[2], at: +m[3] }); known.add(+m[3]); continue; }
        if (/^\S/.test(line) && run.length) { runs.push(run); run = []; }
    }
    if (run.length) runs.push(run);
}

// stores: opcode -> [kind of address, operand size]; indexed kinds pair only with the same index
const STORE = { 0x85: 'd', 0x86: 'd', 0x84: 'd', 0x95: 'dX', 0x8D: 'a', 0x8E: 'a', 0x8C: 'a', 0x9D: 'aX', 0x99: 'aY', 0x8F: 'l', 0x9F: 'lX' };
const dest = i => { const k = STORE[rom[i.at]]; if (!k) return null; return { k, to: k[0] === 'd' ? rom[i.at + 1] : k[0] === 'a' ? word(i.at + 1) : word(i.at + 1) | rom[i.at + 3] << 16 }; };
const SRC = { STA: 'A', STX: 'X', STY: 'Y' };

const labels = {}, rewrites = JSON.parse(readFileSync('jp/rewrites.json', 'utf8')), list = [];
const count = { stores: 0, calls: 0, moves: 0, own: 0, inside: 0 };
const target = (t, inner) => {
    const p = partAt(t);
    if (!p) return null;
    if (t === p.s || known.has(t)) return p;
    if (inner && !p.code) { rewrites[t] = p.s; count.inside++; return p; }
    return null;
};
const take = (how, w, b, t, p) => {
    const bank = b ? '$' + hex(b.value & 0xFF, 2) : '';
    if (labels[w.at] !== undefined && labels[w.at] !== bank) { list.push(`skip ${hex(w.at - 1)}: two banks`); return; }
    labels[w.at] = bank;
    // the bank byte names the part itself when the target is inside it in the same bank (`^part`, not `^part+49`: the
    // assembler's MVN operand takes no offset, and the bank is the same)
    const bt = t > p.s && (p.s >> 15) === (t >> 15) ? p.s : t;
    if (b && (labels[b.at] === undefined || labels[b.at] === '^' + hex(bt))) labels[b.at] = '^' + hex(bt);
    count[how]++;
    list.push(`${how.padEnd(6)} ${hex(w.at - 1)} #$${hex(w.value, 4)}${b ? ` bank $${hex(b.value & 0xFF, 2)} @${hex(b.at - 1)}` : ''} -> ${hex(t)} ${p.n}${t > p.s ? '+' + (t - p.s).toString(16).toUpperCase() : ''}`);
};

for (const run of runs) {
    let r = {};                       // A (low), B (high), X, Y: {value, at} of an 8-bit immediate source, or the word for X/Y/A16
    let words = [], banks = [];
    for (const i of run) {
        const i8 = /^#\$([0-9A-F]{2}|\^\S+)$/.test(i.arg) ? [, hex(rom[i.at + 1], 2)] : null, i16 = /^#\$([0-9A-F]{4}|&\S+)$/.test(i.arg) ? [, hex(word(i.at + 1), 4)] : null;
        if (/^(B(CC|CS|EQ|NE|MI|PL|VC|VS|RA|RL)|JMP|JML|RTS|RTL|RTI)$/.test(i.op)) { r = {}; words = []; banks = []; continue; }
        if (i.op === 'JSR' || i.op === 'JSL') {
            // shape 2: pointer in X or Y, bank in A
            for (const q of ['X', 'Y']) {
                const w = r[q], b = r.A;
                if (!w?.wide || w.value < 0x8000 || !b || b.wide || !b.value || b.value > 0x1F) continue;
                const t = loRom(b.value, w.value), p = target(t, true);
                if (p) take('calls', w, b, t, p); else list.push(`left   ${hex(w.at - 1)} #$${hex(w.value, 4)} bank $${hex(b.value, 2)} -> ${hex(t)} (call)`);
            }
            r = {}; words = []; banks = []; continue;
        }
        if (i.op === 'LDA') { r.A = i8 ? { value: parseInt(i8[1], 16), at: i.at + 1 } : i16 ? { value: parseInt(i16[1], 16), at: i.at + 1, wide: true } : null; if (i16) r.B = null; continue; }
        if (i.op === 'LDX' || i.op === 'LDY') { r[i.op[2]] = i16 ? { value: parseInt(i16[1], 16), at: i.at + 1, wide: true } : i8 ? { value: parseInt(i8[1], 16), at: i.at + 1 } : null; continue; }
        if (i.op === 'XBA') { [r.A, r.B] = [r.B, r.A]; continue; }
        if (i.op === 'ADC' && i16) { r.A = { value: parseInt(i16[1], 16), at: i.at + 1, wide: true, base: true }; r.B = null; continue; }
        if (i.op === 'TAX' || i.op === 'TAY') { r[i.op[2]] = r.A?.wide ? r.A : null; continue; }
        if (i.op === 'MVN' || i.op === 'MVP') {
            const src = rom[i.at + 2], w = r.X;
            if (src >= 1 && src <= 0x1F && w?.wide && w.value >= 0x8000) {
                const t = loRom(src, w.value), p = target(t, true);
                if (p) take('moves', w, { value: src, at: i.at + 2 }, t, p); else list.push(`left   ${hex(w.at - 1)} #$${hex(w.value, 4)} bank $${hex(src, 2)} -> ${hex(t)} (move)`);
            }
            r = {}; continue;
        }
        if (/^(REP|SEP|PHA|PHX|PHY|PHB|PHP|PHD|PLB|PLP|PLD|NOP|CLC|SEC|CLD|STZ|CMP|CPX|CPY|BIT)$/.test(i.op)) continue;
        if (!SRC[i.op]) { if (/^(INX|DEX|TAX|TYX|PLX)$/.test(i.op)) r.X = null; else if (/^(INY|DEY|TAY|TXY|PLY)$/.test(i.op)) r.Y = null; else if (!/^(TXS|TCS|TCD)$/.test(i.op)) { r.A = null; r.B = null; } continue; }
        const v = r[SRC[i.op]], d = dest(i);
        if (!v || !d) continue;
        const me = { ...d, ...v };
        const isBank = (!v.wide || v.value < 0x100) && (v.value & 0x7F) <= 0x1F && v.value !== 0;
        const w = isBank && words.find(x => x.k === d.k && x.to === d.to - 2);
        if (w) {
            const t = loRom(v.value, w.value), p = target(t, true);
            if (p) take('stores', w, v.wide ? null : v, t, p), v.wide && (labels[w.at] = '$' + hex(v.value, 2));
            else list.push(`left   ${hex(w.at - 1)} #$${hex(w.value, 4)} bank $${hex(v.value & 0xFF, 2)} -> ${hex(t)} (store)`);
            words = words.filter(x => x !== w);
            continue;
        }
        if (v.wide && v.value >= 0x8000) {
            words = words.filter(x => x.k !== d.k || x.to !== d.to); words.push(me);
            const b = banks.find(x => x.k === d.k && x.to === d.to + 2);
            if (b) {
                const t = loRom(b.value, v.value), p = target(t, true);
                if (p) { take('stores', v, b.wide ? null : b, t, p); if (b.wide) labels[v.at] = '$' + hex(b.value, 2); }
                banks = banks.filter(x => x !== b); words.pop();
            }
        } else if (isBank) banks.push(me);
    }
}
// shape 3: the code's own bank, a word that is the start of a data part or file
for (const run of runs) for (const i of run) {
    const i16 = /^#\$([0-9A-F]{4}|&\S+)$/.test(i.arg) ? [, hex(word(i.at + 1), 4)] : null;
    if (!i16 || !/^(LDA|LDX|LDY|PEA)$/.test(i.op) || labels[i.at + 1] !== undefined) continue;
    const v = parseInt(i16[1], 16);
    if (v < 0x8000) continue;
    const t = loRom(i.at >> 15, v), p = partAt(t);
    if (p && !p.code && p.s === t) take('own', { value: v, at: i.at + 1 }, null, t, p);
}
// long operands still written as numbers (`LDA $@19C800,X`): a target inside a data part becomes part + offset
for (const run of runs) for (const i of run) {
    const m = /\$@([0-9A-F]{6})\b/.exec(i.arg);
    if (!m) continue;
    const v = parseInt(m[1], 16);
    if ((v >> 16 & 0x7F) > 0x3F || (v & 0xFFFF) < 0x8000) continue;
    const t = loRom(v >> 16, v), p = partAt(t);
    if (p && !p.code && t > p.s && rewrites[t] === undefined) { rewrites[t] = p.s; count.inside++; list.push(`long   ${hex(i.at)} $@${m[1]} -> ${p.n}+${(t - p.s).toString(16).toUpperCase()}`); }
}
console.log(`${count.stores} stored pointers, ${count.calls} call pointers, ${count.moves} block moves, ${count.own} own-bank data pointers; ${Object.keys(labels).length} labels, ${count.inside} targets inside a part or file`);
if (process.argv.includes('--list')) console.log(list.join('\n'));
if (process.argv.includes('--write')) {
    const sorted = o => Object.fromEntries(Object.entries(o).sort((a, b) => a[0] - b[0]));
    writeFileSync('jp/labels.json', JSON.stringify(sorted({ ...JSON.parse(readFileSync('jp/labels.json', 'utf8')), ...labels }), null, 4) + '\n');
    writeFileSync('jp/rewrites.json', JSON.stringify(sorted(rewrites), null, 4) + '\n');
}
