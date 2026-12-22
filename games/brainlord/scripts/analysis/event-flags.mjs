// Writes docs/event-flags.md: every fixed event flag number with the parts that set, clear or test it.
// Sources: calls of FlagSet/FlagClear/FlagTest with a constant, the text codes [IFN], [IF], [CLR], [SET], the event and shop records.
// usage: node scripts/analysis/event-flags.mjs   (needs a fresh `npm run extract:lt`)
import { readFileSync, writeFileSync, readdirSync } from 'fs';
const uses = new Map(), add = (n, kind, part) => { if (!uses.has(n)) uses.set(n, { set: new Set(), clear: new Set(), test: new Set() }); uses.get(n)[kind].add(part); };
const TEXT = { IFN: 'test', IF: 'test', CLR: 'clear', SET: 'set' };
const EVENT = { event_set_flag: ['set', 1], event_music_unless_flag: ['test', 0], event_music_if_flag: ['test', 0], event_spawn_list_if_flag: ['test', 0], shop_entry: ['test', 1] };
const num = (s) => (/^#\$?([0-9A-F]+)$/.exec(s) ? parseInt(/([0-9A-F]+)$/.exec(s)[1], 16) : NaN);
for (const f of readdirSync('extracted', { recursive: true }).filter((f) => f.endsWith('.asm'))) {
  let part = ''; const lines = readFileSync('extracted/' + f, 'utf8').split('\n');
  lines.forEach((l, i) => {
    const head = /^(\w+) [\[{`#<]/.exec(l); if (head) part = head[1];
    const call = /JSL \$@(?:\w+\.)?Flag(Set|Clear|Test)\b/.exec(l);
    if (call) for (let j = i - 1; j > i - 6 && j >= 0; j--) {
      const t = lines[j].replace(/;.*/, '').trim(), k = /^LDA #\$([0-9A-F]{4})$/.exec(t);
      if (k) { add(parseInt(k[1], 16), call[1].toLowerCase(), part); break; }
      if (!/^(REP|SEP|PHA|PHX|PHY)\b/.test(t)) break;
    }
    for (const t of l.matchAll(/\[(IFN|IF|CLR|SET):([0-9A-F]+)/g)) add(parseInt(t[2], 16), TEXT[t[1]], part);
    const rec = /(\w+) < ([^>]*)>/.exec(l);
    if (rec && EVENT[rec[1]]) { const [kind, at] = EVENT[rec[1]], n = num(rec[2].split(',')[at]?.trim() ?? ''); if (!Number.isNaN(n) && n) add(n, kind, part); }
  });
}
const cell = (s) => { const a = [...s]; return a.length ? a.slice(0, 4).map((p) => `\`${p}\``).join(', ') + (a.length > 4 ? ` and ${a.length - 4} more` : '') : '–'; };
const rows = [...uses].sort((a, b) => a[0] - b[0]);
const never = rows.filter(([, u]) => !u.set.size).map(([n]) => n), unread = rows.filter(([, u]) => !u.test.size).map(([n]) => n);
const head = readFileSync('docs/event-flags.md', 'utf8').split('<!-- generated -->')[0];
writeFileSync('docs/event-flags.md', head + `<!-- generated -->
## Every fixed number

Made by \`scripts/analysis/event-flags.mjs\`; ${rows.length} numbers. Numbers that the code computes (the ranges above) are not listed one by one.

| Flag | Set by | Cleared by | Tested by |
|---|---|---|---|
${rows.map(([n, u]) => `| ${n} (\`$${n.toString(16).toUpperCase().padStart(3, '0')}\`) | ${cell(u.set)} | ${cell(u.clear)} | ${cell(u.test)} |`).join('\n')}

Tested or cleared, but set by no fixed number found: ${never.join(', ')}.

Set or cleared, but not tested by a fixed number: ${unread.join(', ')}.
`);
console.log(rows.length, 'flags; never set', never.length, '; never tested', unread.length);
