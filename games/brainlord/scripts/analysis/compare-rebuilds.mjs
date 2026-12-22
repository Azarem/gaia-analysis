// Rebuilt-to-rebuilt fidelity check (allowed by the no-ROM-comparison rule: both files are rebuilds).
// Compares a candidate rebuild with a reference rebuild made from an all-Binary blocks.json, and classes
// every differing byte: header checksum, bank-mirror change (same bank, other mirror: $C0-$FF vs $80-$BF vs
// $00-$3F, which the gaia-core writer picks itself), or other (a real misassembly).
//
// usage: node scripts/analysis/compare-rebuilds.mjs <reference.smc> <candidate.smc> [--list=N]
import { readFileSync } from 'fs';

const [ra, rb] = process.argv.slice(2);
const list = +(process.argv.find(a => a.startsWith('--list='))?.slice(7) ?? 20);
const a = readFileSync(ra), b = readFileSync(rb);
const hex = n => n.toString(16).toUpperCase().padStart(6, '0');
const h2 = n => '$' + n.toString(16).toUpperCase().padStart(2, '0');
const k = {}, other = [];
for (let i = 0; i < a.length; i++) {
  if (a[i] === b[i]) continue;
  let key;
  if (i >= 0xFFDC && i < 0xFFE0) key = 'header checksum';
  else if ((a[i] & 0x3F) === (b[i] & 0x3F)) key = `bank mirror ${h2(a[i] & 0xC0)} -> ${h2(b[i] & 0xC0)}`;
  else { key = 'other'; other.push(i); }
  k[key] = (k[key] ?? 0) + 1;
}
console.log(k);
let s = -1, last = -1;
const runs = [];
for (const i of other) {
  if (s >= 0 && i - last <= 8) { last = i; continue; }
  if (s >= 0) runs.push([s, last]);
  s = last = i;
}
if (s >= 0) runs.push([s, last]);
console.log(`other: ${runs.length} runs`);
for (const [x, y] of runs.slice(0, list)) console.log(`  ${hex(x)}-${hex(y)}`);
