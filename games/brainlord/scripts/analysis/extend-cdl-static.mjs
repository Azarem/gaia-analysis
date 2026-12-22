// Extends a Mesen2 CDL with code that was not executed but is certainly code: the untaken side of executed branches,
// calls/jumps reached from there, the @Code tables given with --table, and the handler pointers code installs
// (LDA #lo16 / STA p / SEP #$20 / LDA #bank / STA p+2, bank $C0-$D7). Each instruction is followed with its M/X state;
// a call's exit state comes from the CDL when the return address was executed, else from tracing the callee.
// Nothing is added where the path meets a BRK/COP/WDM/STP, a byte the CDL saw read as data, or a files.json range:
// the whole root is dropped and reported.
//
// Writes a CDL of the same format (added bytes: 0x01 | M 0x20 | X 0x10), for propose-cdl-blocks.mjs, and the M/X
// overrides needed inside the added code (where the state differs from a straight read of the instructions before it).
//
// usage: node --env-file=.env.local scripts/analysis/extend-cdl-static.mjs <in.cdl> <out.cdl> [--table=0511C4:65 ...] [--entry=021FDC ...] [--entries=list.json (from find-unused-code.mjs)]
//        [--files=us/files.json] [--overrides=out.json] [--instructions=out.json] [--no-installed]
//        [--retrace=140500-142000 --trust=other.cdl ...]
// --retrace is for the part of us_play2.cdl whose M flags are wrong ($D4:0500-1FFF: M clear right after SEP #$20).
// --instructions writes every known instruction [offset, M/X] (executed and added), for check-immediates.mjs.
import { readFileSync, writeFileSync } from 'fs';
import { fileRanges } from './file-ranges.mjs';

const [inPath, outPath] = process.argv.slice(2);
const opt = (n) => process.argv.filter(a => a.startsWith(`--${n}=`)).map(a => a.slice(n.length + 3));
const rom = readFileSync(process.env.ROM_PATH);
const raw = readFileSync(inPath);
if (raw.toString('latin1', 0, 5) !== 'CDLv2') throw new Error('not a Mesen2 CDLv2 file');
const cdl = raw.subarray(9);
const hex = (n, w = 6) => n.toString(16).toUpperCase().padStart(w, '0');
const files = [];
for (const p of opt('files')) (function walk(o) { for (const v of Object.values(o)) if (typeof v?.start === 'number') files.push(...fileRanges(v)); else if (v && typeof v === 'object') walk(v); })(JSON.parse(readFileSync(p, 'utf8')));
const inFile = new Uint8Array(rom.length); for (const [a, b] of files) inFile.fill(1, a, b);

// 65816 instruction lengths by opcode; 'M'/'X' = immediate sized by the flag
const row = '2 2 2 2 2 2 2 2 1 M 1 1 3 3 3 4 2 2 2 2 2 2 2 2 1 3 1 1 3 3 3 4'.split(' ');
const L = []; for (let i = 0; i < 8; i++) L.push(...row.map(v => (v === 'M' ? 'M' : +v)));
for (const [o, n] of Object.entries({ 0x20: 3, 0x22: 4, 0x40: 1, 0x44: 3, 0x54: 3, 0x5C: 4, 0x60: 1, 0x62: 3, 0x82: 3, 0xA0: 'X', 0xA2: 'X', 0xC0: 'X', 0xE0: 'X', 0xF4: 3 })) L[o] = n;
const BR = new Set([0x10, 0x30, 0x50, 0x70, 0x90, 0xB0, 0xD0, 0xF0]);
const BAD = new Set([0x00, 0x02, 0x42, 0xDB]);
const M = 0x20, X = 0x10;
const len = (o, s) => (L[o] === 'M' ? (s & M ? 2 : 3) : L[o] === 'X' ? (s & X ? 2 : 3) : L[o]);
const long = (a) => rom[a] | rom[a + 1] << 8 | rom[a + 2] << 16;
const toOff = (snes) => { const b = snes >> 16, a = snes & 0xFFFF; if (b === 0x7E || b === 0x7F || (!(b & 0x40) && a < 0x8000)) return -1; const o = (b & 0x3F) << 16 | a; return o < rom.length ? o : -1; };
const exec = (a) => cdl[a] & 1;

