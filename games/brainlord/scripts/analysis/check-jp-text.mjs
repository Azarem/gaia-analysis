// Checks jp/stringTypes.json on the Japanese ROM: reads its text bank from start to end, encodes every text again and
// compares, and checks that every address in a text and in the dialogue table is the start of a text. Read-only.
// usage: REGION=jp node --env-file=.env.local scripts/analysis/check-jp-text.mjs [--list]
import { readFileSync } from 'fs';
import { decode, encode } from './text-codec.mjs';
const rom = readFileSync(process.env.ROM_PATH_JP), hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
const [first, last] = [0x1706A0, 0x17F40E];
const starts = new Set(), refs = [], codes = {}; let same = 0, raw = 0, bad = 0, highest = 0;
for (let p = first; p < last;) {
  const { text, end } = decode(rom, p, last), want = [...rom.subarray(p, end)].join();
  starts.add(p); if (process.argv.includes('--list')) console.log(hex(p), text);
  for (const m of text.matchAll(/[:,]([0-9A-F]{6})\]/g)) refs.push([p, parseInt(m[1], 16) & 0x3FFFFF]);
  for (const m of text.matchAll(/\[([0-9A-F]{1,2})\]/g)) codes[m[1]] = (codes[m[1]] ?? 0) + 1;
  if (encode(text).join() === want) same++; else if (encode(text, true).join() === want) raw++; else { bad++; if (bad < 9) console.log('differs', hex(p), text.slice(0, 120)); }
  p = end;
}
for (let i = 0; i < 210; i++) { const a = 0x050010 + 3 * i, v = rom[a] | (rom[a + 1] << 8) | (rom[a + 2] << 16); refs.push([a, v & 0x3FFFFF]); }
const lost = refs.filter(([, a]) => !starts.has(a));
console.log(`texts: ${starts.size}, encode back: ${same}, only raw: ${raw}, wrong: ${bad}; addresses: ${refs.length}, not a text start: ${lost.length}`, lost.slice(0, 12).map((r) => r.map(hex).join('>')).join(' '));
console.log('bytes without a character:', codes);
