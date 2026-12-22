// Puts crops of several PNG screenshots on one sheet (reading order), scaled 2x. No dependencies.
// usage: node scripts/analysis/contact-sheet.mjs <out.png> <x,y,w,h> <columns> <in.png> ...
import { readFileSync, writeFileSync } from 'fs';
import { inflateSync, deflateSync, crc32 } from 'zlib';
const [out, crop, cols, ...inp] = process.argv.slice(2); const [cx, cy, cw, ch] = crop.split(',').map(Number);
const S = 2, G = 4, C = +cols;
function read(p) {
  const b = readFileSync(p); let o = 8, W, H, bd, ct, idat = [], pal;
  while (o < b.length) { const n = b.readUInt32BE(o), t = b.toString('latin1', o + 4, o + 8), d = b.subarray(o + 8, o + 8 + n); if (t === 'IHDR') { W = d.readUInt32BE(0); H = d.readUInt32BE(4); bd = d[8]; ct = d[9]; } if (t === 'PLTE') pal = d; if (t === 'IDAT') idat.push(d); o += 12 + n; }
  const bpp = { 2: 3, 6: 4, 3: 1, 0: 1 }[ct]; if (bd !== 8) throw new Error('bit depth ' + bd);
  const r = inflateSync(Buffer.concat(idat)), st = W * bpp, px = Buffer.alloc(st * H);
  for (let y = 0; y < H; y++) { const f = r[y * (st + 1)]; for (let x = 0; x < st; x++) { const v = r[y * (st + 1) + 1 + x], a = x >= bpp ? px[y * st + x - bpp] : 0, u = y ? px[(y - 1) * st + x] : 0, c = y && x >= bpp ? px[(y - 1) * st + x - bpp] : 0; const pa = Math.abs(u - c), pb = Math.abs(a - c), pc = Math.abs(a + u - 2 * c); px[y * st + x] = v + [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f]; } }
  return { W, H, at: (x, y) => { const i = y * st + x * bpp; return ct === 3 ? [...pal.subarray(px[i] * 3, px[i] * 3 + 3)] : ct === 0 ? [px[i], px[i], px[i]] : [px[i], px[i + 1], px[i + 2]]; } };
}
const W = C * (cw * S + G), H = Math.ceil(inp.length / C) * (ch * S + G), raw = Buffer.alloc((W * 3 + 1) * H, 0);
inp.forEach((p, k) => { let im; try { im = read(p); } catch { return; } const ox = (k % C) * (cw * S + G), oy = Math.floor(k / C) * (ch * S + G); for (let y = 0; y < ch * S; y++) for (let x = 0; x < cw * S; x++) { const c = im.at(cx + (x >> 1), cy + (y >> 1)), i = (oy + y) * (W * 3 + 1) + 1 + (ox + x) * 3; raw[i] = c[0]; raw[i + 1] = c[1]; raw[i + 2] = c[2]; } });
const ck = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
const h = Buffer.alloc(13); h.writeUInt32BE(W, 0); h.writeUInt32BE(H, 4); h[8] = 8; h[9] = 2;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ck('IHDR', h), ck('IDAT', deflateSync(raw)), ck('IEND', Buffer.alloc(0))]));
