// Battle sprite records in bank $1E (read at battle start by $02:D3AD through code_01574A):
//   A: $1E:B3E8 + i*11, 64 records: 3-byte pointer + 8 row masks (one byte per row of 8x8 tiles)
//   B: $1E:B6A8 + i*35, 20 records: 3-byte pointer + 16 rows of 2-byte masks
//   C: $1E:B968 + i*11, 85 records: as A, mostly bank $12
// Each set mask bit is one 4bpp tile (32 bytes), stored in sequence at the pointer ($02:C925 copies them in order).
// Records with an unused slot point at $11:C840 with no tiles.
// usage: node --env-file=.env.local scripts/analysis/monster-sprites.mjs [--json]
import { readFileSync } from 'node:fs';
const rom = readFileSync(process.env.ROM_PATH);
const file = (bank, addr) => bank * 0x8000 + (addr - 0x8000);
const bits = v => { let n = 0; while (v) { n += v & 1; v >>= 1; } return n; };
export const TABLES = [['a', 0xB3E8, 11, 64], ['b', 0xB6A8, 35, 20], ['c', 0xB968, 11, 85]];
const recs = [];
for (const [t, base, size, count] of TABLES) for (let i = 0; i < count; i++) {
    const o = file(0x1E, base + i * size), addr = rom.readUInt16LE(o), bank = rom[o + 2];
    let tiles = 0; for (let k = 3; k < size; k++) tiles += bits(rom[o + k]);
    recs.push({ t, i, rec: base + i * size, bank, addr, start: file(bank, addr), tiles });
}
// spans: one per distinct start, as long as the largest record that starts there
const spans = new Map();
for (const r of recs.filter(r => r.tiles)) { const s = spans.get(r.start) ?? { start: r.start, bytes: 0, users: [] }; s.bytes = Math.max(s.bytes, r.tiles * 32); s.users.push(r.t + r.i); spans.set(r.start, s); }
const list = [...spans.values()].sort((a, b) => a.start - b.start);
if (process.argv.includes('--json')) { console.log(JSON.stringify({ recs, spans: list }, null, 1)); process.exit(0); }
let end = null;
for (const s of list) {
    if (end !== null && s.start !== end) console.log(`  ${s.start > end ? 'gap' : 'OVERLAP'} ${end.toString(16)}-${s.start.toString(16)} (${s.start - end})`);
    end = Math.max(end ?? 0, s.start + s.bytes);
}
console.log(`${recs.length} records, ${list.length} spans, ${list[0].start.toString(16)}-${end.toString(16)}, ${list.reduce((n, s) => n + s.bytes, 0)} bytes`);
console.log('empty records:', recs.filter(r => !r.tiles).map(r => r.t + r.i).join(' '));
