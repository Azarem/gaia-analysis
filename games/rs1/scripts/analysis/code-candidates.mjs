// Which bytes of the Binary parts in the code blocks are code? Read-only unless --write.
//
// A Binary part that the code reads as data (LDA part,X and the like) is left alone. Any other part is cut into pieces:
//  - a jump table (JMP/JSR (part,X)) is the words up to the lowest entry that points inside the part; it becomes &Code;
//  - the rest is cut at every jump-table entry and every label the extracted code reaches (B**, JMP, JSR, ...) inside it.
// Each piece is decoded linearly from its start with each of the four M/X entry states, following REP/SEP. A piece is
// code when the decode meets no BRK/COP/WDM/STP and stops exactly at a return or jump (RTS, RTL, RTI, JMP, JML, BRA,
// BRL): over the whole piece, or over a prefix of it when the rest does not decode from its own start either (then the
// rest stays Binary). The first state that works is used, in the order M=1 X=0 (the usual state in these banks),
// M=0 X=0, M=1 X=1, M=0 X=1. Runs of code pieces become one Code part with an M/X override at each piece.
// The byte-identical rebuild checks the bytes, not the reading: the decode is a heuristic, recorded in the spec.
//
// --write: plans/mapping/specs/p10-code-types.json (split and type operations for npm run blocks),
// plans/mapping/specs/p10-code-overrides.json (file offset -> { M, X }, to add to jp/overrides.json first) and
// plans/mapping/specs/p10-code-left.json (pieces left Binary, with the reason).
// usage: node --env-file=.env.local scripts/analysis/code-candidates.mjs [--write]   (after npm run extract:lt)
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const rom = readFileSync(process.env.ROM_PATH);
const LEN = [
    '222222221*113334', '2222222213113334', '324222221*113334', '2222222213113334',
    '122232221*113334', '2222322213114334', '123222221*113334', '2222222213113334',
    '223222221*113334', '2222222213113334', 'x2x222221*113334', '2222222213113334',
    'x22222221*113334', '2222222213113334', 'x22222221*113334', '2222322213113334',
];
const lengthOf = (op, m, x) => { const c = LEN[op >> 4][op & 15]; return c === '*' ? (m ? 2 : 3) : c === 'x' ? (x ? 2 : 3) : +c; };
const END = new Set([0x60, 0x6B, 0x40, 0x4C, 0x5C, 0x6C, 0x7C, 0xDC, 0x80, 0x82]);
const BAD = new Set([0x00, 0x02, 0x42, 0xDB]);
const STATES = [[1, 0], [0, 0], [1, 1], [0, 1]];

const CODE_BLOCKS = /^(engine_core|module_|event_interpreter|map_screen|bank01_entry|field_map|command_pool_reader|bank02_|display_object_(spawn|ops|actor_ops|engine|sprites)|bank03_slots|audio_service|tile_rows|tilemap_transfer|sprite_windows)/;
const hex = o => o.toString(16).toUpperCase().padStart(6, '0');

/** The end of the longest prefix of [start, end) that decodes and stops on a return or jump, or -1. With fallThrough,
 *  a decode that reaches exactly `end` also counts (the next piece starts at a label the code reaches). */
function decode(start, end, m, x, fallThrough = false) {
    let at = start, good = -1;
    while (at < end) {
        const op = rom[at];
        if (BAD.has(op)) break;
        if (op === 0xC2 || op === 0xE2) { const v = rom[at + 1]; if (v & 0x20) m = op === 0xE2 ? 1 : 0; if (v & 0x10) x = op === 0xE2 ? 1 : 0; }
        at += lengthOf(op, m, x);
        if (at > end) break;
        if (END.has(op) || (fallThrough && at === end)) good = at;
    }
    return good;
}

