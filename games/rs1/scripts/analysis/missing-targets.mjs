// Phase 2 helper: lists branch/jump/call targets that gaia-core printed as labels no part defines (code the rs1 index
// missed), with the M/X state at the reaching instruction, and appends them to plans/mapping/specs/p2-code-seeds.json.
// The M/X state is read from the extracted text before the reaching instruction, walking back to the start of its unit:
// the last REP/SEP, or the width of an immediate operand (LDA #$12 = 8-bit A, LDX #$1234 = 16-bit index) that gaia-core
// printed. Without such evidence the overrides are simulated linearly. It is an estimate, and scripts/import/code.mjs
// stops on a BRK/COP/WDM/STP if it is wrong. Targets are auto labels (loc_/code_/sub_) that no part defines, and Binary
// part starts (binary_*) reached by a branch, jump or call.
//
// usage: node --env-file=.env.local scripts/analysis/missing-targets.mjs [--write]
// Run after `npm run extract:lt`. Without --write it only prints.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const rom = readFileSync(process.env.ROM_PATH);
const LEN = [
    '222222221*113334', '2222222213113334', '324222221*113334', '2222222213113334',
    '122232221*113334', '2222322213114334', '123222221*113334', '2222222213113334',
    '223222221*113334', '2222222213113334', 'x2x222221*113334', '2222222213113334',
    'x22222221*113334', '2222222213113334', 'x22222221*113334', '2222322213113334',
];
const lengthOf = (op, m, x) => { const c = LEN[op >> 4][op & 15]; return c === '*' ? (m ? 2 : 3) : c === 'x' ? (x ? 2 : 3) : +c; };
const overrides = JSON.parse(readFileSync('jp/overrides.json', 'utf8'));
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const codeParts = [];
for (const g of Object.values(blocks)) for (const b of Object.values(g)) for (const p of Object.values(b.parts)) if (p.type === 'Code') codeParts.push(p);
const cpu = off => `$${(off >> 15).toString(16).toUpperCase().padStart(2, '0')}:${((off & 0x7FFF) + 0x8000).toString(16).toUpperCase()}`;

function stateAt(src) {
    const part = codeParts.find(p => src >= p.start && src < p.end);
    if (!part) return null;
    let from = -1;
    for (const k of Object.keys(overrides)) { const o = +k; if (o >= part.start && o <= src && o > from) from = o; }
    if (from < 0) return null;
    let at = from, m = overrides[from].M, x = overrides[from].X;
    while (at < src) {
        const op = rom[at];
        if (op === 0xC2 || op === 0xE2) { const v = rom[at + 1]; if (v & 0x20) m = op === 0xE2 ? 1 : 0; if (v & 0x10) x = op === 0xE2 ? 1 : 0; }
        at += lengthOf(op, m, x);
    }
    return at === src ? { M: m, X: x } : null;
}

const FLOW = /^\s{4}(B[A-Z]{2}|BRL|JMP|JML|JSR|JSL)\s+\$?[&@]?(?:\w+\.)?((?:loc|code|sub|binary)_([0-9A-F]{6}))\b(?![+.\w]).*?;\s*\{(\d+)\}/;
const ACC = /^\s{4}(LDA|ADC|SBC|AND|ORA|EOR|CMP|BIT) #\$([0-9A-F]+)\b/, IDX = /^\s{4}(LDX|LDY|CPX|CPY) #\$([0-9A-F]+)\b/, RS = /^\s{4}(REP|SEP) #\$([0-9A-F]{2})/;
function textState(lines, i) {
    let m = null, x = null;
    for (let j = i - 1; j >= 0 && (m === null || x === null); j--) {
        const l = lines[j];
        if (!l.startsWith('    ')) { if (/^\S/.test(l)) break; continue; }
        let r;
        if ((r = RS.exec(l))) { const v = parseInt(r[2], 16); const set = r[1] === 'SEP' ? 1 : 0; if (m === null && v & 0x20) m = set; if (x === null && v & 0x10) x = set; }
        else if (m === null && (r = ACC.exec(l))) m = r[2].length <= 2 ? 1 : 0;
        else if (x === null && (r = IDX.exec(l))) x = r[2].length <= 2 ? 1 : 0;
    }
    return { m, x };
}
const DEF = /^\s{0,2}([A-Za-z_]\w*)\s*(?:\{|\[|:|#|$)/;
const defs = new Set(), refs = [];
const binaryStarts = new Set();
for (const g of Object.values(blocks)) for (const b of Object.values(g)) for (const [n, p] of Object.entries(b.parts)) if (p.type === 'Binary') binaryStarts.add(n);
for (const f of readdirSync('extracted/system')) {
    const lines = readFileSync(`extracted/system/${f}`, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
        const d = DEF.exec(line); if (d && !line.startsWith('    ')) defs.add(d[1]);
        const m = FLOW.exec(line);
        if (m) refs.push({ label: m[2], at: parseInt(m[3], 16), src: +m[4], op: m[1], text: textState(lines, i), binary: binaryStarts.has(m[2]) });
    });
}
const seedsPath = 'plans/mapping/specs/p2-code-seeds.json';
const seeds = JSON.parse(readFileSync(seedsPath, 'utf8'));
const have = new Set(seeds.map(s => s.at));
const found = new Map();
for (const r of refs) {
    if ((defs.has(r.label) && !r.binary) || have.has(r.at)) continue;
    if (r.label.startsWith('binary_') && !r.binary) continue;
    const sim = stateAt(r.src);
    const st = { M: r.text.m ?? sim?.M ?? null, X: r.text.x ?? sim?.X ?? null };
    if (st.M === null || st.X === null) { st.M = null; }
    const prev = found.get(r.at);
    if (prev) { prev.from.push(`${r.op} at ${cpu(r.src)}`); if (st.M !== null && (st.M !== prev.M || st.X !== prev.X)) prev.conflict = true; continue; }
    found.set(r.at, { at: r.at, M: st.M, X: st.X, from: [`${r.op} at ${cpu(r.src)}`] });
}
const add = [...found.values()].sort((a, b) => a.at - b.at);
for (const s of add) console.log(`${cpu(s.at)} (${s.at}) M=${s.M} X=${s.X}${s.conflict ? ' CONFLICT' : ''} <- ${s.from.join(', ')}`);
if (process.argv.includes('--write')) {
    // a target that is itself a JMP/JML (the bank-0 entry windows) does not depend on M/X
    for (const s of add) if (s.M === null && (rom[s.at] === 0x4C || rom[s.at] === 0x5C)) { s.M = 1; s.X = 0; s.from.push('target is a JMP/JML, M/X irrelevant'); }
    const ok = add.filter(s => s.M !== null && !s.conflict);
    for (const s of ok) seeds.push({ at: s.at, M: s.M, X: s.X, note: `reached by ${s.from.join(', ')} (rs1 index missed it; M/X simulated from the reaching instruction)` });
    seeds.sort((a, b) => a.at - b.at);
    writeFileSync(seedsPath, '[\n' + seeds.map(s => '  ' + JSON.stringify(s).replace(/","/g, '", "').replace(/,"/g, ', "').replace(/":/g, '": ')).join(',\n') + '\n]\n');
    console.log(`added ${ok.length} seed(s), skipped ${add.length - ok.length} without a usable M/X`);
}
