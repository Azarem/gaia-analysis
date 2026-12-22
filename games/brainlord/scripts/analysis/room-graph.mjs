// Groups the 64 room headers (maps): which named places (return_points_065B7B) land in each, which maps its exits lead to
// (trigger and event records that carry a map entry), its music, graphics and enemy types. Read-only.
// usage: node --env-file=.env.local scripts/analysis/room-graph.mjs [--json]
import { readFileSync } from 'fs';
import { decode } from './text-codec.mjs';
const rom = readFileSync(process.env.ROM_PATH);
const word = (a) => rom[a] | (rom[a + 1] << 8);
const long = (a) => (word(a) | (rom[a + 2] << 16)) & 0x3FFFFF;
const hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
const entries = JSON.parse(readFileSync('plans/mapping/mesen2-results/map-entries.json', 'utf8')).entries;
const at = (s) => parseInt(s, 16) & 0x3FFFFF;
const byAddr = new Map(entries.map((e) => [at(e.at), e]));
const EXIT_T = new Set([3, 4, 5, 0x0B, 0x19, 0x21, 0x23, 0x25, 0x2D, 0x33]), EXIT_E = new Set([5, 0x0B, 0x19, 0x23, 0x33]);
const list = (a, types) => { const out = []; for (; word(a) !== 0xFFFF; a += 7) if (types.has(rom[a + 2])) out.push(long(a + 4)); return out; };
const rooms = new Map();
for (const e of entries) {
  const r = rooms.get(at(e.room)) ?? { entries: 0, places: new Set(), exits: new Map(), music: new Map(), objects: new Map(), gfx: new Set() };
  rooms.set(at(e.room), r);
  r.entries++;
  if (e.music !== 'FFFF') r.music.set(e.music, (r.music.get(e.music) ?? 0) + 1);
  for (const t of [...list(at(e.pB6), EXIT_T), ...list(at(e.pB9), EXIT_E)]) {
    const d = byAddr.get(t);
    if (!d) { r.exits.set('?' + hex(t), 1); continue; }
    r.exits.set(at(d.room), (r.exits.get(at(d.room)) ?? 0) + 1);
  }
  for (let a = at(e.p018E); word(a) !== 0xFFFF; a += 6) r.objects.set(rom[a + 2], (r.objects.get(rom[a + 2]) ?? 0) + 1);
  for (let i = 0; i < 4; i++) r.gfx.add(hex(long(at(e.room) + 18 + 3 * i)).slice(0, 4));
}
for (let i = 0; i < 39; i++) {
  const e = byAddr.get(long(0x065B7B + 6 * i));
  const n = decode(rom, long(0x065B7E + 6 * i)); const name = (n.text ?? n).toString().replace('[END]', '');
  rooms.get(at(e.room)).places.add(`${name}(${e.x >> 4},${e.y >> 4})`);
}
let n = 0; const id = new Map([...rooms.keys()].sort((a, b) => a - b).map((k) => [k, n++]));
for (const [k, i] of id) {
  const r = rooms.get(k), m = (x) => [...x].sort((a, b) => b[1] - a[1]);
  console.log(`${i} ${hex(k)} n=${r.entries} [${[...r.places].join(' ')}] map=${hex(long(k))} -> ${m(r.exits).filter(([d]) => d !== k).map(([d, c]) => `${id.get(d) ?? d}x${c}`).join(' ')} | music ${m(r.music).map(([a, c]) => a + 'x' + c).join(' ')} | gfx ${[...r.gfx].join(',')} | obj ${m(r.objects).slice(0, 7).map(([t, c]) => t.toString(16) + 'x' + c).join(' ')}`);
}
