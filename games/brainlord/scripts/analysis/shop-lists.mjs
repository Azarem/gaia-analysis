// Prints the 25 shop lists at $C1:83C2 (16 entries of item word + flag word each; opened by the text codes [ShopWeapons1]-[ShopJades5], see docs/code/shops-and-arena.md).
// The item word is category (high byte) and id, see docs/code/items.md. Read-only.
// usage: node --env-file=.env.local scripts/analysis/shop-lists.mjs [lists] [first list, hex]
import { readFileSync } from 'fs';
import { decode } from './text-codec.mjs';

const first = parseInt(process.argv[3] ?? "0183C2", 16);
const rom = readFileSync(process.env.ROM_PATH);
const word = (a) => rom[a] | (rom[a + 1] << 8);
const long = (a) => (rom[a] | (rom[a + 1] << 8) | (rom[a + 2] << 16)) & 0x3FFFFF;
const kinds = ['item', 'weapon', 'helmet', 'armor', 'shield', 'accessory', 'jade', 'key', 'magic'];
for (let s = 0; s < +(process.argv[2] ?? 25); s++) {
  const at = first + 0x40 * s;
  console.log(`== $${at.toString(16).toUpperCase()}`);
  for (let i = 0; i < 16; i++) {
    const w = word(at + 4 * i), flag = word(at + 4 * i + 2), kind = w >> 8, id = w & 0x7F;
    if (!w && !flag) continue;
    if (kind >= kinds.length) { console.log(`  ${w.toString(16)} ${flag.toString(16)} ?`); continue; }
    const rec = long(long(0x060000 + 3 * (3 + kind)) + 3 * id);
    console.log(`  ${w.toString(16).padStart(4, '0')} ${kinds[kind].padEnd(9)} ${decode(rom, long(rec)).text.replace('[END]', '').padEnd(18)} ${String(word(rec + 6)).padStart(5)} flag ${flag.toString(16)}`);
  }
}
