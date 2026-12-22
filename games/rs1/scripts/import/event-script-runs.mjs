// Phase 6: map the bank-$1D event-script pool into decoded runs (typed `event_script`, see event-script-structs.mjs)
// and the bytes no script reaches (left Binary) -> plans/mapping/specs/p6-event-script-runs.json for `npm run blocks`.
//
// Every known entry point (the two script tables, rs1's script-jsr walk, and every goto/jsr target found on the way)
// is decoded with rs1-baserom's decoder (src/lib/scripts.mjs), linearly as rs1 does (a goto or return does not end
// the walk: the bytes after one may be reached by a computed jump). Two passes: the first collects every start, the
// second decodes again and ends a segment before a command that would swallow another start (the two decodes
// disagree there; the later start wins). The union of the decoded commands gives the runs.
//
// usage: node --env-file=.env.local scripts/import/event-script-runs.mjs [--report]
import { readFileSync, writeFileSync } from 'node:fs';
import { decodeScript } from '../../../rs1-baserom/src/lib/scripts.mjs';

const rom = readFileSync(process.env.ROM_PATH);
const ev = JSON.parse(readFileSync('../rs1-baserom/db-jp/code/event-scripts.json', 'utf8'));
const BANK = 0x0E8000, POOL = [0x8050, 0xD900];
const file = a => BANK + a - 0x8000;
const hex6 = n => n.toString(16).toUpperCase().padStart(6, '0');

const starts = new Set();
for (let i = 0; i < 13; i++) starts.add(rom.readUInt16LE(BANK + i * 2));
for (let i = 0; i < 26; i++) starts.add(rom.readUInt16LE(BANK + 0x1C + i * 2));
for (const t of ev.scriptJsr.targets) starts.add(parseInt(t, 16));
// the jump table inside the pool (RUNBOOK 5.34): 86 words at $1D:97F5, read by `jump-table index` ($8B3A base $97F5,
// $B525 base $9891); its bytes are data, its words are script starts
const JUMP_TABLE = [0x97F5, 0x98A1];
const inTable = a => a >= JUMP_TABLE[0] && a < JUMP_TABLE[1];
for (let a = JUMP_TABLE[0]; a < JUMP_TABLE[1]; a += 2) starts.add(rom.readUInt16LE(file(a)));

// pass 1: every start
{
    const q = [...starts], s1 = new Set();
    while (q.length) {
        const s = q.shift();
        if (s1.has(s) || s < POOL[0] || s >= POOL[1]) continue;
        s1.add(s);
        for (const c of decodeScript(rom, s, POOL[1]).commands) {
            if (inTable(c.address) || inTable(c.address + c.width - 1)) break;
            if (c.opcode === 0x02 || c.opcode === 0x05) q.push(rom.readUInt16LE(file(c.address) + 1));
        }
    }
    for (const s of s1) starts.add(s);
}
const owner = new Map();     // cpu address -> start of the command covering it
const cmdStart = new Set();  // cpu addresses where a command (or terminator) starts
const segEnds = new Map();   // segment start -> end (exclusive)
const truncated = [];
const queue = [...starts], seen = new Set();
while (queue.length) {
    const s = queue.shift();
    if (seen.has(s) || s < POOL[0] || s >= POOL[1]) continue;
    seen.add(s);
    const d = decodeScript(rom, s, POOL[1]);
    let end = s;
    let stopped = false;
    for (const c of d.commands) {
        let swallows = inTable(c.address) || inTable(c.address + c.width - 1);
        for (let i = 1; i < c.width; i++) if (starts.has(c.address + i)) swallows = true;
        if (swallows) { stopped = true; break; }
        for (let i = 0; i < c.width; i++) owner.set(c.address + i, c.address);
        cmdStart.add(c.address);
        end = c.address + c.width;
        if (c.opcode === 0x02 || c.opcode === 0x05) queue.push(rom.readUInt16LE(file(c.address) + 1));
    }
    if (!stopped && d.terminator && end === d.terminator) { owner.set(d.terminator, d.terminator); cmdStart.add(d.terminator); end = d.terminator + 1; }
    if (!stopped && d.truncated && end === d.truncated.address) truncated.push({ start: s, at: d.truncated.address, reason: d.truncated.reason });
    segEnds.set(s, end);
}
// a segment start inside a command decoded from another start
const conflicts = [...seen].filter(s => s >= POOL[0] && s < POOL[1] && owner.has(s) && owner.get(s) !== s && !cmdStart.has(s));
const bad = new Set(conflicts.map(s => owner.get(s)));