// --retrace: forget the executed code of a range the --trust logs did not see, and find it again by following the flow
const forgotten = [], wasExec = new Set();
for (const r of opt('retrace')) {
  const [a, b] = r.split('-').map(x => parseInt(x, 16)), trust = opt('trust').map(f => readFileSync(f).subarray(9));
  for (let k = a; k < b; k++) if (exec(k) && !trust.some(t => t[k] & 1)) { forgotten.push(k); wasExec.add(k); cdl[k] &= ~0x31; }
}

// executed opcodes: read each run of executed bytes from its start with the CDL's own M/X flags
const opcodes = [];
for (let i = 0; i < rom.length;) { if (!exec(i)) { i++; continue; } opcodes.push(i); let n = len(rom[i], cdl[i]); i += n; }

const conflicts = new Map(), exitMemo = new Map(), dropped = new Map(), jumps = new Set();
let added = new Map(); // instruction offset -> state, for every accepted root

// follow one root; returns the instructions seen, or throws a reason
function follow(root, state, seen, depth) {
  const work = [[root, state]]; const exits = new Set();
  while (work.length) {
    let [a, s] = work.pop();
    for (;;) {
      if (a < 0 || a >= rom.length) throw `runs outside the ROM`;
      if (exec(a)) { exits.add(-1); break; }              // joined executed code
      if (seen.has(a)) { if (seen.get(a) !== s) conflicts.set(a, [seen.get(a), s]); break; }
      const o = rom[a], n = len(o, s);
      if (BAD.has(o)) throw `opcode ${hex(o, 2)} at ${hex(a)}`;
      for (let k = a; k < a + n; k++) { if (inFile[k]) throw `file data at ${hex(k)}`; if (cdl[k] & 2 && !wasExec.has(k)) throw `byte read as data at ${hex(k)}`; if (exec(k)) throw `overlaps executed code at ${hex(k)}`; }
      seen.set(a, s);
      const bank = a & 0xFF0000, w = rom[a + 1] | rom[a + 2] << 8;
      if (o === 0xC2) s &= ~(rom[a + 1] & 0x30); else if (o === 0xE2) s |= rom[a + 1] & 0x30;
      if (BR.has(o)) work.push([bank | (a + 2 + (rom[a + 1] << 24 >> 24)) & 0xFFFF, s]);
      if (o === 0x80) { a = bank | (a + 2 + (rom[a + 1] << 24 >> 24)) & 0xFFFF; continue; }
      if (o === 0x82) { a = bank | (a + 3 + w) & 0xFFFF; continue; }
      if (o === 0x4C) { a = bank | w; continue; }
      if (o === 0x5C) { a = toOff(long(a + 1)); if (a < 0) throw 'JML outside ROM'; continue; }
      if (o === 0x60 || o === 0x6B || o === 0x40) { exits.add(s); break; }
      if (o === 0x6C || o === 0x7C || o === 0xDC) { jumps.add(a); break; }
      if (o === 0x20 || o === 0x22) {
        const t = o === 0x20 ? bank | w : toOff(long(a + 1));
        if (t < 0) throw `call outside ROM at ${hex(a)}`;
        const next = a + n;
        if (!exec(t)) work.push([t, s]);
        s = exec(next) ? cdl[next] & (M | X) : callExit(t, s, depth);
      }
      if (o === 0xFC) jumps.add(a);
      a += n;
    }
  }
  return exits;
}
// M/X at the callee's return: from the bytes alone (executed code included)
function callExit(t, s, depth) {
  const key = t * 64 + s; if (exitMemo.has(key)) return exitMemo.get(key);
  exitMemo.set(key, s); if (depth > 40) return s;
  const seen = new Set(), work = [[t, s]], out = new Set();
  while (work.length) {
    let [a, st] = work.pop();
    while (a >= 0 && a < rom.length && !seen.has(a)) {
      seen.add(a); if (exec(a)) st = cdl[a] & (M | X);
      const o = rom[a], n = len(o, st), bank = a & 0xFF0000, w = rom[a + 1] | rom[a + 2] << 8;
      if (BAD.has(o)) break;
      if (o === 0xC2) st &= ~(rom[a + 1] & 0x30); else if (o === 0xE2) st |= rom[a + 1] & 0x30;
      if (BR.has(o)) work.push([bank | (a + 2 + (rom[a + 1] << 24 >> 24)) & 0xFFFF, st]);
      if (o === 0x80) { a = bank | (a + 2 + (rom[a + 1] << 24 >> 24)) & 0xFFFF; continue; }
      if (o === 0x82) { a = bank | (a + 3 + w) & 0xFFFF; continue; }
      if (o === 0x4C) { a = bank | w; continue; }
      if (o === 0x5C) { a = toOff(long(a + 1)); continue; }
      if (o === 0x60 || o === 0x6B) { out.add(st); break; }
      if (o === 0x6C || o === 0x7C || o === 0xDC || o === 0x40) break;
      if (o === 0x20 || o === 0x22) st = callExit(o === 0x20 ? bank | w : toOff(long(a + 1)), st, depth + 1);
      a += n;
    }
  }
  const r = out.size === 1 ? [...out][0] : s; exitMemo.set(key, r); return r;
}

