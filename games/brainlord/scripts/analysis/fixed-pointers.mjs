// Lists fixed long pointers in decoded code: a bank constant stored to X+2 with the word constant stored to X before it
// (or low/high byte constants). Reads every extracted .asm file. Read-only.
// usage: node scripts/analysis/fixed-pointers.mjs <bank hex> [bank hex ...]
import { readFileSync, readdirSync } from 'fs';
const banks = new Set(process.argv.slice(2).map((b) => b.toUpperCase()));
const found = new Map();
for (const f of readdirSync('extracted', { recursive: true }).filter((n) => n.endsWith('.asm'))) {
  let block = '';
  const last = [];
  for (const l of readFileSync('extracted/' + f, 'utf8').split(/\r?\n/)) {
    const b = /^([A-Za-z_]\w*) \{/.exec(l);
    if (b) { block = b[1]; last.length = 0; }
    const m = /^\s+(\w{3})\s*([^;]*?)\s*(?:;|$)/.exec(l);
    if (!m) continue;
    last.push([m[1], m[2]]);
    if (last.length > 30) last.shift();
    const st = last.at(-1), ld = last.at(-2)?.[0] === 'SEP' ? last.at(-3) : last.at(-2);
    if (st[0] !== 'STA' || ld?.[0] !== 'LDA') continue;
    const k = /^#\$([0-9A-F]{2})$/.exec(ld[1]);
    if (!k || !banks.has(k[1])) continue;
    let word = null, lo = null, hi = null;
    for (let i = last.length - 3; i >= 0 && word === null; i--) {
      if (last[i][0] !== 'STA') continue;
      const v = last.slice(0, i).reverse().find((x) => x[0] === 'LDA');
      const w = /^#\$([0-9A-F]{4})$/.exec(v?.[1] ?? ''), y = /^#\$([0-9A-F]{2})$/.exec(v?.[1] ?? '');
      if (w) word = w[1];
      else if (y) { if (hi === null) hi = y[1]; else if (lo === null) { lo = y[1]; word = hi + lo; } }
      else break;
    }
    const key = `${k[1]}:${word ?? '????'}`;
    if (!found.has(key)) found.set(key, new Set());
    found.get(key).add(`${block}(${st[1]})`);
  }
}
for (const [k, v] of [...found].sort()) console.log(k, [...v].join(' '));
