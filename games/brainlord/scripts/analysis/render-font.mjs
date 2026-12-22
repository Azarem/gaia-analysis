// Draws the text font as a PNG, 16 characters per row with room between them, for comparing with a character map.
// Characters are laid out as in text-glyphs.mjs; the graphics of [GFX:n] start at $C7:6200.
// usage: node --env-file=.env.local scripts/analysis/render-font.mjs <out.png> <us|jp> <base hex> <first hex> <last hex>
import { readFileSync, writeFileSync } from 'fs';
import { deflateSync, crc32 } from 'zlib';
const [out, region, base, first, last] = process.argv.slice(2);
const rom = readFileSync(region === 'jp' ? process.env.ROM_PATH_JP : process.env.ROM_PATH);
const b = parseInt(base, 16), f = parseInt(first, 16), l = parseInt(last, 16), S = 3, C = 20;
const w = 16 * C * S, h = Math.ceil((l - f + 1) / 16) * C * S, px = Buffer.alloc(w * h, 255);
for (let c = f; c <= l; c++) for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
  const a = b + ((c << 5) & 0xE0) + ((c << 6) & 0xFE00) + (y >= 8 ? 0x100 : 0) + 2 * (y & 7) + (x >= 8 ? 16 : 0), bit = 7 - (x & 7);
  const v = ((rom[a] >> bit) & 1) | (((rom[a + 1] >> bit) & 1) << 1), i = c - f;
  for (let q = 0; q < S * S; q++) px[(((i >> 4) * C + 2 + y) * S + Math.floor(q / S)) * w + ((i & 15) * C + 2 + x) * S + q % S] = [225, 150, 90, 0][v];
}
const raw = Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.concat([Buffer.from([0]), px.subarray(y * w, (y + 1) * w)])));
const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4, 'latin1'); d.copy(o, 8); o.writeUInt32BE(crc32(o.subarray(4, 8 + d.length)), 8 + d.length); return o; };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