/** Where the code in [start, end) jumps, branches or calls (file offsets; LoROM). */
function targets(start, end, m, x) {
    const out = [], bank = start & ~0x7FFF;
    let at = start;
    while (at < end) {
        const op = rom[at];
        if (op === 0xC2 || op === 0xE2) { const v = rom[at + 1]; if (v & 0x20) m = op === 0xE2 ? 1 : 0; if (v & 0x10) x = op === 0xE2 ? 1 : 0; }
        const len = lengthOf(op, m, x);
        if ([0x10, 0x30, 0x50, 0x70, 0x90, 0xB0, 0xD0, 0xF0, 0x80].includes(op)) out.push(at + 2 + (rom[at + 1] << 24 >> 24));
        else if (op === 0x82) out.push(at + 3 + (rom.readUInt16LE(at + 1) << 16 >> 16));
        else if (op === 0x20 || op === 0x4C) { const w = rom.readUInt16LE(at + 1); if (w >= 0x8000) out.push(bank + w - 0x8000); }
        else if (op === 0x22 || op === 0x5C) { const w = rom.readUInt16LE(at + 1), b = rom[at + 3] & 0x7F; if (w >= 0x8000) out.push(b * 0x8000 + w - 0x8000); }
        at += len;
    }
    return out;
}

// opcodes this game's code rarely uses: (sr),Y, [dp] long, long,X, block moves, PEA/PEI/PER, WAI, (abs,X) JSR
const RARE = new Set([0x13, 0x33, 0x53, 0x73, 0x93, 0xB3, 0xD3, 0xF3,
    0x07, 0x17, 0x27, 0x37, 0x47, 0x57, 0x67, 0x77, 0x87, 0x97, 0xA7, 0xB7, 0xC7, 0xD7, 0xE7, 0xF7,
    0x1F, 0x3F, 0x5F, 0x7F, 0x9F, 0xDF, 0xFF, 0x44, 0x54, 0xF4, 0xD4, 0x62, 0xCB, 0xFC, 0x40]);
/** Does [start, end) read like this game's code: no RTI first, and few rarely used opcodes? */
function plausible(start, end, m, x) {
    if (rom[start] === 0x40) return false;
    let at = start, n = 0, rare = 0;
    while (at < end) { const op = rom[at]; if (op === 0xC2 || op === 0xE2) { const v = rom[at + 1]; if (v & 0x20) m = op === 0xE2 ? 1 : 0; if (v & 0x10) x = op === 0xE2 ? 1 : 0; } n++; if (RARE.has(op)) rare++; at += lengthOf(op, m, x); }
    return rare <= Math.max(1, n * 0.1);
}

/** Follows the code from its entries inside [lo, hi): branches both ways, calls, jumps (in the bank), M/X through REP/SEP
 *  (a call is assumed to return with the same state). Returns the instructions found (offset -> { m, x, len }), or null
 *  when it meets BRK/COP/WDM/STP or two instructions overlap. */
function trace(entries, lo, hi) {
    const seen = new Map(), owner = new Map(), queue = [...entries];
    const bank = lo & ~0x7FFF;
    while (queue.length) {
        let [at, m, x] = queue.pop();
        while (at >= lo && at < hi) {
            if (seen.has(at)) break;
            const op = rom[at];
            if (BAD.has(op)) return null;
            const len = lengthOf(op, m, x);
            for (let k = at; k < at + len; k++) { if (owner.has(k) && owner.get(k) !== at) return null; owner.set(k, at); }
            seen.set(at, { m, x, len });
            if (op === 0xC2 || op === 0xE2) { const v = rom[at + 1]; if (v & 0x20) m = op === 0xE2 ? 1 : 0; if (v & 0x10) x = op === 0xE2 ? 1 : 0; }
            if ([0x10, 0x30, 0x50, 0x70, 0x90, 0xB0, 0xD0, 0xF0].includes(op)) queue.push([at + 2 + (rom[at + 1] << 24 >> 24), m, x]);
            if (op === 0x20 || op === 0x22) { const t = op === 0x20 ? bank + rom.readUInt16LE(at + 1) - 0x8000 : (rom[at + 3] & 0x7F) * 0x8000 + rom.readUInt16LE(at + 1) - 0x8000; queue.push([t, m, x]); }
            if (op === 0x80) { queue.push([at + 2 + (rom[at + 1] << 24 >> 24), m, x]); break; }
            if (op === 0x82) { queue.push([at + 3 + (rom.readUInt16LE(at + 1) << 16 >> 16), m, x]); break; }
            if (op === 0x4C) { queue.push([bank + rom.readUInt16LE(at + 1) - 0x8000, m, x]); break; }
            if (END.has(op)) break;
            at += len;
        }
    }
    for (const [k, o] of owner) if (k >= hi && o < hi) { /* runs over the end into the next part */ }
    return seen;
}

