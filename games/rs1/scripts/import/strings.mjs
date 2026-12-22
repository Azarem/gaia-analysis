// Phase 4: rs1-baserom name-page charset -> jp/stringTypes.json (`NameString`).
//
// Source: ../rs1-baserom/db-jp/charset/rs1-kana-kanji.json: 160 kana and 10 digits are one byte each (0x4D-0xF7),
// a kanji is the prefix byte 0x3F followed by its index (105 kanji, indexes 0x00-0xBF). 0xFF ends a name.
//
// gaia-core model:
//   - layer 0: a 256-entry map, byte -> kana/digit; unmapped bytes print as [XX] and rebuild from it
//   - the kanji: a command dictionary (as Robotrek's K1-K3), command 0x3F named K with a one-byte index; 3F nn
//     extracts as the kanji and the rebuild writes the kanji back as 3F nn. An index rs1 has not identified is the
//     entry [K:nn], so it round-trips as the same two bytes.
//   - the slot tables are fixed-width: parts typed `NameString(A)` (10-byte slots) or `NameString(8)`; gaia-core pads a
//     slot with the terminator 0xFF on rebuild.
//
// TownString: the map-label tile strings of the town blocks (rs1 codec rs1-town, text.json jp-town-blocks fontPage).
// Byte 0x80-0xBD is map-font tile 0x100 + byte; 0x01-0x3F is tile 0x180 + byte with a dakuten mark, 0x41-0x7F tile
// 0x180 + (byte - 0x40) with a handakuten mark (the marked kana are the characters here; a mark on a tile that has
// no marked form stays [XX]). 0x00 ends the text inside its 10-byte field ([END]); 0xFF pads.
//
// usage: node scripts/import/strings.mjs   (then npm run extract:lt + rebuild: the SHA-1 must not change)
import { readFileSync, writeFileSync } from 'node:fs';

const cs = JSON.parse(readFileSync('../rs1-baserom/db-jp/charset/rs1-kana-kanji.json', 'utf8'));
const map = new Array(256).fill(null);
for (const [code, ch] of [...Object.entries(cs.kana), ...Object.entries(cs.digits)]) map[parseInt(code, 16)] = ch;
const kanjiIx = Object.entries(cs.kanji).map(([k, v]) => [parseInt(k, 16), v]);
const maxIx = Math.max(...kanjiIx.map(([k]) => k));
// an index rs1 has not identified stays a command, [K:nn], which the rebuild writes back as 3F nn
const kanji = Array.from({ length: maxIx + 1 }, (_, i) => `[K:${i.toString(16).toUpperCase().padStart(2, '0')}]`);
for (const [k, v] of kanjiIx) kanji[k] = v;
if (map[0x3F] !== null || map[0xFF] !== null) throw new Error('0x3F/0xFF must not be characters');

const town = JSON.parse(readFileSync('../rs1-baserom/db-jp/text.json', 'utf8')).families.find(f => f.id === 'jp-town-blocks').fontPage;
const tmap = new Array(256).fill(null);
for (const [tile, ch] of Object.entries(town.tiles)) { const b = parseInt(tile, 16) - 0x100; if (b >= 0x80 && b < 0xFF) tmap[b] = ch; }
for (let b = 0x01; b < 0x40; b++) { const base = tmap[0x80 + b]; if (base && town.dakuten[base]) tmap[b] = town.dakuten[base]; }
for (let b = 0x41; b < 0x80; b++) { const base = tmap[0x80 + b - 0x40]; if (base && town.handakuten[base]) tmap[b] = town.handakuten[base]; }
const tchars = tmap.filter(Boolean);
if (new Set(tchars).size !== tchars.length) throw new Error('TownString characters are not unique');

const row = (a, i) => '          ' + a.slice(i, i + 16).map(x => JSON.stringify(x)).join(', ');
const lines = (a) => Array.from({ length: Math.ceil(a.length / 16) }, (_, r) => row(a, r * 16)).join(',\n');
const out = `{
  "NameString": {
    "delimiter": "\`",
    "terminator": 255,
    "layers": [
      {
        "map": [
${lines(map)}
        ]
      }
    ],
    "dictionaries": {
      "kanji": {
        "command": 63,
        "commandName": "K",
        "entries": [
${lines(kanji).replace(/^ {10}/gm, '          ')}
        ]
      }
    }
  },
  "TownString": {
    "delimiter": "~",
    "terminator": 255,
    "layers": [
      {
        "map": [
${lines(tmap)}
        ]
      }
    ],
    "commands": {
      "END": { "id": 0, "types": [], "halt": true }
    }
  }
}
`;
writeFileSync('jp/stringTypes.json', out);
console.log(`TownString: ${tchars.length} characters`);
console.log(`NameString: ${map.filter(Boolean).length} one-byte characters, ${kanjiIx.length} kanji (indexes 0x00-0x${maxIx.toString(16).toUpperCase()})`);
