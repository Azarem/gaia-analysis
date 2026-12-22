// Phase 6 (option B): cut the bank-$1D event-script pool into one part per script entry and make the two script
// pointer tables label references -> plans/mapping/specs/p6-event-scripts.json for `npm run blocks`.
//
// Source: ../rs1-baserom/db-jp/code/event-scripts.json: the 13-word table at $1D:8000 (entry names from rs1, e.g.
// cave-overlay) and the 26-word secondary table at $1D:801C. Every distinct pointer target in the pool
// ($1D:8050-$1D:D8FF) starts a part: `event_script_<rs1 name>` for a table entry, `event_script_2nd_NN` for a
// secondary entry. The bytes stay Binary until gaia-core can decode the store blocks (plan 6.0); goto/jsr targets
// inside a script are not cut yet. The tables become `&Binary` pointer arrays; the 0x0000 sentinel after the 13
// entries stays a number.
//
// usage: node --env-file=.env.local scripts/import/event-scripts.mjs; npm run blocks -- plans/mapping/specs/p6-event-scripts.json
import { readFileSync, writeFileSync } from 'node:fs';

const ev = JSON.parse(readFileSync('../rs1-baserom/db-jp/code/event-scripts.json', 'utf8'));
const rom = readFileSync(process.env.ROM_PATH);
const POOL = [0x0E8050, 0x0ED900];
const file = ptr => 0x0E8000 + (ptr - 0x8000);
const ident = s => s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').toLowerCase();

const targets = new Map();   // file offset -> name
const add = (ptr, name) => {
    const at = file(ptr);
    if (at < POOL[0] || at >= POOL[1]) throw new Error(`${name}: ${ptr.toString(16)} is outside the pool`);
    if (!targets.has(at)) targets.set(at, name);
};
ev.entries.forEach((e, i) => {
    const ptr = rom.readUInt16LE(0x0E8000 + i * 2);
    if (ptr !== parseInt(e.pointer, 16)) throw new Error(`entry ${i}: ROM ${ptr.toString(16)} != rs1 ${e.pointer}`);
    add(ptr, `event_script_${ident(e.name)}`);
});
for (let i = 0; i < 26; i++) add(rom.readUInt16LE(0x0E801C + i * 2), `event_script_2nd_${i.toString(16).toUpperCase().padStart(2, '0')}`);

const cuts = [...targets].filter(([at]) => at !== POOL[0]).sort((a, b) => b[0] - a[0]);
const spec = cuts.map(([at, name]) => ({ op: 'split-part', part: 'event_script_pool', at, name, note: `script at $1D:${(0x8000 + (at - 0x0E8000)).toString(16).toUpperCase()}` }));
spec.push({ op: 'type', part: 'event_script_table', type: '&Binary', note: '13 script pointers and a 0x0000 sentinel' });
spec.push({ op: 'type', part: 'event_script_secondary_table', type: '&Binary', note: '26 script pointers' });
writeFileSync('plans/mapping/specs/p6-event-scripts.json', JSON.stringify(spec, null, 2) + '\n');
console.log(`${targets.size} distinct targets (${cuts.length} cuts; ${POOL[0].toString(16)} is the pool start)`);
