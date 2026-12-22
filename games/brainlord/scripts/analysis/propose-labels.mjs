// Writes us/labels.json: the halves of long pointers that code loads as two numbers (LDA #address, STA p, LDA #bank, STA p+2,
// in either order) become references. The word gets the bank ("$C3"), the bank byte "^XXXXXX" (file offset of the target).
// A pair counts only if both stores stand in one straight run of instructions and the target is the start of a typed part,
// of a file, or a known instruction. A target inside a part or file is written as label + offset (us/rewrites.json).
// JSR and JMP inside the lower half of a bank get the name of the target.
// What else looks like a pair is listed with --rest.
// Needs "bankMirror": "C0" in config.json: without it gaia-core writes ^ of an upper bank half ($8000-$FFFF) as bank $80-$97.
// plans/mapping/specs/p14-bank-numbers.json has the bank numbers no rule finds, read by hand from the US ROM: "bank" the LDA or CMP
// with the bank, "word" the instruction with the address (left out when the address is not a number in the code: the bank then
// follows "target", one of the things the code picks from). For the Japanese ROM the addresses go through the crosswalk.
// usage: [REGION=jp] node --env-file=.env.local scripts/analysis/propose-labels.mjs <known-instructions.json> [--rest] [--dry-run]
import { readFileSync, readdirSync, writeFileSync } from 'fs';
import { fileRanges } from './file-ranges.mjs';
const R = process.env.REGION ?? 'us'; // REGION=jp: the Japanese ROM and jp/
const rom = readFileSync(R === 'jp' ? process.env.ROM_PATH_JP : process.env.ROM_PATH), hex = (n, w = 6) => n.toString(16).toUpperCase().padStart(w, '0');
const ins = JSON.parse(readFileSync(process.argv[2], 'utf8')).sort((a, b) => a[0] - b[0]), known = new Set(ins.map((v) => v[0]));
const word = (a) => rom[a] | (rom[a + 1] << 8);
const starts = new Map(), ranges = [];
for (const f of [`${R}/blocks.json`, `${R}/files.json`]) (function walk(o) { for (const [name, v] of Object.entries(o)) if (typeof v?.start === 'number') { starts.set(v.start, name); for (const [s, e] of fileRanges(v)) ranges.push([s, e, name, v.type ?? 'file']); } else if (v && typeof v === 'object') walk(v); })(JSON.parse(readFileSync(f, 'utf8')));
const STA = { 0x85: ['d', 1], 0x95: ['dX', 1], 0x8D: ['a', 2], 0x9D: ['aX', 2], 0x99: ['aY', 2], 0x8F: ['l', 3], 0x9F: ['lX', 3] };
// branches, jumps, calls and returns end a run
const ends = new Set([0x10, 0x30, 0x50, 0x70, 0x90, 0xB0, 0xD0, 0xF0, 0x80, 0x82, 0x4C, 0x5C, 0x6C, 0x7C, 0xDC, 0xFC, 0x20, 0x22, 0x60, 0x6B, 0x40]);
const targets = new Set(); // branch targets begin a run
for (const [a] of ins) if ((rom[a] & 0x1F) === 0x10 || rom[a] === 0x80) targets.add((a & 0xFF0000) | ((a + 2 + (rom[a + 1] << 24 >> 24)) & 0xFFFF));
const rewrites = JSON.parse(readFileSync(`${R}/rewrites.json`, 'utf8'));
const labels = {}, rest = []; let pairs = 0, inside = 0;
let words = [], banks = [];
const flush = () => { words = []; banks = []; };
// true if a label can name the location; inside a data part or file it becomes label + offset
const nameable = (t) => {
  if (starts.has(t) || known.has(t)) return true;
  const r = ranges.find(([s, e, , type]) => t > s && t < e && !/^Code/.test(type));
  if (r) { rewrites[t] = r[0]; inside++; }
  return !!r;
};
const pair = (w, b) => {
  const t = (b.value & 0x3F) << 16 | w.value;
  if (!nameable(t)) { rest.push(`${hex(w.at - 1)} -> ${hex(t)}`); return; }
  const v = '$' + hex(b.value, 2); if (labels[w.at] && labels[w.at] !== v) throw new Error('two banks for ' + hex(w.at));
  labels[w.at] = v; pairs++;
  if (labels[b.at] === undefined || labels[b.at] === '^' + hex(t)) labels[b.at] = '^' + hex(t); // a byte shared by several words names the first
};
for (let i = 0; i < ins.length; i++) {
  const [a, s] = ins[i], o = rom[a];
  if (targets.has(a) || (i && ins[i - 1][0] + 5 < a)) flush();
  if (ends.has(o)) { flush(); continue; }
  if (o !== 0xA9) continue;
  const wide = !(s & 0x20), at = a + 1, value = wide ? word(at) : rom[at];
  for (let j = i + 1; j < ins.length && STA[rom[ins[j][0]]]; j++) {
    if (targets.has(ins[j][0])) break;
    const p = ins[j][0], [mode, n] = STA[rom[p]], to = n === 1 ? rom[p + 1] : n === 2 ? word(p + 1) : word(p + 1) | (rom[p + 3] << 16);
    const me = { mode, to, at, value };
    if (wide) { words = words.filter((w) => w.mode !== mode || w.to !== to); words.push(me); const b = banks.find((b) => b.mode === mode && b.to === to + 2); if (b) { pair(me, b); banks = banks.filter((x) => x !== b); words.pop(); } }
    else if (value >= 0xC0 && value < 0xD8) { const w = words.find((w) => w.mode === mode && w.to === to - 2); if (w) { pair(w, me); words = words.filter((x) => x !== w); } else banks.push(me); }
  }
}
// JSR and JMP to the lower half of the same bank: gaia-core takes an address below $8000 for RAM and keeps the number, and "$C3"
// does not work on such an operand, so the label is the name itself.
let near = 0;
const names = Object.assign({}, ...readdirSync(`${R}/names`).map((n) => JSON.parse(readFileSync(`${R}/names/` + n, 'utf8'))));
for (const [a] of ins) if ((rom[a] === 0x20 || rom[a] === 0x4C) && word(a + 1) < 0x8000) {
  const t = (a & 0xFF0000) | word(a + 1), name = names[t] ?? starts.get(t);
  if (known.has(t) && name) { labels[a + 1] = '&' + name; near++; } else console.log('near call without a name:', hex(a), hex(t));
}
const crosswalk = R === 'jp' ? JSON.parse(readFileSync('plans/mapping/specs/p13-crosswalk.json', 'utf8')) : null;
const here = (a) => { if (!crosswalk) return a; const run = crosswalk.find(([u, , n]) => a >= u && a < u + n); return run && a - run[0] + run[1]; };
const flags = new Map(ins); let byHand = 0;
for (const e of JSON.parse(readFileSync('plans/mapping/specs/p14-bank-numbers.json', 'utf8'))) {
  const bank = here(parseInt(e.bank, 16)), w = e.word && here(parseInt(e.word, 16));
  if (bank === undefined || !flags.has(bank) || (e.word && !flags.has(w))) { console.log(`by hand: ${e.bank} not found`); continue; }
  const number = rom[bank + 1], wide = !(flags.get(bank) & 0x20);
  const t = e.word ? (number & 0x3F) << 16 | word(w + 1) : here(parseInt(e.target, 16));
  if (number < 0xC0 || number > 0xD7 || t === undefined || t >> 16 !== (number & 0x3F) || !nameable(t)) { console.log(`by hand: ${e.bank} does not fit (bank ${hex(number, 2)}, target ${t === undefined ? 'unknown' : hex(t)})`); continue; }
  if (e.word) labels[w + 1] = '$' + hex(number, 2);
  labels[bank + 1] = (wide ? '*' : '^') + hex(t); byHand++;
}
if (!process.argv.includes('--dry-run')) writeFileSync(`${R}/labels.json`, '{\n' + Object.keys(labels).map(Number).sort((x, y) => x - y).map((k) => `    "${k}": "${labels[k]}"`).join(',\n') + '\n}\n');
if (!process.argv.includes('--dry-run')) writeFileSync(`${R}/rewrites.json`, JSON.stringify(Object.fromEntries(Object.entries(rewrites).sort((a, b) => a[0] - b[0])), null, 4) + '\n');
if (process.argv.includes('--rest')) console.log(rest.join('\n'));
console.log(`pairs ${pairs}, entries ${Object.keys(labels).length}, near calls ${near}, by hand ${byHand}, inside a part ${inside}, targets not found ${rest.length}`);
