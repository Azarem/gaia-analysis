// Phase 1.5 helper (read-only): for every COP/WDM/STP found in extracted code that the CDL never executed,
// walks the discovered-code references backwards (label <- referencing instruction's enclosing label)
// until it reaches an instruction the CDL saw executed. Prints, per chain, the first never-executed label
// entered from executed code (the "entry"), which is where code discovery left real code.
//
// usage: node scripts/analysis/cdl-garbage-chains.mjs <file.cdl>

import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const f = readFileSync(process.argv[2]).subarray(9);
const hex = n => n.toString(16).toUpperCase().padStart(6, '0');
const files = [];
const walk = d => { for (const e of readdirSync(d)) { const p = join(d, e); statSync(p).isDirectory() ? walk(p) : p.endsWith('.asm') && files.push(p); } };
walk('extracted');

const REF = /(?:loc|code)_([0-9A-F]{6})\b(?!\+)/g;
const OPLINE = /^\s+([A-Z]{3})\b([^;]*);\s*\{(\d+)\}/;
const LABEL = /^((?:loc|code)_([0-9A-F]{6}))\s*\{/;
const into = new Map();      // target label -> [{src, srcLabel}]
const bad = new Set();
for (const p of files) {
  let cur = null;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    if (/^\S/.test(line)) { const l = LABEL.exec(line); cur = l ? parseInt(l[2], 16) : null; continue; }
    const o = OPLINE.exec(line);
    if (!o) continue;
    const at = +o[3];
    if (['COP', 'WDM', 'STP'].includes(o[1]) && !(f[at] & 1) && cur !== null) bad.add(cur);
    if (!/^(JSR|JSL|JMP|JML|BRL|BRA|B[A-Z]{2}|PER)$/.test(o[1])) continue;
    for (const m of o[2].matchAll(REF)) {
      const t = parseInt(m[1], 16);
      if (!into.has(t)) into.set(t, []);
      into.get(t).push({ src: at, srcLabel: cur });
    }
  }
}
const entries = new Map();
for (const b of bad) {
  const seen = new Set([b]), queue = [b];
  while (queue.length) {
    const l = queue.shift();
    for (const r of into.get(l) ?? []) {
      if (f[r.src] & 1) { const k = hex(l); entries.set(k, (entries.get(k) ?? new Set()).add(hex(r.src))); continue; }
      if (r.srcLabel !== null && !seen.has(r.srcLabel)) { seen.add(r.srcLabel); queue.push(r.srcLabel); }
    }
  }
}
console.log(`bad labels ${bad.size}, entries from executed code ${entries.size}`);
for (const [k, v] of [...entries].sort()) console.log(`  ${k} <- ${[...v].join(', ')}`);
