// Renders ROM ranges as 2bpp SNES tiles in grey, 32 tiles per row, stacked in one PNG. Read-only, for looking at the data.
// usage: node --env-file=.env.local scripts/analysis/render-2bpp.mjs <out.png> <start-end hex>...
import { readFileSync, writeFileSync } from 'fs';
import { deflateSync, crc32 } from 'zlib';

const rom = readFileSync(process.env.ROM_PATH), [out, ...ranges] = process.argv.slice(2);
const S = 2, PER = 32, W = PER * 8 * S, rows = [];
for (const range of ranges) {
  const [s, e] = range.split('-').map((x) => parseInt(x, 16));
  for (let row = s; row < e; row += PER * 16) for (let y = 0; y < 8; y++) {
    const line = Buffer.alloc(W, 60);
    for (let t = 0; t < PER; t++) {
      const a = row + t * 16 + 2 * y; if (a + 1 >= e) continue;
      for (let x = 0; x < 8; x++) {
        const v = ((rom[a] >> (7 - x)) & 1) | (((rom[a + 1] >> (7 - x)) & 1) << 1);
        line.fill(v * 85, (t * 8 + x) * S, (t * 8 + x + 1) * S);
      }
    }
    for (let k = 0; k < S; k++) rows.push(line);
  }
  for (let k = 0; k < 4; k++) rows.push(Buffer.alloc(W, 200));
}
const raw = Buffer.concat(rows.flatMap((r) => [Buffer.from([0]), r]));
const chunk = (t, d) => {
  const o = Buffer.alloc(12 + d.length);
  o.writeUInt32BE(d.length, 0); o.write(t, 4, 'latin1'); d.copy(o, 8);
  o.writeUInt32BE(crc32(o.subarray(4, 8 + d.length)), 8 + d.length);
  return o;
};
const head = Buffer.alloc(13); head.writeUInt32BE(W, 0); head.writeUInt32BE(rows.length, 4); head[8] = 8;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
console.log(out, W, rows.length);
