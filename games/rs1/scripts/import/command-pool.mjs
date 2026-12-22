// Phase 6.B3: the command pool (banks $1A-$1C, the dialogue and menu streams) as a gaia-core string type.
//
// The pool is 1,024 entries behind the boundary table at $1C:A620 (rs1-baserom src/lib/command-pool.mjs): word i is the
// start of entry i as the low 16 bits of its file offset, from 0xD0000 for entries below the split word at $1C:A61E
// ($036A = 874) and from 0xE0000 for the rest (bit 15 picks the odd bank of a pair). The table is cut in two blocks whose
// `base` makes gaia-core read each word as an offset from that origin (base = block start - origin), so every entry is a
// label and the table follows the text when it changes.
//
// Entry bytes (rs1-baserom src/lib/command-pool-spec.mjs, from the $A1AB dispatch table): $00-$03 switch the job to
// entry (op << 8 | byte) and end the stream, $1A restarts it, $3F is the kanji prefix (the NameString kanji dictionary),
// $40 is a sub-dispatch whose sub-command byte picks 0-4 more operands, the other bytes below $4C are commands with
// fixed operands, $4C and up are single-tile glyphs; $FF is the line break.
//
// Glyphs: the dialogue font is 1bpp in ROM, uploaded by $00:CA8C/$00:CAF7 with a shadow plane: 256 single tiles at
// file 0xAEFC0 (bank15_tiles_efc0) and 192 kanji of 2x2 tiles at 0xAD7C0 (bank15_tiles_d7c0, tile 0x100 + 4 * index,
// see $00:A50F). Render: scripts/analysis/tile-sheet.mjs. The single-tile codes are the NameString map except $F2-$FD,
// which the dialogue font draws differently from the name page (H, P, dakuten, 。, ー, ‥, ！ ？ ／ ： （ ）). The kanji
// font matches the name page below $80 but not above, so PoolString has its own kanji list, read from the font. Its
// $80-$BF rows hold 2x2 katakana (big names such as エロール); they are written as halfwidth katakana so they stay apart
// from the single-tile kana, and the second 海 ($7A) is the compatibility form 海 (U+FA45). An entry has no
// terminator: it ends at a switch or a restart, or runs on into the next entry. PoolString needs gaia-core's
// terminator-less string types and command `subTypes`.
//
// jp/config.json needs `pinnedLayout`: the table blocks and the rest of bank $1C must stay where they are.
//
// usage: node scripts/import/command-pool.mjs; npm run blocks -- plans/mapping/specs/p6-command-pool.json
import { readFileSync, writeFileSync } from 'node:fs';

const { OPCODES, SUBS } = await import('file:///C:/Work/rs1-baserom/src/lib/command-pool-spec.mjs');

const hex2 = v => v.toString(16).toUpperCase().padStart(2, '0');
const types = JSON.parse(readFileSync('jp/stringTypes.json', 'utf8'));
const name = types.NameString;

const commands = {};
for (const { op, operands } of OPCODES) {
    if (op === 0x3F) continue; // the kanji dictionary's command
    const bytes = Array(operands).fill('Byte');
    if (op <= 0x03) commands[`SW${op}`] = { id: op, types: bytes, halt: true };
    else if (op <= 0x0F) commands[`ENT${hex2(op)[1]}`] = { id: op, types: bytes };
    else if (op === 0x1A) commands.RST = { id: op, types: [], halt: true };
    else if (op === 0x1B) commands.JOB = { id: op, types: bytes };
    else if (op === 0x1E) commands.EVT = { id: op, types: bytes };
    else if (op === 0x40) {
        const subTypes = {};
        for (const s of SUBS) if (s.operands) subTypes[s.sub] = Array(s.operands).fill('Byte');
        commands.S = { id: op, types: ['Byte'], subTypes };
    } else if (op === 0x2F) commands.OP2F = { id: op, types: bytes, subTypes: { 63: ['Byte'] } }; // $2F $3F kk: a kanji
    else commands[`OP${hex2(op)}`] = { id: op, types: bytes };
}
commands.N = { id: 0xFF, types: [], newline: true };

