// Phase 5.0: the town blocks of bank $19 -> plans/mapping/specs/p5-town.json for `npm run blocks`.
//
// $19:8040 holds 16 pointers to the town-block lists of the 16 world maps, $19:8060 16 pointers to the
// country-label/town-symbol lists. The lists lie interleaved in $19:80D0-$19:85D1, each ending with an 0xFF byte
// (rs1-baserom db-jp/text.json: jp-town-blocks and countryTownSymbols). The spec cuts the Phase 1 part `town_blocks`
// into the two pointer tables, the zero fill, one part per list (`town_blocks_mapNN`, `country_symbols_mapNN`, typed
// with the structs of scripts/import/tables.mjs) and the rest, and types the pointer tables as pointers to the lists.
//
// usage: node --env-file=.env.local scripts/import/town.mjs; npm run blocks -- plans/mapping/specs/p5-town.json
import { readFileSync, writeFileSync } from 'node:fs';

const rom = readFileSync(process.env.ROM_PATH);
const hex6 = n => n.toString(16).toUpperCase().padStart(6, '0');
const cuts = [];   // [at, name, type]
cuts.push([0x0C8060, 'country_symbol_pointers', '&country-symbol']);
cuts.push([0x0C8080, 'binary_0C8080', null]);
let end = 0;
for (const [table, kind, stride, type] of [[0x0C8040, 'town_blocks', 16, 'town-block'], [0x0C8060, 'country_symbols', 5, 'country-symbol']]) {
    for (let map = 0; map < 16; map++) {
        const start = 0x0C8000 + rom.readUInt16LE(table + map * 2) - 0x8000;
        let o = start;
        while (rom[o] !== 0xFF) o += stride;
        end = Math.max(end, o + 1);
        cuts.push([start, `${kind}_map${map.toString(16).toUpperCase().padStart(2, '0')}`, type]);
    }
}
cuts.push([end, `binary_${hex6(end)}`, null]);
cuts.sort((a, b) => b[0] - a[0]);
const starts = new Set(cuts.map(c => c[0]));
if (starts.size !== cuts.length) throw new Error('two lists share a start');

const spec = cuts.map(([at, name]) => ({ op: 'split-part', part: 'town_blocks', at, name, note: `town data at $19:${(0x8000 + (at & 0x7FFF)).toString(16).toUpperCase()}` }));
for (const [, name, type] of cuts) if (type) spec.push({ op: 'type', part: name, type });
spec.push({ op: 'type', part: 'town_blocks', type: '&town-block', note: '16 pointers to the town-block lists of maps 0-15' });
writeFileSync('plans/mapping/specs/p5-town.json', JSON.stringify(spec, null, 2) + '\n');
console.log(`${cuts.length} cuts, ${spec.length - cuts.length} types; lists end at ${hex6(end)}`);
