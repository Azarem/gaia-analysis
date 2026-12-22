// Read-only helper: runs nothing; given the rebuild error text on stdin, prints the extracted asm context around it.
// usage: npm run rebuild 2>&1 | node scripts/analysis/rebuild-error-context.mjs
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
const text = readFileSync(0, 'utf8');
const m = /Error processing (\w+) at line (\d+): (.*)/.exec(text) ?? /Invalid operand '([^']+)'.*/.exec(text);
if (!m) { console.log(text.split('\n').filter(l => /SHA-1|Error/.test(l)).join('\n')); process.exit(0); }
if (m.length === 2) { console.log(m[0]); process.exit(0); }
const find = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) { const r = find(p); if (r) return r; } else if (e.name === m[1] + '.asm') return p; } };
const lines = readFileSync(find('extracted'), 'utf8').split('\n');
const n = +m[2];
console.log(m[0]);
let s = n - 1; while (s > 0 && !/^\S/.test(lines[s]) ) s--;
for (let i = Math.max(s, n - 25); i < Math.min(lines.length, n + 6); i++) console.log(`${i + 1}: ${lines[i].slice(0, 70)}`);
