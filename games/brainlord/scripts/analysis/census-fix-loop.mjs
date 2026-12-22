// Phase 1 census helper (mapping plan 1.4). Repeats extract:lt + rebuild; when the rebuild stops on an
// instruction that cannot be real code (BRK / COP / WDM / STP: Brain Lord has no COP scripting, its COP/BRK
// vectors are a bare RTI), it types the piece as Binary in us/types.json and tries again.
//
//   - the enclosing top-level label is typed Binary, unless that label start was reached by the static
//     tracer (trace JSON), in which case only the failing instruction's address is typed Binary;
//   - every decision is appended to plans/mapping/phase1-census-types.md for review (Binary is always
//     byte-safe: a wrong decision hides code, it never changes the ROM).
//
// usage: node scripts/analysis/census-fix-loop.mjs <trace.json> [--max=N]

import { readFileSync, writeFileSync, appendFileSync, readdirSync, existsSync } from 'fs';
import { join } from 'path';
import { execSync } from 'child_process';

const tracePath = process.argv[2];
const max = +(process.argv.find(a => a.startsWith('--max='))?.slice(6) ?? 40);
const traced = new Set();
for (const [a, b] of JSON.parse(readFileSync(tracePath, 'utf8')).ranges) traced.add(parseInt(a, 16));
const logPath = 'plans/mapping/phase1-census-types.md';
if (!existsSync(logPath)) writeFileSync(logPath, '# Phase 1 census: pieces typed Binary by the fix loop\n\nEach row: address (decimal), hex, file, reason. Review in Phase 8; Binary is byte-safe.\n\n| addr | hex | file | reason |\n|---|---|---|---|\n');

const setType = (addr, type) => {
  const t = JSON.parse(readFileSync('us/types.json', 'utf8'));
  t[addr] = type;
  const keys = Object.keys(t).sort((a, b) => a - b);
  writeFileSync('us/types.json', '{\n' + keys.map(k => `    "${k}": "${t[k]}"`).join(',\n') + '\n}\n');
};
const find = (dir, name) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) { const r = find(p, name); if (r) return r; } else if (e.name === name) return p; } };
const run = (cmd) => { try { return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return (e.stdout ?? '') + (e.stderr ?? ''); } };

for (let i = 0; i < max; i++) {
  run('npm run extract:lt');
  const out = run('npm run rebuild');
  const sha = /SHA-1: (\w+)/.exec(out);
  if (sha) { console.log(`clean rebuild after ${i} fixes, SHA-1 ${sha[1]}`); process.exit(0); }
  const m = /Error processing (\w+) at line (\d+): (Unknown COP command|Unknown BRK)/.exec(out);
  if (!m) { console.log('stopped on another error:\n' + out.split('\n').filter(l => /Error/.test(l)).slice(0, 3).join('\n')); process.exit(1); }
  const file = find('extracted', m[1] + '.asm');
  const lines = readFileSync(file, 'utf8').split('\n');
  const n = +m[2] - 1;
  const tag = /\{(\d+)\}/.exec(lines[n]);
  let s = n; while (s > 0 && !/^\w+ \{/.test(lines[s])) s--;
  const label = /^(\w+) \{/.exec(lines[s])?.[1];
  let first = n; for (let k = s + 1; k <= n; k++) { const t = /\{(\d+)\}/.exec(lines[k]); if (t) { first = +t[1]; break; } }
  const startAddr = typeof first === 'number' ? first : +tag[1];
  let addr, reason;
  if (traced.has(startAddr)) { addr = +tag[1]; reason = `${m[3]} inside traced code ${label}; failing instruction only`; }
  else { addr = startAddr; reason = `${m[3]} in ${label} (not reached by the tracer)`; }
  setType(addr, 'Binary');
  appendFileSync(logPath, `| ${addr} | ${addr.toString(16).toUpperCase().padStart(6, '0')} | ${m[1]} | ${reason} |\n`);
  console.log(`fix ${i + 1}: ${addr} (${label}) ${reason}`);
}
console.log('max iterations reached');
