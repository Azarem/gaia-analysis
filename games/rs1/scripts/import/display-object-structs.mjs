// Phase 6.3: the bank-$1E display-object scripts as gaia-core structs (as the event scripts, event-script-structs.mjs):
// `do_script` is a struct array whose element is picked by its first byte (`parent` + `discriminator` 0), one `do_*`
// struct per opcode. Every byte is an opcode of fixed width (rs1-baserom src/lib/display-object-spec.mjs, from the
// $02:8xxx dispatch table); the operand of a jump ($F9), call ($F0), sub-call ($FA), class gate ($44) and every spawn
// ($3B, $3F-$43, $D0-$D3, $FE) is a script pointer in bank $1E (`&do_script`), the other operands are bytes. The
// array has no delimiter: a stream ends at $FF (free), $F7 (loop) or a return, and the next stream follows.
//
// Runs: rs1's walker (src/lib/display-object.mjs) follows every root, spawn, call, gate and jump (544 streams, 0
// conflicts); the bytes its streams cover are typed `do_script`, the 14 holes it never reaches stay Binary.
// Writes the `do_*` structs into jp/structs.json (other structs are kept) and plans/mapping/specs/p6-display-objects.json.
//
// usage: node --env-file=.env.local scripts/import/display-object-structs.mjs; npm run blocks -- plans/mapping/specs/p6-display-objects.json
import { readFileSync, writeFileSync } from 'node:fs';

const { OPCODES } = await import('file:///C:/Work/rs1-baserom/src/lib/display-object-spec.mjs');
const { decodeDisplayObjects } = await import('file:///C:/Work/rs1-baserom/src/lib/display-object.mjs');

const hex2 = v => v.toString(16).toUpperCase().padStart(2, '0');
const hex6 = v => v.toString(16).toUpperCase().padStart(6, '0');
const POINTER_FLOWS = new Set(['jump', 'call', 'subcall', 'gate', 'spawn']);

// structs
const structs = { do_script: { discriminator: 0, types: ['Byte'] } };
const snake = o => o.name.toLowerCase().replace(/\$/g, '').replace(/\+/g, ' plus ').replace(/-(?=arg)/g, ' minus ').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const seen = new Map();
for (const o of OPCODES) seen.set(snake(o), (seen.get(snake(o)) ?? 0) + 1);
for (const o of OPCODES) {
    const base = snake(o);
    const name = `do_${base}${seen.get(base) > 1 ? `_${hex2(o.op).toLowerCase()}` : ''}`;
    if (structs[name]) throw new Error(`duplicate struct ${name}`);
    const operands = o.width - 1;
    const types = POINTER_FLOWS.has(o.flow) ? ['&do_script', ...Array(operands - 2).fill('Byte')] : Array(operands).fill('Byte');
    structs[name] = { parent: 'do_script', discriminator: o.op, types };
}
const path = 'jp/structs.json';
const all = JSON.parse(readFileSync(path, 'utf8'));
for (const k of Object.keys(all)) if (k === 'do_script' || k.startsWith('do_')) delete all[k];
Object.assign(all, structs);
writeFileSync(path, JSON.stringify(all, null, 2).replace(/\[\n\s+("[^\]]*?)\n\s+\]/g, (m, inner) => '[ ' + inner.split(/,\n\s+/).join(', ') + ' ]') + '\n');

// runs: the bytes rs1's streams cover
const rom = readFileSync(process.env.ROM_PATH);
const file = a => 0x0F0000 + a - 0x8000;
const decoded = decodeDisplayObjects(rom);
const POOL = [0xD2FA, 0xFEF7];
const covered = new Uint8Array(0x10000);
const starts = new Set();
for (const s of decoded.streams) {
    starts.add(parseInt(s.start, 16));
    for (const t of s.tokens.split(' ').filter(Boolean)) {
        const [pc, , w] = t.split(':');
        for (let i = 0; i < +w; i++) covered[parseInt(pc, 16) + i] = 1;
    }
}
const runs = [];
for (let a = POOL[0], cur = null; a <= POOL[1]; a++) {
    const on = a < POOL[1] && covered[a];
    if (on && !cur) cur = { start: a };
    if (!on && cur) { cur.end = a; runs.push(cur); cur = null; }
}
// one linear read per run must meet every stream start on an instruction boundary
const width = a => OPCODES[rom[file(a)]].width;
for (const r of runs) {
    let a = r.start;
    while (a < r.end) {
        const w = width(a);
        for (let i = 1; i < w; i++) if (starts.has(a + i)) throw new Error(`start ${(a + i).toString(16)} inside the instruction at ${a.toString(16)}`);
        a += w;
    }
    if (a !== r.end) throw new Error(`run ${r.start.toString(16)}-${r.end.toString(16)} ends mid-instruction`);
}
const bytes = runs.reduce((n, r) => n + r.end - r.start, 0);
console.log(`${Object.keys(structs).length} structs; ${decoded.streams.length} streams, ${runs.length} runs covering ${bytes} of ${POOL[1] - POOL[0]} bytes`);

// spec: cut the pool parts at run starts and ends; type the runs and the pointer table
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const parts = [];
for (const g of Object.values(blocks)) for (const b of Object.values(g)) for (const [n, p] of Object.entries(b.parts)) if (p.start >= file(POOL[0]) && p.end <= file(POOL[1])) parts.push({ name: n, start: p.start, end: p.end });
const cuts = new Map();
for (const r of runs) {
    cuts.set(file(r.start), `do_script_${hex6(file(r.start))}`);
    if (r.end < POOL[1]) cuts.set(file(r.end), `binary_${hex6(file(r.end))}`);
}
const spec = [], typed = [];
for (const p of parts) {
    const inside = [...cuts.keys()].filter(at => at > p.start && at < p.end).sort((a, b) => b - a);
    for (const at of inside) spec.push({ op: 'split-part', part: p.name, at, name: cuts.get(at) });
    for (const at of [p.start, ...inside]) {
        const cpu = at - 0x0F0000 + 0x8000;
        if (runs.some(r => r.start <= cpu && cpu < r.end)) typed.push(at === p.start ? p.name : cuts.get(at));
    }
}
for (const name of typed) spec.push({ op: 'type', part: name, type: 'do_script', labels: 'new' });
spec.push({ op: 'type', part: 'display_object_pointers', type: '&do_script', labels: 'new' });
writeFileSync('plans/mapping/specs/p6-display-objects.json', JSON.stringify(spec, null, 2) + '\n');
console.log(`spec: ${spec.filter(s => s.op === 'split-part').length} cuts, ${typed.length} typed parts`);
