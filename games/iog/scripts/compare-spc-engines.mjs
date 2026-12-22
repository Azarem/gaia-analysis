#!/usr/bin/env node
/**
 * Structural comparison of the US and JP IoG SPC700 sound engines.
 *
 * Usage:
 *   node scripts/compare-spc-engines.mjs                      # print summary to stdout
 *   node scripts/compare-spc-engines.mjs --appendix <file>    # also write the full aligned listing (markdown)
 *   node scripts/compare-spc-engines.mjs --json <file>        # dump machine-readable analysis
 *
 * Method (see docs/audio/spc-engine-us-vs-jp.md §Methodology):
 *   1. Unpack both engine blobs from the extracted .asm files.
 *   2. Recursive-descent trace from the entry point + command handler table.
 *   3. Globally align the two instruction streams (scripts/lib/spc-align.mjs).
 *   4. Classify each aligned pair: identical, identical-modulo-relocation
 *      (every differing operand is a code/table address that maps consistently
 *      through the alignment), operand-changed, mnemonic-changed; unmatched
 *      instructions are US-only / JP-only.
 *   5. Compare the data tables byte-for-byte after mapping regions by name.
 */

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatInstr, hex, trace } from './lib/spc700.mjs';
import { ROOT, SPC_ENTRY, VARIANTS, loadVariant } from './lib/spc-variants.mjs';
import { align, prepare } from './lib/spc-align.mjs';
import { OPCODE_NAMES } from './lib/spc-names.mjs';

const args = process.argv.slice(2);
const opt = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : null;
};

// ─── Load + trace ──────────────────────────────────────────────────────────
function load(v) {
  const up = loadVariant(v);
  const mem = up.aram;
  const handlers = [];
  for (let i = 0; i < v.opcodeCount; i++) handlers.push(mem[v.handlerTable + i * 2] | (mem[v.handlerTable + i * 2 + 1] << 8));
  const seeds = [SPC_ENTRY, ...handlers.filter((a) => a >= SPC_ENTRY && a < v.end)];
  const { code, targets } = trace(mem, seeds, SPC_ENTRY, v.end);
  const covered = new Uint8Array(0x10000);
  for (const ins of code.values()) for (let k = 0; k < ins.size; k++) covered[ins.pc + k] = 1;
  return { v, mem, handlers, code, targets, covered };
}
const US = load(VARIANTS.us);
const JP = load(VARIANTS.jp);

// ─── Alignment ─────────────────────────────────────────────────────────────
const A = prepare(US.code);
const B = prepare(JP.code);
const pairs = align(A, B);

// US instruction start → JP instruction start for every aligned pair.
const startMap = new Map();
for (const p of pairs) if (p.a && p.b) startMap.set(p.a.ins.pc, p.b.ins.pc);

// Instruction containing an address (for self-modifying operand refs).
function containing(side, addr) {
  for (let k = 0; k < 3; k++) {
    const ins = side.code.get(addr - k);
    if (ins && addr < ins.pc + ins.size) return ins;
  }
  return null;
}

// Data region mapping (by name).
function mapData(addr) {
  for (const r of US.v.data) {
    if (addr >= r.start && addr < r.end) {
      const jr = JP.v.data.find((x) => x.name === r.name);
      if (jr) return jr.start + (addr - r.start);
    }
  }
  return null;
}

/** Map a US address to the corresponding JP address (code via alignment, tables by region). */
function mapAddr(addr) {
  const d = mapData(addr);
  if (d != null) return d;
  const ins = containing(US, addr);
  if (ins && startMap.has(ins.pc)) return startMap.get(ins.pc) + (addr - ins.pc);
  return null;
}

const inEngine = (a) => a >= SPC_ENTRY && a < 0x1000;

// ─── Classify pairs ────────────────────────────────────────────────────────
const stats = { same: 0, relocated: 0, operand: 0, mnemonic: 0, usOnly: 0, jpOnly: 0 };
const diffs = []; // detailed operand/mnemonic differences
const dpMap = new Map(); // "us→jp" tally for direct-page operands
const absMap = new Map(); // same for non-engine absolute operands
const immDiffs = [];

