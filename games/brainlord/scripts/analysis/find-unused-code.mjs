// Finds routines nothing reaches (never executed, no known caller) inside the raw parts, for extend-cdl-static.mjs --entries=.
// A candidate starts with the usual first instruction of this game's routines (REP/SEP #$20/#$30, PHX, PHY, PHP, JSL)
// after an instruction that ends one, at the start of a raw part, or (REP/SEP only) anywhere else in it.
// It is kept only if all its paths decode to a return or to known code without leaving the raw part, no two instructions
// overlap, every branch lands on an instruction, and every call or jump goes to a known instruction or to another kept candidate.
// usage: node --env-file=.env.local scripts/analysis/find-unused-code.mjs <known-instructions.json> <out.json>
import { existsSync, readFileSync, writeFileSync } from 'fs';

const [knownPath, outPath] = process.argv.slice(2);
const rom = readFileSync(process.env.ROM_PATH), hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
const known = new Set(JSON.parse(readFileSync(knownPath, 'utf8')).map((v) => v[0]));
known.add(0x00F7A1); // never executed: inside the reset code that regenerate-blocks.sh forces to code
const raws = [];
(function walk(o) { for (const [n, v] of Object.entries(o)) if (v?.type === 'Binary' && typeof v.start === 'number') { if (/^binary_/.test(n)) raws.push([v.start, v.end]); } else if (v && typeof v === 'object') walk(v); })(JSON.parse(readFileSync('us/blocks.json', 'utf8')));
// neighbouring raw parts are one range (a part cannot cross a 32 KB page)
raws.sort((a, b) => a[0] - b[0]);

const row = '2 2 2 2 2 2 2 2 1 M 1 1 3 3 3 4 2 2 2 2 2 2 2 2 1 3 1 1 3 3 3 4'.split(' ');
const L = []; for (let i = 0; i < 8; i++) L.push(...row.map((v) => (v === 'M' ? 'M' : +v)));
for (const [o, n] of Object.entries({ 0x20: 3, 0x22: 4, 0x40: 1, 0x44: 3, 0x54: 3, 0x5C: 4, 0x60: 1, 0x62: 3, 0x82: 3, 0xA0: 'X', 0xA2: 'X', 0xC0: 'X', 0xE0: 'X', 0xF4: 3 })) L[o] = n;
const BR = new Set([0x10, 0x30, 0x50, 0x70, 0x90, 0xB0, 0xD0, 0xF0]);
const len = (o, s) => (L[o] === 'M' ? (s & 0x20 ? 2 : 3) : L[o] === 'X' ? (s & 0x10 ? 2 : 3) : L[o]);
const word = (a) => rom[a] | (rom[a + 1] << 8), long = (a) => word(a) | (rom[a + 2] << 16);
const inRom = (v) => ((v >> 16) >= 0xC0 && (v >> 16) < 0xD8) || (((v >> 16) & 0x7F) < 0x18 && (v & 0x8000)) ? v & 0x3FFFFF : -1;

function decode(start, end, state = 0) {
  const seen = new Map(), work = [[start, state]], needs = new Map(); let joins = false;
  while (work.length) {
    let [a, s] = work.pop();
    for (;;) {
      if (seen.has(a)) break;
      if (a < start || a >= end) { if (known.has(a)) { joins = true; break; } return null; }
      const o = rom[a], n = len(o, s), bank = a & 0xFF0000;
      if ([0x00, 0x02, 0x42, 0xDB, 0xCB].includes(o) || a + n > end) return null;
      seen.set(a, n);
      if (o === 0xC2) { if (rom[a + 1] & ~0x31) return null; s &= ~(rom[a + 1] & 0x30); }
      if (o === 0xE2) { if (rom[a + 1] & ~0x31) return null; s |= rom[a + 1] & 0x30; }
      const rel = bank | ((a + 2 + (rom[a + 1] << 24 >> 24)) & 0xFFFF);
      if (BR.has(o)) work.push([rel, s]);
      if (o === 0x80) { a = rel; continue; }
      if (o === 0x4C || o === 0x82) { const t = bank | ((o === 0x4C ? word(a + 1) : a + 3 + word(a + 1)) & 0xFFFF); if (t >= start && t < end) { a = t; continue; } needs.set(t, s); break; }
      if (o === 0x5C) { const t = inRom(long(a + 1)); if (t < 0) return null; if (t >= start && t < end) { a = t; continue; } needs.set(t, s); break; }
      if (o === 0x60 || o === 0x6B || o === 0x40) break;
      if (o === 0x6C || o === 0x7C || o === 0xDC || o === 0xFC) return null;
      if (o === 0x20 || o === 0x22) { const t = o === 0x20 ? bank | word(a + 1) : inRom(long(a + 1)); if (t < 0) return null; needs.set(t, s); }
      a += n;
    }
  }
  const list = [...seen].sort((x, y) => x[0] - y[0]);
  for (let i = 1; i < list.length; i++) if (list[i - 1][0] + list[i - 1][1] > list[i][0]) return null;
  return { list, needs, joins };
}

