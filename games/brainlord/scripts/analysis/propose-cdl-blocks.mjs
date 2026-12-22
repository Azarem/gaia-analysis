// Read-only: turns a Mesen2 code/data log (CDL) into a *proposal* for us/blocks.json and us/overrides.json
// (mapping plan Phase 1.4/1.5). Same output shape as propose-blocks.mjs (one block per 32 KB page,
// Code parts where the CDL saw executed opcodes, Binary parts elsewhere), but the evidence is runtime
// execution instead of the static tracer, which mistakes pointer tables for code.
//
// Code runs are merged across gaps of at most --gap bytes (default 8) when no byte of the gap was read
// as data. --force=start-end (hex file offsets, end exclusive, repeatable) adds ranges that stay Code
// even if the CDL did not execute them (e.g. the shared COP/BRK RTI at $00:F700).
// The HiROM header area $00:FFB0-$FFFF is left out (engine-generated from config.json).
//
// Output: the blocks.json proposal on stdout; on stderr a JSON object of M/X overrides, one per Code
// part start, taken from the CDL flags of the opcode executed there (0x20 = M set, 0x10 = X set).
//
// --cut=start-end (hex, end exclusive, repeatable) keeps a range out of Code (an instruction crossing a page).
//
// --files=us/files.json leaves the ranges of files.json entries out of every block (Binary parts are split around them;
// a page left with no part gets no block). A file range that overlaps a Code part is an error.
//
// --free=start-end (hex, end exclusive, repeatable) leaves padding out of every block, so that the rebuild can use the space
// (it writes zeros where nothing is placed).
//
// --parts=spec.json inserts typed parts ([{name, start, end, type}], e.g. struct tables) into the Binary parts they fall in.
//
// --blocks=spec.json ([{at, name, group, scene?, movable?, direct?, index?, indexY?}], at = hex file offset) starts a new block at each address, in that group and scene;
// a Code or Binary part that runs over such an address is cut in two. Without it every page is one block in the group system.
// direct (hex) is the D register of the block's code when it is not 0; index (hex WRAM address) is the slot that X holds (indexY: the slot in Y, when another kind) in the block's code: gaia-core names `$nn, X` after the mnemonic at index + nn.
//
// usage: node scripts/analysis/propose-cdl-blocks.mjs <file.cdl> [--gap=N] [--force=00F700-00FE8E] [--cut=027FFF-028002] [--files=us/files.json]

import { readFileSync } from 'fs';
import { fileRanges as rangesOf } from './file-ranges.mjs';

const raw = readFileSync(process.argv[2]);
if (raw.toString('latin1', 0, 5) !== 'CDLv2') throw new Error('not a Mesen2 CDLv2 file');
const f = raw.subarray(9);
// Part names: a part that starts at an address with a us/names/bankNN.json entry takes that name (keeps npm run names renames).
const partNames = {};
for (const f of (await import('fs')).readdirSync('us/names')) if (f.endsWith('.json')) Object.assign(partNames, JSON.parse((await import('fs')).readFileSync('us/names/' + f, 'utf8')));
const gap = +(process.argv.find(a => a.startsWith('--gap='))?.slice(6) ?? 8);
const cuts = process.argv.filter(a => a.startsWith('--cut=')).map(a => a.slice(6).split('-').map(x => parseInt(x, 16)));
const forced = process.argv.filter(a => a.startsWith('--force=')).map(a => a.slice(8).split('-').map(x => parseInt(x, 16)));
const fileRanges = [];
const filesArg = process.argv.find(a => a.startsWith('--files='))?.slice(8);
if (filesArg) { const walk = (o) => { for (const v of Object.values(o)) if (v && typeof v.start === 'number') fileRanges.push(...rangesOf(v)); else if (v && typeof v === 'object') walk(v); }; walk(JSON.parse(readFileSync(filesArg, 'utf8'))); fileRanges.sort((a, b) => a[0] - b[0]); }
for (const a of process.argv) if (a.startsWith('--free=')) fileRanges.push(a.slice(7).split('-').map(x => parseInt(x, 16)));
fileRanges.sort((a, b) => a[0] - b[0]);
// Binary [a, b) minus the file ranges
const binaryPieces = (a, b) => { const out = []; let p = a; for (const [fa, fb] of fileRanges) { if (fb <= p || fa >= b) continue; if (fa > p) out.push([p, fa]); p = Math.max(p, fb); } if (p < b) out.push([p, b]); return out.flatMap(([x, y]) => cutAtBlocks(x, y)); };
const partsArg = process.argv.find(a => a.startsWith('--parts='))?.slice(8);
const typedParts = partsArg ? JSON.parse(readFileSync(partsArg, 'utf8')) : [];
for (const p of typedParts) p.name = partNames[p.start] ?? p.name;
const blocksArg = process.argv.find(a => a.startsWith('--blocks='))?.slice(9);
const blockSpec = new Map(blocksArg ? JSON.parse(readFileSync(blocksArg, 'utf8')).map(b => [parseInt(b.at, 16), b]) : []);
const blockStarts = [...blockSpec.keys()].sort((a, b) => a - b);
const cutAtBlocks = (a, b) => { const p = [a, ...blockStarts.filter(x => x > a && x < b), b]; return p.slice(1).map((e, i) => [p[i], e]); };
const hex = (n, w = 6) => n.toString(16).toUpperCase().padStart(w, '0');
const HEADER = 0xFFB0;

