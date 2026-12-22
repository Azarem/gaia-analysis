// Writes the specs that cut banks $0D/$0E into the 128 map tile blocks (512 bytes = 16 raw 4bpp tiles each).
// $01:D1A3 (whole tileset, descriptors $19:F800 + set*$30) and code_00D1EB (one block, descriptors $19:FE00) read a
// descriptor word: bits 0-5 = block, bit 6 = bank ($0D / $0E), bits 7-12 = placement; the block is MVN'd from
// bank:$8000 + block*$200 to $7F. Block id = descriptor & $7F, so the file is tile_block_<id in hex>.
// $0E:B400 (id $5A) is already the file `bank0e_tile_b400` (Phase 7.A) and keeps its name.
// usage: node scripts/import/map-tile-blocks.mjs -> plans/mapping/specs/p7-tile-blocks-{split,names,files}.json
import { writeFileSync } from 'node:fs';
const hx = n => n.toString(16).padStart(2, '0');
const offset = id => (id < 0x40 ? 0x68000 : 0x70000) + (id & 0x3F) * 0x200;
const name = id => `tile_block_${hx(id)}`;
// parts as they are now: [start id, end id (exclusive), current part name]
const RUNS = [[0x00, 0x40, 'bank0d_tile_blocks'], [0x40, 0x5A, 'bank0e_tile_blocks_low'], [0x5B, 0x80, 'bank0e_tile_blocks_high']];
const split = [], names = [], files = [];
for (const [from, to, part] of RUNS) {
    names.push({ address: offset(from), old: part, new: name(from) });
    for (let id = from; id < to; id++) {
        if (id > from) split.push({ op: 'split-part', part: id === from + 1 ? part : name(id - 1), at: offset(id), name: name(id) });
        files.push({ op: 'to-file', part: name(id), type: 'Bitmap', group: 'system', scene: 'map_tiles', note: `block $${hx(id).toUpperCase()}` });
    }
}
const dir = 'plans/mapping/specs/';
for (const [k, v] of [['split', split], ['names', names], ['files', files]]) writeFileSync(`${dir}p7-tile-blocks-${k}.json`, JSON.stringify(v, null, 2) + '\n');
console.log(`${split.length} splits, ${names.length} names, ${files.length} files`);
