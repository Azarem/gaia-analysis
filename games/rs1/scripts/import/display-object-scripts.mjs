// Phase 6 (option B): cut the bank-$1E display-object script pool ($1E:D2FA-$1E:FEF6) into one part per object script
// and make the 256-entry pointer table (plus the extra word at $1E:D2F8, id $100) label references
// -> plans/mapping/specs/p6-display-object-scripts.json for `npm run blocks`.
// Source: the ROM table (rs1-baserom db-jp/code/display-objects.json counts the same 252 distinct pointers;
// a pointer shared by two ids takes the name of the lower id). Parts are named display_object_<id>; the bytes stay
// Binary until the stream format is modelled.
//
// usage: node --env-file=.env.local scripts/import/display-object-scripts.mjs; npm run blocks -- plans/mapping/specs/p6-display-object-scripts.json
import { readFileSync, writeFileSync } from 'node:fs';

const rom = readFileSync(process.env.ROM_PATH);
const POOL = [0x0F52FA, 0x0F7EF7];
const targets = new Map();
for (let i = 0; i < 257; i++) {
    const at = 0x0F0000 + rom.readUInt16LE(0x0F50F8 + i * 2) - 0x8000;
    if (at < POOL[0] || at >= POOL[1]) throw new Error(`id ${i}: ${at.toString(16)} outside the pool`);
    if (!targets.has(at)) targets.set(at, `display_object_${i.toString(16).toUpperCase().padStart(i > 0xFF ? 3 : 2, '0')}`);
}
const cuts = [...targets].filter(([at]) => at !== POOL[0]).sort((a, b) => b[0] - a[0]);
const spec = cuts.map(([at, name]) => ({ op: 'split-part', part: 'display_object_scripts', at, name }));
spec.push({ op: 'type', part: 'display_object_pointers', type: '&Binary', note: '256 object script pointers and the extra word (id $100)' });
writeFileSync('plans/mapping/specs/p6-display-object-scripts.json', JSON.stringify(spec, null, 2) + '\n');
console.log(`${targets.size} distinct targets, ${cuts.length} cuts${targets.has(POOL[0]) ? ` (${targets.get(POOL[0])} is the pool start)` : ''}`);
