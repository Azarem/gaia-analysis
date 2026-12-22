// Which blocks could be placed in another bank? Counts, per block, what ties it to its bank. Read-only (run extract:lt first).
//   number  its address is loaded as &label, but the bank next to it is a plain number (LDA #$&label ... LDA #$C1)
//   short   a 2-byte reference or a relative branch crosses its border, in or out
//   compare code compares a stored handler address with plain numbers (CMP #$nnnn ... CMP #$bb) that point into it
// usage: node scripts/analysis/movable-blocks.mjs [--all]
import { readFileSync, readdirSync } from 'fs';

const blocks = [];
for (const [group, bs] of Object.entries(JSON.parse(readFileSync('us/blocks.json', 'utf8')))) {
  for (const [name, b] of Object.entries(bs)) {
    const p = Object.values(b.parts);
    blocks.push({ name, group, start: Math.min(...p.map((x) => x.start)), end: Math.max(...p.map((x) => x.end)), ties: { number: 0, short: 0, compare: 0 } });
  }
}
const byName = new Map(blocks.map((b) => [b.name, b]));
const blockAt = (a) => blocks.find((b) => a >= b.start && a < b.end);
const blockOfFile = (f) => byName.get(f.split(/[\\/]/).pop().slice(0, -4));
const compares = [];

for (const f of readdirSync('extracted', { recursive: true }).filter((n) => n.endsWith('.asm'))) {
  const own = blockOfFile(f);
  if (!own) throw new Error('no block for ' + f);
  const L = readFileSync('extracted/' + f, 'utf8').split(/\r?\n/).map((l) => l.replace(/;.*/, ''));
  L.forEach((l, i) => {
    // block.label = the target is in another block; without a qualifier it is in this one
    for (const m of l.matchAll(/#\$&(?:(\w+)\.)?(\w+)/g)) {
      const target = m[1] ? byName.get(m[1]) : own;
      if (!target) continue;
      const near = L.slice(Math.max(0, i - 6), i + 7).join('\n');
      if (near.includes('^' + (m[1] ? m[1] + '.' : '') + m[2])) continue;
      if (/LDA #\$[CD][0-9A-F]\b/.test(near)) target.ties.number++;
      else if (target !== own) { target.ties.short++; own.ties.short++; }
    }
    if (!l.includes('@') && !l.includes('#')) {
      const s = l.match(/^\s+[A-Z]{3}\s+\W*(\w+)\.(\w+)/);
      if (s && byName.has(s[1])) { byName.get(s[1]).ties.short++; own.ties.short++; }
    }
    const c = l.match(/CMP #\$([0-9A-F]{4})\b/);
    const b = c && L.slice(i + 1, i + 6).join('\n').match(/CMP #\$([CD][0-9A-F])\b/);
    if (b) {
      const t = blockAt(parseInt(b[1] + c[1], 16) & 0x3FFFFF);
      compares.push(`${own.name} line ${i + 1}: $${b[1]}:${c[1]} in ${t?.name}`);
      if (t) t.ties.compare++;
    }
  });
}

const free = blocks.filter((b) => !b.ties.number && !b.ties.short && !b.ties.compare);
const count = (k) => blocks.filter((b) => b.ties[k]).length;
console.log(`blocks ${blocks.length}: no tie found ${free.length}; bank as number ${count('number')}; short reference ${count('short')}; compared address ${count('compare')}`);
console.log('compared addresses:\n  ' + compares.join('\n  '));
if (process.argv.includes('--all')) for (const b of blocks) console.log(b.group.padEnd(10), b.name.padEnd(28), JSON.stringify(b.ties));
else console.log('no tie found:', free.map((b) => b.name).join(' '));
