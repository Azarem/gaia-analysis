// Writes the spec that cuts banks $16/$17 at every map tilemap stream start (scripts/analysis/map-streams.mjs).
// The streams stay Binary: their pointers in the bank-$18 map records use a 15-bit offset with the bank in bit 15
// ($16:(p | $8000) or $17:p), which a struct pointer cannot express. Each part is named map_stream_<bank>_<address>.
// usage: node --env-file=.env.local scripts/import/map-streams.mjs -> plans/mapping/specs/p7-map-streams-{split,names}.json
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const streams = JSON.parse(execFileSync('node', ['scripts/analysis/map-streams.mjs', '--json'], { env: process.env, maxBuffer: 1 << 26 }));
const name = off => { const bank = off < 0xB8000 ? 0x16 : 0x17; return `map_stream_${bank.toString(16)}_${(0x8000 + (off - (bank === 0x16 ? 0xB0000 : 0xB8000))).toString(16).toUpperCase()}`; };
const BANK_PARTS = { 0xB0000: 'bank16_tilemap_streams', 0xB8000: 'bank17_tilemap_streams' };
const split = [], names = [];
let cur = null;
for (const s of streams) {
    if (BANK_PARTS[s.start]) { cur = BANK_PARTS[s.start]; names.push({ address: s.start, old: cur, new: name(s.start) }); continue; }
    split.push({ op: 'split-part', part: cur, at: s.start, name: name(s.start), note: `map records ${s.users.join(', ')}` });
    cur = name(s.start);
}
writeFileSync('plans/mapping/specs/p7-map-streams-split.json', JSON.stringify(split, null, 2) + '\n');
writeFileSync('plans/mapping/specs/p7-map-streams-names.json', JSON.stringify(names, null, 2) + '\n');
console.log(`${split.length} splits, ${names.length} names`);
