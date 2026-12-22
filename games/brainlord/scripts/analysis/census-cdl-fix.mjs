// Phase 1.5 census helper, CDL version of census-fix-loop.mjs. Repeats extract:lt + rebuild. Before each
// rebuild it types as Binary (us/types.json) the start of every discovered-code label that contains a
// COP/WDM/STP opcode the Mesen2 CDL never executed (Brain Lord's COP/BRK vectors are a bare RTI, so such
// an opcode is data decoded as code). Labels that start on executed code are never typed. If the rebuild
// still stops on a COP/BRK, the failing label is typed the same way. Every decision is appended to
// plans/mapping/phase1-census-types.md. A rebuild stop on "Invalid (relative) operand loc_X" (a branch or call into
// the middle of a Binary part, where the extractor emits no label) types X as Code. Binary is byte-safe: a wrong decision hides code, never changes bytes.
//
// Once no COP/WDM/STP is left, one pass also types Binary every never-executed discovered label that no
// executed code reaches through branches/jumps/calls (labels made by the extractor's pointer heuristics, or by
// data decoded as code); --no-unreached skips that pass. Labels typed Code by this script are kept.
//
// usage: node scripts/analysis/census-cdl-fix.mjs <file.cdl> [--max=N] [--no-unreached]

import { readFileSync, writeFileSync, appendFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { execSync } from 'child_process';

const f = readFileSync(process.argv[2]).subarray(9);
const max = +(process.argv.find(a => a.startsWith('--max='))?.slice(6) ?? 30);
const logPath = 'plans/mapping/phase1-census-types.md';
const hex = n => n.toString(16).toUpperCase().padStart(6, '0');
const run = cmd => { try { return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }); } catch (e) { return (e.stdout ?? '') + (e.stderr ?? ''); } };
const files = () => { const r = []; const w = d => { for (const e of readdirSync(d)) { const p = join(d, e); statSync(p).isDirectory() ? w(p) : p.endsWith('.asm') && r.push(p); } }; w('extracted'); return r; };
const setTypes = (list, type = 'Binary') => {
  const t = JSON.parse(readFileSync('us/types.json', 'utf8'));
  for (const a of list) t[a] = type;
  const keys = Object.keys(t).sort((a, b) => a - b);
  writeFileSync('us/types.json', '{\n' + keys.map(k => `    "${k}": "${t[k]}"`).join(',\n') + '\n}\n');
};
const FLOWREF = /(?:loc|code)_([0-9A-F]{6})\b(?!\+)/g;
let unreachedPass = !process.argv.includes('--no-unreached');
const LABEL = /^(\w+) \{/, OP = /^\s+([A-Z]{3})\b[^;]*;\s*\{(\d+)\}/;

for (let i = 0; i < max; i++) {
  run('npm run extract:lt');
  const found = new Map(); // first offset of label -> [label, file, op]
  const labels = [];        // top-level labels: { label, first, last, file }
  const edges = [];         // { src, dst } code-flow references
  for (const p of files()) {
    let label = null, first = null, rec = null;
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      const l = LABEL.exec(line);
      if (l) { label = l[1]; first = null; rec = null; continue; }
      const o = OP.exec(line);
      if (!o) continue;
      if (first === null) { first = +o[2]; if (/^(loc|code)_/.test(label ?? '')) labels.push(rec = { label, first, last: first, file: p.replace(/\\/g, '/') }); }
      if (rec) rec.last = +o[2];
      if (/^(JSR|JSL|JMP|JML|BRL|BRA|B[A-Z]{2}|PER)$/.test(o[1])) for (const m of line.matchAll(FLOWREF)) edges.push({ src: +o[2], dst: parseInt(m[1], 16) });
      if (['COP', 'WDM', 'STP'].includes(o[1]) && !(f[+o[2]] & 1) && label && !(f[first] & 1) && !found.has(first))
        found.set(first, [label, p.replace(/\\/g, '/'), `${o[1]} at ${hex(+o[2])}`]);
    }
  }
  // discovered labels that no executed code reaches (directly or through other reached labels) were created
  // by the extractor's pointer heuristics or by data decoded as code: type their start Binary as well
  if (!found.size && unreachedPass) {
    const byStart = labels.filter(r => !(f[r.first] & 1)).sort((a, b) => a.first - b.first);
    const owner = off => { let lo = 0, hi = byStart.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (byStart[m].first > off) hi = m - 1; else if (byStart[m].last + 4 <= off) lo = m + 1; else return byStart[m]; } return null; };
    const reached = new Set(), queue = [];
    const srcOwner = new Map();
    for (const e of edges) {
      const t = owner(e.dst);
      if (!t) continue;
      if (f[e.src] & 1) { if (!reached.has(t)) { reached.add(t); queue.push(t); } }
      else { const so = owner(e.src); if (so) { if (!srcOwner.has(so)) srcOwner.set(so, []); srcOwner.get(so).push(t); } }
    }
    while (queue.length) for (const t of srcOwner.get(queue.shift()) ?? []) if (!reached.has(t)) { reached.add(t); queue.push(t); }
    for (const r of byStart) if (!reached.has(r) && !found.has(r.first) && JSON.parse(readFileSync('us/types.json', 'utf8'))[r.first] !== 'Code')
      found.set(r.first, [r.label, r.file, 'not reached from executed code']);
    unreachedPass = false;
  }
  if (found.size) {
    setTypes([...found.keys()]);
    for (const [a, [label, p, why]] of found) appendFileSync(logPath, `| ${a} | ${hex(a)} | ${p.split('/').pop()} | CDL pass: ${why} in ${label}, label start never executed |\n`);
    console.log(`pass ${i + 1}: typed ${found.size} labels Binary`);
    continue;
  }
  const out = run('npm run rebuild');
  const sha = /SHA-1: (\w+)/.exec(out);
  if (sha) { console.log(`clean rebuild after ${i} passes, SHA-1 ${sha[1]}`); process.exit(0); }
  // a branch from code into the middle of a Binary part: the label is not emitted there, so type the
  // target Code (the source is real code; if the target is data the COP check above catches it next pass)
  const rel = /Invalid (?:relative )?operand '(?:\w+\.)?(?:loc|code)_([0-9A-F]{6})'/.exec(out);
  if (rel) {
    const a = parseInt(rel[1], 16);
    if (JSON.parse(readFileSync('us/types.json', 'utf8'))[a] === 'Code') {
      // already typed Code and still no label: X sits inside a never-executed discovered label that swallows
      // it (e.g. a pointer the extractor took for code). Type that label's start Binary so X starts fresh.
      let enclosing = null;
      for (const p of files()) {
        let label = null, first = null;
        for (const line of readFileSync(p, 'utf8').split('\n')) {
          const l = LABEL.exec(line);
          if (l) { label = l[1]; first = null; continue; }
          const o = OP.exec(line);
          if (!o) continue;
          if (first === null) first = +o[2];
          if (+o[2] <= a && +o[2] + 4 > a && first < a && !(f[first] & 1)) enclosing = [first, label];
        }
      }
      if (!enclosing) { console.log(`stuck on ${hex(a)}`); process.exit(1); }
      setTypes([enclosing[0]]);
      appendFileSync(logPath, `| ${enclosing[0]} | ${hex(enclosing[0])} | - | CDL pass: ${enclosing[1]} swallows the Code target ${hex(a)}, label start never executed |\n`);
      console.log(`pass ${i + 1}: typed ${hex(enclosing[0])} Binary (swallows ${hex(a)})`);
      continue;
    }
    setTypes([a], 'Code');
    appendFileSync(logPath, `| ${a} | ${hex(a)} | - | CDL pass: typed **Code**: branch or call target inside a Binary part (Invalid operand) |\n`);
    console.log(`pass ${i + 1}: typed ${hex(a)} Code (branch target)`);
    continue;
  }
  console.log('rebuild stopped:\n' + out.split('\n').filter(l => /Error/.test(l)).slice(0, 3).join('\n'));
  process.exit(1);
}
console.log('max passes reached');
