// Typed parts for the data that is still raw (binary_*) after the code, the tables of propose-room-parts.mjs and the
// unused routines of find-unused-code.mjs are known. The evidence for each piece:
//   1. TABLES below: read by hand from the code that uses them (docs/code/actor-system.md)
//   2. the use the code makes of an address (data-uses.mjs --json=): collision box, hit box, pointer table, words, bytes
//   3. the values, only where they leave no doubt: long pointers into the ROM, 16-bit pointers to known instructions,
//      box records (left < right and top < bottom), list ends, texts
// What none of these explains stays Binary. Parts of an earlier run (the output file) count as raw again.
// usage: node --env-file=.env.local scripts/analysis/propose-raw-parts.mjs <known-instructions.json> <uses.json> plans/mapping/specs/p8-raw-parts.json
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { decode, typeFor } from './text-codec.mjs';

const [knownPath, usesPath, outPath] = process.argv.slice(2);
const rom = readFileSync(process.env.ROM_PATH), hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
const known = new Set(JSON.parse(readFileSync(knownPath, 'utf8')).map((v) => v[0]));
const uses = new Map(JSON.parse(readFileSync(usesPath, 'utf8')).map(([a, u]) => [parseInt(a, 16), u.join(' ; ')]));
const word = (a) => rom[a] | (rom[a + 1] << 8), signed = (a) => (word(a) << 16) >> 16, long = (a) => word(a) | (rom[a + 2] << 16);
const old = new Set(existsSync(outPath) ? JSON.parse(readFileSync(outPath, 'utf8')).map((p) => p.start) : []);
const anims = new Set(JSON.parse(readFileSync('plans/mapping/specs/p2-animations.json', 'utf8')).animations.map(([s]) => s));
let raws = [];
(function walk(o) { for (const [n, v] of Object.entries(o)) if (typeof v?.start === 'number') { if (v.type === 'Binary' && /^binary_/.test(n) || old.has(v.start)) raws.push([v.start, v.end]); } else if (v && typeof v === 'object') walk(v); })(JSON.parse(readFileSync('plans/mapping/mesen2-results/us-records.json', 'utf8'))); // one part per record (merge-ranges.mjs)
raws.sort((a, b) => a[0] - b[0]);
raws = raws.reduce((l, [s, e]) => { const p = l[l.length - 1]; if (p && p[1] === s && (p[0] >> 15) === (s >> 15)) p[1] = e; else l.push([s, e]); return l; }, []);

const parts = [], taken = new Uint8Array(rom.length);
const NAMED = { 0x006D06: 'spell_table', 0x0072EB: 'weapon_attack_table', 0x0300D1: 'jade_table', 0x101898: 'jade_react_table', 0x048031: 'sound_call_table', 0x020396: 'hdma_wave_table' }; // tables whose role is known
const add = (name, start, end, type) => { name = NAMED[start] ?? name; for (let k = start; k < end; k++) { if (taken[k]) throw new Error(`${name} overlaps at ${hex(k)}`); taken[k] = 1; } parts.push({ name: `${name}_${hex(start)}`, start, end, type }); };

