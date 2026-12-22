// Writes the Japanese database (jp/blocks.json, files, names, overrides, rewrites) from the US one with the address
// crosswalk (jp-crosswalk.mjs), and a code log of the Japanese ROM for extend-cdl-static.mjs. Run by regenerate-jp.sh.
// A part begins where the crosswalk puts its first byte and goes on to the next part, so code that is longer or shorter
// in one version stays with its routine. Texts are matched by the pointers that name them, then by their order; a text
// without a US partner is text_XXXXXX. Labels with an address in their name get the Japanese address.
// usage: node --env-file=.env.local scripts/analysis/port-to-jp.mjs [--list]
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { fileRanges as rangesOf } from './file-ranges.mjs';
process.env.REGION = 'jp';
const jpText = await import('./text-codec.mjs?jp'); process.env.REGION = 'us'; const usText = await import('./text-codec.mjs?us');
const list = process.argv.includes('--list');
const read = (p) => { const b = readFileSync(p); return b.subarray(b.length % 1024); };
const U = read(process.env.ROM_PATH), J = read(process.env.ROM_PATH_JP);
const json = (f) => JSON.parse(readFileSync(f, 'utf8')), hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
const save = (f, o) => writeFileSync(f, JSON.stringify(o, null, 2) + '\n');
const long = (R, a) => (R[a + 2] >= 0xC0 && R[a + 2] <= 0xD7 ? R[a] | R[a + 1] << 8 | (R[a + 2] & 0x3F) << 16 : -1);

const map = new Int32Array(U.length + 1).fill(-1);
for (const [u, j, n] of json('plans/mapping/specs/p13-crosswalk.json')) for (let i = 0; i < n; i++) map[u + i] = j + i;

// Places the crosswalk cannot decide, read by hand: US start -> [JP start, JP end, other type], null = not in the Japanese ROM
const BY_HAND = {
  0x00002E: [0x00002E, 0x0000CA],                                     // title logo: 31 pieces instead of 51
  0x00197C: [0x00184F, 0x00185C, 'menu_3'], 0x001986: [0x00185C, 0x001865], // Japanese menu with three lines instead of two
  0x022329: [0x022323, 0x022333], 0x022339: [0x022333, 0x02233F],     // four lines
  0x022345: [0x02233F],
  0x054802: [0x054802, 0x054856],                                     // an empty list more behind it
  0x055CBA: [0x055CC1, 0x055CD0], 0x055CC9: [0x055CD0, 0x055D0C],     // four tile numbers more
  0x0657E1: [0x065141, 0x0654C2],                                     // one map entry less
  0x100000: [0x01BE96, 0x01C543],                                     // staff roll
  0x01F900: [0x01FFAD, 0x020000],
};
const TEXTS = [0x1706A0, 0x17F535];

// ---- parts of the US ROM
const parts = [], usBlocks = json('us/blocks.json');
// a range of records (merge-ranges.mjs) is taken apart again: a record can be longer, missing or elsewhere in the Japanese ROM
const records = new Map(Object.values(json('plans/mapping/mesen2-results/us-records.json')).flatMap((g) => Object.values(g)).flatMap((b) => Object.entries(b.parts)).map(([name, p]) => [p.start, { name, ...p }]));
for (const [group, bs] of Object.entries(usBlocks)) for (const [block, b] of Object.entries(bs)) for (const [name, p] of Object.entries(b.parts)) {
  const own = { group, block, scene: b.scene, movable: b.movable, direct: b.direct, index: b.index, indexY: b.indexY }, one = records.get(p.start);
  if (!one || one.type !== p.type || one.end >= p.end) { parts.push({ ...own, name, ...p }); continue; }
  for (let a = p.start; a < p.end; a = records.get(a).end) parts.push({ ...own, ...records.get(a) });
}
parts.sort((a, b) => a.start - b.start);
const byStart = new Map(parts.map((p) => [p.start, p]));
const isText = (p) => /^Text/.test(p.type);