const KANJI = [
    '火水土風光闇邪気魔幻術法頭体腕足', '首指盾力父母男女大地剣弓知精神鳥', '攻撃防御輪愛魅波竜影破睡生命戦士',
    '翔霧巨人迷森海湖月島山雷本死夢想', '必円舞流殺一文透明字震凍二国帝城', '乱主妻娘弟皇太子殿下上朝騎彗隊突',
    '日後私斬団敵飛東西南北金王射族領', '船公都夫兵星宮長軍中\uFA45号冷狂悪助',
    ['ｱ', 'ｲ', 'ｳ', 'ｴ', 'ｵ', 'ｶ', 'ｷ', 'ｸ', '恐', 'ｺ', 'ｻ', 'ｼ', 'ｽ', '盗', '界', 'ﾀ'],
    ['ﾁ', 'ﾂ', 'ﾃ', 'ﾄ', '雪', 'ﾆ', '道', '々', '敗', 'ﾊ', 'ﾋ', 'ﾌ', '名', '誉', 'ﾏ', 'ﾐ'],
    ['ﾑ', 'ﾒ', '物', 'ﾎ', 'ﾕ', '世', 'ﾗ', 'ﾘ', 'ﾙ', '十', 'ﾛ', '陸', 'ﾝ', '者', '陛', 'ｭ'],
    ['旅', 'ｰ', 'ｧ', 'ｻﾞ', '穴', 'ﾊﾞ', 'ｺﾞ', 'ｶﾞ', 'ﾋﾞ', 'ﾄﾞ', 'ｨ', '賊', '衝', '三', '段', '残'],
].flatMap(r => typeof r === 'string' ? [...r] : r);
if (KANJI.length !== 192 || new Set(KANJI).size !== 192) throw new Error('kanji list: 192 distinct entries expected');
const map = [...name.layers[0].map];
['Ｈ', 'Ｐ', '゛', '。', 'ー', '‥', '！', '？', '／', '：', '（', '）'].forEach((c, i) => { map[0xF2 + i] = c; });
for (const k of KANJI) if (map.includes(k)) throw new Error(`kanji ${k} is also a single-tile glyph`);

types.PoolString = {
    delimiter: '|',
    layers: [{ map }],
    commands,
    dictionaries: { kanji: { command: 0x3F, commandName: 'K', entries: KANJI } },
};

// stringTypes.json layout: maps and dictionary entries 16 to a line, other values on one line each
const fmt = (v, ind) => {
    const pad = ' '.repeat(ind);
    if (Array.isArray(v) && v.length > 16 && v.every(x => typeof x === 'string' || x === null)) {
        const rows = [];
        for (let i = 0; i < v.length; i += 16) rows.push(pad + '  ' + v.slice(i, i + 16).map(x => JSON.stringify(x)).join(', '));
        return '[\n' + rows.join(',\n') + '\n' + pad + ']';
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
        const inner = Object.entries(v);
        if (inner.every(([, x]) => x === null || typeof x !== 'object' || (Array.isArray(x) && x.length <= 16 && x.every(y => typeof y !== 'object'))) && JSON.stringify(v).length < 110)
            return JSON.stringify(v).replace(/":/g, '": ').replace(/,"/g, ', "');
        return '{\n' + inner.map(([k, x]) => `${pad}  ${JSON.stringify(k)}: ${fmt(x, ind + 2)}`).join(',\n') + '\n' + pad + '}';
    }
    return JSON.stringify(v);
};
writeFileSync('jp/stringTypes.json', fmt(types, 0) + '\n');

// blocks spec
const rom = readFileSync(process.env.ROM_PATH);
const SPLIT_WORD = 0xE261E, TABLE = 0xE2620;
const split = rom.readUInt16LE(SPLIT_WORD);
const indexB = TABLE + 2 * split;
const TABLE_END = TABLE + 2 * 1025;
// gaia-core writes a block's parts back to back and (pinnedLayout) keeps an unchanged block where it was: the parts of
// chunk_0E0000 after the table become a block of their own, so no block has a hole
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const tail = Object.entries(blocks.system.chunk_0E0000?.parts ?? {}).filter(([, x]) => x.start >= TABLE_END).map(([n]) => n);
const spec = [
    { op: 'split-part', part: 'command_pool_boundary', at: TABLE, name: 'command_pool_index_1a1b', to: 'pool_index_1a1b', create: { group: 'system' },
      note: 'entries 0-873: offsets from 0xD0000 (banks $1A/$1B)' },
    { op: 'split-part', part: 'command_pool_index_1a1b', at: indexB, name: 'command_pool_index_1c', to: 'pool_index_1c', create: { group: 'system' },
      note: `entries ${split}-1023 and the end word: offsets from 0xE0000 (bank $1C)` },
    { op: 'split-part', part: 'command_pool_index_1c', at: TABLE_END - 2, name: 'command_pool_index_end',
      note: 'the end word of the last entry; code reads it as $1C:AE20,X' },
    ...(tail.length ? [{ op: 'move-part', parts: tail, to: `chunk_0${TABLE_END.toString(16).toUpperCase()}`, create: { group: 'system' } }] : []),
    { op: 'set', block: 'pool_index_1a1b', base: TABLE - 0xD0000 },
    { op: 'set', block: 'pool_index_1c', base: indexB - 0xE0000 },
    { op: 'type', part: 'command_pool_1a', type: 'PoolString' },
    { op: 'type', part: 'command_pool_1b', type: 'PoolString' },
    { op: 'type', part: 'command_pool_1c', type: 'PoolString' },
    { op: 'type', part: 'command_pool_gap_1c_a614', type: 'PoolString' },
    { op: 'type', part: 'command_pool_index_1a1b', type: '&PoolString', labels: 'new' },
    { op: 'type', part: 'command_pool_index_1c', type: '&PoolString', labels: 'new' },
];
writeFileSync('plans/mapping/specs/p6-command-pool.json', JSON.stringify(spec, null, 2) + '\n');
console.log(`PoolString: ${Object.keys(commands).length} commands (+ kanji dictionary); split word ${split}; spec of ${spec.length} operations`);
