// Proposal for us/files.json from the room headers (docs/code/room-loading.md): room tile graphics and room layer maps.
// Reads plans/mapping/mesen2-results/map-entries.json (walk-map-entries.mjs). Writes the files.json proposal on stdout.
// - Graphics: each room header gives 4 windows of $2000 bytes DMA'd raw to VRAM. Windows overlap, so one file per
//   union of windows in a bank. DMA does not cross a bank (the source address wraps inside the bank), so a window
//   near a bank end continues at the start of the same bank.
// - Maps: RLE layer maps (MapRead), each ends where its 4,096 cells are decoded.
// usage: node --env-file=.env.local scripts/analysis/propose-room-files.mjs > us/files.json
import fs from 'fs';
import { readPackage, toFile } from './sound-package.mjs';
import { fileRanges } from './file-ranges.mjs';
const rom = fs.readFileSync(process.env.ROM_PATH);
const d = JSON.parse(fs.readFileSync('plans/mapping/mesen2-results/map-entries.json', 'utf8'));
const rooms = Object.values(d.rooms);
const hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
const files = {};
// graphics
const iv = [];
for (const r of rooms) for (const k of ['gfx0000', 'gfx1000', 'gfx2000', 'gfx3000']) {
  const p = parseInt(r[k], 16) & 0x3FFFFF, bankEnd = (p | 0xFFFF) + 1;
  if (p + 0x2000 <= bankEnd) iv.push([p, p + 0x2000]);
  else { iv.push([p, bankEnd]); iv.push([bankEnd - 0x10000, bankEnd - 0x10000 + (p + 0x2000 - bankEnd)]); }
}
iv.sort((a, b) => a[0] - b[0]);
const u = [];
for (const [a, b] of iv) { const l = u[u.length - 1]; if (l && a <= l[1] && (a >> 16) === (l[0] >> 16)) l[1] = Math.max(l[1], b); else u.push([a, b]); }
// a file that spans a 32 KB page boundary is marked crossPage (gaia-core keeps it in place under config.pinnedLayout)
const crosses = (a, b) => (a >> 15) !== ((b - 1) >> 15);
for (const [a, b] of u) files[`roomgfx_${hex(a)}`] = { start: a, end: b, type: 'BitmapRaw', ...(crosses(a, b) ? { crossPage: true } : {}) };
// maps
const maps = new Set(); for (const r of rooms) { maps.add(r.pD2); maps.add(r.pDB); }
for (const p of [...maps].sort()) {
  let o = parseInt(p, 16) & 0x3FFFFF; const s = o; let cells = 0;
  while (cells < 4096) { const w = rom[o] | (rom[o + 1] << 8); o += 2; cells += 1 + (w >> 9); }
  if (cells !== 4096) throw new Error('map overrun ' + p);
  files[`roommap_${hex(s)}`] = { start: s, end: o, type: 'RoomMap', ...(crosses(s, o) ? { crossPage: true } : {}) };
}
// Tile sets (docs/code/room-loading.md): metatiles (4 cell-type words per metatile, header +3/+12) run up to the
// cell-tile table (header +6/+15: one BG tilemap word per cell type); the cell types used by the metatiles size the
// cell-tile table and the cell-property table that follows it (header +30, one byte per cell type).
const word = (o) => rom[o] | (rom[o + 1] << 8);
const setDone = new Set();
for (const r of rooms) for (const [mt, ct] of [[r.pD5, r.pD8], [r.pDE, r.pE1]]) {
  if (setDone.has(mt)) continue;
  const a = parseInt(mt, 16) & 0x3FFFFF, b = parseInt(ct, 16) & 0x3FFFFF;
  if (b <= a) continue; // a layer that borrows another set's cell tiles
  setDone.add(mt);
  let types = 0; for (let o = a; o < b; o += 2) types = Math.max(types, word(o) + 1);
  const c = b + 2 * types, e = c + types;
  const add = (n, x, y, t) => { files[`${n}_${hex(x)}`] = { start: x, end: y, type: t, ...(crosses(x, y) ? { crossPage: true } : {}) }; };
  add('metatiles', a, b, 'Metatiles');
  add('celltiles', b, c, 'CellTiles');
  add('cellprops', c, e, 'CellProps');
}
// Palettes: 32-byte records, id (one byte, AND #$00FF in PaletteCopy) x 32 from $C1:0000 (background, PaletteUpdateBg)
// and from $C1:2400 (sprites, PaletteUpdateSprite); 256 ids each.
files.palettes_bg_010000 = { start: 0x010000, end: 0x012000, type: 'Palette' };
files.palettes_sprite_012400 = { start: 0x012400, end: 0x014400, type: 'Palette' };
// Sprite graphics (docs/code/object-types.md, Graphics): 4bpp sheets of $400 bytes. Starts are the pointers the code
// loads (scripts/analysis/sprite-graphics-refs.mjs); each file runs to the next start or to the end of its graphics region.
// A start inside a room graphics window stays part of that file.
const regions = [[0x040000, 0x043C00, 0x048000, 0x040400, 0x040800, 0x041000, 0x046C00], [0x083E00, 0x088000, 0x084200, 0x084E00, 0x085200, 0x085A00],
  [0x092400, 0x0A0000, 0x09E400, 0x09E800, 0x09EC00, 0x09F400, 0x09FC00], [0x0AD400, 0x0B0000, 0x0AD800, 0x0ADC00], [0x0BDC00, 0x0C0000],
  [0x0CDC00, 0x0D0000, 0x0CF800], [0x0DB000, 0x0DF000], [0x0E0000, 0x0E3000], [0x0EE400, 0x0F0000, 0x0EEC00], [0x0F8000, 0x100000, 0x0FA800, 0x0FB400, 0x0FD800, 0x0FE000],
  [0x116000, 0x120000, 0x11A000, 0x11E800, 0x11FC00], [0x1268AD, 0x12BCAD, 0x126CAD, 0x127CAD, 0x1294AD, 0x129CAD, 0x12A0AD, 0x12A4AD],
  [0x130000, 0x140000, 0x130400, 0x130800, 0x135C00, 0x13BC00, 0x13D400, 0x13F800]];
