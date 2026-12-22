// Walk Brain Lord map entry records (23 bytes, read by RoomLoad from [$03A8]) and the room headers they point at.
// Layout from RoomLoad ($C8:C000). Usage: node --env-file=.env.local scripts/analysis/walk-map-entries.mjs [--json=out.json]
import fs from 'fs';
const rom = fs.readFileSync(process.env.ROM_PATH);
const off = (p) => p & 0x3FFFFF; // HiROM $C0-$FF -> file offset
const w = (o) => rom[o] | (rom[o + 1] << 8);
const l = (o) => w(o) | (rom[o + 2] << 16);
const hex = (v, n = 6) => v.toString(16).toUpperCase().padStart(n, '0');
const entries = [];
for (let k = 0; k < 749; k++) entries.push(0xC606A0 + 23 * k);
for (let k = 0; k < 40; k++) entries.push(0xC657E1 + 23 * k);
entries.push(0xC66535, 0xC6654C, 0xC665A2, 0xC665F8);
const E = ['id', 'x', 'y', 'p03A5', 'room', 'p018E', 'pB6', 'pB9', 'flags', 'music'];
// Room header (55 bytes): 6 longs to $D2..$E3, 4 longs graphics (UploadRoomGraphics -> VRAM $0000/$1000/$2000/$3000), $B3, PalettesSetBg arg, init code, TileAnimStart arg, code, slot $0E80 handler, optional, flags byte, $0191.
const R = ['pD2', 'pD5', 'pD8', 'pDB', 'pDE', 'pE1', 'gfx0000', 'gfx1000', 'gfx2000', 'gfx3000', 'pB3', 'p01BF37', 'init', 'p08DC48', 'code2', 'obj0E80', 'opt48', 'flags', 'p0191'];
const out = { entries: [], rooms: {} };
for (const e of entries) {
  const o = off(e);
  const r = { at: hex(e), id: rom[o], x: w(o + 1), y: w(o + 3), p03A5: hex(l(o + 5)), room: hex(l(o + 8)), p018E: hex(l(o + 11)), pB6: hex(l(o + 14)), pB9: hex(l(o + 17)), flags: rom[o + 20], music: hex(w(o + 21), 4) };
  out.entries.push(r);
  if (!out.rooms[r.room]) {
    const h = off(l(o + 8)); const rr = {};
    for (let i = 0; i < 17; i++) rr[R[i]] = hex(l(h + 3 * i));
    rr.flags = rom[h + 51]; rr.p0191 = hex(l(h + 52));
    rr.entries = 0;
    out.rooms[r.room] = rr;
  }
  out.rooms[r.room].entries++;
}
const rooms = Object.entries(out.rooms);
console.log('entries', out.entries.length, 'distinct room headers', rooms.length);
// distinct values per field and banks
const stat = (rows, keys) => { for (const k of keys) { const vals = new Set(rows.map(x => x[k])); const banks = {}; for (const v of vals) { const b = String(v).slice(0, 2); banks[b] = (banks[b] || 0) + 1 } console.log(' ', k.padEnd(8), 'distinct', String(vals.size).padStart(4), 'banks', JSON.stringify(banks)); } };
console.log('entry fields'); stat(out.entries, E.slice(3));
console.log('room header fields'); stat(rooms.map(([, v]) => v), R);
const arg = process.argv.find(a => a.startsWith('--json='));
if (arg) fs.writeFileSync(arg.slice(7), JSON.stringify(out, null, 1));
