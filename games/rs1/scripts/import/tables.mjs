// Phase 5.1: rs1-baserom registered tables -> jp/structs.json and a blocks spec (plans/mapping/specs/p5-tables.json) of
// `split-part` (carve a table out of a larger Phase 1 part) and `type` operations, for `npm run blocks`.
//
// Sources: ../rs1-baserom/db-jp/tables/index.json (offsets, strides, counts), character layout-v1 from rs1's
// src/lib/characters.mjs (+0 sex/hand, +1 HP word, +3 parents, +7..+14 the eight base stats, +58 defense, +59 weight),
// display-objects.json (tile records: tile row, flags/arg byte, word) and event-scripts.json (record sizes).
// Fields rs1 has not decoded stay Byte or Binary(n); a struct only fixes the record size and the decoded fields.
// The overlapping "indexed views" (display-object attr / byte map / descriptor) stay Binary.
// Words that are pointers stay Word here; Phase 5.2 turns them into label references.
//
// usage: node scripts/import/tables.mjs; npm run blocks -- plans/mapping/specs/p5-tables.json (--dry-run first)
import { readFileSync, writeFileSync } from 'node:fs';

const bytes = n => Array(n).fill('Byte');
const structs = {
    // 64 bytes: sex/hand, HP, parents, 3 bytes, 8 base stats (str vit dex agi int wil cmp chr), 43 undecoded bytes, defense, weight, 4 bytes
    'character': { types: ['Byte', 'Word', 'Byte', 'Binary(3)', ...bytes(8), 'Binary(2B)', 'Byte', 'Byte', 'Binary(4)'] },
    // 46 bytes = 23 words (rs1 recordWords)
    'display-object-lookup-block': { types: Array(23).fill('Word') },
    // tile row; flags (bits 4-7 >> 3) and arg (bits 0-3); word
    'display-object-tile-record': { types: ['Byte', 'Byte', 'Word'] },
    'event-record': { types: bytes(12) },
    'event-aux': { types: bytes(5) },
    'spell-entry': { types: bytes(12) },
    'event-block-record': { types: bytes(12) },
    // town blocks (scripts/import/town.mjs): country id, condition mask, tile H, tile V, the 10-byte map label, parameter,
    // kind (0x00-0x0C = event-script index, 0x0D = map transition); a list ends with an 0xFF byte
    'town-block': { delimiter: 255, types: ['Byte', 'Byte', 'Byte', 'Byte', 'TownString(A)', 'Byte', 'Byte'] },
    // country label (+0 = 0xFE, +1 = character count) or town symbol (+0 = condition mask): +2 tile H, +3 tile V,
    // +4 OAM tile; a list ends with an 0xFF byte
    'country-symbol': { delimiter: 255, types: bytes(5) },
};

// [part to cut from, offset, end, name, type]; a name equal to the part keeps the part's start
const tables = [
    ['character_table', 0x0F2208, 0x0F3108, 'character_table', 'character'],
    ['command_pool_boundary', 0x0E261E, 0x0E2E22, 'command_pool_boundary', 'Word'],
    ['display_object_lookup', 0x0F0000, 0x0F0008, 'display_object_lookup', 'Byte'],
    ['display_object_lookup', 0x0F0008, 0x0F0028, 'display_object_lookup_buckets', 'Word'],
    ['display_object_lookup', 0x0F0028, 0x0F0308, 'display_object_lookup_blocks', 'display-object-lookup-block'],
    ['display_object_lookup', 0x0F0308, 0x0F0408, 'display_object_lookup_words', 'Word'],
    ['display_object_pointers', 0x0F50F8, 0x0F52FA, 'display_object_pointers', 'Word'],
    ['display_object_records', 0x0F3DE8, 0x0F3E68, 'display_object_records', 'display-object-tile-record'],
    ['event_script_table', 0x0E8000, 0x0E801C, 'event_script_table', 'Word'],
    ['event_script_secondary_table', 0x0E801C, 0x0E8050, 'event_script_secondary_table', 'Word'],
    ['event_record_table', 0x0ED900, 0x0EDF00, 'event_record_table', 'event-record'],
    ['event_aux_table', 0x0EDF00, 0x0EE180, 'event_aux_table', 'event-aux'],
    ['spell_entry_table', 0x0EE180, 0x0EE540, 'spell_entry_table', 'spell-entry'],
    ['event_block_table', 0x0EE540, 0x0EF140, 'event_block_table', 'event-block-record'],
    ['event_word_table', 0x0EF140, 0x0EF340, 'event_word_table', 'Word'],
];

const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const parts = new Map();
for (const g of Object.values(blocks)) for (const b of Object.values(g)) for (const [n, p] of Object.entries(b.parts)) parts.set(n, p);

const spec = [];
for (const [from, start, end, name, type] of tables) {
    // re-run after the spec was applied: the table is already its own part
    const own = parts.get(name);
    if (own && own.start === start && own.end === end) { spec.push({ op: 'type', part: name, type, note: `rs1 table ${name}` }); continue; }
    const p = parts.get(from);
    if (!p || start < p.start || end > p.end) throw new Error(`${name}: ${start.toString(16)}..${end.toString(16)} is not inside ${from}`);
    if (name !== from) spec.push({ op: 'split-part', part: from, at: start, name, note: `rs1 table at 0x${start.toString(16).toUpperCase()}` });
    else if (start !== p.start) throw new Error(`${name} must start its part`);
    if (end < p.end && !tables.some(t => t[0] === from && t[1] === end)) spec.push({ op: 'split-part', part: name, at: end, name: `binary_${end.toString(16).toUpperCase().padStart(6, '0')}`, note: `rest after ${name}` });
    spec.push({ op: 'type', part: name, type, note: `rs1 table ${name}` });
}
// splits first (a type op on a part that a later split cuts would type both halves)
// several cuts of one part: cut from the end first, so each cut lies inside the part that still has the name
spec.sort((a, b) => (a.op === 'type') - (b.op === 'type') || (a.op === 'split-part' ? b.at - a.at : 0));

writeFileSync('jp/structs.json', JSON.stringify(structs, null, 2).replace(/\[\n\s+("[^\]]*?)\n\s+\]/g, (m, inner) => '[ ' + inner.split(/,\n\s+/).join(', ') + ' ]') + '\n');
writeFileSync('plans/mapping/specs/p5-tables.json', JSON.stringify(spec, null, 2) + '\n');
console.log(`${Object.keys(structs).length} structs, ${spec.length} operations (${spec.filter(s => s.op === 'split-part').length} splits, ${spec.filter(s => s.op === 'type').length} types)`);
