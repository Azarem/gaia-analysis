// Lists every part of type Binary with what references it in the extracted text (the instruction and its file),
// and its first bytes, to decide what each one is. Read-only; run npm run extract:lt first.
// usage: node --env-file=.env.local scripts/analysis/binary-readers.mjs [--min=N] [--block=name] [--json]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const arg = (n, d) => process.argv.find(a => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const min = +arg('min', 0), only = arg('block');
const rom = readFileSync(process.env.ROM_PATH);
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const parts = [];
for (const [g, bs] of Object.entries(blocks)) for (const [b, blk] of Object.entries(bs)) for (const [n, p] of Object.entries(blk.parts)) if (p.type === 'Binary' && p.end - p.start >= min && (!only || only === b)) parts.push({ name: n, block: b, ...p, refs: [] });
const byName = new Map(parts.map(p => [p.name, p]));
const walk = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.asm') ? [p] : []; });
for (const f of walk('extracted')) {
    const L = readFileSync(f, 'utf8').split('\n');
    L.forEach((line, i) => {
        if (/^\s*;/.test(line)) return;
        for (const m of line.matchAll(/[$@&^]*(?:\w+\.)?(\b[A-Za-z_]\w*)(\+[0-9A-F]+)?/g)) {
            const p = byName.get(m[1]); if (!p) continue;
            if (line.trim().startsWith(p.name)) continue;
            p.refs.push(`${line.replace(/;.*/, '').trim()}  [${f.split(/[\\/]/).slice(1).join('/')}]`);
        }
    });
}
if (process.argv.includes('--json')) { console.log(JSON.stringify(parts)); process.exit(0); }
for (const p of parts) {
    const bytes = [...rom.slice(p.start, Math.min(p.end, p.start + 24))].map(x => x.toString(16).padStart(2, '0')).join(' ');
    console.log(`${p.block}/${p.name} ${p.end - p.start}B  ${bytes}`);
    for (const r of [...new Set(p.refs)].slice(0, 6)) console.log('    ' + r);
}
