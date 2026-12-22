// Read-only 65816 code tracer for the Brain Lord census (mapping plan Phase 1.4).
// Recursive descent from the vectors (and optional extra entry points), tracking M/X across REP/SEP.
// Writes nothing into us/, notes/ or extracted/: prints a report, optionally writes JSON to a path.
//
// usage: node scripts/analysis/trace-code.mjs <rom.sfc> [--json=out.json] [--entry=C0F7FA:M1X1 ...]

import { readFileSync, writeFileSync } from 'fs';

const args = process.argv.slice(2);
const romPath = args.find(a => !a.startsWith('--')) ?? process.env.ROM_PATH;
const jsonOut = args.find(a => a.startsWith('--json='))?.slice(7);
const rom = readFileSync(romPath);

// Instruction length class per opcode: number = fixed length; 'M' / 'X' = immediate sized by M / X flag.
const L = [
  2,2,2,2,2,2,2,2,1,'M',1,1,3,3,3,4, 2,2,2,2,2,2,2,2,1,3,1,1,3,3,3,4,
  3,2,4,2,2,2,2,2,1,'M',1,1,3,3,3,4, 2,2,2,2,2,2,2,2,1,3,1,1,3,3,3,4,
  1,2,2,2,3,2,2,2,1,'M',1,1,3,3,3,4, 2,2,2,2,3,2,2,2,1,3,1,1,4,3,3,4,
  1,2,3,2,2,2,2,2,1,'M',1,1,3,3,3,4, 2,2,2,2,2,2,2,2,1,3,1,1,3,3,3,4,
  2,2,3,2,2,2,2,2,1,'M',1,1,3,3,3,4, 2,2,2,2,2,2,2,2,1,3,1,1,3,3,3,4,
  'X',2,'X',2,2,2,2,2,1,'M',1,1,3,3,3,4, 2,2,2,2,2,2,2,2,1,3,1,1,3,3,3,4,
  'X',2,2,2,2,2,2,2,1,'M',1,1,3,3,3,4, 2,2,2,2,2,2,2,2,1,3,1,1,3,3,3,4,
  'X',2,2,2,2,2,2,2,1,'M',1,1,3,3,3,4, 2,2,2,2,3,2,2,2,1,3,1,1,3,3,3,4,
];
const BRANCH8 = new Set([0x10,0x30,0x50,0x70,0x90,0xB0,0xD0,0xF0]);
const END = new Set([0x40,0x60,0x6B,0xDB]);               // RTI RTS RTL STP
const SUSPECT = new Set([0x00,0x02,0x42,0xDB]);           // BRK COP WDM STP inside traced code

const toOff = (a) => {
  const bank = (a >> 16) & 0xFF, addr = a & 0xFFFF;
  if (bank >= 0x7E && bank <= 0x7F) return -1;
  if ((bank & 0x40) === 0 && addr < 0x8000) return -1;   // WRAM / hardware in system banks
  const off = ((bank & 0x3F) << 16) | addr;
  return off < rom.length ? off : -1;
};
const hex = (n, w = 6) => n.toString(16).toUpperCase().padStart(w, '0');

const visited = new Map();       // offset -> "MX" state string of the first visit
const conflicts = [];            // [offset, first, second]
const indirect = [];             // indirect jump/call sites
const suspects = [];
const outside = [];              // control transfers that leave ROM (RAM code)
const longData = new Map();      // ROM data referenced by long operands (bank >= $C0 or ROM mirror)
const entries = [];
const work = [];

const push = (addr, m, x, from) => work.push({ addr, m, x, from });

// vectors
const vec = (o) => rom[o] | (rom[o + 1] << 8);
push(vec(0xFFFC), 1, 1, 'RESET'); entries.push(['RESET', vec(0xFFFC)]);
push(vec(0xFFEA), 1, 1, 'NMI');   entries.push(['NMI', vec(0xFFEA)]);
push(vec(0xFFEE), 1, 1, 'IRQ');   entries.push(['IRQ', vec(0xFFEE)]);
for (const a of args.filter(a => a.startsWith('--entry='))) {
  const [, h, m, x] = /^--entry=([0-9A-Fa-f]{6})(?::M(\d)X(\d))?$/.exec(a) ?? [];
  if (h) push(parseInt(h, 16), m === undefined ? 0 : +m, x === undefined ? 0 : +x, 'entry');
}

