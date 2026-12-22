// Phase 8.1, second pass: for every part that rs1-baserom's RUNBOOK.md or references/*.md discuss in running text
// (a $BB:AAAA address inside the part) and that still has no note after p8-rs1-doc-notes, writes a one-line note that
// names the doc sections, so the finding can be found. The reference docs are copied to docs/reference/.
// usage: node scripts/import/rs1-doc-pointers.mjs [rs1 folder=../rs1-baserom] -> plans/mapping/specs/p8-rs1-doc-pointers.json
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
const root = process.argv[2] ?? '../rs1-baserom';
const SKIP = /Tiger|[Tt]ier|save editor|Save editor|WinForms|Landing page|treemap|Publication|Preflight|Patch and claim|Transferring the index|EN /;
const docs = ['RUNBOOK.md', ...readdirSync(join(root, 'references')).filter(f => /^rs1-.*\.md$/.test(f)).map(f => 'references/' + f)];
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const parts = [];
for (const g of Object.values(blocks)) for (const blk of Object.values(g)) for (const [p, v] of Object.entries(blk.parts)) parts.push([v.start, v.end, p]);
const noted = new Set();
for (const d of ['partNotes', 'blockNotes']) for (const f of readdirSync('notes/' + d)) for (const k of Object.keys(JSON.parse(readFileSync(`notes/${d}/${f}`, 'utf8')))) noted.add(k);
const fileOf = new Map();
const walk = dir => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p); else if (f.endsWith('.asm')) for (const m of readFileSync(p, 'utf8').matchAll(/^([A-Za-z_][A-Za-z0-9_]*)\s*[{[]/gm)) fileOf.set(m[1], p.slice('extracted/'.length).replaceAll('\\', '/')); } };
walk('extracted');
const found = new Map();
for (const doc of docs) {
    let section = '';
    const where = doc === 'RUNBOOK.md' ? 'rs1-baserom RUNBOOK.md' : `docs/reference/${doc.slice('references/'.length)}`;
    for (const line of readFileSync(join(root, doc), 'utf8').split('\n')) {
        const h = line.match(/^#{2,4}\s+(.*)/); if (h) { section = h[1].trim().replace(/`/g, ''); continue; }
        if (SKIP.test(section) || !section) continue;
        for (const m of line.matchAll(/\$([0-9A-F]{2}):([89A-F][0-9A-F]{3})\b/g)) {
            const bank = parseInt(m[1], 16) & 0x7F; if (bank > 0x1F) continue;
            const off = bank * 0x8000 + parseInt(m[2], 16) - 0x8000;
            const p = parts.find(([s, e]) => off >= s && off < e);
            if (!p || noted.has(p[2]) || !fileOf.has(p[2])) continue;
            const s = found.get(p[2]) ?? new Map(); s.set(`${where} "${section}"`, (s.get(`${where} "${section}"`) ?? 0) + 1); found.set(p[2], s);
        }
    }
}
const spec = {};
for (const [label, secs] of found) {
    const top = [...secs].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k);
    ((spec[fileOf.get(label)] ??= {}).partNotes ??= {})[label] = `Discussed in ${top.join('; ')}.`;
}
writeFileSync('plans/mapping/specs/p8-rs1-doc-pointers.json', JSON.stringify(spec, null, 2) + '\n');
console.log(`${found.size} pointer notes in ${Object.keys(spec).length} files`);