const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const parts = [];
for (const bs of Object.values(blocks)) for (const [b, blk] of Object.entries(bs)) if (CODE_BLOCKS.test(b)) for (const [n, p] of Object.entries(blk.parts)) if (p.type === 'Binary') parts.push({ name: n, block: b, ...p });

// instruction starts of the code decoded so far, and the Code parts: a decode whose calls or jumps land inside a Code
// part but not on an instruction there, or call RAM, is the wrong M/X state (or not code)
const codeRanges = [];
for (const bs of Object.values(blocks)) for (const blk of Object.values(bs)) for (const q of Object.values(blk.parts)) if (q.type === 'Code') codeRanges.push([q.start, q.end]);
const starts_ = new Set();
function badTargets(start, end, m0, x0) {
    let m = m0, x = x0;
    let bad = 0, at = start;
    const bank = start & ~0x7FFF;
    while (at < end) {
        const op = rom[at];
        if (op === 0xC2 || op === 0xE2) { const v = rom[at + 1]; if (v & 0x20) m = op === 0xE2 ? 1 : 0; if (v & 0x10) x = op === 0xE2 ? 1 : 0; }
        if ((op === 0x20 || op === 0x4C) && rom.readUInt16LE(at + 1) < 0x8000) bad++;
        at += lengthOf(op, m, x);
    }
    for (const t of targets(start, end, m0, x0)) if (codeRanges.some(([a, b]) => t >= a && t < b) && !starts_.has(t)) bad++;
    return bad;
}
// pointers in data (&code_X, @code_X in tables) also reach code
const startOf = new Map(parts.map(p => [p.name, p.start]));
// what the extracted code says about each part, and every code offset it reaches
const refs = new Map(parts.map(p => [p.name, []]));
const reached = new Set();
const walk = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.asm') ? [p] : []; });
for (const f of walk('extracted')) for (const line of readFileSync(f, 'utf8').split('\n')) {
    const code = line.replace(/;.*/, '');
    const off = /;\s*\{(\d+)\}/.exec(line); if (off) starts_.add(+off[1]);
    if (!/^\s{4}[A-Z]{3}\b/.test(code)) {
        for (const m of code.matchAll(/[&@](?:\w+\.)?(?:(?:loc|code|sub)_([0-9A-F]{6})|([A-Za-z_]\w*))\b/g)) { if (m[1]) reached.add(parseInt(m[1], 16)); else if (startOf.has(m[2])) reached.add(startOf.get(m[2])); }
        continue;
    }
    for (const m of code.matchAll(/(?:\w+\.)?\b([A-Za-z_]\w*)(\+[0-9A-F]+)?/g)) if (refs.has(m[1])) refs.get(m[1]).push(code.trim());
    const t = /^\s{4}(B[A-Z]{2}|BRL|JMP|JML|JSR|JSL)\s+\(?\$?[&@]?(?:\w+\.)?((?:loc|code|sub)_([0-9A-F]{6})|[A-Za-z_]\w*)\b/.exec(code);
    if (t) { if (t[3]) reached.add(parseInt(t[3], 16)); else if (startOf.has(t[2])) reached.add(startOf.get(t[2])); }
}

let types, splits, overrides, report, left;
const codeEnd = new Map();
let unreachedCode = [], traced = [];
const analyze = p => {
    const r = refs.get(p.name), size = p.end - p.start;
    if (r.some(l => /^(LDA|LDX|LDY|ADC|SBC|CMP|AND|ORA|EOR|STA|STZ|INC|DEC|BIT|ASL|LSR|ROL|ROR)\b/.test(l))) { report.push(`data   ${p.name} (${size}B) ${r[0]}`); return; }
    const jump = r.find(l => /^(JMP|JSR) \(\$&?(?:\w+\.)?\w+(\+[0-9A-F]+)?, X\)/.test(l));
    if (jump && /\+[0-9A-F]+, X\)/.test(jump)) { report.push(`?      ${p.name} (${size}B) jump table entered at an offset: ${jump}`); left.push({ part: p.name, size, why: `jump table entered at an offset (${jump})` }); return; }
    const cuts = new Set();
    let codeFrom = p.start;
    if (jump) {
        const bank = p.start & ~0x7FFF;
        let end = p.end, at = p.start;
        while (at + 2 <= end) { const w = rom.readUInt16LE(at); if (w < 0x8000) break; const t = bank + (w & 0x7FFF); if (t >= p.start && t < end) end = Math.max(at + 2, t); at += 2; }
        end = Math.min(end, at);
        for (let q = p.start; q < end; q += 2) { const t = bank + (rom.readUInt16LE(q) & 0x7FFF); if (t > end && t < p.end) cuts.add(t); }
        report.push(`&Code  ${p.name} (${end - p.start}B of ${size}) ${jump}`);
        types.push({ op: 'type', part: p.name, type: '&Code', labels: 'new' });
        if (end === p.end) return;
        codeFrom = end;
    }
    const inside = [...reached].some(t => t > p.start && t < p.end);
    if (!jump && !reached.has(p.start) && !inside) {
        // code that nothing decoded reaches (dead code, or reached through a computed address): only a whole part that
        // decodes cleanly and reads like this game's code
        const st = STATES.find(([m, x]) => decode(p.start, p.end, m, x) === p.end && plausible(p.start, p.end, m, x) && badTargets(p.start, p.end, m, x) === 0);
        if (!st) { report.push(`?      ${p.name} (${size}B) nothing reaches it and it does not read as code`); left.push({ part: p.name, size, why: 'no code or pointer reaches it, nothing reads it as data, and it does not decode as code' }); return; }
        overrides[p.start] = { M: st[0], X: st[1] }; codeEnd.set(p.start, p.end);
        types.push({ op: 'type', part: p.name, type: 'Code', labels: 'new' });
        unreachedCode.push(p.name);
        report.push(`Code   ${p.name} (${size}B) M=${st[0]} X=${st[1]}, nothing decoded reaches it`);
        return;
    }
    // the whole rest in one piece first
    const whole = STATES.find(([m, x]) => decode(codeFrom, p.end, m, x) === p.end && badTargets(codeFrom, p.end, m, x) === 0);
    if (whole) cuts.add(codeFrom);
    else { cuts.add(codeFrom); for (const t of reached) if (t > codeFrom && t < p.end) cuts.add(t); }
    const starts = [...cuts].sort((a, b) => a - b);
    const runs = [];
    // reached but no clean linear decode: follow the code from the entries instead
    if (!whole && reached.has(codeFrom)) {
        const entries = STATES.map(([m, x]) => [[...starts].filter(t => reached.has(t)), m, x]);
        for (const [ents, m0, x0] of entries) {
            const seen = trace(ents.map(t => [t, m0, x0]), codeFrom, p.end);
            if (!seen || !seen.size) continue;
            const ins = [...seen].sort((a, b) => a[0] - b[0]);
            if (ins.some(([o, v]) => o + v.len > p.end)) continue;
            if (ins.some(([o, v]) => badTargets(o, o + v.len, v.m, v.x))) continue;
            let cur = null;
            for (const [o, v] of ins) {
                if (cur && o === cur.end) { cur.end = o + v.len; continue; }
                if (cur) runs.push(cur);
                if (o > (cur ? cur.end : codeFrom)) runs.push({ start: cur ? cur.end : codeFrom, end: o, code: false });
                cur = { start: o, end: o + v.len, code: true };
                overrides[o] = { M: v.m, X: v.x };
            }
            runs.push(cur);
            if (cur.end < p.end) runs.push({ start: cur.end, end: p.end, code: false });
            for (const r of runs) if (r.code) codeEnd.set(r.start, r.end);
            traced.push(p.name);
            break;
        }
    }
    if (runs.length) starts.length = 0;
    const add = (start, end, code) => { if (runs.length && runs.at(-1).code && code) runs.at(-1).end = end; else runs.push({ start, end, code }); };
    starts.forEach((st, i) => {
        const en = starts[i + 1] ?? p.end;
        let best = null;
        for (const [m, x] of STATES) { const e = decode(st, en, m, x, en < p.end); if (e > 0 && badTargets(st, e, m, x)) continue; if (e === en) { best = { m, x, e }; break; } if (e > 0 && (!best || e > best.e)) best = { m, x, e }; }
        if (best && best.e < en && STATES.some(([m, x]) => decode(best.e, en, m, x) > 0)) best = null;
        // a piece nothing reaches must decode whole and read like code
        if (best && !reached.has(st) && !(best.e === en && plausible(st, en, best.m, best.x))) best = null;
        if (!best) { add(st, en, false); return; }
        overrides[st] = { M: best.m, X: best.x };
        codeEnd.set(st, best.e);
        add(st, best.e, true);
        if (best.e < en) add(best.e, en, false);
    });
    if (jump) runs.unshift({ start: p.start, end: codeFrom, code: false, table: true });
    runs.forEach((run, i) => {
        const name = i === 0 ? p.name : (run.code ? 'code_' : 'binary_') + hex(run.start);
        if (i > 0) splits.push({ op: 'split-part', part: runs[i - 1].name, at: run.start, name });
        run.name = name;
        if (run.table) return;
        if (run.code) types.push({ op: 'type', part: name, type: 'Code', labels: 'new' });
        else left.push({ part: name, size: run.end - run.start, why: 'does not decode as code and nothing reads it as data' });
        report.push(`${run.code ? 'Code  ' : '?     '} ${name} (${run.end - run.start}B)${run.code ? ` M=${overrides[run.start]?.M} X=${overrides[run.start]?.X}` : ' no clean decode'}`);
    });
};
// a fixed point: code found here reaches more code
for (let pass = 1; ; pass++) {
    types = []; splits = []; overrides = {}; report = []; left = []; unreachedCode = []; traced = [];
    parts.forEach(analyze);
    const before = reached.size;
    for (const [o, st] of Object.entries(overrides)) {
        const run = types.find(t => t.type === 'Code' && t.start === +o) ?? null;
        const end = parts.find(p => +o >= p.start && +o < p.end).end;
        for (const t of targets(+o, Math.min(end, codeEnd.get(+o) ?? end), st.M, st.X)) reached.add(t);
    }
    if (reached.size === before || pass > 30) break;
}
console.log(report.join('\n'));
console.log(`traced: ${traced.join(', ')}`);
console.log(`${parts.length} Binary parts in the code blocks: ${types.filter(t => t.type === 'Code').length} code parts, ${types.filter(t => t.type === '&Code').length} jump tables, ${left.length} pieces left`);
if (process.argv.includes('--write')) {
    writeFileSync('plans/mapping/specs/p10-code-types.json', JSON.stringify([...splits, ...types], null, 2) + '\n');
    writeFileSync('plans/mapping/specs/p10-code-overrides.json', JSON.stringify(overrides, null, 2) + '\n');
    writeFileSync('plans/mapping/specs/p10-code-left.json', JSON.stringify({ left, unreachedCode }, null, 2) + '\n');
}