function tally(map, key) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

for (const p of pairs) {
  if (!p.a) { stats.jpOnly++; p.cls = 'jpOnly'; continue; }
  if (!p.b) { stats.usOnly++; p.cls = 'usOnly'; continue; }
  const a = p.a.ins;
  const b = p.b.ins;
  if (a.mnemonic !== b.mnemonic || a.parts.length !== b.parts.length) {
    stats.mnemonic++;
    p.cls = 'mnemonic';
    diffs.push({ cls: 'mnemonic', us: a, jp: b });
    continue;
  }
  let relocated = false;
  let changed = false;
  const notes = [];
  for (let i = 0; i < a.parts.length; i++) {
    const pa = a.parts[i];
    const pb = b.parts[i];
    if (pa.kind === 'rel' && pb.kind === 'rel') {
      // Branch targets are compared through the alignment, not by raw address.
      if (mapAddr(pa.value) === pb.value) {
        if (pa.text !== pb.text) relocated = true;
      } else {
        changed = true;
        notes.push(`branch target ${hex(pa.value, 4)} vs ${hex(pb.value, 4)}`);
      }
      continue;
    }
    if (pa.text === pb.text) continue;
    if (pa.kind === 'abs' && pb.kind === 'abs' && pa.text.replace(/\$[0-9a-f]{4}/, '') === pb.text.replace(/\$[0-9a-f]{4}/, '')) {
      const mapped = inEngine(pa.value) ? mapAddr(pa.value) : null;
      if (mapped === pb.value) { relocated = true; continue; }
      // Table references whose base is biased by the opcode index (handler table $C0, parameter table $60/$E0).
      if (inEngine(pa.value) && [0x60, 0xc0, 0xe0].some((k) => mapData(pa.value + k) != null && mapData(pa.value + k) === pb.value + k)) {
        relocated = true;
        continue;
      }
      changed = true;
      notes.push(`abs ${pa.text} vs ${pb.text}`);
      if (!inEngine(pa.value)) tally(absMap, `${pa.text} -> ${pb.text}`);
      continue;
    }
    if (pa.kind === 'dp' && pb.kind === 'dp') {
      changed = true;
      tally(dpMap, `${pa.text} -> ${pb.text}`);
      notes.push(`dp ${pa.text} vs ${pb.text}`);
      continue;
    }
    if (pa.kind === 'imm' && pb.kind === 'imm') {
      changed = true;
      immDiffs.push({ us: a, jp: b, a: pa.text, b: pb.text });
      notes.push(`imm ${pa.text} vs ${pb.text}`);
      continue;
    }
    changed = true;
    notes.push(`${pa.text} vs ${pb.text}`);
  }
  if (changed) { stats.operand++; p.cls = 'operand'; diffs.push({ cls: 'operand', us: a, jp: b, notes }); }
  else if (relocated) { stats.relocated++; p.cls = 'relocated'; }
  else { stats.same++; p.cls = 'same'; }
}

// ─── Hunks (runs of differing rows) ────────────────────────────────────────
const isDiff = (p) => p.cls !== 'same' && p.cls !== 'relocated';
const hunks = [];
for (let i = 0; i < pairs.length; ) {
  if (!isDiff(pairs[i])) { i++; continue; }
  let j = i;
  let gap = 0;
  let last = i;
  while (j < pairs.length && gap <= 2) {
    if (isDiff(pairs[j])) { last = j; gap = 0; } else gap++;
    j++;
  }
  const rows = pairs.slice(i, last + 1);
  const ua = rows.filter((r) => r.a).map((r) => r.a.ins);
  const jb = rows.filter((r) => r.b).map((r) => r.b.ins);
  const ur = rows.filter((r) => r.cls === 'usOnly' || r.cls === 'operand' || r.cls === 'mnemonic').map((r) => r.a.ins);
  hunks.push({
    rows,
    us: ua.length ? [ua[0].pc, ua[ua.length - 1].next] : null,
    jp: jb.length ? [jb[0].pc, jb[jb.length - 1].next] : null,
    usBytes: rows.filter((r) => r.cls === 'usOnly').reduce((n, r) => n + r.a.ins.size, 0),
    jpBytes: rows.filter((r) => r.cls === 'jpOnly').reduce((n, r) => n + r.b.ins.size, 0),
    n: rows.filter(isDiff).length,
  });
  i = last + 1;
}

