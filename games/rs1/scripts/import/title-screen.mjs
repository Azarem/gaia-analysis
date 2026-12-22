// The title screen's assets in bank $03 ($03:BC77-$03:FFFF). Every piece starts where the bank-$03 title code reads it
// with a raw long address (`LDA $03C000,X` in a loop up to `CPX #$1400`, and so on): writes the `npm run blocks` specs
// plans/mapping/specs/p10-title-split.json (cuts) and p10-title-files.json (files and types).
// Where the loop stores decides the kind: VMDATA from a tile area = Bitmap, VMDATA of map words (often with
// ADC #$0400 or ORA #$2000 for the palette bits) = Tilemap, CGDATA = Palette, WRAM = data (Byte).
// usage: node scripts/import/title-screen.mjs
import { writeFileSync } from 'node:fs';
const F = a => 0x18000 + a - 0x8000;
const P = [
    // [CPU address, name, kind, what reads it]
    [0xBC77, 'title_palette_bc77', 'Palette', 'code_01BC41 copies 64 bytes to CGRAM $E0'],
    [0xBCB7, 'title_gap_bcb7', null, 'no reader found'],
    [0xC000, 'title_tiles_c000', 'Bitmap', '$03:8426 copies $1400 bytes to VRAM $0000; $03:C001/C010/C011 are read for a mask'],
    [0xD400, 'title_map_d400', 'Tilemap', '$03:846A copies $300/$580 bytes; $03:D79A is a 16-word row of it'],
    [0xD980, 'title_map_d980', 'Tilemap', '$03:8481 copies $300 bytes'],
    [0xDC80, 'title_data_dc80', 'Byte', '$03:8230 copies $40/$80/$100 bytes to $7F:2B90'],
    [0xDD00, 'title_palette_dd00', 'Palette', '$03:859D writes it to CGDATA (AND $6C)'],
    [0xDD80, 'title_map_dd80', 'Tilemap', '$03:8A39 writes 16-word rows (ORA #$2000)'],
    [0xDF80, 'title_map_df80', 'Tilemap', '$03:9891 copies $80 bytes'],
    [0xE000, 'title_map_e000', 'Tilemap', '$03:89FD copies $2C0 bytes (ADC #$0400)'],
    [0xE2C0, 'title_map_e2c0', 'Tilemap', '$03:8A18 copies $2C0 bytes (ADC #$0400)'],
    [0xE580, 'title_map_e580', 'Tilemap', '$03:8642 copies $400 bytes (ADC #$0400)'],
    [0xE980, 'title_map_e980', 'Tilemap', '$03:86F1 copies $340 bytes (ADC #$0400)'],
    [0xECC0, 'title_map_ecc0', 'Tilemap', '$03:8618 writes 16-word rows (ORA #$2000)'],
    [0xEEC0, 'title_map_eec0', 'Tilemap', '$03:8712 writes 16-word rows (ORA #$2000)'],
    [0xF0C0, 'title_data_f0c0', 'Byte', 'read at $03:A???: the first byte to $69, then indexed ($03:F0C0,X and $03:F0C1,X)'],
    [0xF8C0, 'title_palette_f8c0', 'Palette', '$03:90DC copies $100 bytes to CGDATA'],
    [0xF9C0, 'title_map_f9c0', 'Tilemap', '$03:98EF writes rows (ORA #$2000)'],
    [0xFC00, 'title_map_fc00', 'Tilemap', '$03:9C6B copies words to VMDATA'],
    [0xFDE0, 'title_data_fde0', 'Byte', '$03:9955 reads $1C0 bytes and writes the low and high nibbles to VMDATA'],
    [0xFFA0, 'title_zero_ffa0', 'Byte', 'zero fill to the end of the bank'],
];
const split = [], files = [];
P.forEach(([a, name, kind], i) => {
    if (i > 0) split.push({ op: 'split-part', part: P[i - 1][1] === 'title_palette_bc77' && i === 1 ? 'binary_01BC77' : P[i - 1][1], at: F(a), name });
    if (kind === 'Byte') files.push({ op: 'type', part: name, type: 'Byte' });
    else if (kind) files.push({ op: 'to-file', part: name, type: kind, group: 'title', scene: 'title_screen' });
});
// (binary_01BC77 was renamed title_palette_bc77 in jp/files.json after it became a file: the names tool renames labels, not files)
files.unshift({ op: 'to-file', part: 'binary_01BC77', type: 'Palette', group: 'title', scene: 'title_screen' });
files.splice(files.findIndex(o => o.part === 'title_palette_bc77'), 1);
writeFileSync('plans/mapping/specs/p10-title-split.json', JSON.stringify(split, null, 2) + '\n');
writeFileSync('plans/mapping/specs/p10-title-files.json', JSON.stringify(files, null, 2) + '\n');
writeFileSync('plans/mapping/specs/p10-title-notes.json', JSON.stringify(Object.fromEntries(P.map(([a, n, k, why], i) => [i === 0 ? 'binary_01BC77' : n, `$03:${a.toString(16).toUpperCase()}: ${why}.`])), null, 2) + '\n');
console.log(`${split.length} cuts, ${files.length} files and types`);