const loads = new Set([0xB4, 0xA0, 0xA2, 0xA9, 0xAD, 0xA5, 0xB5, 0xBD, 0xFA, 0x9C, 0x64, 0x4B]); // less usual first instructions: need a call or a way into known code
const found = new Map();
for (const strict of [true, false]) for (const [s, e] of raws) for (let p = s; p < e; p++) {
  const flags = (rom[p] === 0xC2 || rom[p] === 0xE2) && (rom[p + 1] === 0x20 || rom[p + 1] === 0x30);
  const other = [0xDA, 0x5A, 0x08].includes(rom[p]) || (rom[p] === 0x4C && p >= 0x08B800 && p < 0x08B848) || loads.has(rom[p]) || (rom[p] === 0x22 && inRom(long(p + 1)) >= 0);
  if (!flags && !other) continue;
  const after = p === s || rom[p - 3] === 0x4C && p > 0x08B800 && p < 0x08B848 || rom[p - 1] === 0x6B || rom[p - 1] === 0x60 || (rom[p - 4] === 0x5C && rom[p - 1] >= 0xC0 && rom[p - 1] < 0xD8) || rom[p - 2] === 0x80 || rom[p - 3] === 0x4C;
  if (strict ? !after : after || !flags) continue;
  if ([...found.values()].some((f) => f.cover.has(p))) continue;
  const d = decode(p, e);
  if (!d || d.list.length < (strict ? 2 : 4)) continue;
  if (loads.has(rom[p]) && !d.joins && !d.needs.size) continue;
  const cover = new Set(); for (const [a, n] of d.list) for (let k = a; k < a + n; k++) cover.add(k);
  if ([...found.values()].some((f) => [...cover].some((k) => f.cover.has(k) && !f.starts.has(k) && d.list.some((v) => v[0] === k)))) continue;
  found.set(p, { cover, starts: new Set(d.list.map((v) => v[0])), needs: d.needs });
}
// a call target in a raw part is a candidate whatever it starts with
for (let queue = [...found.values()].flatMap((f) => [...f.needs]); queue.length;) {
  const [t, state] = queue.pop(), raw = raws.find(([s, e]) => t >= s && t < e);
  if (!raw || known.has(t) || [...found.values()].some((f) => f.cover.has(t))) continue;
  const d = decode(t, raw[1], state);
  if (!d) continue;
  const cover = new Set(); for (const [a, n] of d.list) for (let k = a; k < a + n; k++) cover.add(k);
  found.set(t, { cover, starts: new Set(d.list.map((v) => v[0])), needs: d.needs, state });
  queue.push(...d.needs);
}
// drop what calls something that is neither known nor kept, until nothing changes
for (let changed = true; changed;) {
  changed = false;
  const starts = new Set([...found.values()].flatMap((f) => [...f.starts]));
  for (const [p, f] of found) for (const t of f.needs.keys()) if (!known.has(t) && !starts.has(t)) { console.log('dropped', hex(p), 'calls', hex(t)); found.delete(p); changed = true; break; }
}
const all = new Set([...found.values()].flatMap((f) => [...f.cover]));
// routines of an earlier run are code by now, so they are kept from the old list
const list = new Map(existsSync(outPath) ? JSON.parse(readFileSync(outPath, 'utf8')) : []);
for (const [p, f] of found) if (!known.has(p)) list.set(hex(p), f.state ?? 0);
writeFileSync(outPath, JSON.stringify([...list].sort((a, b) => (a[0] < b[0] ? -1 : 1))) + '\n');
console.log(`in the list ${list.size}, new routines ${found.size}, bytes ${all.size}`);
