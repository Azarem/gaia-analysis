// Lists the labels that still have an automatic name (code_XXXXXX, words_XXXXXX ...), most used first, with their code. Read-only.
// usage: node scripts/analysis/unnamed-labels.mjs [--kind=code] [--min=refs] [--top=N] [--width=chars] [--skip=N]
import { readFileSync, readdirSync } from 'fs';

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const kind = arg('kind', 'code'), min = +arg('min', 5), top = +arg('top', 60), width = +arg('width', 300), skip = +arg('skip', 0);
const body = new Map(), refs = new Map(), users = new Map(), block = new Map();
for (const f of readdirSync('extracted', { recursive: true }).filter((n) => n.endsWith('.asm'))) {
  let cur = null;
  const file = f.split(/[\\/]/).pop().slice(0, -4);
  for (const raw of readFileSync('extracted/' + f, 'utf8').split(/\r?\n/)) {
    const line = raw.replace(/;.*/, '').trim();
    const def = raw.match(/^([A-Za-z_]\w*)\s/);
    if (def) { cur = def[1]; body.set(cur, []); block.set(cur, file); }
    if (!cur || /^-+$/.test(line)) continue;
    if (line) body.get(cur).push(line);
    for (const m of line.matchAll(/[A-Za-z_]\w*_[0-9A-F]{6}\b/g)) {
      if (m[0] === cur) continue;
      refs.set(m[0], (refs.get(m[0]) ?? 0) + 1);
      if (!users.has(m[0])) users.set(m[0], new Set());
      users.get(m[0]).add(file);
    }
  }
}
const list = [...refs].filter(([n, c]) => c >= min && body.has(n) && n.replace(/_[0-9A-F]{6}$/, '') === kind).sort((a, b) => b[1] - a[1]);
console.log(`${list.length} labels of kind ${kind} with at least ${min} references`);
for (const [n, c] of list.slice(skip, skip + top)) {
  const text = body.get(n).join('|').replace(/(REP|SEP) #\$[23]0\|/g, '').replace(/\.b[0C]0/g, '').replace(/@\w+\./g, '@');
  console.log(`${n} ${c} refs, ${users.get(n).size} blocks, in ${block.get(n)}\n   ${text.slice(n.length + 1, n.length + 1 + width)}`);
}
