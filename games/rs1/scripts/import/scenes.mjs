// Scenes: one group per area (the area-name id at byte 7 of a map record, the id the save screen shows; names from
// rs1-baserom tools/save-editor/area-names.csv, the JP table at $1C:ED40), one scene per bank-$18 map record.
// Writes jp/groups.json and the `npm run blocks` specs that cut every record into its sections (see
// scripts/analysis/map-records.mjs), move each record to a block of its scene, give the block a pointer base (its stream
// words are offsets from $16:8000, so bank $16 and $17 read as one 64 KB span), type the sections, and turn the map
// streams of banks $16/$17 into files of the scene that uses them first.
// usage: node --env-file=.env.local scripts/import/scenes.mjs [--groups-only]
//   --groups-only: write jp/groups.json only (the specs read jp/blocks.json, so after they are applied they change)
//   -> jp/groups.json, plans/mapping/specs/p10-scenes-{split,move,set,types,streams}.json
import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from '../analysis/map-records.mjs';
import { WORLD } from './world-regions.mjs';

const AREAS = [
    'melvir|Melvir|メルビル', 'mazewood|Mazewood|迷いの森', 'aurefont|Aurefont|ゴールドマイン', 'loban|Loban|ローバーン',
    'bayre_plateau|Bayre Plateau|ベイルこうげん', 'bruelle|Bruelle|ブルエーレ', 'iron_rock|Iron Rock|アイアンロック',
    'pirates_coast|Pirates\' Coast|パイレーツコースト', 'coral_sea|Coral Sea|サンゴ海', 'mask_isle|Mask Isle|マスク島',
    'kant_isle|Kant Isle|カント島', 'godongo|Godongo|ゴドンゴ', 'jungle|Jungle|ジャングル', 'oapu|Oapu|ウェイプ',
    'jelton|Jelton|ジェルトン', 'mt_tomae|Mt. Tomae|トマエ火山', 'plains|Plains|そうげん', 'jewel_beast|Jewel Beast|ジュエルビースト',
    'cave|Cave|どうくつ', 'dungeon|Dungeon|ダンジョン', 'ne_village|NE Village|ほくとうのむら', 'north_village|North Village|きたのむら',
    'weston|Weston|ウエストエンド', 'vampire|Vampire|バンパイア', 'new_road|New Road|ニューロード',
    'south_estamir|South Estamir|みなみエスタミル', 'copper_pass|Copper Pass|コパーとうげ', 'tarmitta|Tarmitta|タルミッタ',
    'assassins_guild|Assassins\' Guild|アサシンギルド', 'lake_malar|Lake Malar|マラル湖', 'mirsaburg|Mirsaburg|ミルザブール',
    'monsters|Monsters|モンスター', 'weiserheim|Weiserheim|バイゼルハイム', 'constance|Constance|コンスタンツ',
    'eugenstadt|Eugenstadt|オイゲンシュタット', 'theodore|Theodore|テオドール', 'valhalland|Valhalland|バルハラント',
    'northpoint|Northpoint|ノースポイント', 'kaklim_desert|Kaklim Desert|カクラムさばく', 'old_castle|Old Castle|オールドキャッスル',
    'uro|Uro|ウロ', 'galessa_steppes|Galessa Steppes|ガレサステップ', 'mt_scurve|Mt. Scurve|スカーブ山',
    'crystal_city|Crystal City|クリスタルシティ', 'crystal_lake|Crystal Lake|クリスタルレイク', 'altours|Altours|アルツール',
    'isthmus|Isthmus|イスマス', 'yeoville|Yeoville|オービル', 'great_pit|Great Pit|グレートピット', 'isle_of_evil|Isle of Evil|魔の島',
    'water_d_temple|Water D. Temple|水竜の神殿', 'underworld|Underworld|めいふ', 'giants_village|Giants\' Village|巨人のさと',
    'under_desert|Under Desert|さばくのちか', 'twinmoon_temple|Twinmoon Temple|月のしんでん', 'silvers_cave|Silver\'s Cave|シルバーのどうくつ',
    'dinosaur_nest|Dinosaur Nest|きょうりゅうのす', 'geckling_village|Geckling Village|ゲッコぞくのむら',
    'taralian_village|Taralian Village|タラールぞくのむら', 'melvir_sewer|Melvir Sewer|メルビルげすい',
    'estamir_sewer|Estamir Sewer|エスタミルげすい', 'sekhet_palace|Sekhet Palace|セケトきゅうでん', 'gatos_village|Gato\'s Village|ガトのむら',
    'frozen_lake|Frozen Lake|とうけつこ', 'west_cave|West Cave|にしのどうくつ', 'south_cave|South Cave|みなみのどうくつ',
    'east_cave|East Cave|ひがしのどうくつ', 'treasure_hole|Treasure Hole|ざいほうのあな', 'north_estamir|North Estamir|きたエスタミル',
].map((s, i) => [i, s]);
AREAS.push([0x4D, 'merchant_ship|Merchant Ship|しょうせん'], [0x4E, 'last_dungeon|Last Dungeon|ラストダンジョン'], [0x4F, 'final_trial|Final Trial|さいごのしれん']);
const AREA = new Map(AREAS.map(([id, s]) => { const [slug, en, jp] = s.split('|'); return [id, { slug, en, jp }]; }));