const queue = []; const queued = new Set(); let counts = {};
const push = (a, s, why) => { if (a < 0 || exec(a) || queued.has(a)) return; queued.add(a); queue.push([a, s, why]); };
// pointers installed by code: LDA #w / STA p / SEP #$20 / LDA #b / STA p+2
const STA = { 0x85: 1, 0x95: 1, 0x8D: 2, 0x9D: 2, 0x99: 2 };
// menus: LDA #lo / STA $88 … LDA #bank / STA $8A … JSL $C0153C, $88 = long pointers to the handler of each choice;
// the list ends at the first of its own handlers or at a bank without code
const menu = (a) => {
  for (let k = a - 1; k > a - 60; k--) if (rom[k] === 0xA9 && rom[k + 3] === 0x85 && rom[k + 4] === 0x88) {
    for (let q = k + 5; q < a; q++) if (rom[q] === 0xA9 && rom[q + 2] === 0x85 && rom[q + 3] === 0x8A) {
      const table = toOff(rom[q + 1] << 16 | rom[k + 1] | rom[k + 2] << 8); let first = Infinity;
      for (let p = table; p < first && p < table + 24; p += 3) {
        const v = long(p), to = toOff(v); if ((v >> 16) < 0xC0 || (v >> 16) > 0xC4 || to < 0) break;
        if (to > table) first = Math.min(first, to); push(to, 0, `menu ${hex(table)}`);
      }
      return;
    }
    return;
  }
};
const installed = (a, s) => {
  if (rom[a] === 0x22 && long(a + 1) === 0xC0153C) menu(a);
  if (process.argv.includes('--no-installed') || rom[a] !== 0xA9 || s & M) return;
  const k = STA[rom[a + 3]]; if (!k) return; let q = a + 4 + k; if (rom[q] !== 0xE2 || rom[q + 1] !== 0x20 || rom[q + 2] !== 0xA9) return;
  const b = rom[q + 3]; if (b < 0xC0 || b > 0xD7 || rom[q + 4] !== rom[a + 3]) return;
  const p1 = k === 1 ? rom[a + 4] : rom[a + 4] | rom[a + 5] << 8, p2 = k === 1 ? rom[q + 5] : rom[q + 5] | rom[q + 6] << 8;
  if (p2 !== p1 + 2) return;
  // only the slot handler (+0) of an object: other pointers may be data
  const isHandler = (rom[a + 3] === 0x95 && p1 === 0) || (rom[a + 3] === 0x99 && p1 === 0) || (rom[a + 3] === 0x9D && p1 === 0) || (rom[a + 3] === 0x8D && p1 >= 0x0400 && p1 < 0x2000 && p1 % 0x80 === 0);
  if (isHandler) push(toOff(b << 16 | rom[a + 1] | rom[a + 2] << 8), 0, `installed at ${hex(a)}`);
};
for (const a of opcodes) {
  const s = cdl[a] & (M | X), o = rom[a], bank = a & 0xFF0000;
  if (BR.has(o)) { push(bank | (a + 2 + (rom[a + 1] << 24 >> 24)) & 0xFFFF, s, 'branch'); push(a + 2, s, 'branch'); }
  installed(a, s);
}
for (const e of opt('entry')) push(parseInt(e, 16), 0, `entry ${e}`);
for (const f of opt('entries')) for (const [e, s] of JSON.parse(readFileSync(f, 'utf8'))) push(parseInt(e, 16), s, 'unused');
for (const t of opt('table')) { const [at, n] = t.split(':'); for (let i = 0; i < +n; i++) push(toOff(long(parseInt(at, 16) + i * 3)), 0, `table ${at}[${hex(i, 2)}]`); }

