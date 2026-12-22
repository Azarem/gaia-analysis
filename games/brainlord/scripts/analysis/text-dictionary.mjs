// Lists the text dictionary: long pointers at $C6:045C indexed by text byte - $88 (TextDictionary), entries end with $F7.
// Pointers into $7E are texts built at run time (names, numbers). Compares with us/stringTypes.json. Read-only.
// usage: node --env-file=.env.local scripts/analysis/text-dictionary.mjs
import { readFileSync } from 'fs';

const rom = readFileSync(process.env.ROM_PATH);
const st = JSON.parse(readFileSync('us/stringTypes.json', 'utf8')).Text;
const map = st.layers[0].map;
const macros = Object.values(st.dictionaries ?? {})[0];
const hex = (n, w = 2) => n.toString(16).toUpperCase().padStart(w, '0');
for (let c = 0x88; c <= 0xF1; c++) {
  const a = 0x06045C + 3 * (c - 0x88);
  const p = rom[a] | (rom[a + 1] << 8) | (rom[a + 2] << 16);
  let out = 'run time';
  if ((p >> 16) >= 0xC0) {
    const f = p & 0x3FFFFF; let e = f; while (rom[e] !== 0xF7) e++;
    const bytes = [...rom.subarray(f, e)];
    out = JSON.stringify(bytes.map(b => map[b] ?? `[${hex(b)}]`).join('')) + ' ' + bytes.map(b => hex(b)).join(' ');
  }
  const listed = macros && c >= macros.base ? macros.entries[c - macros.base] : undefined;
  console.log(hex(c), hex(p, 6), out, listed === undefined ? '' : `| listed ${JSON.stringify(listed)}`);
}
