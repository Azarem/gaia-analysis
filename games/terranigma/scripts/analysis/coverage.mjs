// Coverage: what every byte of the ROM is mapped as, per bank: files, code, typed data, still Binary, filler, unmapped.
// Filler = at least 64 equal bytes ($00 or $FF) up to the end of a Binary part.
// usage: node --env-file=.env.local scripts/analysis/coverage.mjs [min bytes]   also lists the Binary parts of at least that size
import { readFileSync } from 'fs';
import { fileRanges } from './file-ranges.mjs';

const rom0 = readFileSync(process.env.ROM_PATH), SIZE = rom0.length, kind = new Uint8Array(SIZE);
const hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
const parts = [], files = [], overlap = [];

function walk(node) {
  for (const [name, v] of Object.entries(node)) {
    if (!v || typeof v !== 'object') continue;
    if (v.parts) for (const [n, p] of Object.entries(v.parts)) parts.push({ name: n, ...p });
    else if (typeof v.start === 'number') for (const [start, end] of fileRanges(v)) files.push({ name, ...v, start, end });
    else walk(v);
  }
}
walk(JSON.parse(readFileSync('eu/blocks.json', 'utf8')));
walk(JSON.parse(readFileSync('eu/files.json', 'utf8')));

function mark(list, kindOf) {
  for (const p of list) {
    let twice = 0;
    for (let a = p.start; a < p.end; a++) { if (kind[a]) twice++; kind[a] = kindOf(p); }
    if (twice) overlap.push(`${p.name}:${twice}`);
  }
}
mark(files, () => 1);
mark(parts, (p) => (p.type === 'Code' ? 2 : p.type === 'Binary' ? 4 : 3));

const rom = readFileSync(process.env.ROM_PATH);
for (const p of parts) if (p.type === 'Binary') {
  const v = rom[p.end - 1]; let a = p.end;
  if (v !== 0 && v !== 0xFF) continue;
  while (a > p.start && rom[a - 1] === v) a--;
  if (p.end - a >= 64) { kind.fill(5, a, p.end); p.end = a; }
}
const names = ['unmapped', 'file', 'code', 'typed', 'binary', 'filler'], total = [0, 0, 0, 0, 0, 0];
const row = (label, counts) => console.log(label.padEnd(5) + counts.map((v) => String(v).padStart(9)).join(''));
row('bank', names);
for (let b = 0; b < SIZE / 0x10000; b++) {
  const c = [0, 0, 0, 0, 0, 0];
  for (let a = b * 0x10000; a < (b + 1) * 0x10000; a++) c[kind[a]]++;
  c.forEach((v, i) => { total[i] += v; });
  row('$' + (0xC0 + b).toString(16).toUpperCase(), c);
}
row('all', total);
console.log('overlap:', overlap.length ? overlap.join(' ') : 'none');

const min = Number(process.argv[2] ?? Infinity);
const raw = parts.filter((p) => p.type === 'Binary' && p.end - p.start >= min).sort((a, b) => a.start - b.start);
for (const p of raw) console.log(hex(p.start), hex(p.end), p.end - p.start, p.name);