// ---- texts
const jt = new Map();
for (let p = TEXTS[0]; p < TEXTS[1];) { const r = jpText.decode(J, p, TEXTS[1]); jt.set(p, r); p = r.end; }
const votes = new Map(), pair = new Map();
for (let a = 0; a < U.length - 2; a++) {
  if (map[a] < 0 || map[a + 2] !== map[a] + 2) continue;
  const t = long(U, a), j = long(J, map[a]); if (t < 0 || !jt.has(j) || !byStart.has(t) || !isText(byStart.get(t))) continue;
  if (!votes.has(t)) votes.set(t, new Map()); const m = votes.get(t); m.set(j, (m.get(j) ?? 0) + 1);
}
for (const [a, v] of Object.entries(json('us/labels.json'))) { // LDA #word of a text pointer in code; all Japanese texts are in bank $D7
  if (v[0] !== '$' || map[a] < 0) continue; const t = (parseInt(v.slice(1), 16) & 0x3F) << 16 | U[+a] | U[+a + 1] << 8, j = 0x170000 | J[map[a]] | J[map[a] + 1] << 8;
  if (!jt.has(j) || !byStart.has(t) || !isText(byStart.get(t))) continue;
  if (!votes.has(t)) votes.set(t, new Map()); const m = votes.get(t); m.set(j, (m.get(j) ?? 0) + 1);
}
for (const [t, m] of votes) pair.set(t, [...m].sort((a, b) => b[1] - a[1])[0][0]);
const inner = (t) => [...t.matchAll(/\[(\w+):([^\]]*)\]/g)].map((m) => [m[1], m[2].split(',').at(-1)]).filter(([, a]) => a.length > 4).map(([c, a]) => [c, parseInt(a, 16) & 0x3FFFFF]);
for (let grew = true; grew;) {
  grew = false;
  for (const [u, j] of [...pair]) {
    const a = inner(usText.decode(U, u, byStart.get(u).end).text), b = inner(jt.get(j).text); if (a.length !== b.length) continue;
    a.forEach(([c, x], i) => { const y = b[i][1]; if (b[i][0] === c && !pair.has(x) && byStart.has(x) && isText(byStart.get(x)) && jt.has(y)) { pair.set(x, y); grew = true; } });
  }
}
const ul = parts.filter(isText).map((p) => p.start), jl = [...jt.keys()].sort((a, b) => a - b), at = new Map(jl.map((j, i) => [j, i]));
for (let i = 0; i < ul.length; i++) { // as many texts between two matched ones in both versions: they match in order
  if (!pair.has(ul[i])) continue; let n = i + 1; while (n < ul.length && !pair.has(ul[n])) n++;
  if (n < ul.length && n > i + 1 && at.get(pair.get(ul[n])) - at.get(pair.get(ul[i])) === n - i) for (let q = 1; q < n - i; q++) pair.set(ul[i + q], jl[at.get(pair.get(ul[i])) + q]);
}
const partner = new Map([...pair].sort((a, b) => b[0] - a[0]).map(([u, j]) => [j, u]));

// ---- labels
const moved = (name, from, to) => name.replace(/(?<![0-9A-F])[0-9A-F]{6}(?![0-9A-F])/g, (h) => { const v = parseInt(h, 16); return hex(v === from ? to : map[v] >= 0 ? map[v] : to + v - from); });
const taken = new Set();
const unique = (name, at) => { let n = name; if (taken.has(n)) n = `${name}_${hex(at)}`; if (taken.has(n)) throw new Error('two labels ' + n); taken.add(n); return n; };

// ---- files
const files = json('us/files.json'), fileRanges = []; let fileCount = 0;
(function walk(o) {
  for (const [name, v] of Object.entries(o)) {
    if (typeof v?.start !== 'number') { if (v && typeof v === 'object') walk(v); continue; }
    delete o[name]; const from = v.start, size = v.end - v.start;
    const last = map[v.end - 1] >= 0 ? map[v.end - 1] + 1 : map[v.end]; v.start = map[from] >= 0 ? map[from] : from; // a font drawn anew stays at its place
    v.end = v.package || last - v.start > size || last <= v.start ? v.start + size : last;
    if (v.end - v.start !== size || map[from] < 0) console.log(`file ${name} ${hex(from)}+${size} -> ${hex(v.start)}+${v.end - v.start}`);
    delete v.crossPage; if (!v.split && v.start >> 15 !== (v.end - 1) >> 15) v.crossPage = true;
    o[unique(moved(name, from, v.start), v.start)] = v; for (const [s, e] of rangesOf(v)) fileRanges.push([s, e, name]); fileCount++;
  }
})(files);