// ─── Routine map (call/jump targets that line up) ──────────────────────────
const routine = new Map();
for (const p of pairs) {
  if (!p.a || !p.b) continue;
  const a = p.a.ins;
  const b = p.b.ins;
  if (a.target != null && b.target != null && (a.flow === 'call' || a.flow === 'jmp' || a.flow === 'branch')) {
    const key = `${a.target}>${b.target}`;
    routine.set(key, (routine.get(key) ?? 0) + 1);
  }
}

// ─── Data tables ───────────────────────────────────────────────────────────
function bytesOf(side, r) {
  return [...side.mem.subarray(r.start, r.end)];
}
const tableReport = [];
for (const r of US.v.data) {
  const jr = JP.v.data.find((x) => x.name === r.name);
  if (!jr) { tableReport.push({ name: r.name, us: r, jp: null, status: 'US only' }); continue; }
  const ub = bytesOf(US, r);
  const jb = bytesOf(JP, jr);
  let status;
  if (ub.length !== jb.length) status = `length differs (${ub.length} vs ${jb.length})`;
  else {
    const d = ub.map((x, i) => (x === jb[i] ? -1 : i)).filter((i) => i >= 0);
    status = d.length === 0 ? 'identical' : `${d.length} byte(s) differ`;
  }
  tableReport.push({ name: r.name, us: r, jp: jr, status, ub, jb });
}
for (const jr of JP.v.data) if (!US.v.data.find((x) => x.name === jr.name)) tableReport.push({ name: jr.name, us: null, jp: jr, status: 'JP only' });

// ─── Command table comparison ──────────────────────────────────────────────
const opTable = [];
for (let i = 0; i < 32; i++) {
  const op = 0xe0 + i;
  const ua = i < US.v.opcodeCount ? US.handlers[i] : null;
  const ja = i < JP.v.opcodeCount ? JP.handlers[i] : null;
  const up = i < US.v.opcodeCount ? US.mem[US.v.paramTable + i] : null;
  const jpp = i < JP.v.opcodeCount ? JP.mem[JP.v.paramTable + i] : null;
  opTable.push({ op, ua, ja, up, jp: jpp, name: OPCODE_NAMES[op] ?? '' });
}

// ─── Output ────────────────────────────────────────────────────────────────
const out = [];
const log = (s = '') => out.push(s);
log(`US payload: ${US.v.end - SPC_ENTRY} bytes   JP payload: ${JP.v.end - SPC_ENTRY} bytes   delta ${JP.v.end - US.v.end}`);
log(`Instructions: US ${US.code.size}, JP ${JP.code.size}`);
log(`Alignment: ${pairs.length} rows`);
log(JSON.stringify(stats));
log('');
log('Data tables:');
for (const t of tableReport) log(`  ${t.name.padEnd(20)} ${t.status}`);
log('');
log('Command table:');
for (const o of opTable) {
  log(`  $${hex(o.op).toUpperCase()} US ${o.ua == null ? '----' : hex(o.ua, 4)} p=${o.up ?? '-'}  JP ${o.ja == null ? '----' : hex(o.ja, 4)} p=${o.jp ?? '-'}  ${o.name}`);
}
log('');
log('DP operand remaps (US -> JP):');
for (const [k, n] of [...dpMap].sort((x, y) => y[1] - x[1])) log(`  ${k}  x${n}`);
log('');
log('Absolute (non-engine) operand remaps:');
for (const [k, n] of [...absMap].sort((x, y) => y[1] - x[1])) log(`  ${k}  x${n}`);
log('');
log('Immediate changes:');
for (const d of immDiffs) log(`  US ${hex(d.us.pc, 4)} ${formatInstr(d.us)}   JP ${hex(d.jp.pc, 4)} ${formatInstr(d.jp)}`);
log('');
log('Routine map (US target -> JP target, count):');
const rm = new Map();
for (const [k, n] of routine) {
  const [u, j] = k.split('>').map(Number);
  if (!rm.has(u) || rm.get(u).n < n) rm.set(u, { j, n });
}
for (const [u, { j, n }] of [...rm].sort((x, y) => x[0] - y[0])) log(`  ${hex(u, 4)} -> ${hex(j, 4)}  (${n})`);
log('');
log('Hunks (US range | JP range | US-only bytes | JP-only bytes | differing rows):');
for (const h of hunks) {
  const r = (x) => (x ? `${hex(x[0], 4)}-${hex(x[1], 4)}` : '---------');
  log(`  ${r(h.us)} | ${r(h.jp)} | ${h.usBytes} | ${h.jpBytes} | ${h.n}`);
}
const sumBytes = (k) => hunks.reduce((n, h) => n + h[k], 0);
log(`  total US-only code bytes ${sumBytes('usBytes')}, JP-only code bytes ${sumBytes('jpBytes')}`);
console.log(out.join('\n'));