// ---- 1. by hand
// Movement tables, one per speed: 16 directions x (dx, dy) in 1/256 pixel; enemy stats +8 names one
for (let a = 0x141534; a < 0x1421F4; a += 64) add('speed_table', a, a + 64, 'speed_table');
// Movement scripts: one step direction (0-F, +$20 = other shape), then a jump back to the start
for (let a = 0x1421F4; a < 0x142274; a += 4) add('move_loop', a, a + 4, 'move_loop');
add('move_table', 0x142274, 0x14228C, 'data_pointer'); // by speed (object +$2E)
const paths = new Set();
for (let a = 0x14228C; a < 0x14288C; a += 192) { add('move_paths', a, a + 192, '@path'); for (let k = a; k < a + 192; k += 3) paths.add(long(k) & 0x3FFFFF); }
let done = 0;
for (const a of [...paths].sort((x, y) => x - y)) { let e = a; while (rom[e] !== 0x80) e += 2; if (e + 1 <= done) continue; add('path', a, e + 1, 'path'); done = e + 1; }
// a movement script: bytes until $80, then the 16-bit address the script goes on with
const scripts = new Set();
const moveScripts = (table, count) => {
  add('move_scripts_table', table, table + 3 * count, '@move_script');
  for (let i = 0; i < count; i++) {
    const s = long(table + 3 * i) & 0x3FFFFF; if (scripts.has(s) || taken[s]) continue;
    scripts.add(s); let e = s; while (rom[e] !== 0x80) e++;
    if (e > s) add('move_script', s, e, 'Byte');
    add('move_script_jump', e, e + 3, 'move_jump');
  }
};
add('objects_by_direction', 0x0320C9, 0x0320F9, '@move_loop');
moveScripts(0x055903, 16); moveScripts(0x055A8B, 16); moveScripts(0x055BAF, 16);
moveScripts(0x0206E2, 16); moveScripts(0x02072E, 16);
// Tile swaps: 6 words, then (tile, tile, list of 6 words) up to $FFFF
add('tile_swap_words', 0x055DFB, 0x055E07, 'Word');
add('tile_swaps', 0x055E07, 0x055E80, 'tile_swap');
for (let a = 0x055E80; a < 0x055F70; a += 12) add('tile_swap_list', a, a + 12, 'tile_swap_list');
// Room header +52: cells that change when the player walks into them (cell, new cell, sound) up to a record of $FFFF; two uploads and an animated tile list
for (const a of [0x0663B5, 0x0663D9, 0x066409, 0x066487, 0x066523, 0x06652F]) { let e = a; while (word(e) !== 0xFFFF) e += 6; add('door_list', a, e + 2, 'door_list'); add('list_pad', e + 2, e + 6, 'Byte'); }
add('tile_anim', 0x066387, 0x0663AB, 'tile_anim'); add('tile_upload', 0x0663AB, 0x0663B0, 'tile_upload'); add('tile_upload', 0x0663B0, 0x0663B5, 'tile_upload');
add('tile_anim', 0x0661BE, 0x0661CD, 'tile_anim'); add('tile_upload', 0x0661CD, 0x0661D2, 'tile_upload'); add('tile_upload', 0x0661D2, 0x0661D7, 'tile_upload');
// Gold amounts and the coin animation for each
add('gold_anims', 0x02F6A7, 0x02F72E, 'gold_anim');
// Decimal digits (packed BCD) of 1-15 x 16^n, for number printing
for (let a = 0x02E234; a < 0x02E3B4; a += 64) add('decimal_digits', a, a + 64, 'Byte');
add('sprite_bits', 0x08D968, 0x08DA78, 'Word');
add('window_copies', 0x02BBF5, 0x02BC3B, 'window_copy'); add('window_copies', 0x02C167, 0x02C247, 'window_copy');
add('tiles', 0x02A07F, 0x02A0BF, 'Word');
// Movement scripts behind the last table that no table lists
for (let a = 0x055BDF; a < 0x055CC9;) { let e = a; while (rom[e] !== 0x80) e++; if (!taken[a]) { if (e > a) add('move_script', a, e, 'Byte'); add('move_script_jump', e, e + 3, 'move_jump'); } a = e + 3; }
// Two rooms no map entry has, with their palette lists
add('room_header', 0x064F82, 0x064FB9, 'room_header'); add('room_header', 0x065758, 0x06578F, 'room_header');
add('palette_list', 0x064B55, 0x064B5D, 'palette_list'); add('palette_list', 0x065750, 0x065758, 'palette_list');
// Scene changes started by code (TriggerStartSceneChange): the same layout as a trigger record, one by one
add('list_pad', 0x056021, 0x056026, 'Byte');
add('scene_changes', 0x05134A, 0x05136D, 'scene_change'); add('scene_changes', 0x056026, 0x05603B, 'scene_change');
add('unused_items', 0x019239, 0x01929D, 'equipment'); // ten records with empty names
add('enemy_stats', 0x01727C, 0x017286, 'enemy_stats'); // id 0
for (const [a, n] of [[0x01A16A, 11], [0x02EA54, 1]]) { add('frame', a, a + 1, 'Byte'); add('frame_pieces', a + 1, a + 1 + 5 * n, 'frame_piece'); }
add('spawn_list', 0x016F2D, 0x016F39, 'spawn_list'); add('spawn_records', 0x016F39, 0x016F45, 'Byte'); // the second is copied to $7E:88D8
add('upload_steps', 0x01AC9B, 0x01ADA9, 'upload_step'); // routine, VRAM address, count, frames to wait
for (const [a, n] of [[0x140651, 2], [0x140815, 5], [0x140A43, 1], [0x140C98, 1]]) add('windows', a, a + 10 * n, 'window');
add('text', 0x14116B, 0x14117A, typeFor(rom, 0x14116B, 0x14117A));
add('object_looks', 0x1439E1, 0x143A12, 'object_look');
add('enemy_death_sounds', 0x032C92, 0x032CA3, 'Byte'); add('enemy_hit_sounds', 0x032CA3, 0x032CB5, 'Byte'); // enemy stats +7, +6
add('tiles', 0x055CC9, 0x055CFD, 'Word'); add('tiles', 0x055D81, 0x055DA7, 'Word');
add('list_pad', 0x055571, 0x055576, 'Byte'); add('words', 0x055576, 0x0556F2, 'Word');
add('code_table', 0x0072EB, 0x007360, '@Code');
add('item_use_table', 0x00A1D8, 0x00A358, '@Code'); // by item id, read by ItemUseCall
add('pointer_table', 0x009CF6, 0x009D4A, 'data_pointer'); add('code_pair', 0x009D4A, 0x009D50, '@Code'); add('code_pair', 0x009D50, 0x009D56, '@Code'); // two routines, called one after the other
add('jsl_target', 0x038000, 0x038003, '@Code'); // the JSL of the harpy code stands on the last byte of the page before, its address here
add('words', 0x032489, 0x0324B1, 'Word'); add('code_table', 0x0324B1, 0x0324C1, 'code_slot');
add('code_table', 0x101898, 0x1018DC, 'code_slot'); add('bytes', 0x1018DC, 0x101914, 'Byte');