while (queue.length) {
  const [a, s, why] = queue.shift();
  if (added.has(a)) continue;
  const seen = new Map(added);
  try { follow(a, s, seen, 0); } catch (e) { if (typeof e !== 'string') throw e; dropped.set(a, `${why}: ${e}`); continue; }
  for (const [i, st] of seen) if (!added.has(i)) { added.set(i, st); installed(i, st); }
  counts[why.split(' ')[0]] = (counts[why.split(' ')[0]] ?? 0) + 1;
}

for (const k of forgotten) if (cdl[k] & 2) console.error(`retraced byte also read as data ${hex(k)}`);
// overlapping decodes among the added instructions are reported, never written
const sorted = [...added].sort((x, y) => x[0] - y[0]); let overlap = 0;
for (let i = 1; i < sorted.length; i++) if (sorted[i - 1][0] + len(rom[sorted[i - 1][0]], sorted[i - 1][1]) > sorted[i][0]) { overlap++; console.error(`overlap ${hex(sorted[i - 1][0])} / ${hex(sorted[i][0])}`); }
const out = Buffer.from(raw); let bytes = 0; const overrides = {};
let prevEnd = -1, lin = 0;
for (const [a, s] of sorted) {
  const o = rom[a], n = len(o, s);
  for (let k = a; k < a + n; k++) { out[9 + k] = 0x01 | s; bytes++; }
  if (a !== prevEnd || lin !== s) overrides[a] = { M: s & M ? 1 : 0, X: s & X ? 1 : 0 };
  lin = s; if (o === 0xC2) lin &= ~(rom[a + 1] & 0x30); if (o === 0xE2) lin |= rom[a + 1] & 0x30; prevEnd = a + n;
  // executed code right after added code starts with the CDL's state
  if (exec(prevEnd) && (cdl[prevEnd] & 0x30) !== lin) overrides[prevEnd] = { M: cdl[prevEnd] & M ? 1 : 0, X: cdl[prevEnd] & X ? 1 : 0 };
}
writeFileSync(outPath, out);
{ const lost = forgotten.filter(k => !(out[9 + k] & 1)); if (forgotten.length) console.error(`retraced ${forgotten.length} executed bytes, not found again: ${lost.length} ${lost.slice(0, 12).map(k => hex(k)).join(' ')}`); }
for (const p of opt('overrides')) writeFileSync(p, JSON.stringify(overrides, null, 1) + '\n');
for (const p of opt("instructions")) writeFileSync(p, JSON.stringify([...opcodes.map(a => [a, cdl[a] & 0x30]), ...sorted]) + "\n");
const byBank = {}; for (const [a, s] of sorted) { const b = 'C0'.slice(0, 0) + hex((a >> 16) + 0xC0, 2); byBank[b] = (byBank[b] ?? 0) + len(rom[a], s); }
console.log(JSON.stringify({ executedOpcodes: opcodes.length, acceptedRoots: counts, addedInstructions: sorted.length, addedBytes: bytes, byBank, overlap, stateConflicts: conflicts.size, overrides: Object.keys(overrides).length, dropped: dropped.size, indirectJumps: [...jumps].map(a => hex(a)) }, null, 1));
for (const [a, r] of dropped) console.log('dropped', hex(a), r);
