// Renders battle sprites from their bank-$1E records (grey levels = colour index): node --env-file=.env.local scripts/analysis/battle-sprite-render.mjs out.png a41 b6 c35 ...
import { readFileSync, writeFileSync } from 'node:fs'; import { deflateSync } from 'node:zlib';
const rom = readFileSync(process.env.ROM_PATH); const [out, ...ids] = process.argv.slice(2);
const T = { a: [0xB3E8, 11, 1], b: [0xB6A8, 35, 2], c: [0xB968, 11, 1] };
const sprites = ids.map(id => { const [base, size, w] = T[id[0]]; const o = 0xF0000 + base + (+id.slice(1)) * size - 0x8000;
  const src = rom[o + 2] * 0x8000 + rom.readUInt16LE(o) - 0x8000; const cols = w * 8, rows = (size - 3) / w; const px = new Uint8Array(cols * 8 * rows * 8); let t = 0;
  for (let r = 0; r < rows; r++) { const m = w === 1 ? rom[o + 3 + r] : (rom[o + 3 + r * 2] << 8) | rom[o + 4 + r * 2];
    for (let c = 0; c < cols; c++) if (m & (1 << (cols - 1 - c))) { const to = src + 32 * t++;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const b = 7 - x; const v = ((rom[to + y * 2] >> b) & 1) | (((rom[to + y * 2 + 1] >> b) & 1) << 1) | (((rom[to + 16 + y * 2] >> b) & 1) << 2) | (((rom[to + 17 + y * 2] >> b) & 1) << 3);
        px[(r * 8 + y) * cols * 8 + c * 8 + x] = v * 17; } } }
  return { w: cols * 8, h: rows * 8, px }; });
const W = sprites.reduce((n, s) => n + s.w + 4, 0), H = Math.max(...sprites.map(s => s.h)); const img = Buffer.alloc((W + 1) * H);
let x0 = 0; for (const s of sprites) { for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) img[y * (W + 1) + 1 + x0 + x] = s.px[y * s.w + x]; x0 += s.w + 4; }
const crc = b => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } c = ~0; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (ty, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(ty), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const hd = Buffer.alloc(13); hd.writeUInt32BE(W, 0); hd.writeUInt32BE(H, 4); hd[8] = 8; hd[9] = 0;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hd), chunk('IDAT', deflateSync(img)), chunk('IEND', Buffer.alloc(0))]));
