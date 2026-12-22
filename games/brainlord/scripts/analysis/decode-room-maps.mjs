// Decode Brain Lord room layer maps (RLE, MapRead): word w -> metatile id w & $1FF, repeated 1 + (w >> 9) times; 64 x 64 cells per layer.
// Reads plans/mapping/mesen2-results/map-entries.json (walk-map-entries.mjs). Usage: node --env-file=.env.local scripts/analysis/decode-room-maps.mjs
import fs from 'fs';
const rom = fs.readFileSync(process.env.ROM_PATH);
const d = JSON.parse(fs.readFileSync('plans/mapping/mesen2-results/map-entries.json', 'utf8'));
const maps = new Map();
for (const r of Object.values(d.rooms)) for (const k of ['pD2', 'pDB']) maps.set(r[k], k);
const rows = [];
for (const [p, layer] of [...maps].sort()) {
  let o = parseInt(p, 16) & 0x3FFFFF, cells = 0, maxId = 0; const start = o;
  while (cells < 4096) { const w = rom[o] | (rom[o + 1] << 8); o += 2; const n = 1 + (w >> 9); maxId = Math.max(maxId, w & 0x1FF); cells += n; }
  rows.push({ p, layer, bytes: o - start, end: (0xC00000 | o).toString(16).toUpperCase(), over: cells - 4096, maxId });
}
let prevEnd = null;
for (const r of rows) { console.log(r.p, r.layer, 'bytes', r.bytes, 'end', r.end, r.over ? 'OVERRUN ' + r.over : '', 'maxId', r.maxId); }
// gaps between consecutive maps
const s = rows.map(r => [parseInt(r.p, 16), parseInt(r.end, 16)]).sort((a, b) => a[0] - b[0]);
let contiguous = 0; for (let i = 1; i < s.length; i++) if (s[i][0] === s[i - 1][1]) contiguous++;
console.log('maps', rows.length, 'directly following the previous map', contiguous);