// runs of covered bytes
const runs = [];
let cur = null;
for (let a = POOL[0]; a < POOL[1]; a++) {
    const on = owner.has(a);
    if (on && !cur) cur = { start: a };
    if (!on && cur) { cur.end = a; runs.push(cur); cur = null; }
}
if (cur) { cur.end = POOL[1]; runs.push(cur); }
// The extractor reads a typed part linearly from its start, so the union of several decodes is checked against one
// linear read: an element that would run across a start (or past the run end) is left Binary, and the read starts
// again at that start. Element width: a command as rs1 decodes it, one byte for a terminator or an opcode above $0C.
const width = a => {
    const b = rom[file(a)];
    if ((b & 0x1F) === 0x1F || (b & 0x1F) > 0x0C) return 1;
    const c = decodeScript(rom, a, POOL[1]).commands[0];
    return c ? c.width : 1;
};
const linear = [];
for (const r of runs) {
    let s = r.start, a = r.start;
    while (a < r.end) {
        const w = width(a);
        let cut = null;
        for (let i = 1; i < w; i++) if (starts.has(a + i)) { cut = a + i; break; }
        if (cut === null && a + w > r.end) cut = r.end;
        if (cut === null) { a += w; continue; }
        if (a > s) linear.push({ start: s, end: a });
        s = a = cut;
    }
    if (a > s) linear.push({ start: s, end: Math.min(a, r.end) });
}
runs.length = 0;
runs.push(...linear);
const covered = runs.reduce((n, r) => n + r.end - r.start, 0);
console.log(`${seen.size} segment starts, ${runs.length} runs covering ${covered} of ${POOL[1] - POOL[0]} bytes; ${truncated.length} segments stop at an undecodable byte; ${conflicts.length} starts inside another command`);
if (process.argv.includes('--report')) {
    for (const s of conflicts) console.log(`  start ${s.toString(16)} is inside the command at ${owner.get(s).toString(16)}`);
    for (const t of truncated.slice(0, 20)) console.log(`  ${t.start.toString(16)} stops at ${t.at.toString(16)}: ${t.reason}`);
}

// blocks spec: cut the existing pool parts at every run start and run end; type the runs
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const parts = [];
for (const g of Object.values(blocks)) for (const b of Object.values(g)) for (const [n, p] of Object.entries(b.parts)) if (p.start >= file(POOL[0]) && p.end <= file(POOL[1])) parts.push({ name: n, start: p.start, end: p.end });
const cuts = new Map();      // file offset -> name of the new part
cuts.set(file(JUMP_TABLE[0]), 'event_script_jump_table');
for (const r of runs) {
    cuts.set(file(r.start), `event_script_${hex6(file(r.start))}`);
    if (r.end < POOL[1] && !cuts.has(file(r.end))) cuts.set(file(r.end), `binary_${hex6(file(r.end))}`);
}
const spec = [];
const typed = [];
for (const p of parts) {
    const inside = [...cuts.keys()].filter(at => at > p.start && at < p.end).sort((a, b) => b - a);
    for (const at of inside) spec.push({ op: 'split-part', part: p.name, at, name: cuts.get(at) });
    for (const at of [p.start, ...inside]) {
        const cpu = at - BANK + 0x8000;
        const run = runs.find(r => r.start <= cpu && cpu < r.end);
        if (!run) continue;
        if ([...bad].some(c => c >= run.start && c < run.end)) continue;
        typed.push(at === p.start ? p.name : cuts.get(at));
    }
}
for (const name of typed) spec.push({ op: 'type', part: name, type: 'event_script', labels: 'new' });
spec.push({ op: 'type', part: 'event_script_jump_table', type: '&event_script', labels: 'new' });
// an older part that lies inside the table (it was cut at a run end before the table was known)
for (const p of parts) if (p.start > file(JUMP_TABLE[0]) && p.start < file(JUMP_TABLE[1])) spec.push({ op: 'type', part: p.name, type: '&event_script', labels: 'new' });
spec.push({ op: 'type', part: 'event_script_table', type: '&event_script', labels: 'new' });
spec.push({ op: 'type', part: 'event_script_secondary_table', type: '&event_script', labels: 'new' });
writeFileSync('plans/mapping/specs/p6-event-script-runs.json', JSON.stringify(spec, null, 2) + '\n');
console.log(`spec: ${spec.filter(s => s.op === 'split-part').length} cuts, ${typed.length} typed runs`);
