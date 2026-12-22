// Phase 2 import: turns rs1-baserom's JP code index (db-jp/code/code-asm.json, 1,608 routines with CFG-decoded
// instruction rows and entry M/X modes) into a proposal for jp/blocks.json and jp/overrides.json.
//
// Usage: node scripts/import/code.mjs [path to rs1-baserom]   (default ../rs1-baserom)
// Output: plans/mapping/specs/p2-blocks.json and p2-overrides.json (proposals; jp/ is not written).
//
// Rules:
//   - every byte of a decoded instruction is code; maximal runs of code bytes inside one existing part become `Code`
//     parts, the bytes between them stay `Binary` (data islands, padding, undecoded bytes)
//   - the first piece of an existing part keeps that part's name (labels, notes and names stay attached); new pieces are
//     `code_<offset>` / `binary_<offset>`; `binary_*` names on code pieces are renamed later by the names spec
//   - plans/mapping/specs/p2-table-cuts.json lists data tables that code reaches through an indexed operand such as
//     JSR ($8087,X); each gets a Binary part of its own, named as the extraction prints the reference (code_list_<offset>),
//     because gaia-core can only point an operand at a part start inside Binary data
//   - plans/mapping/specs/p2-code-seeds.json lists code the rs1 index missed but indexed code reaches (branch, jump or
//     call targets). From each seed the bytes are decoded linearly (M/X from the reaching instruction, REP/SEP followed)
//     up to the first RTS/RTL/RTI/JMP/JML/BRA/BRL or the next code byte, and added to the code bytes; the seed gets an
//     override. A BRK/COP/WDM/STP on the way means the seed is wrong, and the generator stops.
//   - an override { M, X } is written at every routine entry, from the entry mode rs1 recorded
//     (M = 1: 8-bit accumulator, X = 1: 8-bit index; gaia-core's convention is the same)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const rs1 = resolve(process.argv[2] ?? '../rs1-baserom');
const root = resolve('.');
const code = JSON.parse(readFileSync(join(rs1, 'db-jp/code/code-asm.json'), 'utf8'));
const blocks = JSON.parse(readFileSync(join(root, process.env.BASE_BLOCKS ?? 'plans/mapping/specs/p1-blocks.json'), 'utf8'));
const hex6 = n => n.toString(16).toUpperCase().padStart(6, '0');
const fileOffset = (bank, addr) => bank * 0x8000 + (addr - 0x8000);

const isCode = new Set();
const overrides = {};
for (const e of code.entries) {
    for (const row of e.rows) {
        const [addr, len] = row.split(':');
        const start = fileOffset(e.bank, parseInt(addr, 16));
        for (let i = 0; i < +len; i++) isCode.add(start + i);
    }
    overrides[fileOffset(e.bank, parseInt(e.address, 16))] = { M: e.mf, X: e.xf };
}

// 65816 instruction length by opcode with 8-bit A and index; '*' = +1 when M = 0, 'x' = +1 when X = 0
const LEN = [
    '222222221*113334', '2222222213113334', '324222221*113334', '2222222213113334',
    '122232221*113334', '2222322213114334', '123222221*113334', '2222222213113334',
    '223222221*113334', '2222222213113334', 'x2x222221*113334', '2222222213113334',
    'x22222221*113334', '2222222213113334', 'x22222221*113334', '2222322213113334',
];
const lengthOf = (op, m, x) => { const c = LEN[op >> 4][op & 15]; return c === '*' ? (m ? 2 : 3) : c === 'x' ? (x ? 2 : 3) : +c; };
const STOP = new Set([0x40, 0x60, 0x6B, 0x4C, 0x5C, 0x6C, 0x7C, 0xDC, 0x80, 0x82]);
const BAD = new Set([0x00, 0x02, 0x42, 0xDB]);
const rom = readFileSync(process.env.ROM_PATH ?? 'C:/Games/SNES/Romancing Sa-Ga (Japan) (Rev 1).sfc');
for (const s of JSON.parse(readFileSync(join(root, 'plans/mapping/specs/p2-code-seeds.json'), 'utf8'))) {
    overrides[s.at] = { M: s.M, X: s.X };
    let at = s.at, m = s.M, x = s.X;
    while (!isCode.has(at)) {
        const op = rom[at];
        if (BAD.has(op)) throw new Error(`seed ${hex6(s.at)}: ${op.toString(16)} at ${hex6(at)}`);
        const len = lengthOf(op, m, x);
        if (op === 0xC2 || op === 0xE2) { const v = rom[at + 1]; if (v & 0x20) m = op === 0xE2 ? 1 : 0; if (v & 0x10) x = op === 0xE2 ? 1 : 0; }
        for (let i = 0; i < len; i++) isCode.add(at + i);
        at += len;
        if (STOP.has(op)) break;
    }
}

