// Render a ROM range as an 8x8 tile sheet PNG (grayscale), to look for graphics such as fonts.
// usage: node --env-file=.env.local scripts/analysis/tile-sheet.mjs <fileOffset> <length> <bpp 1|2|4> <out.png> [cols=16] [scale=2] [group=1|2]
// bpp 2/4 are SNES planar (2bpp: plane pairs per row; 4bpp: two 2bpp halves). group 2 draws each four consecutive tiles
// as one 16x16 glyph (top-left, top-right, bottom-left, bottom-right).
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
const [off, len, bpp = '2', out = 'sheet.png', colsArg = '16', scaleArg = '2', groupArg = '1'] = process.argv.slice(2);
const rom = readFileSync(process.env.ROM_PATH);
const start = parseInt(off), n = parseInt(len), b = +bpp, cols = +colsArg, scale = +scaleArg, group = +groupArg;
const tileBytes = 8 * b, tiles = Math.floor(n / tileBytes);
const pix = (t, x, y) => {
    const base = start + t * tileBytes;
    if (b === 1) return (rom[base + y] >> (7 - x)) & 1;
    let v = 0;
    for (let p = 0; p < b; p++) {
        const byte = rom[base + (p >> 1) * 16 + y * 2 + (p & 1)];
        v |= ((byte >> (7 - x)) & 1) << p;
    }
    return v;
};
const max = (1 << b) - 1;
const cell = 8 * group, perCell = group * group;
const cells = Math.ceil(tiles / perCell), rows = Math.ceil(cells / cols);
const W = cols * (cell + 1) * scale, H = rows * (cell + 1) * scale;
const img = Buffer.alloc((W + 1) * H, 40);
for (let c = 0; c < cells; c++) {
    const cx = (c % cols) * (cell + 1), cy = Math.floor(c / cols) * (cell + 1);
    for (let k = 0; k < perCell; k++) {
        const t = c * perCell + k; if (t >= tiles) break;
        const ox = (k % group) * 8, oy = Math.floor(k / group) * 8;
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
            const g = Math.round(255 * pix(t, x, y) / max);
            for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) {
                const X = (cx + ox + x) * scale + sx, Y = (cy + oy + y) * scale + sy;
                img[Y * (W + 1) + 1 + X] = g;
            }
        }
    }
}
for (let y = 0; y < H; y++) img[y * (W + 1)] = 0;
const crc = (buf) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let r = 0xFFFFFFFF; for (const x of buf) r = t[(r ^ x) & 0xFF] ^ (r >>> 8); return (r ^ 0xFFFFFFFF) >>> 0; };
const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 0;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(img)), chunk('IEND', Buffer.alloc(0))]));
console.log(`${tiles} tiles -> ${out} (${W}x${H})`);