const rom = readFileSync(process.env.ROM_PATH);
const T = 0xC0000, RECORDS_END = 0xC7E00, ORIGIN = 0xB0000;
const w = o => rom[o] | rom[o + 1] << 8;
const hex = (n, d = 4) => n.toString(16).toUpperCase().padStart(d, '0');
const cpu = o => `$${hex(o >> 15, 2)}:${hex((o & 0x7FFF) + 0x8000)}`;
const nIdx = (w(T) - 0x8000) / 2;
const index = []; for (let i = 0; i < nIdx; i++) index.push(w(T + i * 2));
// entrances: map id $0500 + i -> word (flags << 12 | record index), word coordinates
const entrances = new Map();
for (let i = 0; i < 1024; i++) { const e = w(0xCE800 + i * 4); if (!e && !w(0xCE802 + i * 4)) continue; const k = e & 0xFFF; (entrances.get(k) ?? entrances.set(k, []).get(k)).push(0x500 + i); }

const starts = [...new Set(index)].sort((a, b) => a - b).map(p => T + (p & 0x7FFF));
const recs = starts.map((s, i) => {
    const r = parse(s), next = starts[i + 1] ?? RECORDS_END;
    const idx = index.map((p, k) => (T + (p & 0x7FFF) === s ? k : -1)).filter(k => k >= 0);
    return { ...r, next, idx, part: `map_record_${hex(s - T + 0x8000)}`, overlap: r.end > next, maps: idx.flatMap(k => entrances.get(k) ?? []) };
});
// a record whose header runs into the next record (they share bytes) belongs with that next record
recs.forEach((r, i) => { r.owner = r.overlap ? recs[i + 1] : r; });
for (let i = recs.length - 1; i >= 0; i--) if (recs[i].overlap) recs[i].owner = recs[i].owner.owner;

// scenes: per area, in index order
const groups = {}, sceneOf = new Map();
const byArea = new Map();
for (const r of recs.filter(r => !r.overlap)) { const a = AREA.get(r.area); if (!a) throw new Error(`area ${hex(r.area, 2)} of ${r.part}`); (byArea.get(a.slug) ?? byArea.set(a.slug, []).get(a.slug)).push(r); }
for (const [id, a] of AREA) {
    const list = (byArea.get(a.slug) ?? []).sort((x, y) => x.idx[0] - y.idx[0]);
    if (!list.length) continue;
    const scenes = {};
    list.forEach((r, k) => {
        const name = `${a.slug}_${String(k + 1).padStart(2, '0')}`;
        const shared = recs.filter(o => o.overlap && o.owner === r);
        const maps = [...r.maps, ...shared.flatMap(o => o.maps)].sort((x, y) => x - y);
        scenes[name] = {
            id: r.idx[0],
            description: `map record ${cpu(r.start)} (index ${r.idx.map(k => '$' + hex(k, 2)).join(', ')}${shared.length ? `; also ${shared.map(o => cpu(o.start) + ' (index ' + o.idx.map(k => '$' + hex(k, 2)).join(', ') + ', shares bytes)').join(', ')}` : ''}); map ids ${maps.map(m => '$' + hex(m)).join(', ') || 'none'}`,
        };
        sceneOf.set(r, { group: a.slug, scene: name });
    });
    groups[a.slug] = { prefix: a.slug.split('_').map(x => x[0]).join('').slice(0, 2).padEnd(2, a.slug[1]), description: `${a.en} (${a.jp}), area-name id $${hex(id, 2)}`, scenes };
}
for (const r of recs.filter(r => r.overlap)) sceneOf.set(r, sceneOf.get(r.owner));
groups.world_map = { prefix: 'wm', description: 'The world map: one scene per region screen (map_number $1681, table $19:8000); regions $05-$07 and $0A have no map of their own', scenes: Object.fromEntries(WORLD.map(([n, slug, towns]) => [`world_${slug}`, { id: 0x400 + n, description: `world map region $${hex(n, 2)}: ${towns}` }]).concat([['world_tables', { id: 0x410, description: 'the region table ($19:8000), town blocks and country symbols every region reads' }]])) };
groups.title = { prefix: 'ti', description: 'The title screen (the Romancing SaGa logo, NEW GAME / LOAD): its graphics, tilemaps and palettes at $03:BC77-$03:FFFF, read by the bank-$03 code in system/engine', scenes: { title_screen: { id: 0x500, description: 'title screen assets, loaded by the bank $03 title code' } } };
const SYSTEM = ['graphics', 'battle_sprites', 'field_sprites', 'map_tiles', 'palettes', 'audio', 'engine', 'events', 'field', 'display_objects', 'text'];
const SYSTEM_TEXT = { engine: 'boot, NMI/IRQ, the bank entry points and shared helpers', events: 'the event interpreter and the event scripts', field: 'the field map engine, the map record index and the field tables', display_objects: 'display objects (actors and sprites): their code, records and lookup tables', text: 'the command pool text banks, their indexes, the name tables and their reader' };
groups.system = { prefix: 'sy', description: 'Engine code and data shared by every scene', scenes: Object.fromEntries(SYSTEM.map((s, i) => [s, { id: 0x300 + i, description: SYSTEM_TEXT[s] ?? `shared ${s.replace('_', ' ')}` }])) };
writeFileSync('jp/groups.json', JSON.stringify(groups, null, 4) + '\n');
if (process.argv.includes('--groups-only')) { console.log(`${Object.keys(groups).length} groups`); process.exit(0); }

