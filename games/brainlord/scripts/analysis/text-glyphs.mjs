// Prints glyphs of the text font as characters. Text byte c is drawn from $C7:4000 + ((c << 5) & $E0) + ((c << 6) & $FE00)
// (TextDrawChar): 32 bytes = two 2bpp tiles side by side, the lower half $100 bytes further on. Read-only.
// usage: node --env-file=.env.local scripts/analysis/text-glyphs.mjs [first] [last]   (hex)
import { readFileSync } from 'fs';

const rom = readFileSync(process.env.ROM_PATH);
const first = parseInt(process.argv[2] ?? '0', 16), last = parseInt(process.argv[3] ?? '7F', 16);
for (let row = first; row <= last; row += 8) {
  const cs = []; for (let c = row; c <= Math.min(last, row + 7); c++) cs.push(c);
  console.log(cs.map(c => c.toString(16).toUpperCase().padStart(2, '0').padEnd(17)).join(''));
  for (let y = 0; y < 16; y++) {
    console.log(cs.map(c => {
      let a = 0x074000 + ((c << 5) & 0xE0) + ((c << 6) & 0xFE00) + (y >= 8 ? 0x100 : 0) + 2 * (y & 7), s = '';
      for (let t = 0; t < 2; t++, a += 16) for (let b = 7; b >= 0; b--) s += ' .o#'[((rom[a] >> b) & 1) | (((rom[a + 1] >> b) & 1) << 1)];
      return s.padEnd(17);
    }).join('').trimEnd());
  }
}
