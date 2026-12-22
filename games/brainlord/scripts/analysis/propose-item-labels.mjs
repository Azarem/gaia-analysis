// Makes names for the item, jade and character records and their texts from the names the ROM itself gives them:
// record `weapon_iron_sword`, its name text `name_iron_sword`, its description `about_iron_sword`.
// Writes a spec for `npm run names`. Records without a name text, and labels that already have a name, are left alone.
// Names from an earlier run with the same spec file are proposed again; where they change, `old` holds the earlier one.
// Also the menu words (`word_status`, `ask_is_this_ok`) and the messages of the debug menu.
// usage: node --env-file=.env.local scripts/analysis/propose-item-labels.mjs <spec.json>   (needs a fresh `npm run extract:lt`)
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { decode } from './text-codec.mjs';
const rom = readFileSync(process.env.ROM_PATH);
const long = (a) => rom[a] | (rom[a + 1] << 8) | (rom[a + 2] << 16);
const hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
const slug = (a) => decode(rom, a, a + 40).text.split('[END]')[0].replace(/\[(?!END)[^\]]*\]/g, ' ').toLowerCase()
  .replaceAll("'", '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const named = new Map();
for (const f of readdirSync('us/names')) for (const [a, n] of Object.entries(JSON.parse(readFileSync('us/names/' + f, 'utf8')))) named.set(+a, n);
// labels in use: address -> label as it is written now
const labels = new Map(), taken = new Set();
for (const f of readdirSync('extracted', { recursive: true }).filter((f) => f.endsWith('.asm'))) {
  for (const m of readFileSync('extracted/' + f, 'utf8').matchAll(/^([A-Za-z]\w*) *[\[{`#<]/gm)) {
    taken.add(m[1]); const a = /_([0-9A-F]{6})$/.exec(m[1]); if (a) labels.set(parseInt(a[1], 16), m[1]);
  }
}
const before = new Map();
if (existsSync(process.argv[2])) for (const e of JSON.parse(readFileSync(process.argv[2], 'utf8'))) if (named.get(e.address) === e.new) {
  before.set(e.address, e.new); named.delete(e.address); taken.delete(e.new); labels.set(e.address, e.note.split('; was ')[1]);
}
const spec = [], done = new Set();
function name(address, kind, base, why) {
  if (!base || done.has(address) || named.has(address) || !labels.has(address)) return;
  done.add(address);
  let n = `${kind}_${base}`; for (let i = 2; taken.has(n); i++) n = `${kind}_${base}_${i}`;
  taken.add(n); spec.push({ address, old: before.get(address) ?? null, new: n, note: `${why}; was ${labels.get(address)}` });
}
// [kind, table, entries]; every record starts with the name and the description
const TABLES = [
  ['item', 0x060177, 41], ['accessory', 0x0601F2, 10], ['key', 0x060210, 64], ['jade', 0x0602D0, 40], ['weapon', 0x060348, 31],
  ['armor', 0x0603A5, 10], ['helmet', 0x0603C3, 10], ['shield', 0x0603E1, 10], ['magic', 0x0603FF, 31],
];
// entry 0 of a table often repeats entry 1 as a filler, so it is named last
for (const [kind, table, count] of TABLES) for (let k = 1; k <= count; k++) {
  const r = long(table + 3 * (k % count)) & 0x3FFFFF; if (!r) continue;
  const t = long(r) & 0x3FFFFF, base = slug(t);
  const short = base.endsWith('_' + kind) ? base.slice(0, -kind.length - 1) : base; // key_ice, not key_ice_key
  name(r, kind, short, 'named after its own name text');
  name(t, 'name', base, 'by its content'); name(long(r + 3) & 0x3FFFFF, 'about', base, `description of ${kind} ${base}`);
}
// the names stored without dictionary words: fairies and companions, jades, places, arena fighters
const DIRECTORY = 0x060000;
for (let i = 0; i < 44; i++) {
  const r = long(DIRECTORY + 3 * i) & 0x3FFFFF, l = labels.get(r) ?? '';
  const at = l.startsWith('jade_stats') ? 4 : l.startsWith('character') ? 15 : -1; if (at < 0) continue;
  const t = long(r + at) & 0x3FFFFF, base = slug(t);
  name(r, l.startsWith('jade') ? 'jade_stats' : 'character', base, 'named after its own name text'); name(t, 'name', base, 'by its content');
}
for (const [a, l] of [...labels].sort((x, y) => x[0] - y[0])) if (a >= 0x12030D && a < 0x120527 && l.startsWith('text_')) name(a, 'name', slug(a), 'by its content');
// menu words ($D2:0527-$D2:0825; a question gets ask_), and the messages of the debug menu
for (const [a, l] of [...labels].sort((x, y) => x[0] - y[0])) {
  if (!l.startsWith('text_')) continue;
  const text = decode(rom, a, a + 60).text.split('[END]')[0], base = slug(a).split('_').slice(0, 4).join('_');
  if (a >= 0x120527 && a < 0x120825 && /[A-Za-z]{2}/.test(text) && !text.includes('The End')) name(a, text.trim().endsWith('?') ? 'ask' : 'word', base, 'menu word, by its content');
  if (a >= 0x1202AE && a < 0x1202F8) name(a, 'debug_message', base, 'message of the debug menu, by its content');
}
writeFileSync(process.argv[2], '[\n' + spec.map((e) => ' ' + JSON.stringify(e)).join(',\n') + '\n]\n');
console.log(spec.length, 'names,', spec.filter((e) => e.old && e.old !== e.new).length, 'changed since the last run');
for (const e of spec.filter((e) => /_\d+$/.test(e.new))) console.log(' numbered:', e.new, hex(e.address));
