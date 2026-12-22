// Writes the specs that cut banks $13/$14 into the 2 KB display-object sprite sheets.
// Bank09_ComputePaletteSlot (called by Bank09_BuildDisplayObject) turns a sheet index into a pointer:
// index < $10 -> $13:8000 + index*$800, index $10-$1F -> $14:8000 + (index-$10)*$800 (the $14:C000 block is used
// elsewhere, so 8 sheets in $14), bit 7 -> $11:E900. Bank09_TransferToVram then copies 32-byte tiles out of the sheet.
// Also: $14:C000-$14:C4FF, DMA'd to VRAM $6800 by the battle setup (code_014066 / code_014140).
// usage: node scripts/import/field-sprite-sheets.mjs -> plans/mapping/specs/p7-field-sprites-{split,names,files}.json
import { writeFileSync } from 'node:fs';
const hx = n => n.toString(16).padStart(2, '0');
const split = [], names = [], files = [];
const toFile = (part, note) => files.push({ op: 'to-file', part, type: 'Bitmap', group: 'system', scene: 'field_sprites', note });
// bank $13: sheets 00-0F
names.push({ address: 0x98000, old: 'bank13_graphics', new: 'field_sprite_sheet_00' });
for (let i = 0; i < 16; i++) {
    const name = `field_sprite_sheet_${hx(i)}`;
    if (i) split.push({ op: 'split-part', part: i === 1 ? 'bank13_graphics' : `field_sprite_sheet_${hx(i - 1)}`, at: 0x98000 + i * 0x800, name });
    toFile(name, `sheet $${hx(i).toUpperCase()}: $13:${(0x8000 + i * 0x800).toString(16).toUpperCase()}`);
}
// bank $14: sheets 10-17, then the battle tile block, then the rest (not identified)
names.push({ address: 0xA0000, old: 'bank14_graphics', new: 'field_sprite_sheet_10' });
for (let i = 1; i < 8; i++) split.push({ op: 'split-part', part: i === 1 ? 'bank14_graphics' : `field_sprite_sheet_${hx(0x10 + i - 1)}`, at: 0xA0000 + i * 0x800, name: `field_sprite_sheet_${hx(0x10 + i)}` });
for (let i = 0; i < 8; i++) toFile(`field_sprite_sheet_${hx(0x10 + i)}`, `sheet $${hx(0x10 + i).toUpperCase()}: $14:${(0x8000 + i * 0x800).toString(16).toUpperCase()}`);
split.push({ op: 'split-part', part: 'field_sprite_sheet_17', at: 0xA4000, name: 'battle_obj_tiles_c000' },
    { op: 'split-part', part: 'battle_obj_tiles_c000', at: 0xA4500, name: 'bank14_tiles_c500' });
files.push({ op: 'to-file', part: 'battle_obj_tiles_c000', type: 'Bitmap', group: 'system', scene: 'battle_sprites', note: '$14:C000-$14:C4FF to VRAM $6800' });
// bank $11: the bit-7 sheet
split.push({ op: 'split-part', part: 'bank11_tiles_e760', at: 0x8E900, name: 'field_sprite_sheet_special' },
    { op: 'split-part', part: 'field_sprite_sheet_special', at: 0x8F100, name: 'bank11_tiles_f100' });
toFile('field_sprite_sheet_special', 'bit 7 of the sheet index: $11:E900');
const dir = 'plans/mapping/specs/';
for (const [k, v] of [['split', split], ['names', names], ['files', files]]) writeFileSync(`${dir}p7-field-sprites-${k}.json`, JSON.stringify(v, null, 2) + '\n');
console.log(`${split.length} splits, ${names.length} names, ${files.length} files`);
