// Read-only: turns a trace-code.mjs JSON report into a *proposal* for us/blocks.json and us/overrides.json
// (mapping plan Phase 1.4). Prints the proposal; a human reviews it and edits the database files.
// One block per 32 KB page; traced instruction ranges become Code parts, the rest Binary parts.
// The HiROM header area $00:FFB0-$FFFF is left out (engine-generated from config.json).
//
// usage: node scripts/analysis/propose-blocks.mjs <trace.json> <romSize> [--min-gap=N]

import { readFileSync } from 'fs';

const [tracePath, sizeArg] = process.argv.slice(2);
const minGap = +(process.argv.find(a => a.startsWith('--min-gap='))?.slice(10) ?? 0);
const t = JSON.parse(readFileSync(tracePath, 'utf8'));
const romSize = +sizeArg;
const hex = (n, w = 6) => n.toString(16).toUpperCase().padStart(w, '0');
const HEADER = [0xFFB0, 0x10000];

// code ranges [start, endExclusive], merging gaps <= minGap
const stateAt = new Map(t.ranges.map(([a, , , st]) => [parseInt(a, 16), st]));
let code = t.ranges.map(([a, b]) => [parseInt(a, 16), parseInt(b, 16) + 1]).sort((a, b) => a[0] - b[0]);
const merged = [];
for (const r of code) {
  const last = merged[merged.length - 1];
  if (last && r[0] - last[1] <= minGap && (r[0] >> 15) === (last[0] >> 15)) last[1] = Math.max(last[1], r[1]);
  else merged.push([...r]);
}
// split code ranges at page boundaries
code = [];
for (const [a, b] of merged) {
  let s = a;
  while (s < b) { const pe = ((s >> 15) + 1) << 15; code.push([s, Math.min(b, pe)]); s = Math.min(b, pe); }
}

const blocks = {};
for (let page = 0; page < romSize >> 15; page++) {
  const ps = page << 15, pe = ps + 0x8000;
  const parts = {};
  let pos = ps;
  const end = page === 1 ? HEADER[0] : pe;
  const inPage = code.filter(([a]) => a >= ps && a < pe);
  for (const [a, b0] of inPage) {
    const b = Math.min(b0, end);
    if (a >= end) continue;
    if (a > pos) parts[`binary_${hex(pos)}`] = { start: pos, end: a, type: 'Binary' };
    parts[`code_${hex(a)}`] = { start: a, end: b, type: 'Code' };
    pos = b;
  }
  if (pos < end) parts[`binary_${hex(pos)}`] = { start: pos, end, type: 'Binary' };
  blocks[`${inPage.length ? 'chunk' : 'data'}_${hex(ps)}`] = { parts };
}

const states = new Map(t.states ?? []);
const lines = ['{', '    "system": {'];
const names = Object.keys(blocks);
names.forEach((bn, i) => {
  lines.push(`        "${bn}": {`, '            "parts": {');
  const ps = Object.entries(blocks[bn].parts);
  ps.forEach(([pn, p], j) => lines.push(`                "${pn}": { "start": ${p.start}, "end": ${p.end}, "type": "${p.type}" }${j < ps.length - 1 ? ',' : ''}`));
  lines.push('            }', `        }${i < names.length - 1 ? ',' : ''}`);
});
lines.push('    }', '}');
console.log(lines.join('\n'));
const ov = {};
for (const [a] of code) { const st = stateAt.get(a); if (st && st.length === 2) ov[a] = { M: +st[0], X: +st[1] }; }
console.error('overrides: ' + JSON.stringify(ov));
console.error(`pages: ${names.length}, code parts: ${code.length}`);