const isCode = new Uint8Array(f.length);
for (let i = 0; i < f.length; i++) isCode[i] = f[i] & 1;
for (const [a, b] of forced) isCode.fill(1, a, b);

// raw runs
let runs = [];
for (let i = 0; i < f.length; i++) {
  if (!isCode[i]) continue;
  let j = i; while (j < f.length && isCode[j]) j++;
  runs.push([i, j]); i = j;
}
// merge small gaps that hold no data reads, never across a 32 KB page
const merged = [];
for (const r of runs) {
  const last = merged[merged.length - 1];
  let ok = last && r[0] - last[1] <= gap && (r[0] >> 15) === (last[0] >> 15);
  if (ok) for (let k = last[1]; k < r[0]; k++) if (f[k] & 2) { ok = false; break; }
  if (ok) last[1] = r[1]; else merged.push([...r]);
}
// split at 32 KB page boundaries (the gaia-core packer places every block inside one 32 KB page) and cut
// the header area. Real code can cross a page boundary in HiROM (e.g. the STA $03AC at $C2:7FFF): give its
// bytes with --cut so they stay Binary on both sides; a run that still crosses without a cut is reported.
for (const r of merged) {
  const pb = ((r[0] >> 15) + 1) << 15;
  if (r[1] > pb && !cuts.some(([a, b]) => a < pb && b > pb)) console.error(`warning: code run ${hex(r[0])}-${hex(r[1])} crosses page boundary ${hex(pb)} without --cut`);
}
const code = [];
for (const [a, b] of merged) {
  let s = a;
  while (s < b) {
    const pe = ((s >> 15) + 1) << 15, e = Math.min(b, pe);
    const end = (s >> 15) === 1 ? Math.min(e, HEADER) : e;
    if (end > s) code.push([s, end]);
    s = e;
  }
}
// apply cuts
for (const [ca, cb] of cuts) for (let k = code.length - 1; k >= 0; k--) {
  const [a, b] = code[k];
  if (cb <= a || ca >= b) continue;
  const keep = [];
  if (ca > a) keep.push([a, ca]);
  if (cb < b) keep.push([cb, b]);
  code.splice(k, 1, ...keep);
}

code.splice(0, code.length, ...code.flatMap(([a, b]) => cutAtBlocks(a, b)));

