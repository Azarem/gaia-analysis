// Cut points inside the Binary parts: every place the decoded code reads with a raw long address (`LDA $03A200,X`) or
// with a part label plus an offset (`LDA binary_019DF3+20D,X`) that lands inside a Binary part starts a table there.
// Close reads (within --gap bytes, default 8, of the cut before) are taken as fields of one table and give no cut.
// Read-only unless --write: plans/mapping/specs/p10-raw-cuts.json (split-part operations named data_<BB><AAAA>).
// usage: node --env-file=.env.local scripts/analysis/raw-cuts.mjs [--write] [--gap=N] [--part=name]   (after extract:lt)
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const arg = (n, d) => process.argv.find(a => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const gap = +arg('gap', 8), only = arg('part');
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const parts = [];
for (const bs of Object.values(blocks)) for (const blk of Object.values(bs)) for (const [n, p] of Object.entries(blk.parts)) parts.push({ name: n, ...p });
const byName = new Map(parts.map(p => [p.name, p]));
const binAt = o => parts.find(p => p.type === 'Binary' && o > p.start && o < p.end && (!only || p.name === only));
const loRom = v => ((v >> 16) & 0x7F) * 0x8000 + (v & 0xFFFF) - 0x8000;
const cpu = o => `${((o >> 15)).toString(16).toUpperCase().padStart(2, '0')}${(0x8000 + (o & 0x7FFF)).toString(16).toUpperCase()}`;
const hits = new Map(); // part -> Map(offset -> [reads])
const walk = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.asm') ? [p] : []; });
for (const f of walk('extracted')) for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = /^\s{4}([A-Z]{3})\s+(.*?)\s*;\s*\{(\d+)\}/.exec(line);
    if (!m) continue;
    let o = null;
    const raw = /\$@([0-9A-F]{6})\b/.exec(m[2]);
    if (raw && (parseInt(raw[1], 16) & 0xFFFF) >= 0x8000) o = loRom(parseInt(raw[1], 16));
    const lab = /\$[&@](?:\w+\.)?([A-Za-z_]\w*)\+([0-9A-F]+)/.exec(m[2]);
    if (lab && byName.has(lab[1])) o = byName.get(lab[1]).start + parseInt(lab[2], 16);
    if (o === null) continue;
    const p = binAt(o);
    if (!p) continue;
    const h = hits.get(p.name) ?? hits.set(p.name, new Map()).get(p.name);
    (h.get(o) ?? h.set(o, []).get(o)).push(`${m[1]} ${m[2]} [${f.split(/[\\/]/).pop()} {${m[3]}}]`);
}
const spec = [];
for (const [name, h] of hits) {
    const p = byName.get(name);
    let prev = name, last = p.start;
    for (const o of [...h.keys()].sort((a, b) => a - b)) {
        console.log(`${name} +${(o - p.start).toString(16).toUpperCase()} ($${cpu(o)}): ${[...new Set(h.get(o))].slice(0, 3).join('; ')}`);
        if (o - last < gap) continue;
        const n = `data_${cpu(o)}`;
        spec.push({ op: 'split-part', part: prev, at: o, name: n });
        prev = n; last = o;
    }
}
console.log(`${spec.length} cuts`);
if (process.argv.includes('--write')) writeFileSync('plans/mapping/specs/p10-raw-cuts.json', JSON.stringify(spec, null, 2) + '\n');