// Sprite lists of TileListStart: frames (long pointer to a list, duration), ended by a long 0 or duration $FE
const frameLists = new Set();
const frames = (at) => { let e = at; while (long(e) && !frameLists.has(e)) { if (rom[e + 2] !== (at >> 16) + 0xC0) throw new Error(`frame list ${hex(at)} runs on to ${hex(e)}`); frameLists.add(long(e) & 0x3FFFFF); e += 4; } add('tile_frames', at, e, 'tile_frame'); add('tile_frames_end', e, e + 3, 'Byte'); };

// ---- 2. by use
const boxUse = /00BC0F|0326D8|032919|\$53,X|\$56,X|\$35,X|\$50,X/;
const isBox = (a) => signed(a) < signed(a + 2) && signed(a + 4) < signed(a + 6) && [0, 2, 4, 6].every((k) => Math.abs(signed(a + k)) <= 0x100);
const every = (a, e, n, f) => { if (e <= a || (e - a) % n) return false; for (let k = a; k < e; k += n) if (!f(k)) return false; return true; };
const boxTargets = new Set(); for (let k = 0x009D56; k < 0x009E0A; k += 8) boxTargets.add(k); // attack boxes of the held items
const inRom = (k) => rom[k + 2] >= 0xC0 && rom[k + 2] < 0xD8;
const bank = (a) => a & 0xFF0000;
function piece(a, e, use) {
  if (e <= a) return;
  if (/\$7D,[XY]/.test(use) && e - a >= 16) { add('tile_box', a, a + 16, 'tile_box'); return piece(a + 16, e, ''); }
  if (boxUse.test(use) && e - a >= 8 && isBox(a)) { add('box', a, a + 8, 'box'); return piece(a + 8, e, ''); }
  if (e - a >= 9 || /00153C/.test(use) || (e - a) % 3 === 0 && use) {
    if (every(a, e, 3, (k) => inRom(k) && known.has(long(k) & 0x3FFFFF))) return add('code_table', a, e, '@Code');
    if (every(a, e, 3, (k) => anims.has(long(k) & 0x3FFFFF))) return add('pointer_table', a, e, '@anim_def');
    if (every(a, e, 3, inRom)) return add('pointer_table', a, e, 'data_pointer');
  }
  if (e - a >= 4 && every(a, e, 2, (k) => known.has(bank(a) | word(k)))) return add('code_table', a, e, '&Code');
  if (e - a >= 4 && every(a, e, 2, (k) => anims.has(bank(a) | word(k)))) return add('anim_table', a, e, '&anim_def');
  if (e - a >= 4 && every(a, e, 2, (k) => anims.has(0x030000 | word(k)))) return add('anim_table', a, e, '&anim_def$C3');
  if (every(a, e, 2, (k) => word(k) >= 0x1534 && word(k) < 0x21F4 && (word(k) - 0x1534) % 64 === 0)) return add('speeds', a, e, '&speed_table$D4');
  if (every(a, e, 4, (k) => inRom(k) && rom[k + 3] === 0 && known.has(long(k) & 0x3FFFFF))) return add('code_table', a, e, 'code_slot');
  if (use && every(a, e, 4, (k) => word(k + 2) === 0 && anims.has(bank(a) | word(k)))) return add('anim_table', a, e, 'anim_slot');
  if (every(a, e, 8, isBox)) return add('box', a, e, 'box');
  if (e - a >= 16 && every(a, e, 2, (k) => boxTargets.has(bank(a) | word(k)))) return add('box_table', a, e, '&box');
  { let k = a; while (k + 3 <= e && inRom(k) && known.has(long(k) & 0x3FFFFF)) k += 3; if (k - a >= 12) { add('code_table', a, k, '@Code'); return piece(k, e, ''); } }
  // a table that starts with one kind of pointer and goes on with something else
  for (const [test, type, name] of [[(k) => known.has(bank(a) | word(k)), '&Code', 'code_table'], [(k) => anims.has(bank(a) | word(k)), '&anim_def', 'anim_table'], [(k) => anims.has(0x030000 | word(k)), '&anim_def$C3', 'anim_table']]) {
    let k = a; while (k + 2 <= e && test(k)) k += 2;
    if (k - a >= 8) { add(name, a, k, type); return piece(k, e, ''); }
  }
  if (/020B1F/.test(use)) { frames(a); let k = parts[parts.length - 1].end; while (k + 4 <= e && rom[k + 2] === (a >> 16) + 0xC0 && !frameLists.has(k) && !uses.has(k)) { frames(k); k = parts[parts.length - 1].end; } return piece(k, e, ''); }
  if (use && (e - a) % 2 === 0 && every(a, e, 2, (k) => Math.abs(signed(k)) <= 0x300)) return add('words', a, e, 'Word');
  if (/ word/.test(use) && (e - a) % 2 === 0) return add('words', a, e, 'Word');
  if (/ byte/.test(use)) return add('bytes', a, e, 'Byte');
}
for (const [s, e] of raws) {
  if (s >= 0x05134A && s < 0x055571 || s >= 0x055F87 && s < 0x056021 || s >= 0x056021 && s < 0x057D1B) continue;
  let end = e; const last = rom[e - 1];
  if (last === 0 || last === 255) { let a = e; while (a > s && rom[a - 1] === last) a--; if (e - a >= 64) end = a + ((a - s) & 1); }
  const cuts = [s, ...[...uses.keys()].filter((a) => a > s && a < end && !taken[a]), end].sort((a, b) => a - b);
  for (let i = 1; i < cuts.length; i++) {
    // free stretches between the pieces typed by hand
    for (let a = cuts[i - 1]; a < cuts[i];) { if (taken[a]) { a++; continue; } let b = a; while (b < cuts[i] && !taken[b]) b++; const stop = b; piece(a, b, a === cuts[i - 1] ? uses.get(a) ?? '' : ''); a = stop; }
  }
}
// the sprite lists the frames name: (long pointer to 8 bytes of tiles, x, y) up to a long 0
for (const a of [...frameLists].sort((x, y) => x - y)) { if (taken[a]) { if (!parts.some((p) => p.start === a)) console.log('frame inside', hex(a), hex(parts.find((p) => p.start < a && p.end > a)?.start ?? 0)); continue; } let e = a; while (long(e)) e += 5; add('tile_pieces', a, e, 'tile_piece'); add('tile_pieces_end', e, e + 3, 'Byte'); }

