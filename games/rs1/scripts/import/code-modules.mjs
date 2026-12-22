// Phase 9.2: writes the `npm run blocks` specs that cut the code banks into module blocks and give every block a name.
// Module starts come from scripts/analysis/module-borders.mjs (borders no private reference crosses; segments under
// 1 KB join the one before), named here from what the code is known to do; `module_BB_AAAA` (CPU bank and address)
// where nothing is known yet. Each module start that is inside a part is cut there (split-part, at a routine label, so
// nothing runs on into it), then the parts of the module move to a new block. The first module of a bank keeps the
// bank's block, renamed. Data blocks are renamed after what they hold.
// usage: node scripts/import/code-modules.mjs   (run npm run extract:lt first)
//   -> plans/mapping/specs/p9-modules-split.json, p9-modules-move.json, p9-blocks-rename.json
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

// file offset of the module start -> block name; the first entry of a bank names the bank's existing block
const MODULES = [
    [0x00000, 'engine_core', 'boot, reset, NMI, IRQ, the VRAM DMA service and the shared bank-0 helpers (157 outside users)'],
    [0x03938, 'module_00_B938', ''],
    [0x04708, 'module_00_C708', 'party-record readers among them (code_0051A8)'],
    [0x05D7C, 'event_interpreter', 'EventExecute_Dispatch and the EventOp_* handlers'],
    [0x065D5, 'map_screen', 'MapScreen_Load and the country/town name writers'],
    [0x08000, 'bank01_entry', 'bank $01 entry thunks and the code reached from them'],
    [0x0A8FC, 'field_map', 'code_00BAD6 (loads the map in $15F0) and the map/event script reader at $01:BC24'],
    [0x0C384, 'command_pool_reader', 'the command pool readers (rs1 RUNBOOK 5.24.9), $01:C384-$01:D2DB'],
    [0x0D2DC, 'module_01_D2DC', 'reads the field-map word (rs1 RUNBOOK 5.26)'],
    [0x0D836, 'module_01_D836', ''],
    [0x0EF79, 'module_01_EF79', ''],
    [0x10000, 'bank02_entry', 'bank $02 IRQ wrapper and entry thunks'],
    [0x10030, 'display_object_spawn', 'display-object thunks, spawn and stack opcodes'],
    [0x10A71, 'display_object_ops', 'display-object opcode handlers: call frames, node stack, position records'],
    [0x122A6, 'display_object_actor_ops', 'display-object opcode handlers: actor animation, BG1 scroll'],
    [0x12CA3, 'display_object_engine', 'the display-object engine and the IRQ frame handler (141 outside users)'],
    [0x1691C, 'display_object_sprites', 'sprite records: allocation, attributes, OAM commit'],
    [0x1776A, 'bank02_tail', ''],
    [0x18000, 'bank03_slots_8000', 'bank $03 slot table at $8000 and its routines'],
    [0x19DF3, 'bank03_data_9df3', 'data read by code_001AAA and code_001C52'],
    [0x1B800, 'bank03_slots_b800', 'bank $03 slot table at $B800 and its routines'],
    [0x20000, 'audio_service', 'sound service and SPC700 upload (code_020008)'],
    [0x4A875, 'bank09_head', 'data after the last audio block, and Bank09_InitTileRowBuffer'],
    [0x4C037, 'tile_rows', 'tile-row upload and tile pattern drawing (bank $09)'],
    [0x4CB70, 'tilemap_transfer', 'tile slots, tilemap blocks and the VRAM transfer queue (bank $09)'],
    [0x4D495, 'sprite_windows', 'sprite windows, node chains and the bank-$09 display-object bodies'],
];
const RENAME = {
    chunk_02474F: 'audio_tables', chunk_02594E: 'audio_bank04_end', chunk_028000: 'audio_bank05', chunk_0284DC: 'audio_bank05_end',
    chunk_030000: 'audio_bank06', chunk_030E2F: 'audio_bank06_end', chunk_038000: 'audio_bank07', chunk_0390E3: 'audio_bank07_end',
    chunk_040000: 'audio_bank08', chunk_0410DF: 'audio_bank08_end', chunk_048000: 'audio_bank09',
    chunk_088000: 'graphics_bank11_e760', chunk_08F100: 'graphics_bank11_f100', chunk_0A0000: 'graphics_bank14_c500',
    chunk_0AB180: 'palettes_bank15_b180', chunk_0ABA40: 'palettes_bank15_ba40', chunk_0AC940: 'graphics_bank15_ca40',
    chunk_0ACCC0: 'graphics_bank15_ccc0', chunk_0AF7C0: 'graphics_bank15_f7c0',
    chunk_0B0000: 'map_streams_16', chunk_0B8000: 'map_streams_17', chunk_0C0000: 'map_records', chunk_0C8000: 'town_tables',
    chunk_0D0000: 'command_pool_bank1a', chunk_0D8000: 'command_pool_bank1b', chunk_0E0000: 'command_pool_bank1c',
    chunk_0E2E22: 'name_tables', chunk_0E8000: 'event_scripts', chunk_0F0000: 'display_objects', chunk_0F8000: 'bank1f_tail_block',
};
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8')).system;
const parts = [];
for (const [b, blk] of Object.entries(blocks)) for (const [n, p] of Object.entries(blk.parts)) parts.push({ block: b, name: n, ...p });
parts.sort((a, b) => a.start - b.start);
// label at an offset: a part start, a jp/names entry, or a generated name with the offset as suffix in the extracted text
const labelAt = new Map();
for (const p of parts) labelAt.set(p.start, p.name);
for (const f of readdirSync('jp/names')) for (const [o, n] of Object.entries(JSON.parse(readFileSync('jp/names/' + f, 'utf8')))) if (!labelAt.has(+o)) labelAt.set(+o, n);
for (const f of readdirSync('extracted/system').filter(f => f.endsWith('.asm'))) for (const m of readFileSync('extracted/system/' + f, 'utf8').matchAll(/^([A-Za-z_]\w*_([0-9A-F]{6}))\s/gm)) if (!labelAt.has(parseInt(m[2], 16))) labelAt.set(parseInt(m[2], 16), m[1]);
const split = [], move = [], rename = [];
const bankOf = o => o >> 15;
MODULES.forEach(([start, name, note], i) => {
    const first = i === 0 || bankOf(MODULES[i - 1][0]) !== bankOf(start);
    const owner = parts.find(p => start >= p.start && start < p.end);
    if (!owner) throw new Error(`no part at ${start.toString(16)}`);
    if (first) { rename.push({ op: 'rename', block: owner.block, to: name, note }); return; }
    const label = labelAt.get(start);
    if (!label) throw new Error(`no label at ${start.toString(16)}`);
    // a part cut before in this spec: the cut lies in the last piece, named by the label of the previous cut
    const prev = split.filter(s => s.at > owner.start && s.at < start && s.at < owner.end).pop();
    if (owner.start !== start) split.push({ op: 'split-part', part: prev ? prev.name : owner.name, at: start, name: label });
    const next = MODULES[i + 1] && bankOf(MODULES[i + 1][0]) === bankOf(start) ? MODULES[i + 1][0] : (bankOf(start) + 1) << 15;
    const inside = parts.filter(p => p.block === owner.block && p.end > start && p.start < next).map(p => p.start === start || p.start > start ? p.name : null).filter(Boolean);
    if (owner.start !== start) inside.unshift(label);
    move.push({ op: 'move-part', parts: [...new Set(inside)], to: name, create: { group: 'system' }, note });
});
for (const [from, to] of Object.entries(RENAME)) if (blocks[from]) rename.push({ op: 'rename', block: from, to });
const out = (f, s) => writeFileSync('plans/mapping/specs/' + f, JSON.stringify(s, null, 2) + '\n');
// once applied, a rerun finds nothing to cut or move: keep the specs that were applied
if (split.length) out('p9-modules-split.json', split);
if (move.some(m => m.parts.length)) out('p9-modules-move.json', move); out('p9-blocks-rename.json', rename);
console.log(`${split.length} cuts, ${move.length} new blocks, ${rename.length} renames`);
