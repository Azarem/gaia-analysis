// Decodes the item tables behind the directory at $C6:0000: per category a list of long pointers to records that start with
// name pointer, description pointer, price. Names and descriptions use the Text map of us/stringTypes.json. Read-only.
// usage: node --env-file=.env.local scripts/analysis/item-tables.mjs
import { readFileSync } from 'fs';

const rom = readFileSync(process.env.ROM_PATH);
const st = JSON.parse(readFileSync('us/stringTypes.json', 'utf8')).Text;
const map = st.layers[0].map;
const macros = st.dictionaries.macros;
const hex = (n, w = 6) => n.toString(16).toUpperCase().padStart(w, '0');
const long = (a) => (rom[a] | (rom[a + 1] << 8) | (rom[a + 2] << 16)) & 0x3FFFFF;
const word = (a) => rom[a] | (rom[a + 1] << 8);
function text(a, max) {
  let s = '';
  for (let i = 0; i < max; i++) {
    const c = rom[a + i];
    if (c === 0xF7) return s;
    const m = c - macros.base;
    if (m >= 0 && m < macros.entries.length) s += macros.entries[m];
    else s += map[c] ?? `[${hex(c, 2)}]`;
  }
  return s + '...';
}
const tables = [[0x060177, 41], [0x0601F2, 10], [0x060210, 64], [0x0602D0, 40], [0x060348, 31], [0x0603A5, 10], [0x0603C3, 10], [0x0603E1, 10], [0x0603FF, 31]];
for (const [t, n] of tables) {
  console.log(`== $${hex(t)} (${n})`);
  for (let i = 0; i < n; i++) {
    const p = long(t + 3 * i);
    const name = text(long(p), 24);
    const about = text(long(p + 3), 80);
    console.log(`${hex(i, 2)} ${hex(p)} | ${name} | ${about} | ${word(p + 6)} | ${rom.subarray(p + 8, p + 13).toString('hex')}`);
  }
}
