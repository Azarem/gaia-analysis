// Writes docs/walkthrough/places.md (chests, people, texts, enemies per scene) and docs/walkthrough/item-locations.md
// (where each item is found or sold) from the ROM: event lists (map entry +17), trigger lists (+14), spawn lists (+11),
// chest contents words_055576, person texts text_table_050010, shop lists. Scene names from us/groups.json.
// usage: node --env-file=.env.local scripts/analysis/place-catalog.mjs [--flags]   (--flags prints who sets and tests each flag)
import { readFileSync, writeFileSync } from 'fs';
import { decode, type, subs } from './text-codec.mjs';

const rom = readFileSync(process.env.ROM_PATH);
const word = (a) => rom[a] | (rom[a + 1] << 8);
const long = (a) => (word(a) | (rom[a + 2] << 16)) & 0x3FFFFF;
const hex = (n, w = 2) => n.toString(16).toUpperCase().padStart(w, '0');
const KINDS = ['item', 'weapon', 'helmet', 'armor', 'shield', 'accessory', 'jade', 'key', 'magic'];
const recordOf = (w) => long(long(0x060000 + 3 * (3 + (w >> 8))) + 3 * (w & 0x7F));
const clean = (s) => s.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
const itemName = (w) => (w >> 8 >= KINDS.length ? '$' + hex(w, 4) : clean(decode(rom, long(recordOf(w))).text));

// what a text does, by its routine numbers [FN:n]
const DOES = { 0x08: 'inn (Arcs)', 0x09: 'inn (Toronto)', 0x0F: 'save', 0x10: 'save', 0x2F: 'arena', 0x32: 'gives Stop', 0x33: 'takes Dragon Scale', 0x34: 'takes Silver Plaque', 0x35: 'gives Sapphire', 0x36: 'takes Sapphire', 0x37: 'gives X-Ray Glasses', 0x38: 'poisons', 0x39: 'gives Ice', 0x3A: 'gives Phaser', 0x3C: 'gives Life Jade', 0x3F: 'takes key $3F', 0x6A: 'scene change' };
for (const [what, base] of [['weapons', 0x15], ['armor', 0x1A], ['items', 0x1F], ['magic', 0x24], ['jades', 0x29]]) {
  for (let i = 0; i < 5; i++) DOES[base + i] = `sells ${what} (\`[${type.commands.FN.subNames[base + i]}]\`)`;
}
const idOf = Object.fromEntries(Object.entries(type.commands).map(([name, c]) => [name, c.id]));

// follows every branch of a text: first words, routines, flags
function follow(start) {
  const seen = new Set(), todo = [start];
  const r = { first: '', does: new Set(), set: new Set(), clear: new Set(), test: new Set() };
  while (todo.length) {
    const at = todo.shift();
    if (seen.has(at) || seen.size > 200) continue;
    seen.add(at);
    const { text } = decode(rom, at, at + 4000);
    for (const m of text.matchAll(/\[([A-Za-z0-9]+)(?::([^\]]*))?\]/g)) {
      const sub = subs.get(m[1]); // [ShopItems1] = [FN:1F]
      const id = idOf[sub?.[0] ?? m[1]], v = [...(sub ? [sub[1]] : []), ...(m[2] ? m[2].split(',') : [])].map((x) => parseInt(x, 16));
      if (id === 0xF6 && DOES[v[0]]) r.does.add(DOES[v[0]]);
      if (id === 0xFB || id === 0xFC) r.test.add(v[0]);
      if (id === 0xFD) r.clear.add(v[0]);
      if (id === 0xFE) r.set.add(v[0]);
      if (id !== 0xF6) for (const x of v) if (x > 0xC00000) todo.push(x & 0x3FFFFF);
    }
    r.first ||= clean(text);
  }
  if (r.first.length > 60) r.first = r.first.slice(0, 57).replace(/\s\S*$/, '') + ' …';
  return r;
}

const names = Object.assign({}, ...['00', '01', '02', '03', '14'].map((b) => JSON.parse(readFileSync(`us/names/bank${b}.json`, 'utf8'))));
const typeName = (n) => { const h = names[long(0x016E01 + 3 * n)]; return h?.startsWith('Spawn') ? h.slice(5) : 'Type' + hex(n); };

const scenes = new Map();
for (const g of Object.values(JSON.parse(readFileSync('us/groups.json', 'utf8')))) {
  for (const [name, s] of Object.entries(g.scenes)) scenes.set(/C6:(\w{4})/.exec(s.description)[1], { name, area: g.description, spawn: new Set(), event: new Set(), trigger: new Set() });
}
for (const e of JSON.parse(readFileSync('plans/mapping/mesen2-results/map-entries.json', 'utf8')).entries) {
  const s = scenes.get(e.room.slice(2));
  s.spawn.add(parseInt(e.p018E, 16) & 0x3FFFFF);
  s.event.add(parseInt(e.pB9, 16) & 0x3FFFFF);
  s.trigger.add(parseInt(e.pB6, 16) & 0x3FFFFF);
}
const records = (a, size) => { const l = []; for (; word(a) !== 0xFFFF; a += size) l.push(a); return l; };
const cell = (k) => '$' + hex(word(k), 4);
const found = new Map();
const addItem = (w, t) => { const k = w & 0xF7F; if (!found.has(k)) found.set(k, new Set()); found.get(k).add(t); };
const flags = new Map();
const addFlags = (r, who) => {
  for (const kind of ['set', 'clear', 'test']) for (const n of r[kind]) {
    if (!flags.has(n)) flags.set(n, { set: new Set(), clear: new Set(), test: new Set() });
    flags.get(n)[kind].add(who);
  }
};
const flagText = (r) => ['test', 'set', 'clear'].filter((k) => r[k].size).map((k) => `${k}s ${[...r[k]].sort((a, b) => a - b).join(' ')}`).join('; ') || '–';
const table = (head, rows) => (rows.length ? `\n| ${head.join(' | ')} |\n|${'---|'.repeat(head.length)}\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n` : '');