// ---- parts of the Japanese ROM
const out = [];
const starts = parts.map((p) => (BY_HAND[p.start] === null ? -1 : BY_HAND[p.start]?.[0] ?? map[p.start]));
parts.forEach((p, i) => {
  if (isText(p) && !(p.start >> 16 === 0x14)) return;
  if (/^raw_/.test(p.block) || (p.type === 'Binary' && p.start >> 16 === 0x17)) return; // gaps are filled below
  const n = parts[i + 1], size = p.end - p.start, s = starts[i];
  if (s < 0) { console.log(`no place: ${p.block}/${p.name} (${p.type}, ${size})`); return; }
  let e = BY_HAND[p.start]?.[1];
  if (!e && n?.start === p.end && starts[i + 1] > s && Math.abs(starts[i + 1] - s - size) < 500) { e = starts[i + 1]; const own = map[p.end - 1] + 1; if (n.block !== p.block && own > s && own < e && J.subarray(own, e).every((v) => v === J[own])) e = own; } // filler before the next block
  if (!e) e = map[p.end - 1] >= s ? map[p.end - 1] + 1 : s + size;
  if (e - s !== size && list) console.log(`size ${p.block}/${p.name} ${p.type} ${hex(p.start)}+${size} -> ${hex(s)}+${e - s}`);
  // the halves of an instruction the US ROM has on a page border are code again
  if (p.type === 'Binary' && size <= 2 && n?.type !== '@Code' && [0, 0x7FFF].includes(p.start & 0x7FFF) && /Code/.test(parts[i - 1]?.type + n?.type)) p.type = 'Code';
  out.push({ ...p, type: BY_HAND[p.start]?.[2] ?? p.type, start: s, end: e, us: p.start });
});
for (const [s, t] of jt) {
  const u = partner.get(s), p = u === undefined ? null : byStart.get(u);
  out.push({ group: 'texts', name: p ? p.name : `text_${hex(s)}`, type: jpText.typeFor(J, s, t.end), start: s, end: t.end, us: u ?? s, text: true });
}
out.sort((a, b) => a.start - b.start);
{ // blocks of the texts, by what most of the matched neighbours are
  const area = [[0x17CC19, 'dialogue'], [0x17DB23, 'room_and_event_texts'], [0x17ED5C, 'item_texts'], [0x17EFC3, 'menu_texts_a'], [0x17F1D7, 'names'], [TEXTS[1], 'menu_texts_b']];
  for (const p of out) if (p.text) p.block = p.start < 0x177FDC ? 'dialogue_a' : (area.find(([e]) => p.start < e)[1]).replace(/^dialogue$/, 'dialogue_b');
}
// a code part begins with the instruction: merge the fragments, cut again at the page borders of this ROM
const known = json('plans/mapping/mesen2-results/known-instructions.json'), insn = new Map();
const row = '2 2 2 2 2 2 2 2 1 M 1 1 3 3 3 4 2 2 2 2 2 2 2 2 1 3 1 1 3 3 3 4'.split(' '), L = []; for (let i = 0; i < 8; i++) L.push(...row);
for (const [o, n] of Object.entries({ 0x20: 3, 0x22: 4, 0x40: 1, 0x44: 3, 0x54: 3, 0x5C: 4, 0x60: 1, 0x62: 3, 0x82: 3, 0xA0: 'X', 0xA2: 'X', 0xC0: 'X', 0xE0: 'X', 0xF4: 3 })) L[o] = n;
const len = (o, s) => (L[o] === 'M' ? (s & 0x20 ? 2 : 3) : L[o] === 'X' ? (s & 0x10 ? 2 : 3) : +L[o]);
const inFile = new Uint8Array(J.length); for (const [s, e] of fileRanges) inFile.fill(1, s, e);
for (const [a, s] of known) { const j = map[a], n = len(U[a], s); if (j < 0 || J[j] !== U[a] || map[a + n - 1] !== j + n - 1 || inFile[j]) continue; insn.set(j, s); }
const merged = [];
for (const p of out) {
  const q = merged.at(-1);
  if (q && q.end > p.start) throw new Error(`${q.name} ${hex(q.start)}-${hex(q.end)} overlaps ${p.name} ${hex(p.start)}`);
  if (p.start === p.end) continue;
  if (q && q.end === p.start && q.type === 'Code' && p.type === 'Code' && /^binary_/.test(p.name)) { q.end = p.end; continue; }
  merged.push(p);
}
const cutParts = [];
for (const p of merged) {
  let rest = p;
  for (;;) {
    const page = ((rest.start >> 15) + 1) << 15; if (rest.end <= page) { cutParts.push(rest); break; }
    let a = page, b = page;
    if (p.type === 'Code') { while (!insn.has(a)) a--; b = a + len(J[a], insn.get(a)); if (a === page) b = page; }
    const kind = p.type === 'Code' ? 'code' : p.text ? 'text' : 'binary';
    cutParts.push({ ...rest, end: a });
    if (a !== page) cutParts.push({ ...p, name: `binary_${hex(a)}`, type: 'Binary', start: a, end: page });
    if (b !== page) cutParts.push(b === page + 3 && [0x22, 0x5C].includes(J[a]) ? { ...p, name: `jsl_target_${hex(page)}`, type: '@Code', start: page, end: b } // the opcode is the last byte of the page before
      : { ...p, name: `binary_${hex(page)}`, type: 'Binary', start: page, end: b });
    console.log(`cut ${p.name} (${p.type}) at ${hex(a)} ${hex(page)} ${hex(b)}`);
    if (b === rest.end) break;
    rest = { ...p, name: `${kind}_${hex(b)}`, start: b, us: b, block: p.text ? 'dialogue_b' : p.block };
  }
}
// what no part or file covers
const cover = [...cutParts.map((p) => [p.start, p.end]), ...fileRanges, [0x00FFB0, 0x010000]].sort((a, b) => a[0] - b[0]), gaps = []; let pos = 0;
for (const [s, e] of [...cover, [J.length, J.length]]) {
  if (s < pos) throw new Error(`overlap at ${hex(s)}, ${hex(pos)}`);
  for (let a = pos; a < s;) { const b = Math.min(s, ((a >> 15) + 1) << 15); gaps.push([a, b]); a = b; }
  pos = e;
}
let filler = 0;
for (const [s, e] of gaps) {
  const zero = J.subarray(s, e).every((v) => v === J[s]); if (zero) filler += e - s; else if (list) console.log(`gap ${hex(s)}+${e - s}`);
  // a small gap inside a block belongs to it
  const before = cutParts.find((p) => p.end === s), after = cutParts.find((p) => p.start === e), own = before && after && before.block === after.block && s & 0x7FFF && e & 0x7FFF;
  cutParts.push(own ? { group: before.group, block: before.block, scene: before.scene, movable: before.movable, direct: before.direct, index: before.index, indexY: before.indexY, name: `binary_${hex(s)}`, type: 'Binary', start: s, end: e, us: s } : { group: 'unknown', block: `raw_${hex(s)}`, name: `binary_${hex(s)}`, type: 'Binary', start: s, end: e, us: s });
}
console.log(`gaps ${gaps.length}, ${gaps.reduce((n, [s, e]) => n + e - s, 0)} bytes, ${filler} of them one repeated byte`);
cutParts.sort((a, b) => a.start - b.start);
const groups = Object.fromEntries(Object.keys(usBlocks).map((g) => [g, {}])); let last = null, key = null, count = 0; const usedBlocks = new Set(), labelOf = new Map();
for (const p of cutParts) {
  if (!last || last.block !== p.block || last.end !== p.start || !(p.start & 0x7FFF)) { // a block keeps to one page and has no holes
    const part = usedBlocks.has(p.block); key = part ? `${p.block}_${hex(p.start)}` : p.block; usedBlocks.add(p.block);
    if (part) console.log(`block ${key} is a second piece`);
    groups[p.group][key] = { ...(p.scene ? { scene: p.scene } : {}), ...(p.movable && !part ? { movable: true } : {}), ...(p.direct !== undefined ? { direct: p.direct } : {}), ...(p.index !== undefined ? { index: p.index } : {}), ...(p.indexY !== undefined ? { indexY: p.indexY } : {}), parts: {} };
    if (part && groups[p.group][p.block]) delete groups[p.group][p.block].movable; // pieces of one block stay in its bank
  }
  const name = unique(p.us === p.start ? p.name : moved(p.name, p.us, p.start), p.start); labelOf.set(p.us, name);
  groups[p.group][key].parts[name] = { start: p.start, end: p.end, type: p.type }; count++; last = p;
}
for (const g of Object.keys(groups)) if (!Object.keys(groups[g]).length) delete groups[g];
console.log(`parts ${count}, blocks ${Object.values(groups).reduce((n, g) => n + Object.keys(g).length, 0)}, files ${fileCount}, texts ${jt.size} (${partner.size} with a US text, ${ul.length - pair.size} US texts without one)`);
save('jp/blocks.json', groups); save('jp/files.json', files);
save('plans/mapping/specs/p13-text-pairs.json', [...pair].sort((a, b) => a[0] - b[0]));