// ---- 3. lists and texts nothing points at
for (const [s, e] of raws) {
  const [size, type] = s >= 0x05134A && s < 0x055571 || s >= 0x055F87 && s < 0x056021 ? [7, 'event_list'] : s >= 0x056021 && s < 0x057D1B ? [6, 'spawn_list'] : [];
  if (type) for (let a = s; a < e;) {
    if (taken[a]) { a++; continue; }
    if (rom.subarray(a, e).every((v) => v === 0)) break;
    if (word(a) === 0xFFFF) { const n = Math.min(size === 7 ? 5 : 4, e - a); add('list_pad', a, a + n, 'Byte'); a += n; continue; } // rest of the end record
    let k = a; while (k < e && word(k) !== 0xFFFF) k += size;
    if (k + 2 > e) break;
    add(type, a, k + 2, type); a = k + 2;
  }
  else if ((s >= 0x064000 && s < 0x068000 || s >= 0x08D000 && s < 0x090000 || s >= 0x120000 && s < 0x121000)) for (let a = s; a < e;) {
    if (taken[a]) break;
    if (rom.subarray(a, e).every((v) => v === 0)) break;
    const end = decode(rom, a).end; if (end > e || rom[end - 1] !== 0xF7) break;
    add('unused_text', a, end, typeFor(rom, a, end)); a = end;
  }
}
parts.sort((a, b) => a.start - b.start);
// ---- 4. pieces that belong together become one part with a struct of us/structs.json: count + rows, list + end record,
// script + jump. A piece without a label or reference of its own never stays a part.
const END = { event_list: 5, trigger_list: 5, spawn_list: 4, door_list: 4 }, joined = [], put = (type, start, end, name = type) => joined.push({ name: `${name}_${hex(start)}`, start, end, type });
for (let i = 0; i < parts.length; i++) {
  const p = parts[i], next = parts[i + 1], kind = p.name.replace(/_[0-9A-F]{6}$/, '');
  const own = () => { if (next?.start !== p.end) throw new Error('no second half: ' + p.name); i++; return next.end; };
  if (kind === 'list_pad') { // the rest of an end record; two whole end records without a pointer are empty lists
    if (p.start === 0x054B5F) put('event_list', p.start, p.start + 7); else if (p.start === 0x057BCB) put('spawn_list', p.start, p.start + 6);
  } else if (END[p.type]) put(p.type, p.start, p.start === 0x016F2D ? p.end : p.end + END[p.type]);
  else if (kind === 'frame') put('frame_def', p.start, own());
  else if (kind === 'move_script') put('move_script', p.start, own());
  else if (kind === 'move_script_jump') put('move_script', p.start, p.end);
  else if (kind === 'tile_frames' || kind === 'tile_pieces') put(kind, p.start, own());
  else if (p.type === 'data_pointer' && every(p.start, p.end, 3, (k) => parts.some((q) => q.type === 'box' && q.start === (long(k) & 0x3FFFFF)))) joined.push({ ...p, type: '@box' });
  else joined.push(p);
}
parts.splice(0, parts.length, ...joined);
writeFileSync(outPath, JSON.stringify(parts, null, 1) + '\n');
const by = {}; let bytes = 0; for (const p of parts) { const k = p.type; by[k] = (by[k] ?? 0) + p.end - p.start; bytes += p.end - p.start; }
console.log(parts.length, 'parts,', bytes, 'bytes', JSON.stringify(by));
let left = 0; for (const [s, e] of raws) for (let a = s; a < e;) { if (taken[a]) { a++; continue; } let b = a; while (b < e && !taken[b]) b++; const f = [...rom.subarray(a, b)].every((v) => v === rom[b - 1]); if (!f) { left += b - a; console.log('raw', hex(a), b - a, rom.subarray(a, Math.min(b, a + 24)).toString('hex'), uses.get(a) ?? ''); } a = b; }
console.log('left raw', left);
