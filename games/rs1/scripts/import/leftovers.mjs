// The last Binary parts: nothing in the decoded code reads them by label or raw address (scripts/analysis/binary-readers.mjs
// finds no reference), the code decoder rejects them as code (scripts/analysis/code-candidates.mjs) and no file format
// fits. Each is typed as data so that no block keeps a Binary part:
//   - text tables that decode under a string type are typed with it (checked by the byte-identical rebuild);
//   - everything else becomes a Byte array: an honest "unknown data" type that keeps every byte visible in the .asm.
// Writes plans/mapping/specs/p10-leftovers.json (the `npm run blocks` spec) and docs/code/unknown-data.md, the list of
// these parts with their size, byte profile, the reason they stay untyped beyond Byte, and the earlier notes.
// usage: node --env-file=.env.local scripts/import/leftovers.mjs   (then npm run blocks -- plans/mapping/specs/p10-leftovers.json)
//        node --env-file=.env.local scripts/import/leftovers.mjs --doc   (after that: only rewrites the doc, for the parts the spec lists)
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const rom = readFileSync(process.env.ROM_PATH);
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const notes = {};
for (const f of readdirSync('notes/blockNotes')) Object.assign(notes, JSON.parse(readFileSync(`notes/blockNotes/${f}`, 'utf8')));
for (const d of ['notes/partNotes']) try { for (const f of readdirSync(d)) Object.assign(notes, JSON.parse(readFileSync(`${d}/${f}`, 'utf8'))); } catch { }
// string types checked one by one with --dry-run (a table whose glyphs fall outside the type's map does not rebuild)
const STRINGS = { bank1c_name_table_1: 'NameString(8)' };
// reasons that the byte profile cannot give
const WHY = {
    bank1c_name_table_2: '64 ten-byte text slots; some glyph pairs fall outside the NameString map, so the string type does not rebuild',
    event_tail_status_text: 'stat and status names with interior $FF separators; no string type rebuilds it, and its readers are event scripts at computed offsets',
    event_tail_records_fac0: 'read only by event scripts at computed offsets (see the note); record layout open',
    event_tail_arrays_f740: 'read only by event scripts at computed offsets (see the note); byte and word arrays, layout open',
    event_tail_flags_f340: 'read only by event scripts at computed offsets (see the note); 8-byte groups of flag bytes, stride open',
    bank1e_8408_data: 'structured records (see the note) with no reader in the decoded code',
    binary_04A875: 'after the last sprite record in bank $09; dense bytes with no reader',
};
const docOnly = process.argv.includes('--doc');
const listed = docOnly ? new Set(JSON.parse(readFileSync('plans/mapping/specs/p10-leftovers.json', 'utf8')).map(o => o.part)) : null;
const cpu = o => `$${(o >> 15).toString(16).toUpperCase().padStart(2, '0')}:${(0x8000 + (o & 0x7FFF)).toString(16).toUpperCase()}`;
// references written through jp/labels.json (scripts/analysis/propose-labels.mjs): the code builds a pointer to the part
const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(`${d}/${e.name}`) : e.name.endsWith('.asm') ? [`${d}/${e.name}`] : []);
const asm = walk('extracted').map(f => [f, readFileSync(f, 'utf8')]);
const pointedFrom = n => asm.filter(([, t]) => new RegExp(`[&^](?:\\w+\\.)?${n}\\b`).test(t)).map(([f]) => f.split('/').pop().replace('.asm', ''));
const kind = (p, b) => {
    const len = p.end - p.start, c = new Array(256).fill(0);
    for (let i = p.start; i < p.end; i++) c[rom[i]]++;
    let h = 0; for (const k of c) if (k) h -= (k / len) * Math.log2(k / len);
    const from = pointedFrom(p.name);
    if (from.length) return [`the code builds a pointer to it (${from.join(', ')}), but its layout is not known`, h];
    const top = c.indexOf(Math.max(...c));
    if (c[top] === len) return [`fill: all $${top.toString(16).toUpperCase().padStart(2, '0')}`, h];
    if (c[top] / len >= 0.85) return [`fill with ${len - c[top]} other byte(s): ${Math.round(c[top] / len * 100)}% $${top.toString(16).toUpperCase().padStart(2, '0')}`, h];
    if (STRINGS[p.name]) return ['text table', h];
    if (WHY[p.name]) return [WHY[p.name], h];
    if (h >= 6) return ['dense data with no reader (high entropy: compressed or packed data whose pointer is computed)', h];
    if (len <= 128 && /^(display_object|bank0[123]_|event_scripts|module_|engine_core|audio_service|sprite_windows|tile_rows|bank01_entry)/.test(b)) return ['fragment between code or script records, not reached by the decoded code', h];
    return ['table with no reader found', h];
};
const spec = [], rows = [];
for (const [g, bs] of Object.entries(blocks)) for (const [bn, blk] of Object.entries(bs)) for (const [n, p] of Object.entries(blk.parts)) {
    if (docOnly ? !listed.has(n) : p.type !== 'Binary') continue;
    const [why, h] = kind({ ...p, name: n }, bn);
    const type = STRINGS[n] ?? 'Byte';
    if (docOnly && p.type !== type) continue;
    spec.push({ op: 'type', part: n, type });
    rows.push({ g, bn, n, p, why, h, type, note: (notes[n] ?? '').split('\n')[0] });
}
rows.sort((a, b) => (b.p.end - b.p.start) - (a.p.end - a.p.start));
if (!docOnly) writeFileSync('plans/mapping/specs/p10-leftovers.json', JSON.stringify(spec, null, 2) + '\n');
const md = [
    '# Data with no known meaning',
    '',
    'Generated by `scripts/import/leftovers.mjs`. These were the last Binary parts in `jp/blocks.json`. No instruction reads',
    'them directly (a few are reached through a pointer the code builds, written with `jp/labels.json`), none decodes as',
    'reachable code and none matches a file format, so each is typed as a plain `Byte` array (or a string type where its text decodes) and',
    'kept in the block where it sits. The reason column says why nothing better fits; a later reader or a live probe',
    'can retype any of them with `npm run blocks`.',
    '',
    `${rows.length} parts, ${rows.reduce((s, r) => s + r.p.end - r.p.start, 0)} bytes.`,
    '',
    '| Part | Block | Where | Bytes | Entropy | Type | Why | Earlier note |',
    '|---|---|---|---:|---:|---|---|---|',
    ...rows.map(r => `| \`${r.n}\` | ${r.g}/${r.bn} | ${cpu(r.p.start)} | ${r.p.end - r.p.start} | ${r.h.toFixed(2)} | ${r.type} | ${r.why} | ${r.note.replace(/\|/g, '\\|').slice(0, 220)} |`),
    '',
];
writeFileSync('docs/code/unknown-data.md', md.join('\n'));
console.log(`${spec.length} parts typed; docs/code/unknown-data.md written`);