let doc = `# Places: chests, people, texts and enemies

Written by \`scripts/analysis/place-catalog.mjs\` from the ROM; the scenes are those of [areas-and-scenes.md](../areas-and-scenes.md), the step-by-step route is [walkthrough.md](walkthrough.md). The source of every fact here is the ROM.

- A scene has several event lists, so a chest or person can appear in more than one of them; each is shown once.
- "Cell" is the raw position word of the record.
- Chest n sets flag 200 + n when it is opened (\`ChestOpen\`); its content is entry n of \`words_055576\`.
- A person is one number of \`text_table_050010\`. "Begins with" is the first text found in its branches; the flags are those its texts test, set or clear.
- Objects are the types of [object-types.md](../code/object-types.md), with the number of records in all spawn lists of the scene.
`;
let area = '';
const count = { chests: new Set(), people: new Set(), texts: new Set() };
for (const s of scenes.values()) {
  if (s.area !== area) { area = s.area; doc += `\n## ${area}\n`; }
  const chests = new Map(), people = new Map(), texts = new Map(), objects = new Map();
  for (const l of s.event) for (const k of records(l, 7)) {
    if (rom[k + 2] === 0x01) {
      const n = rom[k + 3], w = word(0x055576 + 2 * n);
      chests.set(n, [n, `${itemName(w)} (${KINDS[w >> 8] ?? '?'})`, cell(k)]);
      addItem(w, `chest ${n} in \`${s.name}\``);
      count.chests.add(n);
    }
    if (rom[k + 2] === 0x06) {
      const n = rom[k + 4], r = follow(long(0x050010 + 3 * n));
      if (!people.has(n)) people.set(n, { cells: new Set(), r });
      people.get(n).cells.add(cell(k));
      addFlags(r, `person ${n} in \`${s.name}\``);
      count.people.add(n);
    }
  }
  for (const l of s.trigger) for (const k of records(l, 7)) if (rom[k + 2] === 0x02) {
    const at = long(k + 4), r = follow(at);
    texts.set(at, [cell(k), r.first || '–', [...r.does].join(', ') || '–', flagText(r)]);
    addFlags(r, `text at ${cell(k)} in \`${s.name}\``);
    count.texts.add(at);
  }
  for (const l of s.spawn) for (const k of records(l, 6)) if (rom[k + 2] !== 0 && rom[k + 2] !== 0x38) objects.set(rom[k + 2], (objects.get(rom[k + 2]) ?? 0) + 1);
  if (!chests.size && !people.size && !texts.size && !objects.size) continue;
  doc += `\n### ${s.name}\n`;
  if (objects.size) doc += `\nObjects: ${[...objects].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${typeName(t)} ${n}`).join(', ')}.\n`;
  doc += table(['Chest', 'Content', 'Cell'], [...chests.values()].sort((a, b) => a[0] - b[0]));
  doc += table(['Person', 'Cell', 'Begins with', 'Does', 'Flags'], [...people].sort((a, b) => a[0] - b[0]).map(([n, p]) => [n, [...p.cells].join(' '), p.r.first || '–', [...p.r.does].join(', ') || '–', flagText(p.r)]));
  doc += table(['Text at cell', 'Begins with', 'Does', 'Flags'], [...texts.values()]);
}

// shop lists in ROM order: items, weapons, armor, magic, jades
const listCode = (s) => [0x1F, 0x15, 0x1A, 0x24, 0x29][Math.floor(s / 5)] + (s % 5);
for (let s = 0; s < 25; s++) for (let i = 0; i < 16; i++) {
  const at = 0x0183C2 + 0x40 * s + 4 * i, w = word(at), f = word(at + 2);
  if (w && f !== 1) addItem(w, `shop \`${hex(listCode(s))}\`${f === 2 ? '' : ` after flag ${f}`}`);
}
let items = `# Where each item is

Written by \`scripts/analysis/place-catalog.mjs\` from the ROM: chests ([places.md](places.md)) and shop lists ([shops-and-arena.md](../code/shops-and-arena.md)). The shop number is the number of the text code (\`[ShopWeapons1]\` = 15, [text.md](../code/text.md)) that opens the list; lists that hold only filler goods are included. Gifts from people are in the "Does" column of places.md. Enemy drops are not listed.
`;
KINDS.forEach((kind, k) => {
  const rows = [...found].filter(([w]) => w >> 8 === k).sort((a, b) => a[0] - b[0]).map(([w, t]) => [`\`${hex(w & 0xFF)}\``, itemName(w), word(recordOf(w) + 6), [...t].join('; ')]);
  if (rows.length) items += `\n## ${kind[0].toUpperCase()}${kind.slice(1)}\n${table(['Id', 'Name', 'Price', 'Where'], rows)}`;
});
writeFileSync('docs/walkthrough/places.md', doc);
writeFileSync('docs/walkthrough/item-locations.md', items);
if (process.argv.includes('--flags')) {
  for (const [n, u] of [...flags].sort((a, b) => a[0] - b[0])) console.log(n, Object.entries(u).filter(([, x]) => x.size).map(([k, x]) => `${k}: ${[...x].join(', ')}`).join(' | '));
}
console.error(Object.fromEntries(Object.entries(count).map(([k, v]) => [k, v.size])));
