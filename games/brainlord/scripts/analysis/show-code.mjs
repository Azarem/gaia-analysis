// Prints extracted code of an address range in short form (needs extract:lt, which tags every line with its file offset).
// usage: node scripts/analysis/show-code.mjs <start-end hex>...
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const files = [];
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (n.endsWith('.asm')) files.push(p); } };
walk('extracted');
const lines = [];
for (const f of files) {
  let label = [];
  for (const l of readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = l.match(/^(.*?)\s*; \{(\d+)\}/);
    if (m) { lines.push([Number(m[2]), label, m[1].trim().replace(/\s+/g, ' ')]); label = []; continue; }
    const n = l.match(/^\s*([A-Za-z_]\w*)(:| \{| [#\[<`|&@$%].*)/);
    if (n) label.push(n[2] === ':' ? n[1] + ':' : n[2] === ' {' ? '\n' + n[1] : '\n' + n[1] + n[2].slice(0, 90));
  }
}
lines.sort((a, b) => a[0] - b[0]);
for (const r of process.argv.slice(2)) {
  const [s, e] = r.split('-').map((x) => parseInt(x, 16));
  let out = '';
  for (const [a, label, text] of lines) if (a >= s && a < e) out += label.map((x) => `${x} `).join('') + text + ' | ';
  console.log(`== ${r}${out.startsWith('\n') ? '' : '\n'}${out}\n`);
}
