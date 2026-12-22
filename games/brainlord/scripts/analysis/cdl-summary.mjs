// Phase 1.5 helper: summarize a Mesen2 SNES code/data log (CDL) of the US ROM.
// Mesen2 CDL file = "CDLv2" + CRC32 (4 bytes) + one flag byte per PRG-ROM byte.
// SNES flags: 0x01 code, 0x02 data, 0x04 jump target, 0x08 sub entry point,
//             0x10 X=1 (8-bit index) at this opcode, 0x20 M=1 (8-bit accumulator) at this opcode.
//
// usage: node scripts/analysis/cdl-summary.mjs <file.cdl> [--gap=N] [--out=path.json]
//   prints a per-bank table (code / data / unreached bytes) and the code runs per bank
//   (runs closer than --gap bytes, default 16, are merged); --out writes the runs, the
//   sub entry points and the M/X state of each entry point as JSON.

import { readFileSync, writeFileSync } from 'fs';

const path = process.argv[2];
const gap = +(process.argv.find(a => a.startsWith('--gap='))?.slice(6) ?? 16);
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6);
const raw = readFileSync(path);
if (raw.toString('latin1', 0, 5) !== 'CDLv2') throw new Error('not a Mesen2 CDLv2 file');
const f = raw.subarray(9);
const hex = (n, w = 6) => n.toString(16).toUpperCase().padStart(w, '0');

const banks = [];
for (let b = 0; b < f.length / 0x10000; b++) {
  let code = 0, data = 0, both = 0;
  for (let i = b * 0x10000; i < (b + 1) * 0x10000; i++) {
    const c = f[i] & 1, d = f[i] & 2;
    if (c) code++;
    if (d) data++;
    if (c && d) both++;
  }
  banks.push({ bank: hex(0xC0 + b, 2), code, data, both, unreached: 0x10000 - code - data + both });
}
console.log('bank | code | data | code+data | unreached');
for (const b of banks) console.log(`$${b.bank} | ${b.code} | ${b.data} | ${b.both} | ${b.unreached}`);

// code runs
const runs = [];
let s = -1, last = -1;
for (let i = 0; i < f.length; i++) {
  if (!(f[i] & 1)) continue;
  if (s >= 0 && i - last <= gap && (i >> 16) === (s >> 16)) { last = i; continue; }
  if (s >= 0) runs.push([s, last + 1]);
  s = i; last = i;
}
if (s >= 0) runs.push([s, last + 1]);
console.log(`\ncode runs (gap ${gap}): ${runs.length}`);
for (const [a, b] of runs) console.log(`  ${hex(a)}-${hex(b)}  ${b - a}`);

const entries = [];
for (let i = 0; i < f.length; i++)
  if (f[i] & 0x0C) entries.push({ off: hex(i), sub: !!(f[i] & 8), jump: !!(f[i] & 4), M: (f[i] >> 5) & 1, X: (f[i] >> 4) & 1 });
console.log(`\nentry points: ${entries.filter(e => e.sub).length} subs, ${entries.filter(e => e.jump).length} jump targets`);
if (out) writeFileSync(out, JSON.stringify({ source: path, gap, banks, runs: runs.map(([a, b]) => [hex(a), hex(b)]), entries }, null, 1));
