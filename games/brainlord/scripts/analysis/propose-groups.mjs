// Writes us/groups.json, us/scenes.json and docs/areas-and-scenes.md. One scene per room header (64). The scene id is the
// position of the header in the ROM, counted from 1 (the game has no room id; gaia-core refuses 0). The numbers in G count from 0. Place names come from return_points_065B7B; what is not
// named there gets a neutral name. Facts per scene come from room-graph.mjs.
// usage: node --env-file=.env.local scripts/analysis/propose-groups.mjs
import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
const G = { // group: [prefix, description, { scene: id }]
  system: ['sy', 'Entered by code, not through a door', { start: 0, cutscene_065: 58, cutscene_house: 62, restaurant: 63 }],
  arcs: ['ar', 'Arcs', { arcs: 50, arcs_interiors: 52, arcs_interiors_b: 53 }],
  fields: ['fi', 'Fields between the places', { house_field: 43, house_interior: 54, field_2: 44, field_2_b: 45, field_3: 46, desert: 47, field_5: 48 }],
  tower: ['to', 'Tower of Light', { tower_1: 1, tower_2: 2, tower_3: 3, tower_3_b: 4, tower_4: 5, tower_boss: 59 }],
  ruins: ['ru', 'Abell Ruins', { ruins_1: 6, ruins_1_b: 7, ruins_2: 8, ruins_2_b: 9, ruins_3: 11, ruins_3_b: 10, ruins_3_c: 12, ruins_4: 13, ruins_boss: 60 }],
  toronto: ['tr', 'Toronto', { toronto: 51, toronto_interiors: 55, weapon_shop: 56, arena: 57 }],
  castle: ['ca', 'Ice Castle', { castle_1: 14, castle_1_b: 15, castle_1_c: 16, castle_2: 17, castle_2_b: 18, castle_2_c: 19, castle_2_d: 20, castle_3: 21, castle_3_b: 22, castle_3_c: 23, castle_4: 24, castle_4_b: 25, castle_5: 26, castle_6: 27, castle_boss: 28 }],
  droog: ['dr', 'Droog Volcano', { droog_1: 31, droog_1_b: 32, droog_2: 29, droog_2_b: 30, droog_3: 33, droog_3_b: 34, droog_4: 35, dragon: 36 }],
  worm: ['wo', 'Worm tunnel', { worm: 49 }],
  platinum: ['pl', 'Platinum Shrine', { platinum_1: 37, platinum_1_b: 38, platinum_2: 39, platinum_3: 40, platinum_3_b: 41, platinum_4: 42, platinum_boss: 61 }],
};
const facts = new Map();
for (const l of execFileSync(process.execPath, ['scripts/analysis/room-graph.mjs'], { encoding: 'utf8' }).trim().split('\n')) {
  const m = /^(\d+) (\w{6}) n=(\d+) \[(.*?)\] map=(\w+) -> (.*?) \| music (.*?) \|/.exec(l);
  facts.set(+m[1], { header: m[2], entries: +m[3], places: m[4], map: m[5], exits: m[6].split(' ').filter(Boolean).map((x) => +x.split('x')[0]), music: m[7].split(' ').filter(Boolean).map((x) => '$' + x.split('x')[0]) });
}
const fileAt = new Map(); // start -> name (us/files.json)
(function walk(o) { for (const [k, v] of Object.entries(o)) if (typeof v?.start === 'number') fileAt.set(v.start, k); else walk(v); })(JSON.parse(readFileSync('us/files.json', 'utf8')));
const nameOf = new Map();
for (const [, , s] of Object.values(G)) for (const [n, id] of Object.entries(s)) { if (nameOf.has(id)) throw new Error('twice ' + id); nameOf.set(id, n); }
if (nameOf.size !== facts.size) throw new Error('missing ' + [...facts.keys()].filter((i) => !nameOf.has(i)));
// Actors per scene: spawn list records (map entry +11) and persons (event type 06 in the lists of +17), each list once.
const rom = readFileSync(process.env.ROM_PATH), word = (a) => rom[a] | (rom[a + 1] << 8), long = (a) => (word(a) | (rom[a + 2] << 16)) & 0x3FFFFF;
const headers = [...facts.values()].map((f) => f.header);
const handlerNames = Object.assign({}, ...['00', '01', '02', '03', '14'].map((b) => JSON.parse(readFileSync(`us/names/bank${b}.json`, 'utf8'))));
const typeName = (n) => { const h = handlerNames[long(0x016E01 + 3 * n)]; return h?.startsWith('Spawn') ? h.slice(5) : '$' + n.toString(16).toUpperCase().padStart(2, '0'); };
const records = (a, size) => { const l = []; for (; word(a) !== 0xFFFF; a += size) l.push(a); return l; };
const empty = new Set([0x00, 0x38]); // empty handlers
const listsOf = new Map(headers.map((h) => [h, { spawn: new Set(), event: new Set(), none: 0 }]));
for (const e of JSON.parse(readFileSync('plans/mapping/mesen2-results/map-entries.json', 'utf8')).entries) {
  const l = listsOf.get(headers.find((h) => h.slice(2) === e.room.slice(2))); if (!l) throw new Error('no header ' + e.room);
  l.spawn.add(parseInt(e.p018E, 16) & 0x3FFFFF); l.event.add(parseInt(e.pB9, 16) & 0x3FFFFF);
}
const total = { lists: new Set(), actors: 0 };
const actors = (header) => {
  const { spawn, event } = listsOf.get(header), count = new Map(); let most = 0;
  for (const a of spawn) { let n = 0; for (const k of records(a, 6)) if (!empty.has(rom[k + 2])) { n++; count.set(rom[k + 2], (count.get(rom[k + 2]) ?? 0) + 1); } if (!total.lists.has(a)) { total.lists.add(a); total.actors += n; } most = Math.max(most, n); }
  let people = 0; for (const a of event) people += records(a, 7).filter((k) => rom[k + 2] === 6).length;
  const filled = [...spawn].filter((a) => records(a, 6).some((k) => !empty.has(rom[k + 2]))).length;
  return `${spawn.size} | ${filled} | ${most} | ${[...count].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${typeName(k)} ${n}`).join(', ') || 'none'} | ${people || '–'}`;
};
const groups = {}, scenes = [], doc = [], actorRows = [];
for (const [g, [prefix, description, s]] of Object.entries(G)) {
  groups[g] = { prefix, description, scenes: {} };
  doc.push(`\n## ${description}\n`, '| Scene | Id | Header | Map | Ways in | Named arrival points | Leads to | Music |', '|---|---|---|---|---|---|---|---|');
  for (const [n, id] of Object.entries(s)) {
    const f = facts.get(id), text = f.places.replace(/\(.*?\)/g, ',').replace(/,\s*/g, ', ').replace(/, $/, '');
    const d = `room header $C6:${f.header.slice(2)}${text ? '; the game calls it ' + text : ''}`;
    groups[g].scenes[n] = { id: id + 1, description: d };
    actorRows.push(`| \`${n}\` | ${actors(f.header)} |`);
    scenes.push({ group: g, index: id + 1, name: n, description: d });
    doc.push(`| \`${n}\` | ${id + 1} | \`$C6:${f.header.slice(2)}\` | \`${fileAt.get(parseInt(f.map, 16))}\` | ${f.entries} | ${f.places.replace(/\)/g, ') ').trim() || '–'} | ${f.exits.map((e) => nameOf.get(e)).join(', ') || '–'} | ${f.music.join(', ') || 'unchanged'} |`);
  }
}
writeFileSync('us/groups.json', JSON.stringify(groups, null, 4) + '\n');
writeFileSync('us/scenes.json', JSON.stringify(scenes, null, 4) + '\n');
writeFileSync('docs/areas-and-scenes.md', `# Areas and scenes

The game has no room id. It has 64 room headers ([room-loading.md](code/room-loading.md)), and 793 map entries that lead into them; one scene here is one header. The id is the position of the header in the ROM, counted from 1. This file, \`us/groups.json\` and \`us/scenes.json\` are written by \`scripts/analysis/propose-groups.mjs\`.

How the names were chosen:

- 39 arrival points carry a name in the ROM (\`return_points_065B7B\`), shown here with their tile position. Scenes follow these names.
- A header without a name of its own belongs to the area whose map it shares; \`_b\`, \`_c\`, \`_d\` mark further headers on the same map (what sets them apart is not worked out for each).
- \`arcs\` and \`toronto\` are the town maps: they carry no name, but their exits lead to the interiors that hold "Arcs" and "Toronto" (the return points of the inns) and to the fields, as in the guides.
- The names Tower of Light, Abell Ruins, Ice Castle, Droog Volcano and Platinum Shrine come from the guides. The floors agree with them: Tower 4, Ice Castle 6 with its boss on the sixth.
- \`castle_5\` and \`castle_6\` follow the order of the exits; the ROM names only Castle1–4.
- The boss scenes follow "Boss 1", "Boss 2", "Boss 3", "Dragon" and "Boss 5".
- \`start\`, \`cutscene_065\` and \`cutscene_house\` are set by code only. \`start\` is used at power-on and new game (\`$C0:0331\`, \`$C0:0C2F\`); its exact role is open.

The files of a room (\`us/files.json\`, \`extracted/<area>/<scene>\`) are sorted the same way: under a scene if only that scene, or headers on the same map, use them; under the area if several scenes do; under \`system\` with the name \`shared_…\` if several areas do. Scenes entered only by code do not count. \`map\` is the main layer, \`map_layer2\` the second one. The four \`cellprops\` files of the boss scenes are not used by any header; they are placed with the tile set they follow.

"Leads to" lists the scenes named by the exit records of the lists its entries use, most frequent first. Entries often share a list, so not every exit can be reached from every scene.
${doc.join('\n')}

## Actors per scene

Every map entry names one spawn list ([object-types.md](code/object-types.md) for the types, [room-loading.md](code/room-loading.md) for the records) and one event list. Each list counts once per scene; records whose type has an empty handler (\`$00\`, \`$38\`) do not count. ${total.lists.size} lists hold ${total.actors} actors. The arena replaces its list by the two fighters of the match, types \`$3C\` + fighter ([shops-and-arena.md](code/shops-and-arena.md)). A type without a name is shown by its number. "People" are the \`event_person\` records.

| Scene | Spawn lists | with actors | Most in one list | Actors in all lists | People |
|---|---|---|---|---|---|
${actorRows.join('\n')}
`);
