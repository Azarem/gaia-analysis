// Prints docs/code/blocks.md: every block of jp/blocks.json with its range, parts, the first line of its block note,
// and what ties it to its place (from scripts/analysis/movable-blocks.mjs --all, which it runs). Read-only; run
// npm run extract:lt first.
// usage: node scripts/analysis/blocks-doc.mjs > docs/code/blocks.md
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const groups = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const notes = {};
for (const f of readdirSync('notes/blockNotes')) Object.assign(notes, JSON.parse(readFileSync('notes/blockNotes/' + f, 'utf8')));
const ties = new Map();
for (const line of execFileSync('node', ['scripts/analysis/movable-blocks.mjs', '--all'], { encoding: 'utf8' }).split('\n')) {
    const m = line.match(/^\S+\s+(\S+)\s+(\{.*\})$/); if (m) ties.set(m[1], JSON.parse(m[2]));
}
const cpu = o => `$${((o >> 15)).toString(16).toUpperCase().padStart(2, '0')}:${((o & 0x7FFF) + 0x8000).toString(16).toUpperCase()}`;
const rows = [];
for (const [g, bs] of Object.entries(groups)) for (const [name, b] of Object.entries(bs)) {
    const p = Object.values(b.parts), start = Math.min(...p.map(x => x.start)), end = Math.max(...p.map(x => x.end));
    const code = p.filter(x => x.type === 'Code').length;
    const note = (notes[name] ?? '').split('\n')[0].replace(/^Module \(Phase 9, [^)]*\): /, '').replace(/\|/g, '/').slice(0, 160);
    const t = ties.get(name);
    rows.push({ start, line: `| \`${name}\` | ${cpu(start)}-${cpu(end - 1)} | ${end - start} | ${p.length}${code ? ` (${code} code)` : ''} | ${t?.short ?? '-'} | ${note} |` });
}
rows.sort((a, b) => a.start - b.start);
console.log(`# Code and data blocks

Each block is one file, \`extracted/system/<block>.asm\` (assets are in \`jp/files.json\` and not listed). This page is printed by \`scripts/analysis/blocks-doc.mjs\`.

- The code banks ($00-$04, $09) are cut into modules at borders that no private reference crosses (\`scripts/analysis/module-borders.mjs\`, segments under 1 KB joined to the one before), by \`scripts/import/code-modules.mjs\`. \`module_BB_AAAA\` names a module whose role is not known yet.
- Blocks stay at their original address, so the split does not change the ROM. A block cannot cross a 32 KB bank, which is why the bank-crossing audio blocks come in two halves.
- No block is marked \`movable\`. "Short refs" counts the 2-byte references and branches that cross the block's border (\`scripts/analysis/movable-blocks.mjs\`): a block with any must stay in its bank. A 0 does not make a block movable either: data is reached through pointers the text does not show as labels: map streams by 2-byte words whose bit 15 picks bank $16 or $17, audio blocks by 3-byte linear pointers ($04:C800/$C8C0), town and event tables by 2-byte pointers inside their bank, graphics by bank:address pairs built in code. Moving any of them needs those encodings typed first.

| Block | Range | Bytes | Parts | Short refs | Note |
| --- | --- | --- | --- | --- | --- |
${rows.map(r => r.line).join('\n')}`);