// ---- names, overrides, rewrites
const usNames = {}; for (const f of (await import('fs')).readdirSync('us/names')) Object.assign(usNames, json('us/names/' + f));
const place = (a) => { const p = byStart.get(a); return pair.get(a) ?? BY_HAND[a]?.[0] ?? (p && isText(p) && a >> 16 !== 0x14 ? -1 : map[a]); };
const names = {}; let lost = [];
for (const [a, n] of Object.entries(usNames)) { const j = place(+a); if (j < 0) lost.push(n); else names[j] = moved(n, +a, j); }
// jp/names/bankNN.json (NN: hex bank of the address), and src/names-jp.ts, which imports each
const banks = {}; for (const [a, n] of Object.entries(names)) (banks[(+a >> 16).toString(16).toUpperCase().padStart(2, '0')] ??= {})[a] = n;
mkdirSync('jp/names', { recursive: true });
for (const f of readdirSync('jp/names')) if (/^bank[0-9A-F]{2}\.json$/.test(f) && !banks[f.slice(4, 6)]) rmSync('jp/names/' + f);
const bankIds = Object.keys(banks).sort();
for (const b of bankIds) save(`jp/names/bank${b}.json`, banks[b]);
writeFileSync('src/names-jp.ts', [
  '/**', ' * JP ROM names, split by ROM bank (as src/names.ts for the US ROM).', ' *',
  ' * Written by scripts/analysis/port-to-jp.mjs from the US names: do not edit by hand.', ' */',
  ...bankIds.map((b) => `import bank${b} from '../jp/names/bank${b}.json' with { type: 'json' };`), '',
  'const bankNames: Record<string, string>[] = [', ...bankIds.map((b) => `    bank${b},`), '];', '',
  'export const namesJP: Record<string, string> = Object.assign({}, ...bankNames);', ''].join('\n'));