// Optional outputs ----------------------------------------------------------
const jsonPath = opt('--json');
if (jsonPath) {
  writeFileSync(resolve(ROOT, jsonPath), JSON.stringify({ stats, tableReport: tableReport.map(({ ub, jb, ...r }) => r), opTable, dp: [...dpMap], abs: [...absMap], routines: [...rm] }, null, 1));
}

const appendixPath = opt('--appendix');
if (appendixPath) {
  const L = [];
  L.push('# IoG SPC700 Engine — US vs JP Instruction Alignment (generated)');
  L.push('');
  L.push('Generated by `node scripts/compare-spc-engines.mjs --appendix docs/audio/spc-engine-us-vs-jp-alignment.md`.');
  L.push('Companion to [spc-engine-us-vs-jp.md](spc-engine-us-vs-jp.md); see that document for interpretation.');
  L.push('');
  L.push('Every code instruction of both engines appears exactly once, in alignment order. Column legend:');
  L.push('');
  L.push('| Mark | Meaning |');
  L.push('|------|---------|');
  L.push('| `=` | Identical (operands equal) |');
  L.push('| `~` | Identical modulo relocation — only code/table addresses differ, and they map consistently through the alignment |');
  L.push('| `*` | Operand changed (direct-page variable, constant, absolute RAM address or branch target) |');
  L.push('| `!` | Different mnemonic at the aligned position |');
  L.push('| `-` | US only (instruction removed in JP) |');
  L.push('| `+` | JP only (instruction absent in US) |');
  L.push('');
  L.push(`Totals: ${Object.entries(stats).map(([k, v]) => `${k} ${v}`).join(', ')}.`);
  L.push('');
  L.push('```');
  L.push('M  US addr  US instruction                      JP addr  JP instruction');
  const mark = { same: '=', relocated: '~', operand: '*', mnemonic: '!', usOnly: '-', jpOnly: '+' };
  for (const p of pairs) {
    const ua = p.a ? `${hex(p.a.ins.pc, 4)}     ${formatInstr(p.a.ins)}` : '';
    const jb = p.b ? `${hex(p.b.ins.pc, 4)}     ${formatInstr(p.b.ins)}` : '';
    L.push(`${mark[p.cls]}  ${ua.padEnd(42)}${jb}`.trimEnd());
  }
  L.push('```');
  L.push('');
  writeFileSync(resolve(ROOT, appendixPath), L.join('\n'));
  console.log(`\nWrote ${appendixPath}`);
}

if (args.includes('--diffs')) {
  for (const d of diffs) console.log(`${d.cls.padEnd(8)} ${hex(d.us.pc, 4)} ${formatInstr(d.us).padEnd(26)} ${hex(d.jp.pc, 4)} ${formatInstr(d.jp).padEnd(26)} ${(d.notes ?? []).join('; ')}`);
}
