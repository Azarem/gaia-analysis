// Writes a merge spec with one block note per block and one part note per named label. Sources: the notes of the block list
// (plans/mapping/specs/p9-blocks.json) and of the name specs (p*-names.json, p12-part-notes.json wins), the extracted tree for
// address range, contents and the blocks that call in, docs/ for the page that describes the block.
// usage: node scripts/analysis/propose-notes.mjs <out.json>   then: npm run merge -- <out.json>   (needs a fresh `npm run extract:lt`)
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { join } from 'path';

const SPECS = 'plans/mapping/specs/';
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
const snes = (n) => { const h = hex(n + 0xC00000); return `$${h.slice(0, 2)}:${h.slice(2)}`; };
const sentence = (s) => { const t = s.trim().replace(/\.$/, ''); return t && t[0].toUpperCase() + t.slice(1) + '.'; };

// names by address, notes by name
const names = new Map();
for (const f of readdirSync('us/names')) for (const [a, n] of Object.entries(json('us/names/' + f))) names.set(+a, n);
const rename = (s) => s.replace(/\bcode_([0-9A-F]{6})\b/g, (m, a) => names.get(parseInt(a, 16)) ?? m);
const notes = new Map();
for (const f of readdirSync(SPECS).filter((f) => /^p\d+[a-z]?-.*names\.json$/.test(f)).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)))) {
  for (const e of json(SPECS + f)) if (e.note && names.has(e.address)) notes.set(names.get(e.address), e.note);
}
if (existsSync(SPECS + 'p12-part-notes.json')) for (const [n, t] of Object.entries(json(SPECS + 'p12-part-notes.json'))) notes.set(n, t);

// extracted files: labels, references between blocks
const files = new Map();
(function walk(dir) {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    if (f.isDirectory()) walk(join(dir, f.name));
    else if (f.name.endsWith('.asm')) files.set(f.name.slice(0, -4), { path: join(dir, f.name).replace(/\\/g, '/').replace(/^extracted\//, ''), text: readFileSync(join(dir, f.name), 'utf8') });
  }
})('extracted');
const blocks = json(SPECS + 'p9-blocks.json').map((b) => ({ ...b, start: parseInt(b.at, 16) })).sort((a, b) => a.start - b.start);
const real = {}; // block -> [start, end] from us/blocks.json
(function walk(o) { for (const [k, v] of Object.entries(o)) if (v && typeof v === 'object') { if (v.parts) { const p = Object.values(v.parts).filter((x) => typeof x.start === 'number'); if (p.length) real[k] = [Math.min(...p.map((x) => x.start)), Math.max(...p.map((x) => x.end))]; } else walk(v); } })(json('us/blocks.json'));
const callers = new Map(); // block -> Map(label -> Set(blocks))
for (const [name, f] of files) for (const m of f.text.matchAll(/@(\w+)\.(\w+)/g)) {
  if (m[1] === name || !files.has(m[1])) continue;
  if (!callers.has(m[1])) callers.set(m[1], new Map());
  const l = callers.get(m[1]); if (!l.has(m[2])) l.set(m[2], new Set()); l.get(m[2]).add(name);
}
const docs = readdirSync('docs/code').filter((f) => f !== 'blocks.md').map((f) => ['docs/code/' + f, readFileSync('docs/code/' + f, 'utf8')]);
docs.push(['docs/wram-memory-map.md', '']);

const spec = { _note: 'Written by scripts/analysis/propose-notes.mjs' };
const plain = existsSync(SPECS + 'p12-part-notes.json') ? json(SPECS + 'p12-part-notes.json') : {}; // also holds notes for data tables that have no entry in us/names
const missing = [], noRange = [], used = new Set();
for (const b of blocks) {
  const f = files.get(b.name), range = real[b.name];
  if (!f || !range) { noRange.push(b.name); continue; }
  const top = [...f.text.matchAll(/^([A-Za-z]\w*) ?([{[#`|~<])/gm)].map((m) => ({ label: m[1], code: m[2] === '{' }));
  const labels = new Set([...f.text.matchAll(/^ *([A-Za-z]\w*)(?::| ?[{[#`|~<])/gm)].map((m) => m[1]));
  const code = top.filter((t) => t.code).length, data = top.length - code;
  const lines = [`${sentence(rename(b.note))}`, `${snes(range[0])}-${snes(range[1] - 1)}: ${[code && `${code} routine${code > 1 ? 's' : ''}`, data && `${data} data part${data > 1 ? 's' : ''}`].filter(Boolean).join(', ')}.`];
  const entry = [...(callers.get(b.name) ?? [])].map(([l, s]) => ({ l, n: s.size, s })).sort((x, y) => y.n - x.n || (x.l < y.l ? -1 : 1));
  if (entry.length) {
    const shown = entry.slice(0, 8);
    lines.push('', `Used from other blocks${entry.length > shown.length ? ` (${shown.length} of ${entry.length}, most used first)` : ''}:`);
    for (const e of shown) lines.push(`- ${e.l}: ${e.n > 3 ? `${e.n} blocks` : [...e.s].sort().join(', ')}`);
  }
  const own = [...labels].filter((l) => !/^loc_/.test(l));
  const pages = docs.map(([p, t]) => [p, own.filter((l) => new RegExp(`\\b${l}\\b`).test(t)).length]).filter(([, n]) => n).sort((x, y) => y[1] - x[1]).slice(0, 2);
  if (pages.length) lines.push('', `See ${pages.map(([p]) => p).join(', ')}.`);
  const partNotes = {};
  for (const l of labels) {
    if (![...names.values()].includes(l) && !plain[l]) continue;
    if (notes.get(l)) { partNotes[l] = sentence(rename(notes.get(l))); used.add(l); } else missing.push(`${b.name}.${l}`);
  }
  spec[f.path] = { blockNote: lines, ...(Object.keys(partNotes).length ? { partNotes } : {}) };
}
writeFileSync(process.argv[2], JSON.stringify(spec, null, 1) + '\n');
console.log(`${Object.keys(spec).length - 1} blocks, ${used.size} part notes`);
console.log('no file or range:', noRange.join(', ') || 'none');
console.log('names without a note:', missing.join(', ') || 'none');
console.log('notes without a label:', Object.keys(plain).filter((n) => !used.has(n)).join(', ') || 'none');
console.log('names not found as labels:', [...names.values()].filter((n) => !used.has(n) && !missing.some((m) => m.endsWith('.' + n))).join(', ') || 'none');
