// Finds where one module of code and data ends and the next begins: borders between labels that no private reference crosses.
// A reference is private when its target is used by at most --fan others (default 4); shared routines and tables do not count.
// Prints the segments between such borders with their known names, and who uses them from outside.
// References over --reach bytes (default 4096) do not join either: modules far apart also call each other.
// usage: node scripts/analysis/module-borders.mjs [--fan=N] [--reach=N] [--min=bytes] [--page=018000]
import { readFileSync, readdirSync } from 'fs';

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const fan = +arg('fan', 4), reach = +arg('reach', 0x1000), min = +arg('min', 0), only = arg('page');
const hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
// nodes: every label at the start of a line of the extracted code. Its address: us/names, the part of that name, or the end of the name
const known = new Map();
for (const f of readdirSync('us/names')) for (const [loc, n] of Object.entries(JSON.parse(readFileSync('us/names/' + f, 'utf8')))) known.set(n, +loc);
for (const g of Object.values(JSON.parse(readFileSync('us/blocks.json', 'utf8')))) for (const b of Object.values(g)) for (const [name, p] of Object.entries(b.parts)) known.set(name, p.start);
const locOf = (n) => known.get(n) ?? (/_([0-9A-F]{6})$/.test(n) ? parseInt(n.slice(-6), 16) : undefined);
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : e.name.endsWith('.asm') ? [`${d}/${e.name}`] : []));
const parts = [], byName = new Map(), lines = new Map(), unplaced = [];
for (const f of walk('extracted')) {
  let cur;
  for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
    const def = line.match(/^([A-Za-z_]\w*)\s+(\S)/);
    if (def) {
      const start = locOf(def[1]);
      if (start === undefined) unplaced.push(def[1]);
      else { cur = { name: def[1], start, type: def[2] === '{' ? 'Code' : 'data', out: new Set(), in: new Set() }; parts.push(cur); byName.set(def[1], cur); lines.set(cur, []); }
    }
    if (cur) lines.get(cur).push(line.replace(/;.*/, ''));
  }
}
if (unplaced.length) console.error('labels without address:', unplaced.length, unplaced.slice(0, 5).join(' '));
parts.sort((a, b) => a.start - b.start);
parts.forEach((p, i) => { const n = parts[i + 1]; p.end = n && (n.start >> 15) === (p.start >> 15) ? n.start : (p.start | 0x7FFF) + 1; });
for (const p of parts) {
  const text = lines.get(p);
  for (const line of text) for (const [, t] of line.matchAll(/(?<![\w])([A-Za-z]\w*)/g)) { const q = byName.get(t); if (q && q !== p) { p.out.add(q); q.in.add(p); } }
  // code that does not end with a return or a jump runs into the next label
  const last = text.map((l) => l.trim()).filter((l) => /^[A-Z]{3}\b/.test(l)).pop() ?? '';
  p.runsOn = p.type === 'Code' && !/^(RTS|RTL|RTI|JMP|JML|BRA|BRL)/.test(last);
}
const page = (p) => p.start >> 15, cross = new Map();
parts.forEach((p, i) => { p.i = i; });
const cuts = new Int32Array(parts.length + 2);
for (const p of parts) for (const q of p.out) if (page(p) === page(q) && q.in.size <= fan && Math.abs(p.start - q.start) < reach) { const [a, b] = [Math.min(p.i, q.i), Math.max(p.i, q.i)]; cuts[a + 1]++; cuts[b + 1]--; }
parts.forEach((p, i) => { if (p.runsOn && parts[i + 1]) { cuts[i + 1]++; cuts[i + 2]--; } });
let depth = 0, seg = [], segs = [];
parts.forEach((p, i) => { depth += cuts[i]; if (seg.length && (depth === 0 || page(seg[0]) !== page(p))) { segs.push(seg); seg = []; } seg.push(p); });
if (seg.length) segs.push(seg);
const auto = /^(code|loc|binary|data|text|anim|frame|word|byte|list|unused_text|table)_[0-9A-F]{6}$/;
for (const s of segs) {
  const start = s[0].start, size = s[s.length - 1].end - start;
  if (size < min || (only && page(s[0]) !== parseInt(only, 16) >> 15)) continue;
  const set = new Set(s), users = new Map();
  for (const p of s) for (const q of p.in) if (!set.has(q)) users.set(q.name, (users.get(q.name) ?? 0) + 1);
  const types = {}; for (const p of s) types[p.type] = (types[p.type] ?? 0) + 1;
  const names = s.filter((p) => !auto.test(p.name)).map((p) => p.name), u = [...users].sort((a, b) => b[1] - a[1]);
  console.log(`${hex(start)} ${String(size).padStart(5)} ${s.length}p ${Object.entries(types).slice(0, 3).map(([t, n]) => t + n).join(',')} | ${names.slice(0, 9).join(' ') || s[0].name}${names.length > 9 ? ` +${names.length - 9}` : ''} | from ${u.length}: ${u.slice(0, 3).map(([n]) => n).join(' ')}`);
}
console.error(`${segs.length} segments`);