// specs
const split = [], move = [], set = [], types = [], streams = [];
// the bank-$18 index stays in system; the lookup table at $18:FE00 gets its own block (a block's parts must be contiguous)
move.push({ op: 'move-part', parts: ['bank18_lookup_table'], to: 'map_lookup_table', create: { group: 'system' } });
const SECTION = { colour: 'map-colour', colour_bytes: 'map-colour-bytes', tiles: 'map-tiles', objects: 'map-objects', fe_ff: 'map-event-pair', triggers: 'map-triggers', e6_e7: 'map-e6-pair' };
for (const r of recs) {
    const { group, scene } = sceneOf.get(r);
    const block = `${scene}_map`;
    const names = [r.part];
    if (!r.overlap) {
        let last = r.part;
        for (const s of r.sections.slice(1)) {
            if (s.name === 'objects') {
                split.push({ op: 'split-part', part: last, at: s.start, name: last = `${r.part}_object_set` });
                types.push({ op: 'type', part: last, type: 'Byte' }); names.push(last);
                split.push({ op: 'split-part', part: last, at: s.start + 1, name: last = `${r.part}_objects` });
                types.push({ op: 'type', part: last, type: 'map-object' }); names.push(last);
                continue;
            }
            split.push({ op: 'split-part', part: last, at: s.start, name: last = `${r.part}_${s.name}` });
            types.push({ op: 'type', part: last, type: SECTION[s.name] }); names.push(last);
        }
        if (r.end < r.next) { split.push({ op: 'split-part', part: last, at: r.end, name: last = `${r.part}_args` }); types.push({ op: 'type', part: last, type: 'Byte' }); names.push(last); }
        types.unshift({ op: 'type', part: r.part, type: 'map-header', labels: 'new' });
    } else types.push({ op: 'type', part: r.part, type: 'Byte', note: `header shares bytes with ${r.owner.part}` });
    const m = move.find(m => m.to === block);
    if (!m) move.push({ op: 'move-part', parts: names, to: block, create: { group, scene, createGroup: true } });
    else m.parts.push(...names);
}
// the block of a scene starts at its first part (a shared-bytes record comes before its owner)
for (const m of move.filter(m => m.op === 'move-part' && m.parts[0].startsWith('map_record_'))) {
    const first = Math.min(...m.parts.map(p => recs.find(r => p.startsWith(r.part) && (p === r.part || p[r.part.length] === '_')).start));
    set.push({ op: 'set', block: m.to, base: first - ORIGIN, note: `stream words are offsets from $16:8000` });
}
// streams: files of the scene that uses them first
const streamUser = new Map();
for (const r of recs.filter(r => !r.overlap)) for (const p of [r.streamA, r.streamB]) { const o = ORIGIN + p; if (!streamUser.has(o)) streamUser.set(o, r); }
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const streamParts = [];
for (const g of Object.values(blocks)) for (const blk of Object.values(g)) for (const [n, p] of Object.entries(blk.parts)) if (n.startsWith('map_stream_')) streamParts.push([n, p.start]);
for (const [n, s] of streamParts) {
    const r = streamUser.get(s);
    const where = r ? sceneOf.get(r) : { group: 'system', scene: 'map_tiles' };
    streams.push({ op: 'to-file', part: n, type: 'MapStream', ...where });
}
const out = (f, s) => writeFileSync('plans/mapping/specs/' + f, JSON.stringify(s, null, 2) + '\n');
move.push({ op: 'rename', block: 'map_records', to: 'map_record_index' });
out('p10-scenes-split.json', split); out('p10-scenes-move.json', move); out('p10-scenes-set.json', set); out('p10-scenes-types.json', types); out('p10-scenes-streams.json', streams);
console.log(`${Object.keys(groups).length} groups, ${recs.filter(r => !r.overlap).length} scenes (${recs.filter(r => r.overlap).length} records share bytes); ${split.length} cuts, ${move.length} blocks, ${types.length} types, ${streams.length} stream files (${streams.filter(s => s.group === 'system').length} without a user)`);