console.log(`names ${Object.keys(names).length}, without a place: ${lost.join(' ') || 'none'}`);
const over = {}; for (const [a, v] of Object.entries(json('us/overrides.json'))) if (map[a] >= 0 && insn.has(map[a])) over[map[a]] = v;
save('jp/overrides.json', over);
const rewrites = {}; for (const [a, b] of Object.entries(json('us/rewrites.json'))) if (place(+b) >= 0 && map[a] >= 0) rewrites[map[a]] = place(+b);
save('jp/rewrites.json', rewrites);

// ---- code log: the matched instructions; the flow from there is followed by extend-cdl-static.mjs
const cdl = Buffer.alloc(J.length + 9); Buffer.from('CDLv2').copy(cdl);
for (const [a, s] of insn) for (let k = a; k < a + len(J[a], s); k++) cdl[9 + k] = 1 | s;
const entries = new Map(), exec = (a) => cdl[9 + a] & 1;
for (const [a, s] of insn) {
  const o = J[a], next = a + len(o, s); let t = s;
  if (o === 0xC2) t &= ~(J[a + 1] & 0x30); if (o === 0xE2) t |= J[a + 1] & 0x30;
  if (![0x40, 0x60, 0x6B, 0x80, 0x82, 0x4C, 0x5C, 0x6C, 0x7C, 0xDC].includes(o) && !exec(next)) entries.set(next, t);
  const to = [0x20, 0x4C].includes(o) ? (a & 0xFF0000) | J[a + 1] | J[a + 2] << 8 : [0x22, 0x5C].includes(o) ? long(J, a + 1) : -1;
  if (to >= 0 && !exec(to)) entries.set(to, s);
}
for (const p of cutParts) if (p.type === '@Code') for (let a = p.start; a < p.end; a += 3) { const to = long(J, a); if (to >= 0 && !exec(to)) entries.set(to, 0); } // tables of routines
writeFileSync('plans/mapping/mesen2-results/raw/jp_matched.cdl', cdl);
for (const [e, s] of json('plans/mapping/specs/p8-unused-code.json')) { const j = map[parseInt(e, 16)]; if (j >= 0 && !exec(j)) entries.set(j, s); }
save('plans/mapping/specs/p13-entries.json', [...entries].map(([a, s]) => [hex(a), s]));
console.log(`instructions matched ${insn.size} of ${known.length}, entries to follow ${entries.size}`);