const seeds = [];                // code pointers found in immediate stores (object handler idiom)
const KEEP_IMM = new Set([0x85,0x8D,0x8F,0x95,0x9D,0x9F,0x99,0xC2,0xE2,0xA2,0xA0,0x18,0x38,0x86,0x8E,0x84,0x8C,0x64,0x74,0x9C,0x9E]);
while (work.length) {
  let { addr, m, x } = work.pop();
  let immA = null;                     // { v, wide } of the last LDA #imm still in A
  let stores = new Map();              // slot offset -> { v, wide }
  for (;;) {
    const off = toOff(addr);
    if (off < 0) { outside.push(hex(addr)); break; }
    const st = `${m}${x}`;
    if (visited.has(off)) {
      if (visited.get(off) !== st) conflicts.push([off, visited.get(off), st]);
      break;
    }
    const op = rom[off];
    let len = L[op];
    if (len === 'M') len = m ? 2 : 3; else if (len === 'X') len = x ? 2 : 3;
    for (let i = 0; i < len; i++) if (!visited.has(off + i)) visited.set(off + i, i === 0 ? st : '+');
    const pb = addr & 0xFF0000;
    const w = rom[off + 1] | (rom[off + 2] << 8);
    const lng = w | (rom[off + 3] << 16);
    const next = pb | ((addr + len) & 0xFFFF);
    if (SUSPECT.has(op)) suspects.push(hex(off));
    if (op === 0xA9) immA = { v: m ? rom[off + 1] : w, wide: !m };
    else if ((op === 0x95 || op === 0x9D || op === 0x85 || op === 0x8D) && immA) {
      const k = (op === 0x95 || op === 0x85) ? rom[off + 1] : w;
      const tag = (op === 0x95 || op === 0x9D ? 'X' : 'A') + k;
      stores.set(tag, immA);
      const lo = (op === 0x95 || op === 0x9D ? 'X' : 'A') + (k - 2);
      if (!immA.wide && stores.get(lo)?.wide && (op === 0x95 || op === 0x9D) && (k === 2 || k === 5)) {
        const t = (immA.v << 16) | stores.get(lo).v;
        if (toOff(t) >= 0) { seeds.push([hex(off), hex(t)]); push(t, 0, 0, 'seed'); }
      }
    } else if (!KEEP_IMM.has(op)) immA = null;

    if (op === 0xC2) { const v = rom[off + 1]; if (v & 0x20) m = 0; if (v & 0x10) x = 0; }
    if (op === 0xE2) { const v = rom[off + 1]; if (v & 0x20) m = 1; if (v & 0x10) x = 1; }
    if (op === 0x28) { /* PLP: state unknown; keep current */ }

    if (BRANCH8.has(op)) { push(pb | ((addr + 2 + ((rom[off + 1] << 24) >> 24)) & 0xFFFF), m, x); addr = next; continue; }
    if (op === 0x80) { addr = pb | ((addr + 2 + ((rom[off + 1] << 24) >> 24)) & 0xFFFF); continue; }
    if (op === 0x82) { addr = pb | ((addr + 3 + ((w << 16) >> 16)) & 0xFFFF); continue; }
    if (op === 0x4C) { addr = pb | w; continue; }
    if (op === 0x5C) { addr = lng; continue; }
    if (op === 0x20) { push(pb | w, m, x); addr = next; continue; }
    if (op === 0x22) { push(lng, m, x); addr = next; continue; }
    if (op === 0x6C || op === 0x7C || op === 0xDC || op === 0xFC) {
      indirect.push({ at: hex(off), op: hex(op, 2), operand: hex(w, 4), m, x });
      if (op === 0xFC) { addr = next; continue; }
      break;
    }
    if (END.has(op)) break;
    // long data operands: LDA/STA/ADC... long (xF), long,X (xF + 0x10)
    if ((op & 0x0F) === 0x0F) {
      const o = toOff(lng);
      if (o >= 0 && ((lng >> 16) & 0xFF) >= 0x40) longData.set(o, (longData.get(o) ?? 0) + 1);
    }
    addr = next;
  }
}

// coalesce instruction bytes into ranges
const offs = [...visited.keys()].sort((a, b) => a - b);
const ranges = [];
for (const o of offs) {
  const r = ranges[ranges.length - 1];
  if (r && o <= r[1] + 1) r[1] = Math.max(r[1], o); else ranges.push([o, o]);
}
const perBank = {};
for (const o of offs) perBank[hex(o >> 16, 2)] = (perBank[hex(o >> 16, 2)] ?? 0) + 1;

console.log('entries', entries.map(([n, a]) => `${n}=$00:${hex(a, 4)}`).join(' '));
console.log('traced bytes per bank (64 KB storage bank = HiROM bank $C0+n)');
for (const [b, n] of Object.entries(perBank)) console.log(`  ${b}: ${n}`);
console.log(`ranges: ${ranges.length}, indirect sites: ${indirect.length}, M/X conflicts: ${conflicts.length}, suspect opcodes: ${suspects.length}, RAM targets: ${outside.length}`);
console.log('indirect sites:', indirect.map(i => `${i.at}:${i.op}(${i.operand})`).join(' '));
console.log('seeds:', seeds.length, [...new Set(seeds.map(s => s[1]))].join(' '));
console.log('long data refs (offset: count):', [...longData.entries()].sort((a, b) => a[0] - b[0]).map(([o, c]) => `${hex(o)}:${c}`).join(' '));

if (jsonOut) writeFileSync(jsonOut, JSON.stringify({
  entries, perBank, ranges: ranges.map(([a, b]) => [hex(a), hex(b), b - a + 1, visited.get(a)]),
  seeds, indirect, conflicts: conflicts.map(([o, a, b]) => [hex(o), a, b]), suspects, outside: [...new Set(outside)],
  longData: Object.fromEntries([...longData.entries()].map(([o, c]) => [hex(o), c])),
}, null, 1));