for (const r of regions) {
  const cuts = [...r].sort((a, b) => a - b);
  for (let i = 0; i + 1 < cuts.length; i++) files[`spritegfx_${hex(cuts[i])}`] = { start: cuts[i], end: cuts[i + 1], type: 'BitmapRaw', ...(crosses(cuts[i], cuts[i + 1]) ? { crossPage: true } : {}) };
}
// Graphics with fixed pointers in the code or in tables (docs/code/room-loading.md, Uploads)
for (const [n, s, e] of [['uigfx', 0x080000, 0x081000], ['uigfx', 0x081000, 0x082000], ['spritegfx', 0x082600, 0x083E00], ['spritegfx', 0x090000, 0x092400],
  ['animgfx', 0x0B8000, 0x0B9800], ['spritegfx', 0x0C6000, 0x0C9C00], ['mode7gfx', 0x0D8000, 0x0DB000]])
  files[`${n}_${hex(s)}`] = { start: s, end: e, type: 'BitmapRaw', ...(crosses(s, e) ? { crossPage: true } : {}) };
// Item icons (2 bit, 16 x 16), 8 sheets listed at $C2:BE9C; the text font (docs/code/text.md); the screen code_01A6FA sets up in 9 uploads of $400 bytes
const ICONS = [0x070000, 0x070A00, 0x071000, 0x071600, 0x071A00, 0x071E00, 0x072000, 0x073000, 0x074000];
for (let i = 0; i < 8; i++) files[`icongfx_${hex(ICONS[i])}`] = { start: ICONS[i], end: ICONS[i + 1], type: 'BitmapRaw' };
files.font_074000 = { start: 0x074000, end: 0x078000, type: 'BitmapRaw' };
files.gfx_10DA34 = { start: 0x10DA34, end: 0x10FE34, type: 'BitmapRaw' };
files.mode7map_15D61A = { start: 0x15D61A, end: 0x15E61A, type: 'Mode7Map', ...(crosses(0x15D61A, 0x15E61A) ? { crossPage: true } : {}) };
// Recorded buttons of the three title demos (docs/code/items.md)
for (const s of [0x015000, 0x015A00, 0x016400]) files[`demoinput_${hex(s)}`] = { start: s, end: s + 0xA00, type: 'DemoInput' };
// Sound (docs/code/sound.md): the package at $C4:89A4 in its own order. It runs through the upper halves of banks $C4-$C8,
// so a file that reaches the end of one is split. The rebuild keeps the order and recalculates the offsets in the three
// tables that point at other files; files the loader cannot follow into the next bank are not marked split.
const sound = readPackage(rom), pieces = [];
for (const g of sound.ranges) {
  const n = String(g.id).padStart(2, '0'), last = pieces[pieces.length - 1];
  const [name, type] = { header: ['sound_sets', 'SoundData'], sets: ['sound_sets', 'SoundData'], 'instrument table': ['sound_instruments', 'SoundData'], instrument: ['sound_instruments', 'SoundData'],
    'sample table': ['sound_sample_table', 'SoundData'], sample: [`sample_${n}`, 'Sample'], driver: ['sound_driver', 'SoundDriver'], 'effect table': ['sound_effects', 'SoundData'], effect: ['sound_effects', 'SoundData'],
    'song table': ['sound_song_table', 'SoundData'], song: [`song_${n}`, 'Song'] }[g.kind];
  if (last && last.end < g.start) last.end = g.start; // a padding byte after the driver
  if (last?.name === name) last.end = g.end; else pieces.push({ name, type, start: g.start, end: g.end });
}
const count = (kind) => sound.ranges.filter((g) => g.kind === kind).length;
const TABLES = { sound_sets: { count: 6, stride: 4 }, sound_sample_table: { count: count('sample'), stride: 8, size: 4 }, sound_song_table: { start: 2, count: count('song'), stride: 8, size: 6 } };
const WHOLE = ['sound_sets', 'sound_instruments', 'sound_sample_table']; // read without a bank change (code_048308, code_048515, code_048619)
for (const { name, type, start, end } of pieces) files[name] = { start: toFile(start), end: toFile(end - 1) + 1, type, package: 'sound', ...(WHOLE.includes(name) ? {} : { split: true }), ...(TABLES[name] ? { offsetTable: { ...TABLES[name], bigEndian: true } } : {}) };
const sorted = Object.entries(files).sort((a, b) => a[1].start - b[1].start);
const allRanges = sorted.flatMap(([n, v]) => fileRanges(v).map(([a, b]) => [a, b, n])).sort((a, b) => a[0] - b[0]);
for (let i = 1; i < allRanges.length; i++) if (allRanges[i][0] < allRanges[i - 1][1]) throw new Error('overlap ' + allRanges[i - 1][2] + ' ' + allRanges[i][2]);
// Owner of each room asset, from the room headers that use it (scene names: us/groups.json). One area: that area, and one
// scene (or several headers on the same map, _b/_c/_d): that scene; several areas: system. Scenes entered only by code
// (group system) do not count when another area uses the file. Names are <scene or area>_<role>; shared ones keep the address.
const sceneOf = [];
for (const [g, o] of Object.entries(JSON.parse(fs.readFileSync('us/groups.json', 'utf8')))) for (const [n, s] of Object.entries(o.scenes)) sceneOf[s.id - 1] = [g, n];
const ROLE = { pD2: 'map', pDB: 'map_layer2', pD5: 'metatiles', pDE: 'metatiles', pD8: 'celltiles', pE1: 'celltiles', pB3: 'cellprops', gfx0000: 'gfx', gfx1000: 'gfx', gfx2000: 'gfx', gfx3000: 'gfx' };
const users = new Map();
Object.keys(d.rooms).sort().forEach((h, i) => {
  for (const [k, role] of Object.entries(ROLE)) {
    const p = parseInt(d.rooms[h][k], 16) & 0x3FFFFF, hit = sorted.find(([, v]) => fileRanges(v).some(([a, b]) => a <= p && b > p));
    if (!hit) throw new Error(`no file for ${h} ${k}`);
    const u = users.get(hit[0]) ?? { role, scenes: [] };
    users.set(hit[0], u); u.scenes.push(sceneOf[i]);
  }
});
// A cell-property table no header points at (layer 2 sets) goes with the cell-tile table right before it
for (const [n, v] of sorted) if (v.type === 'CellProps' && !users.has(n)) {
  const before = sorted.find(([, w]) => w.end === v.start);
  if (before && users.has(before[0])) users.set(n, { role: 'cellprops', scenes: users.get(before[0]).scenes });
}
const tree = { system: { '': {} } }, taken = new Set();
for (const [n, v] of sorted) {
  const u = users.get(n);
  let group = 'system', scene = '', name = n;
  if (u) {
    const named = u.scenes.filter(([g]) => g !== 'system'), use = named.length ? named : u.scenes;
    const areas = new Set(use.map(([g]) => g)), bases = new Set(use.map(([, s]) => s.replace(/_[bcd]$/, '')));
    // a floor map that a boss scene also uses belongs to the floor
    if (u.role === 'map' && bases.size > 1) for (const b of [...bases]) if (/_boss$|^dragon$/.test(b)) bases.delete(b);
    if (areas.size === 1) {
      [group] = areas;
      if (bases.size === 1) [scene] = bases;
      name = `${scene || group}_${u.role}`;
      if (taken.has(name) || (!scene && sceneOf.some(([, s]) => s === group))) name = `${scene || group + '_shared'}_${u.role}`;
      if (taken.has(name)) name += '_' + hex(v.start);
    } else name = `shared_${u.role}_${hex(v.start)}`;
  }
  taken.add(name);
  ((tree[group] ??= {})[scene] ??= {})[name] = v;
}
const out = Object.entries(tree).map(([g, scenes]) => `    "${g}": {\n` + Object.entries(scenes).sort(([a], [b]) => (a > b) - (a < b)).map(([s, fs2]) => `        "${s}": {\n` + Object.entries(fs2).map(([n, v]) => `            "${n}": {"start":${v.start},"end":${v.end},"type":"${v.type}"${v.crossPage ? ',"crossPage":true' : ''}${v.package ? `,"package":"${v.package}"` : ''}${v.split ? ',"split":true' : ''}${v.offsetTable ? `,"offsetTable":${JSON.stringify(v.offsetTable)}` : ''}}`).join(',\n') + '\n        }').join(',\n') + '\n    }');
console.log('{\n' + out.join(',\n') + '\n}');
console.error(`files: ${sorted.length} (graphics ${u.length}, maps ${maps.size}), bytes ${sorted.reduce((s, [, f]) => s + fileRanges(f).reduce((n, [a, b]) => n + b - a, 0), 0)}`);
