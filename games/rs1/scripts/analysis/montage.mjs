// Tiles PNG screenshots (8-bit RGB/RGBA, non-interlaced) into one PNG. usage: node montage.mjs out.png cols in1.png in2.png ...
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync, deflateSync, crc32 } from 'node:zlib';
const [out, colsArg, ...ins] = process.argv.slice(2);
const decode = f => {
    const b = readFileSync(f); let p = 8, w, h, ct, idat = [];
    while (p < b.length) { const len = b.readUInt32BE(p), type = b.toString('ascii', p + 4, p + 8), d = b.subarray(p + 8, p + 8 + len);
        if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; } if (type === 'IDAT') idat.push(d); p += 12 + len; }
    const bpp = ct === 6 ? 4 : 3, raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(w * h * 3);
    let prev = Buffer.alloc(stride);
    for (let y = 0; y < h; y++) {
        const ft = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
        for (let x = 0; x < stride; x++) { const a = x >= bpp ? line[x - bpp] : 0, up = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
            const pa = Math.abs(up - c), pb = Math.abs(a - c), pc = Math.abs(a + up - 2 * c);
            line[x] = (line[x] + [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][ft]) & 255; }
        for (let x = 0; x < w; x++) line.copy(px, (y * w + x) * 3, x * bpp, x * bpp + 3);
        prev = line;
    }
    return { w, h, px };
};
const imgs = ins.map(decode), cols = +colsArg, W = imgs[0].w, H = imgs[0].h, rows = Math.ceil(imgs.length / cols), G = 4;
const OW = cols * (W + G), OH = rows * (H + G), buf = Buffer.alloc(OH * (OW * 3 + 1), 255);
imgs.forEach((im, i) => { const ox = (i % cols) * (W + G), oy = Math.floor(i / cols) * (H + G);
    for (let y = 0; y < im.h; y++) { const r = (oy + y) * (OW * 3 + 1); buf[r] = 0; im.px.copy(buf, r + 1 + ox * 3, y * im.w * 3, (y + 1) * im.w * 3); } });
for (let y = 0; y < OH; y++) buf[y * (OW * 3 + 1)] = 0;
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td) >>> 0); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(OW, 0); ihdr.writeUInt32BE(OH, 4); ihdr[8] = 8; ihdr[9] = 2;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(buf)), chunk('IEND', Buffer.alloc(0))]));
