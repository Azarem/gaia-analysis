// Writes the specs that cut banks $0F-$12 into one Bitmap file per battle sprite and type the bank-$1E records.
// The spans come from scripts/analysis/monster-sprites.mjs (three record tables at $1E:B3E8, $1E:B6A8, $1E:B968)
// plus the special record at $1E:B108 (picked by code_01574A when the third byte of the battler is $FE/$FF):
// pointer $11:C840 and 48 mask bytes (249 tiles, to $11:E760).
// usage: node --env-file=.env.local scripts/import/battle-sprites.mjs
//   -> plans/mapping/specs/p7-battle-sprites-{split,names,files}.json
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const { spans } = JSON.parse(execFileSync('node', ['scripts/analysis/monster-sprites.mjs', '--json'], { env: process.env, maxBuffer: 1 << 26 }));
const hex = n => n.toString(16).toUpperCase().padStart(6, '0');
const BANK_PARTS = { 0x78000: 'bank0f_graphics', 0x80000: 'bank10_graphics', 0x88000: 'bank11_graphics', 0x90000: 'binary_090000' };
const cuts = spans.map(s => ({ start: s.start, name: `battle_sprite_${s.users[0]}`, users: s.users }));
cuts.push({ start: 0x8C840, name: 'battle_sprite_special', users: ['B108'] });
cuts.push({ start: 0x8E760, name: 'bank11_tiles_e760', users: [], keep: true });
cuts.sort((a, b) => a.start - b.start);
const split = [], names = [], files = [];
let cur = null;
for (const c of cuts) {
    if (BANK_PARTS[c.start]) { cur = BANK_PARTS[c.start]; names.push({ address: c.start, old: cur, new: c.name }); files.push({ op: 'to-file', part: c.name, type: 'Bitmap', group: 'system', scene: 'battle_sprites', note: `records ${c.users.join(', ')}` }); continue; }
    split.push({ op: 'split-part', part: cur, at: c.start, name: c.name, note: `battle sprite tiles of record ${c.users.join(', ') || '(none)'}` });
    cur = c.name;
    if (!c.keep) files.push({ op: 'to-file', part: c.name, type: 'Bitmap', group: 'system', scene: 'battle_sprites', note: `records ${c.users.join(', ')}` });
}
// record tables in bank $1E
const f1e = a => 0xF0000 + a - 0x8000;
split.push(
    { op: 'split-part', part: 'bank1e_b3e8_data', at: f1e(0xB6A8), name: 'battle_sprite_records_b', note: '20 records of 35 bytes' },
    { op: 'split-part', part: 'battle_sprite_records_b', at: f1e(0xB964), name: `binary_${hex(f1e(0xB964))}`, note: '4 zero bytes' },
    { op: 'split-part', part: `binary_${hex(f1e(0xB964))}`, at: f1e(0xB968), name: 'battle_sprite_records_c', note: '85 records of 11 bytes' },
    { op: 'split-part', part: 'battle_sprite_records_c', at: f1e(0xBD0F), name: `binary_${hex(f1e(0xBD0F))}`, note: 'not sprite records' },
    { op: 'split-part', part: 'bank1e_b108_table', at: f1e(0xB13B), name: `binary_${hex(f1e(0xB13B))}`, note: 'after the special record; $02:E05E indexes $1E:B13B,X' });
names.push({ address: f1e(0xB3E8), old: 'bank1e_b3e8_data', new: 'battle_sprite_records_a' },
    { address: f1e(0xB108), old: 'bank1e_b108_table', new: 'battle_sprite_record_special' });
files.push(
    { op: 'type', part: 'battle_sprite_records_a', type: 'battle_sprite_record' },
    { op: 'type', part: 'battle_sprite_records_b', type: 'battle_sprite_record_large' },
    { op: 'type', part: 'battle_sprite_records_c', type: 'battle_sprite_record' },
    { op: 'type', part: 'battle_sprite_record_special', type: 'battle_sprite_record_special' });
const dir = 'plans/mapping/specs/';
writeFileSync(dir + 'p7-battle-sprites-split.json', JSON.stringify(split, null, 2) + '\n');
writeFileSync(dir + 'p7-battle-sprites-names.json', JSON.stringify(names, null, 2) + '\n');
writeFileSync(dir + 'p7-battle-sprites-files.json', JSON.stringify(files, null, 2) + '\n');
console.log(`${split.length} splits, ${names.length} names, ${files.length} file/type ops`);
