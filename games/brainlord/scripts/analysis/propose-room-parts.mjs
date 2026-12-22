// Typed parts for blocks.json (propose-cdl-blocks.mjs --parts=): the 793 map entries, the 64 room headers and their
// palette lists in bank $C6 (docs/code/room-loading.md). Room headers and palette lists are declared one by one:
// a struct reached only through a pointer would otherwise be read on until the next known label.
// --rewrites prints instead us/rewrites.json entries for room header pointers that land inside a file (the graphics
// windows overlap, so most point into a union file): each maps the target to the file start, written as file+offset.
// usage: node --env-file=.env.local scripts/analysis/propose-room-parts.mjs > plans/mapping/specs/p2-typed-parts.json
//        node --env-file=.env.local scripts/analysis/propose-room-parts.mjs --rewrites > us/rewrites.json
import fs from 'fs';
import { decode, typeFor } from './text-codec.mjs';
import { findTexts, TABLES } from './find-texts.mjs';
import { findMenus, HANDLERS } from './find-menus.mjs';
import { fileRanges } from './file-ranges.mjs';
const d = JSON.parse(fs.readFileSync('plans/mapping/mesen2-results/map-entries.json', 'utf8'));
const hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
if (process.argv.includes('--rewrites')) {
  const files = Object.values(JSON.parse(fs.readFileSync('us/files.json', 'utf8'))).flatMap(g => Object.values(g)).flatMap(g => Object.values(g)).filter(f => !f.split); // a split file (sound) has holes with other data in them
  const rw = {};
  for (const r of Object.values(d.rooms)) for (const v of Object.values(r)) {
    if (typeof v !== 'string' || !/^[0-9A-F]{6}$/.test(v)) continue;
    const a = parseInt(v, 16) & 0x3FFFFF; const f = files.find(f => fileRanges(f).some(([s, e]) => s < a && e > a));
    if (f) rw[a] = f.start;
  }
  // The two room headers no map entry has
  { const rom = fs.readFileSync(process.env.ROM_PATH);
    for (const h of [0x064F82, 0x065758]) for (let k = h; k < h + 30; k += 3) { const a = (rom[k] | (rom[k + 1] << 8) | (rom[k + 2] << 16)) & 0x3FFFFF, f = files.find(f => f.start < a && f.end > a); if (f) rw[a] = f.start; } }
  // Long pointers in the tables of propose-raw-parts.mjs that land inside a file (sprite tiles)
  { const rom = fs.readFileSync(process.env.ROM_PATH), S = JSON.parse(fs.readFileSync('us/structs.json', 'utf8'));
    const size = (t) => (t === 'Byte' ? 1 : t === 'Word' || t[0] === '&' ? 2 : 3);
    const later = JSON.parse(fs.readFileSync('plans/mapping/specs/p14-typed-tables.json', 'utf8')).filter((e) => e.type === 'tile_pieces').map((e) => ({ ...e, start: parseInt(e.start, 16), end: parseInt(e.end, 16) }));
    for (const p of [...JSON.parse(fs.readFileSync('plans/mapping/specs/p8-raw-parts.json', 'utf8')), ...later]) {
      const list = p.type === 'tile_pieces' || p.type === 'tile_frames', types = S[list ? p.type.slice(0, -1) : p.type]?.types ?? (p.type[0] === '@' ? [p.type] : []); if (!types.some(t => t[0] === '@')) continue;
      for (let k = p.start, end = list ? p.end - 3 : p.end; k < end;) for (const t of types) { if (t[0] === '@') { const a = (rom[k] | (rom[k + 1] << 8) | (rom[k + 2] << 16)) & 0x3FFFFF, f = files.find(f => f.start < a && f.end > a); if (f) rw[a] = f.start; } k += size(t); }
    } }
  const rom = fs.readFileSync(process.env.ROM_PATH);
  // A list that is the tail of another list: its pointer is written as the outer list + offset, so the list stays whole
  for (const [k, size] of [['p018E', 6], ['pB6', 7], ['pB9', 7]]) {
    let from = 0, to = 0;
    for (const a of [...new Set(d.entries.map(e => parseInt(e[k], 16) & 0x3FFFFF))].sort((x, y) => x - y)) {
      if (a < to) { rw[a] = from; continue; }
      from = to = a; while ((rom[to] | (rom[to + 1] << 8)) !== 0xFFFF) to += size;
      to += size;
    }
  }
  // Enemy graphics pointers ($C3:375E, 72 long pointers) that land inside a file
  for (let i = 0; i < 72; i++) {
    const o = 0x03375E + 3 * i, a = (rom[o] | (rom[o + 1] << 8) | (rom[o + 2] << 16)) & 0x3FFFFF, f = files.find(f => f.start < a && f.end > a);
    if (a && f) rw[a] = f.start;
  }
  console.log(JSON.stringify(Object.fromEntries(Object.entries(rw).sort((a, b) => a[0] - b[0])), null, 4));
  process.exit(0);
}
const parts = [];
// The map entry tables are arrays; entry +5 points at an entry (often itself), and gaia-core gives every entry pointed
// at a label of its own.
const tables = [[0x0606A0, 749], [0x0657E1, 40], [0x066535, 2], [0x0665A2, 1], [0x0665F8, 1]];
for (const [a, n] of tables) parts.push({ name: n > 1 ? `map_entries_${hex(a)}` : `map_entry_${hex(a)}`, start: a, end: a + 23 * n, type: 'map_entry' });
for (const h of Object.keys(d.rooms)) { const a = parseInt(h, 16) & 0x3FFFFF; parts.push({ name: `room_header_${hex(a)}`, start: a, end: a + 55, type: 'room_header' }); }
for (const p of new Set(Object.values(d.rooms).map(r => r.p01BF37))) { const a = parseInt(p, 16) & 0x3FFFFF; parts.push({ name: `palette_list_${hex(a)}`, start: a, end: a + 8, type: 'palette_list' }); }
// Delimited lists in bank $C5 (records end with the word $FFFF): object spawn lists (6-byte records, entry +11, $018E; read by SpawnListLoad),
// tile triggers and load events (7-byte records, entry +14/+17). A pointer into another bank's Binary part does not
// make gaia-core split it, so each list is declared. The list ends with a whole record that starts with $FFFF.
const rom = fs.readFileSync(process.env.ROM_PATH);
for (const [k, type, size] of [['p018E', 'spawn_list', 6], ['pB6', 'trigger_list', 7], ['pB9', 'event_list', 7]]) {
  for (const p of new Set(d.entries.map(e => e[k]))) {
    const a = parseInt(p, 16) & 0x3FFFFF; let o = a;
    while ((rom[o] | (rom[o + 1] << 8)) !== 0xFFFF) o += size;
    parts.push({ name: `${type}_${hex(a)}`, start: a, end: o + size, type });
  }
}
// Handler tables indexed by the record type byte, 65 long code pointers each
parts.push({ name: 'event_handlers_0511C4', start: 0x0511C4, end: 0x051287, type: '@Code' });
parts.push({ name: 'trigger_handlers_051287', start: 0x051287, end: 0x05134A, type: '@Code' });
// Object spawn handlers, indexed by the type byte of a spawn_list record (SpawnRecord hangs on types above 0x62)
parts.push({ name: 'spawn_handlers_016E01', start: 0x016E01, end: 0x016F2D, type: '@Code' });
// Enemy stats: 81 long pointers indexed by enemy id (= object type) and the 80 records (10 bytes) they point at
parts.push({ name: 'enemy_stat_table_060084', start: 0x060084, end: 0x060177, type: '@enemy_stats' });
parts.push({ name: 'enemy_stats_017286', start: 0x017286, end: 0x0175A6, type: 'enemy_stats' });
// Enemy graphics (long pointers) and palette ids, 72 each, indexed by enemy id; read by EnemyInit
parts.push({ name: 'enemy_graphics_03375E', start: 0x03375E, end: 0x033836, type: '@Binary' });
parts.push({ name: 'enemy_palettes_033836', start: 0x033836, end: 0x03387E, type: 'Byte' });
// Drops, 74 records indexed by the drop byte of a spawn list record
parts.push({ name: 'drops_02E78D', start: 0x02E78D, end: 0x02EA27, type: 'drop' });
// Sprite animations and frames (find-animations.mjs --json): a count byte, then that many records
const sprites = JSON.parse(fs.readFileSync('plans/mapping/specs/p2-animations.json', 'utf8'));
for (const [list, type] of [[sprites.animations, 'anim_def'], [sprites.frames, 'frame_def']]) for (const [s, e] of list) parts.push({ name: `${type}_${hex(s)}`, start: s, end: e, type });
// Texts the item records point at, one part each; the first pointer found names a shared one.
// The kind must not contain a dictionary entry ("is", "on", …): gaia-core also replaces those inside a label in `[IF:2,@label]`.
const texts = new Map();
const addText = (kind, pointer) => {
  const start = (rom[pointer] | (rom[pointer + 1] << 8) | (rom[pointer + 2] << 16)) & 0x3FFFFF;
  if (!texts.has(start)) texts.set(start, { kind, end: decode(rom, start).end });
};
// Item tables: directory, then per category long pointers and the records they point at (item-tables.mjs)
parts.push({ name: 'item_directory_060000', start: 0x060000, end: 0x060084, type: 'data_pointer' });
parts.push({ name: 'demo_input_table_000BED', start: 0x000BED, end: 0x000BF9, type: 'data_pointer' }); // by $0392 (TitleSeq demo)
// Shop lists: 5 each for items, weapons, armor, magic, jades; 16 entries of item word + flag (shop-lists.mjs)
for (let i = 0; i < 25; i++) parts.push({ name: `shop_list_${hex(0x0183C2 + 0x40 * i)}`, start: 0x0183C2 + 0x40 * i, end: 0x018402 + 0x40 * i, type: 'shop_entry' });
// Routines of the text code [FN:n]
parts.push({ name: 'text_routines_02C49B', start: 0x02C49B, end: 0x02C63F, type: '@Code' });
// Tile changes: tables of long pointers to lists of words (offset of a metatile in the room's set, end word 0), and the
// word, flag and record tables the same handlers read (docs/code/room-loading.md)
const long = (a) => (rom[a] | (rom[a + 1] << 8) | (rom[a + 2] << 16)) & 0x3FFFFF;
const steps = new Map();
for (const [table, count] of [[0x0556F2, 17], [0x055759, 64], [0x055889, 8], [0x0558B9, 8], [0x0558E9, 2], [0x055D22, 10]]) {
  parts.push({ name: `tile_steps_table_${hex(table)}`, start: table, end: table + 3 * count, type: 'data_pointer' });
  for (let i = 0; i < count; i++) { const s = long(table + 3 * i); let e = s; while (rom[e] | rom[e + 1]) e += 2; steps.set(s, e + 2); }
}
for (const [start, end] of steps) parts.push({ name: `tile_steps_${hex(start)}`, start, end, type: 'Word' });
for (const start of [0x055839, 0x055849, 0x055859, 0x055869, 0x055879]) parts.push({ name: `tile_words_${hex(start)}`, start, end: start + 16, type: 'Word' });
parts.push({ name: 'tile_flags_055D12', start: 0x055D12, end: 0x055D22, type: 'tile_flag' });
parts.push({ name: 'tile_blocks_055DA7', start: 0x055DA7, end: 0x055DBB, type: 'tile_block' });
// Animated background tiles: room header +39 -> list of 3-byte entries; bank byte >= $C0 = pointer to an upload record
// (source, VRAM word), below $10 = command with a word argument (TileAnimRun)
const uploads = new Set(), anims = new Map();
for (const h of parts.filter((p) => p.type === 'room_header')) {
  const s = long(h.start + 39);
  if (!s || anims.has(s)) continue;
  let q = s, bank;
  do { bank = rom[q + 2]; if (bank >= 0xC0) uploads.add(long(q)); q += 3; } while (bank !== 1 && bank !== 15);
  anims.set(s, q);
}
for (const [start, end] of anims) parts.push({ name: `tile_anim_${hex(start)}`, start, end, type: 'tile_anim' });
for (const start of uploads) parts.push({ name: `tile_upload_${hex(start)}`, start, end: start + 5, type: 'tile_upload' });
// Return points ($037E): map entry and place name; the last 25 have empty names
parts.push({ name: 'return_points_065B7B', start: 0x065B7B, end: 0x065D01, type: 'return_point' });
for (let i = 0; i < 40; i++) addText('place_name', 0x065B7E + 6 * i);
// Looks of the people: 230 records (graphics, 8 animations by direction, palette), read with the look id in +$5D
parts.push({ name: 'character_looks_050B79', start: 0x050B79, end: 0x0511C3, type: 'character_look' });
const sets = new Set();
for (let i = 0; i < 230; i++) sets.add(long(0x050B79 + 7 * i + 3));
for (const start of sets) parts.push({ name: `character_anims_${hex(start)}`, start, end: start + 24, type: 'character_anims' });
// Graphics of the held item ($08D5), the first screen (Mode 7) and palette/priority bytes of the icon sheets
parts.push({ name: 'item_graphics_0097DA', start: 0x0097DA, end: 0x00983A, type: 'graphics_load' });
parts.push({ name: 'mode7_screen_06578F', start: 0x06578F, end: 0x06579A, type: 'mode7_screen' });
parts.push({ name: 'palette_list_06579A', start: 0x06579A, end: 0x0657A2, type: 'palette_list' });
const PAL = [0x082000, 0x082100, 0x082200, 0x0822A0, 0x082300, 0x082360, 0x0823A0, 0x0823E0, 0x082400, 0x082500, 0x082600];
for (let i = 0; i < 10; i++) parts.push({ name: `icon_palettes_${hex(PAL[i])}`, start: PAL[i], end: PAL[i + 1], type: 'Binary' });
// The 8 sheets of item icons and their palette numbers, by bits 8-11 of the icon number (IconsUpload)
parts.push({ name: 'icon_gfx_table_02BE9C', start: 0x02BE9C, end: 0x02BEB4, type: '@Binary' }, { name: 'icon_palette_table_02BEB4', start: 0x02BEB4, end: 0x02BECC, type: '@Binary' });
// Status display: 4 rows of 32 tiles (code at $C2:9DAB copies them); rooms of the debug menu's Warp; staff roll
parts.push({ name: 'status_display_tiles_150000', start: 0x150000, end: 0x150100, type: 'Word' });
parts.push({ name: 'warp_list_01F021', start: 0x01F021, end: 0x01F900, type: '@map_entry' });
parts.push({ name: 'staff_roll_100000', start: 0x100000, end: 0x10085B, type: 'StaffText' });
// Arena: 52 matches (two fighters, odds x 100 for each), names and move tables of the 12 fighters
parts.push({ name: 'arena_match_table_0605AC', start: 0x0605AC, end: 0x060648, type: '@arena_match' });
parts.push({ name: 'arena_names_060658', start: 0x060658, end: 0x06067C, type: '@Text!' });
parts.push({ name: 'arena_moves_table_06067C', start: 0x06067C, end: 0x0606A0, type: 'data_pointer' });
for (let i = 0; i < 52; i++) parts.push({ name: `arena_match_${hex(0x0170D4 + 6 * i)}`, start: 0x0170D4 + 6 * i, end: 0x0170DA + 6 * i, type: 'arena_match' });
for (let i = 0; i < 12; i++) {
  const s = 0x0175A6 + 301 * i, e = s + 301, name = `arena_moves_${hex(s)}`;
  if (s < 0x018000 && e > 0x018000) parts.push({ name, start: s, end: 0x018000, type: 'Binary' }, { name: name + '_rest', start: 0x018000, end: e, type: 'Binary' }); // a part cannot cross a page
  else parts.push({ name, start: s, end: e, type: 'Binary' });
}
// Records the directory points at one by one (bank $C1 is read before the directory, so gaia-core cannot split them itself):
// 3 starts of the title screen demos, 15 characters (Remeer, party, fairies), 16 jade records (EXP per level)
for (const [name, start, count, size, type] of [['demo_start', 0x017053, 3, 43, 'demo_start'], ['character', 0x016F45, 15, 18, 'character'], ['jade_stats', 0x01720C, 16, 7, 'jade_stats']]) {
  for (let i = 0; i < count; i++) parts.push({ name: `${name}_${hex(start + size * i)}`, start: start + size * i, end: start + size * (i + 1), type });
}
for (const [name, table, count, type, size] of [
  ['items', 0x060177, 41, 'item', 13], ['accessories', 0x0601F2, 10, 'equipment', 10], ['keys', 0x060210, 64, 'key_item', 10],
  ['jades', 0x0602D0, 40, 'item', 13], ['weapons', 0x060348, 31, 'equipment', 10], ['armor', 0x0603A5, 10, 'equipment', 10],
  ['helmets', 0x0603C3, 10, 'equipment', 10], ['shields', 0x0603E1, 10, 'equipment', 10], ['magic', 0x0603FF, 31, 'magic', 12]]) {
  const start = (rom[table] | (rom[table + 1] << 8) | (rom[table + 2] << 16)) & 0x3FFFFF;
  parts.push({ name: `${name}_table_${hex(table)}`, start: table, end: table + 3 * count, type: `@${type}` });
  parts.push({ name: `${name}_${hex(start)}`, start, end: start + size * count, type });
  for (let i = 0; i < count; i++) for (const [kind, at] of [['name', 0], ['text', 3]]) addText(kind, start + size * i + at);
}
for (let i = 0; i < 16; i++) addText('fairy_name', 0x01720C + 7 * i + 4);
for (let i = 0; i < 15; i++) addText('name', 0x016F45 + 18 * i + 15);
for (let i = 0; i < 12; i++) addText('fighter_name', 0x060658 + 3 * i);
// Dialogue (docs/code/text.md): the two text ranges cut into texts, and the tables that list them. $C5:0007 holds the
// addresses of the two tables, $C0:0F57 the start code of the 7 + 8 objects GameSceneSpawnObjects makes
for (const { start, end } of findTexts(rom, parts.filter((p) => /^(trigger|event)_list$/.test(p.type))).texts) if (!texts.has(start)) texts.set(start, { kind: 'text', end });
for (const [a, n] of TABLES) parts.push({ name: a === 0x06045C ? 'dictionary_table_06045C' : `text_table_${hex(a)}`, start: a, end: a + 3 * n, type: a === 0x06045C ? '@Text!' : '@Text' });
// Menus: place on the screen, texts, handlers; the windows they are drawn in; the tiles of the dialogue box (28 x 10)
for (const { start, items, end } of findMenus(rom)) {
  parts.push({ name: `menu_${hex(start)}`, start, end, type: `menu_${items}` });
  if (HANDLERS[end]) parts.push({ name: `menu_${hex(start)}_handlers`, start: end, end: end + 3 * HANDLERS[end], type: '@Code' });
}
parts.push({ name: 'windows_02A319', start: 0x02A319, end: 0x02A445, type: 'window' });
parts.push({ name: 'dialogue_box_tiles_02B4E5', start: 0x02B4E5, end: 0x02B715, type: 'Word' });
// Event lists that no map entry has: a text spawns their records one by one with [SpawnPerson]
for (const [a, n] of [[0x0519DA, 1], [0x0534C9, 2], [0x054E0D, 1], [0x054F72, 3]]) parts.push({ name: `event_list_${hex(a)}`, start: a, end: a + 7 * n + 7, type: 'event_list' });
parts.push({ name: 'text_tables_050007', start: 0x050007, end: 0x050010, type: 'data_pointer' });
parts.push({ name: 'object_handlers_000F57', start: 0x000F57, end: 0x000F6C, type: '@Code' });
parts.push({ name: 'object_handlers_000F6C', start: 0x000F6C, end: 0x000F84, type: '@Code' });
parts.push({ name: 'word_000F84', start: 0x000F84, end: 0x000F86, type: 'Word' });
for (const [start, { kind, end }] of texts) parts.push({ name: `${kind}_${hex(start)}`, start, end, type: typeFor(rom, start, end) });
// What was still raw after all of the above (propose-raw-parts.mjs)
// Tables of addresses found later (p14-typed-tables.json) take their place in the raw parts; what is left of a raw part stays
const addressTables = JSON.parse(fs.readFileSync('plans/mapping/specs/p14-typed-tables.json', 'utf8')).map((e) => ({ name: e.name, start: parseInt(e.start, 16), end: parseInt(e.end, 16), type: e.type }));
for (const p of JSON.parse(fs.readFileSync('plans/mapping/specs/p8-raw-parts.json', 'utf8'))) {
  let at = p.start;
  for (const x of addressTables.filter((x) => x.start < p.end && x.end > p.start).sort((a, b) => a.start - b.start)) {
    if (x.start > at) parts.push(at === p.start ? { ...p, end: x.start } : { name: `binary_${hex(at)}`, start: at, end: x.start, type: p.type });
    at = Math.max(at, x.end);
  }
  if (at < p.end) parts.push(at === p.start ? p : { name: `binary_${hex(at)}`, start: at, end: p.end, type: p.type });
}
parts.push(...addressTables);
parts.sort((a, b) => a.start - b.start);
// A list that is the tail of another list (a pointer to a later record of it) is not declared: the outer list's part
// covers it, and gaia-core cuts the outer list there and labels the tail.
for (let i = parts.length - 1; i > 0; i--) {
  const prev = parts[i - 1], cur = parts[i];
  if (cur.start < prev.end && cur.end === prev.end && cur.type === prev.type) parts.splice(i, 1);
}
const overlaps = []; for (let i = 1; i < parts.length; i++) if (parts[i].start < parts[i - 1].end) overlaps.push(parts[i - 1].name + ' ' + parts[i].name);
if (overlaps.length) { console.error('overlaps:\n' + overlaps.join('\n')); process.exit(1); }
console.log(JSON.stringify(parts, null, 1));
