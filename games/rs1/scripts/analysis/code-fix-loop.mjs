// Phase 2 helper: the rs1 code index misses some code (bytes reached by a branch, jump or call from indexed code, for
// example targets of jump tables). gaia-core emits a branch to such a byte as a label that no part defines, and the
// rebuild stops with "Invalid (relative) operand loc_X". This loop repeats extract:lt + rebuild and, before each
// rebuild, types every such target as Code in jp/types.json (only targets of B**/BRL/JMP/JML/JSR/JSL operands in Code
// parts). Every decision is appended to plans/mapping/phase2-code-types.md for review.
//
// usage: node scripts/analysis/code-fix-loop.mjs [--max=N]
import { readFileSync, writeFileSync, appendFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';

const max = +(process.argv.find(a => a.startsWith('--max='))?.slice(6) ?? 20);
const logPath = 'plans/mapping/phase2-code-types.md';
if (!existsSync(logPath)) writeFileSync(logPath, '# Phase 2: code the rs1 index missed, typed Code by scripts/analysis/code-fix-loop.mjs\n\nEach row: file offset (decimal), hex, the label gaia-core printed, the instruction that reaches it. Review when the code is regrouped.\n\n| offset | hex | label | reached from |\n|---|---|---|---|\n');
const run = cmd => { try { return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }); } catch (e) { return (e.stdout ?? '') + (e.stderr ?? ''); } };
const files = () => { const r = []; const w = d => { for (const e of readdirSync(d)) { const p = join(d, e); statSync(p).isDirectory() ? w(p) : p.endsWith('.asm') && r.push(p); } }; w('extracted'); return r; };
const FLOW = /^\s{4}(B[A-Z]{2}|BRL|JMP|JML|JSR|JSL)\s+\(?\$?[&@]?(?:\w+\.)?((?:loc|code|sub)_([0-9A-F]{6}))\b.*?;\s*\{(\d+)\}/;
const DEF = /^\s{0,2}([A-Za-z_]\w*)\s*(?:\{|\[|:|#|$)/;

for (let pass = 1; pass <= max; pass++) {
    run('npm run extract:lt');
    const defs = new Set(), wanted = new Map();
    for (const f of files()) for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
        const d = DEF.exec(line); if (d && !line.startsWith('    ')) defs.add(d[1]);
        const m = FLOW.exec(line); if (m && !wanted.has(m[2])) wanted.set(m[2], { off: parseInt(m[3], 16), from: `${line.trim().split(';')[0].trim()} at ${m[4]}` });
    }
    const add = [...wanted].filter(([label]) => !defs.has(label));
    const types = JSON.parse(readFileSync('jp/types.json', 'utf8'));
    const fresh = add.filter(([, v]) => types[v.off] !== 'Code');
    for (const [label, v] of fresh) { types[v.off] = 'Code'; appendFileSync(logPath, `| ${v.off} | ${v.off.toString(16).toUpperCase().padStart(6, '0')} | ${label} | \`${v.from}\` |\n`); }
    const keys = Object.keys(types).sort((a, b) => a - b);
    writeFileSync('jp/types.json', '{\n' + keys.map(k => `    "${k}": "${types[k]}"`).join(',\n') + '\n}\n');
    if (fresh.length) { console.log(`pass ${pass}: typed ${fresh.length} target(s) Code`); continue; }
    run('npm run extract:lt');
    const out = run('npm run rebuild');
    const sha = /SHA-1: (\w+)/.exec(out);
    if (sha) { console.log(`pass ${pass}: rebuild OK, SHA-1 ${sha[1]}`); break; }
    console.log(`pass ${pass}: rebuild fails and nothing left to type:\n${out.split('\n').filter(l => /Error/.test(l)).slice(0, 3).join('\n')}`);
    break;
}