const blocks = {}, placed = new Set();
for (let page = 0; page < f.length >> 15; page++) {
  const ps = page << 15, pe = ps + 0x8000, end = page === 1 ? HEADER : pe;
  const parts = {};
  let pos = ps;
  const inPage = code.filter(([a]) => a >= ps && a < pe);
  for (const [a, b] of inPage) {
    if (fileRanges.some(([fa, fb]) => fa < b && fb > a)) throw new Error(`file range overlaps Code part ${hex(a)}-${hex(b)}`);
    if (a > pos) for (const [x, y] of binaryPieces(pos, a)) parts[partNames[x] ?? `binary_${hex(x)}`] = { start: x, end: y, type: 'Binary' };
    parts[partNames[a] ?? `code_${hex(a)}`] = { start: a, end: b, type: 'Code' };
    pos = b;
  }
  if (pos < end) for (const [x, y] of binaryPieces(pos, end)) parts[partNames[x] ?? `binary_${hex(x)}`] = { start: x, end: y, type: 'Binary' };
  // typed parts split the Binary part they fall in
  for (const t of typedParts) {
    const hit = Object.entries(parts).find(([, p]) => p.type === 'Binary' && p.start <= t.start && p.end >= t.end);
    if (!hit) { if (t.start >= ps && t.start < pe) throw new Error('typed part ' + t.name + ' is not inside one Binary part'); continue; }
    const [hn, hp] = hit; delete parts[hn];
    if (hp.start < t.start) parts[partNames[hp.start] ?? `binary_${hex(hp.start)}`] = { start: hp.start, end: t.start, type: 'Binary' };
    parts[t.name] = { start: t.start, end: t.end, type: t.type };
    if (t.end < hp.end) parts[partNames[t.end] ?? `binary_${hex(t.end)}`] = { start: t.end, end: hp.end, type: 'Binary' };
  }
  const ordered = Object.entries(parts).sort((a, b) => a[1].start - b[1].start); for (const k of Object.keys(parts)) delete parts[k]; for (const [k, v] of ordered) parts[k] = v;
  if (!Object.keys(parts).length) continue;
  // a block is packed as one contiguous run: split the page's parts wherever a file range leaves a hole
  let run = {}, runStart = null, runEnd = null;
  const flush = () => {
    if (runStart !== null) {
      const b = blockSpec.get(runStart), name = b?.name ?? `${inPage.length && Object.values(run).some(x => x.type === 'Code') ? 'chunk' : 'data'}_${hex(runStart)}`;
      if (blocks[name]) throw new Error('two blocks named ' + name);
      blocks[name] = { group: b?.group ?? 'system', ...(b?.scene ? { scene: b.scene } : {}), ...(b?.movable ? { movable: true } : {}), ...(b?.direct ? { direct: parseInt(b.direct, 16) } : {}), ...(b?.index ? { index: parseInt(b.index, 16) } : {}), ...(b?.indexY ? { indexY: parseInt(b.indexY, 16) } : {}), parts: run }; placed.add(runStart);
    }
    run = {}; runStart = null;
  };
  for (const [pn, pp] of Object.entries(parts)) { if (runStart !== null && (pp.start !== runEnd || blockSpec.has(pp.start))) flush(); if (runStart === null) runStart = pp.start; run[pn] = pp; runEnd = pp.end; }
  flush();
}

for (const a of blockStarts) if (!placed.has(a)) throw new Error(`block ${blockSpec.get(a).name}: no part starts at ${hex(a)}`);
// a 2-byte pointer below $8000 stays a number unless the type names its bank
const withBank = (p) => /^&(?!Code)\w+$/.test(p.type) ? `${p.type}$${(0xC0 | p.start >> 16).toString(16).toUpperCase()}` : p.type;
const lines = ['{'], names = Object.keys(blocks), groups = [...new Set(['system', ...names.map(n => blocks[n].group)])].filter(g => names.some(n => blocks[n].group === g));
groups.forEach((g, gi) => {
  lines.push(`    "${g}": {`);
  const inGroup = names.filter(n => blocks[n].group === g);
  inGroup.forEach((bn, i) => {
    lines.push(`        "${bn}": {`);
    if (blocks[bn].scene) lines.push(`            "scene": "${blocks[bn].scene}",`);
    if (blocks[bn].movable) lines.push('            "movable": true,');
    if (blocks[bn].direct !== undefined) lines.push(`            "direct": ${blocks[bn].direct},`);
    if (blocks[bn].index !== undefined) lines.push(`            "index": ${blocks[bn].index},`);
    if (blocks[bn].indexY !== undefined) lines.push(`            "indexY": ${blocks[bn].indexY},`);
    lines.push('            "parts": {');
    const ps = Object.entries(blocks[bn].parts);
    ps.forEach(([pn, p], j) => lines.push(`                "${pn}": { "start": ${p.start}, "end": ${p.end}, "type": "${withBank(p)}" }${j < ps.length - 1 ? ',' : ''}`));
    lines.push('            }', `        }${i < inGroup.length - 1 ? ',' : ''}`);
  });
  lines.push(`    }${gi < groups.length - 1 ? ',' : ''}`);
});
lines.push('}');
console.log(lines.join('\n'));

const ov = {};
for (const [a] of code) if (f[a] & 1) ov[a] = { M: (f[a] >> 5) & 1, X: (f[a] >> 4) & 1 };
console.error(JSON.stringify(ov));
console.error(`pages: ${names.length}, code parts: ${code.length}, code bytes: ${code.reduce((s, [a, b]) => s + b - a, 0)}`);