let codeParts = 0, binaryParts = 0, touched = 0;
const seen = new Set();
for (const group of Object.values(blocks)) for (const block of Object.values(group)) {
    const out = {};
    for (const [name, p] of Object.entries(block.parts)) {
        let any = false;
        for (let i = p.start; i < p.end && !any; i++) any = isCode.has(i);
        if (!any) { out[name] = p; continue; }
        if (p.type !== 'Binary') throw new Error(`${name} is ${p.type}, expected Binary`);
        touched++;
        let i = p.start, first = true;
        while (i < p.end) {
            const c = isCode.has(i);
            let j = i;
            while (j < p.end && isCode.has(j) === c) j++;
            const pieceName = first ? name : `${c ? 'code' : 'binary'}_${hex6(i)}`;
            out[pieceName] = { ...p, start: i, end: j, type: c ? 'Code' : 'Binary' };
            for (let k = i; k < j; k++) if (c) seen.add(k);
            c ? codeParts++ : binaryParts++;
            first = false;
            i = j;
        }
    }
    block.parts = out;
}
for (const cut of JSON.parse(readFileSync(join(root, 'plans/mapping/specs/p2-table-cuts.json'), 'utf8'))) {
    let done = false;
    for (const group of Object.values(blocks)) for (const block of Object.values(group)) {
        for (const [name, p] of Object.entries(block.parts)) {
            if (done || !(cut.at > p.start && cut.at < p.end)) continue;
            if (p.type !== 'Binary') throw new Error(`table cut ${cut.name} lands in ${p.type} part ${name}`);
            const entries = Object.entries(block.parts);
            const i = entries.findIndex(([n]) => n === name);
            entries.splice(i + 1, 0, [cut.name, { ...p, start: cut.at }]);
            p.end = cut.at;
            block.parts = Object.fromEntries(entries);
            binaryParts++;
            done = true;
        }
    }
    if (!done) throw new Error(`table cut ${cut.name}: no Binary part holds ${hex6(cut.at)} strictly inside`);
}
const missing = [...isCode].filter(k => !seen.has(k));
if (missing.length) throw new Error(`${missing.length} code bytes outside every part, first ${hex6(missing[0])}`);

// same text layout as the blocks tool writes
const line = (n, p) => `                "${n}": { ${Object.entries(p).map(([k, v]) => `"${k}": ${JSON.stringify(v)}`).join(', ')} }`;
let text = '{\n' + Object.entries(blocks).map(([g, bl]) => `    "${g}": {\n` + Object.entries(bl).map(([b, v]) =>
    `        "${b}": {\n` + Object.entries(v).filter(([k]) => k !== 'parts').map(([k, x]) => `            "${k}": ${JSON.stringify(x)},\n`).join('') +
    `            "parts": {\n` + Object.entries(v.parts).map(([n, p]) => line(n, p)).join(',\n') + '\n            }\n        }').join(',\n') + '\n    }').join(',\n') + '\n}\n';

const sortedOverrides = Object.fromEntries(Object.entries(overrides).sort((a, b) => a[0] - b[0]));
const outDir = join(root, 'plans/mapping/specs');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'p2-blocks.json'), text);
writeFileSync(join(outDir, 'p2-overrides.json'), JSON.stringify(sortedOverrides, null, 4) + '\n');
console.log(`${code.entries.length} routines, ${isCode.size} code bytes: ${touched} parts split into ${codeParts} Code + ${binaryParts} Binary pieces; ${Object.keys(overrides).length} overrides`);
