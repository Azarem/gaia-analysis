// Phase 1.5 helper (read-only): finds where the extractor's code discovery leaves real code.
// Reads every extracted/**/*.asm, collects code-flow edges (branch/jump/call/PER from an instruction to a
// loc_/code_ label) and classifies each edge with the Mesen2 CDL:
//   root      = source opcode was executed (CDL code) and the target was never executed;
//   garbage   = target lies in a 32 KB page where the CDL saw no code at all.
// Prints the roots and the garbage roots, and the COP/WDM/STP sites (never real code in Brain Lord, whose
// COP/BRK vectors are a bare RTI) with their enclosing discovered-code label.
// --json=path writes { roots, garbageRoots, badOps } for census-fix-loop style typing.
//
// usage: node scripts/analysis/cdl-garbage-roots.mjs <file.cdl> [--json=path]

import { readFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';

const raw = readFileSync(process.argv[2]);
const f = raw.subarray(9);
const json = process.argv.find(a => a.startsWith('--json='))?.slice(7);
const hex = n => n.toString(16).toUpperCase().padStart(6, '0');

const pageHasCode = new Uint8Array(f.length >> 15);
for (let i = 0; i < f.length; i++) if (f[i] & 1) pageHasCode[i >> 15] = 1;

const files = [];
const walk = d => { for (const e of readdirSync(d)) { const p = join(d, e); statSync(p).isDirectory() ? walk(p) : p.endsWith('.asm') && files.push(p); } };
walk('extracted');

const FLOW = /^\s+(JSR|JSL|JMP|JML|BRL|BRA|BEQ|BNE|BCC|BCS|BMI|BPL|BVC|BVS|PER)\s+\$?[&@]?(?:[\w]+\.)?(?:loc|code)_([0-9A-F]{6})\b(?!\+)[^;]*;\s*\{(\d+)\}/;
const OP = /^\s+([A-Z]{3})\b[^;]*;\s*\{(\d+)\}/;
const LABEL = /^\s*((?:loc|code)_([0-9A-F]{6}))\s*(?:\{|:)/;
const edges = [], badOps = [];
for (const p of files) {
  let cur = null;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const l = LABEL.exec(line);
    if (l && /^\S/.test(line)) cur = parseInt(l[2], 16); // top-level discovered label inside a non-code part
    const m = FLOW.exec(line);
    if (m) edges.push({ op: m[1], src: +m[3], dst: parseInt(m[2], 16), file: p });
    const o = OP.exec(line);
    if (o && (o[1] === 'COP' || o[1] === 'WDM' || o[1] === 'STP')) {
      const at = +o[2];
      if (!(f[at] & 1)) badOps.push({ op: o[1], at: hex(at), label: cur !== null ? hex(cur) : null, file: p });
    }
  }
}
const roots = edges.filter(e => (f[e.src] & 1) && !(f[e.dst] & 1));
const garbageRoots = roots.filter(e => !pageHasCode[e.dst >> 15]);
const show = e => `${e.op} ${hex(e.src)} -> ${hex(e.dst)}`;
console.log(`edges ${edges.length}, roots (executed -> never executed) ${roots.length}, into code-free pages ${garbageRoots.length}`);
for (const e of garbageRoots) console.log('  garbage root ' + show(e));
console.log(`COP/WDM/STP outside executed code: ${badOps.length}`);
for (const b of badOps.slice(0, 40)) console.log(`  ${b.op} at ${b.at} in label ${b.label}`);
if (json) writeFileSync(json, JSON.stringify({ roots: roots.map(e => ({ op: e.op, src: hex(e.src), dst: hex(e.dst) })), garbageRoots: garbageRoots.map(e => ({ op: e.op, src: hex(e.src), dst: hex(e.dst) })), badOps }, null, 1));
