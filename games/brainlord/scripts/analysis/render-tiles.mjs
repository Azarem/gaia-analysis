// Renders ROM ranges as 4bpp SNES tiles in grey, stacked in one PNG; a red line separates ranges.
// Each row holds four 1 KB sprite sheets of 16 x 2 tiles side by side. Read-only, for looking at the data.
// usage: node --env-file=.env.local scripts/analysis/render-tiles.mjs <out.png> <start-end hex>...
import { readFileSync, writeFileSync } from 'fs';
import { deflateSync, crc32 } from 'zlib';
const rom = readFileSync(process.env.ROM_PATH);
const [out, ...ranges] = process.argv.slice(2);
const W = 64 * 8, rows = [];
for (const range of ranges) {
  const [s, e] = range.split('-').map(x => parseInt(x, 16));
  for (let row = s; row < e; row += 0x1000) for (let half = 0; half < 2; half++) for (let y = 0; y < 8; y++) {
    const line = Buffer.alloc(W * 3);
    for (let sheet = 0; sheet < 4; sheet++) for (let t = 0; t < 16; t++) {
      const a = row + sheet * 0x400 + half * 0x200 + t * 32; if (a + 32 > e) continue;
      for (let x = 0; x < 8; x++) {
        const b = 7 - x, v = ((rom[a + 2 * y] >> b) & 1) | (((rom[a + 2 * y + 1] >> b) & 1) << 1) | (((rom[a + 16 + 2 * y] >> b) & 1) << 2) | (((rom[a + 17 + 2 * y] >> b) & 1) << 3);
        line.fill(v * 17, ((sheet * 16 + t) * 8 + x) * 3, ((sheet * 16 + t) * 8 + x) * 3 + 3);
      }
    }
    rows.push(line);
  }
  const red = Buffer.alloc(W * 3); for (let x = 0; x < W; x++) red[x * 3] = 255; rows.push(red, red);
}
const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), r = Buffer.alloc(b.length + 8); r.writeUInt32BE(data.length, 0); b.copy(r, 4); r.writeUInt32BE(crc32(b) >>> 0, b.length + 4); return r; };
const h = Buffer.alloc(13); h.writeUInt32BE(W, 0); h.writeUInt32BE(rows.length, 4); h[8] = 8; h[9] = 2;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', deflateSync(Buffer.concat(rows.map(l => Buffer.concat([Buffer.from([0]), l]))))), chunk('IEND', Buffer.alloc(0))]));
console.log(`${out} ${W}x${rows.length}`);
