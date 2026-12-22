// Phase 8.1: writes a `npm run merge` spec of part notes from the tables in rs1-baserom's RUNBOOK.md and
// references/*.md. A table row gives a note when one of its columns names a routine or data address ($BB:AAAA, the
// first one in the cell; a range counts by its start) that is exactly the start of a part, and another column
// describes it (Role, Purpose, Meaning, Effect, Notes, Description, Use, Behaviour). The note is that description,
// with the doc and section it comes from. Parts that already have a note are left alone; a part described by several
// rows gets all of them (at most 4). Sections about the tier/module plan, Tiger's Nest, save editors and the site are skipped.
// usage: node scripts/import/rs1-doc-notes.mjs [rs1 folder=../rs1-baserom] -> plans/mapping/specs/p8-rs1-doc-notes.json
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
const root = process.argv[2] ?? '../rs1-baserom';
const SKIP = /Tiger|[Tt]ier|save editor|Save editor|WinForms|Landing page|treemap|Publication|Preflight|Patch and claim|Transferring the index/;
const DESC = /^(role|purpose|meaning|effect|notes?|description|use|behaviou?r|what it (does|is|did)|function|static behaviou?r.*|.*decoded behaviou?r|name)$/i;
const ADDR = /(body|routine|entry|address|handler|target|thunk|start|table|location|range|offset|pc|stream|site|stub|span)/i;
const docs = ['RUNBOOK.md', ...readdirSync(join(root, 'references')).filter(f => f.endsWith('.md')).map(f => 'references/' + f)];
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const partAt = new Map();
for (const g of Object.values(blocks)) for (const blk of Object.values(g)) for (const [p, v] of Object.entries(blk.parts)) partAt.set(v.start, p);
const noted = new Set();
for (const d of ['partNotes', 'blockNotes']) for (const f of readdirSync('notes/' + d)) for (const k of Object.keys(JSON.parse(readFileSync(`notes/${d}/${f}`, 'utf8')))) noted.add(k);
const fileOf = new Map();
const walk = dir => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p); else if (f.endsWith('.asm')) {
    const rel = p.slice('extracted/'.length).replaceAll('\\', '/');
    let pending = [];
    for (const line of readFileSync(p, 'utf8').split('\n')) {
        const l = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)(?:\s*[{[]|:)\s*$/) ?? line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*[{[]/);
        if (l) { fileOf.set(l[1], rel); pending.push(l[1]); }
        const tag = line.match(/\{(\d+)\}/);
        if (tag && pending.length) { for (const x of pending) if (!partAt.has(+tag[1])) partAt.set(+tag[1], x); pending = []; }
    } } } };
walk('extracted');
const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim());
const offsetOf = cell => { const m = cell.match(/\$([0-9A-F]{2}):([89A-F][0-9A-F]{3})\b/); if (!m) return -1; const bank = parseInt(m[1], 16) & 0x7F; return bank > 0x1F ? -1 : bank * 0x8000 + parseInt(m[2], 16) - 0x8000; };
const found = new Map();
for (const doc of docs) {
    const lines = readFileSync(join(root, doc), 'utf8').split('\n');
    let section = '';
    for (let i = 0; i < lines.length; i++) {
        const h = lines[i].match(/^#{2,4}\s+(.*)/); if (h) { section = h[1].trim(); continue; }
        if (!lines[i].trim().startsWith('|') || !/^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? '') || SKIP.test(section)) continue;
        const head = cells(lines[i]);
        const d = head.findIndex(c => DESC.test(c.replace(/[*`]/g, '')));
        if (d < 0) continue;
        const rank = c => /body|routine/i.test(c) ? 0 : /entry|handler|target/i.test(c) ? 1 : 2;
        const addrCols = head.map((c, k) => k).filter(k => k !== d && ADDR.test(head[k])).sort((a, b) => rank(head[a]) - rank(head[b]));
        for (let j = i + 2; j < lines.length && lines[j].trim().startsWith('|'); j++) {
            const row = cells(lines[j]);
            const desc = (row[d] ?? '').replace(/\*\*/g, '').trim();
            if (!desc || desc === '-' || /^`?[A-Za-z_][A-Za-z0-9_]*`?$/.test(desc) || desc.length < 12) continue;
            for (const k of addrCols.length ? addrCols : row.map((_, k) => k).filter(k => k !== d)) {
                const o = offsetOf(row[k] ?? ''); const label = partAt.get(o);
                if (!label || noted.has(label) || !fileOf.has(label)) continue;
                // a description that only repeats the label (`Hide unless sole node` for ..._HideUnlessSoleNode) adds nothing
                if (label.toLowerCase().replace(/_/g, '').includes(desc.toLowerCase().replace(/[^a-z0-9]/g, ''))) break;
                const f = found.get(label) ?? []; if (f.length < 4 && !f.some(x => x.desc === desc)) f.push({ desc, src: `${doc.replace('references/', '')}, ${section}` });
                found.set(label, f);
                break;
            }
            i = j;
        }
    }
}
const spec = {};
for (const [label, rows] of found) {
    const text = rows.map(r => `${r.desc} (rs1-baserom ${r.src})`).join('\n');
    ((spec[fileOf.get(label)] ??= {}).partNotes ??= {})[label] = text;
}
writeFileSync('plans/mapping/specs/p8-rs1-doc-notes.json', JSON.stringify(spec, null, 2) + '\n');
console.log(`${found.size} part notes in ${Object.keys(spec).length} files`);
