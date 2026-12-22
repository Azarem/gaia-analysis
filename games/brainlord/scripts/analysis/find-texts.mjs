// The dialogue texts: bank $D7 up to $D7:FACA and $C6:660F-$C6:7103 hold nothing but texts, one after the other, each
// ending with $F7. This cuts both ranges into texts, also where a pointer lands inside one, and lists who points at each:
// the dialogue table $C5:0010, the table $C0:0F86, code (LDA #word STA $03D4 … LDA #bank STA $03D6), trigger and event
// records, item records (any long pointer in a typed record) and jumps inside texts.
// findTexts(rom) returns [{ start, end, from: [..] }]. As a program it prints a summary and the texts nothing points at.
// usage: node --env-file=.env.local scripts/analysis/find-texts.mjs [--list]
import { readFileSync, existsSync } from 'fs';
import { pathToFileURL } from 'url';
import { decode } from './text-codec.mjs';
export const RANGES = [[0x06660F, 0x067103], [0x120527, 0x1208AD], [0x170000, 0x17FACA]]; // the middle one: menu texts and dictionary words
export const TABLES = [[0x050010, 210], [0x000F86, 35], [0x06045C, 112]];
const PAGE = 0x8000;

export function findTexts(rom, listParts = []) {
  const long = (a) => (rom[a] | (rom[a + 1] << 8) | (rom[a + 2] << 16)) & 0x3FFFFF, word = (a) => rom[a] | (rom[a + 1] << 8);
  const hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
  const inside = (a) => RANGES.some(([s, e]) => a >= s && a < e);
  const refs = new Map(), add = (a, from) => { if (inside(a)) refs.set(a, [...(refs.get(a) ?? []), from]); };
  for (const [t, n] of TABLES) for (let i = 0; i < n; i++) add(long(t + 3 * i), `table_${hex(t)}[${i}]`);
  for (let p = 0; p < 0x160000; p++) {
    if (rom[p] !== 0xA9 || rom[p + 3] !== 0x8D || word(p + 4) !== 0x03D4) continue;
    for (let q = p + 6; q < p + 14; q++) if (rom[q] === 0xA9 && ((rom[q + 2] === 0x8D && word(q + 3) === 0x03D6) || (rom[q + 3] === 0x8D && word(q + 4) === 0x03D6))) {
      add(((rom[q + 1] & 0x3F) << 16) | word(p + 1), `code_${hex(p)}`); break;
    }
  }
  for (const p of listParts) for (let o = p.start; o < p.end - 7; o += 7) add(long(o + 4), `${p.type}_${hex(o)}`);
  // item records: any long pointer in $C1:6F00-$C1:9FFF
  for (let p = 0x016F00; p < 0x01A000; p++) if (rom[p + 2] === 0xD7) add(long(p), `item_${hex(p)}`);
  const starts = new Set(), jumps = (s, e) => { for (const m of decode(rom, s, e).text.matchAll(/(?:\[(?:SceneChange|SpawnPerson):FF)?[\[,:]([0-9A-F]{6})\]/g)) if (!m[0].includes(':FF')) add(parseInt(m[1], 16) & 0x3FFFFF, `text_${hex(s)}`); };
  for (const [s, e] of RANGES) for (let p = s; p < e;) { starts.add(p); const end = decode(rom, p, e).end; jumps(p, end); p = end; }
  const all = [...new Set([...starts, ...refs.keys()])].sort((a, b) => a - b), out = [];
  for (const [s, e] of RANGES) {
    const cuts = all.filter((a) => a >= s && a < e);
    for (let i = 0; i < cuts.length; i++) {
      const start = cuts[i], end = cuts[i + 1] ?? e, page = Math.ceil((start + 1) / PAGE) * PAGE;
      if (end > page) out.push({ start, end: page, from: refs.get(start) ?? [] }, { start: page, end, from: ['page'] }); // a part cannot cross a page
      else out.push({ start, end, from: refs.get(start) ?? [] });
    }
  }
  return { texts: out, inner: [...refs.keys()].filter((a) => !starts.has(a)) };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rom = readFileSync(process.env.ROM_PATH), spec = 'plans/mapping/specs/p2-typed-parts.json';
  const lists = existsSync(spec) ? JSON.parse(readFileSync(spec, 'utf8')) : [];
  const { texts, inner } = findTexts(rom, (Array.isArray(lists) ? lists : lists.parts ?? Object.values(lists)[0]).filter((p) => /^(trigger|event)_list$/.test(p.type)));
  const hex = (n) => n.toString(16).toUpperCase().padStart(6, '0'), show = (t) => console.log(hex(t.start), t.end - t.start, t.from.join(' ') || '-', decode(rom, t.start, t.end).text.slice(0, 90));
  if (process.argv.includes('--list')) texts.forEach(show);
  else {
    texts.filter((t) => !t.from.length).forEach(show);
    console.log(`texts: ${texts.length}, bytes: ${texts.reduce((n, t) => n + t.end - t.start, 0)}, pointed at inside another text: ${inner.map(hex).join(' ') || 'none'}, not pointed at: ${texts.filter((t) => !t.from.length).length}`);
  }
}
