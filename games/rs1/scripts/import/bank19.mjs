// Bank $19: the world map and the field-map tables. Writes the `npm run blocks` spec plans/mapping/specs/p10-bank19.json.
//
// $19:8000  16 x { word pointer, byte, byte }: per world-map region (map_number $1681), the region's compressed map
//           (code_000CB4 unpacks it through code_000E39/code_000E06 into $7F:3B50) and two bytes code_006BC6 takes;
//           regions $05-$07 and $0A point at region $04's map with zero bytes (no map of their own)
// $19:8040  town and country-symbol text of each region (already typed: town_blocks, country_symbol_pointers, ...)
// $19:8080  80 zero bytes
// $19:85D2  the 12 region maps, each up to the next (the last, region $04, runs to $19:A7FB and zero fill to $A800)
// $19:A800  field tile-atlas descriptors: words, code_00AF5F (`LDA $19:A800,X` with X = $E2): bits 10-15 kept, bit 8
//           picks bank $0B over $0A, the low bits index the atlas rows
// $19:E800  map entrances: one { word flags << 12 | map record, word position } per map id $0500 + n (code_00BB0B)
// $19:F800  tilesets: 32 records of 24 words (code_00D18B, X = $30 * n): bits 0-5 a 512-byte block of bank $0D, bit 6
//           bank $0E instead
// $19:FE00  single tile blocks: words in the same form (code_00D1EB, code_00D24C, code_00D99F, ...)
// Part names change through `npm run names` first: plans/mapping/specs/p10-bank19-names.json, then p10-bank19.json.
// usage: node --env-file=.env.local scripts/import/bank19.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { WORLD } from './world-regions.mjs';

const rom = readFileSync(process.env.ROM_PATH);
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const part = n => { for (const g of Object.values(blocks)) for (const b of Object.values(g)) if (b.parts[n]) return b.parts[n]; return null; };
const file = a => 0xC8000 + a - 0x8000;
const hex = (n, d = 4) => n.toString(16).toUpperCase().padStart(d, '0');

const regions = [];
for (let i = 0; i < 16; i++) regions.push({ n: i, ptr: rom.readUInt16LE(file(0x8000 + i * 4)), a: rom[file(0x8002 + i * 4)], b: rom[file(0x8003 + i * 4)] });
const owners = new Map();
for (const r of regions) if (!owners.has(r.ptr)) owners.set(r.ptr, r.n);
const slug = n => WORLD.find(([k]) => k === n)?.[1];
const blobs = [...owners].sort((x, y) => x[0] - y[0]).map(([ptr, n]) => ({ ptr, n, name: `world_map_${slug(n)}` }));
for (const b of blobs) if (!slug(b.n)) throw new Error(`region ${b.n} has a map but no scene`);

const spec = [];
const first = blobs[0].name;
if (file(blobs[0].ptr) !== 0xC85D2) throw new Error('the first region map is not at $19:85D2');
const names = [
    { address: 0xC8000, old: 'binary_0C8000', new: 'world_map_regions', note: 'world-map region table' },
    { address: 0xC8080, old: 'binary_0C8080', new: 'world_map_zero_fill', note: 'zero fill' },
    { address: 0xC85D2, old: 'binary_0C85D2', new: first, note: 'the first region map' },
];
// one Binary run from $19:85D2 to the end of the bank
spec.push({ op: 'join-parts', part: first, with: 'binary_0C85E0' });
const cuts = [...blobs.map(b => [file(b.ptr), b.name]), [0xCA800, 'field_tile_atlas_descriptors'], [0xCE800, 'map_entrances'], [0xCF800, 'tilesets'], [0xCFE00, 'single_tile_blocks']];
let prev = first;
for (const [at, name] of cuts) {
    if (at === 0xC85D2) continue;
    spec.push({ op: 'split-part', part: prev, at, name });
    prev = name;
}
for (const b of blobs) spec.push({ op: 'to-file', part: b.name, type: 'WorldMap', group: 'world_map', scene: `world_${slug(b.n)}` });
spec.push(
    { op: 'type', part: 'world_map_regions', type: 'world-map-region', labels: 'new' },
    { op: 'type', part: 'world_map_zero_fill', type: 'Byte' },
    { op: 'type', part: 'field_tile_atlas_descriptors', type: 'Word' },
    { op: 'type', part: 'map_entrances', type: 'map-entrance' },
    { op: 'type', part: 'tilesets', type: 'tileset' },
    { op: 'type', part: 'single_tile_blocks', type: 'Word' },
);
// the world-map tables ($19:8000-$19:85D1) keep the old block, now in the world_map group; the field tables after the
// region maps became a block of their own when the first map became a file (chunk_<second map>)
spec.push(
    { op: 'rename', block: 'town_tables', to: 'world_map_tables' },
    { op: 'set', block: 'world_map_tables', group: 'world_map', createGroup: true },
    { op: 'rename', block: `chunk_${hex(file(blobs[1].ptr), 6)}`, to: 'field_map_tables' },
);
writeFileSync('plans/mapping/specs/p10-bank19-names.json', JSON.stringify(names, null, 2) + '\n');
writeFileSync('plans/mapping/specs/p10-bank19.json', JSON.stringify(spec, null, 2) + '\n');
console.log(`${blobs.length} region maps: ${blobs.map(b => `${b.name} $19:${hex(b.ptr)}`).join(', ')}; ${spec.length} operations`);
