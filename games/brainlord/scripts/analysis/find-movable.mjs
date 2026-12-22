// Which blocks may be marked `movable`: a rebuild may then place them in any bank (same half of the bank as now).
// A block stays pinned if something assumes its bank:
//   vectors    the interrupt code must be in bank 0
//   mirror     a reference uses another mirror than config.json bankMirror (sound upload)
//   raw        bytes no code is known to read
//   short      a 2-byte pointer in data or a short jump goes from or to another block
//   branch     a branch runs from one block into another (over a 32 KB page border)
//   runs on    its code goes on into the next block (over a 32 KB page border)
//   fixed bank its data is reached through 2-byte addresses the code completes with one bank for all of them
//              (plans/mapping/specs/p14-bank-numbers.json, entries without "word"), or as a number: see FIXED
// Reads the listing (npm run extract:lt), so run it after an extraction. --write puts the flags into p9-blocks.json, the
// source of propose-cdl-blocks.mjs --blocks=.
// usage: node --env-file=.env.local scripts/analysis/find-movable.mjs [--write]
import { readFileSync, writeFileSync, readdirSync } from 'fs';
const SPEC = 'plans/mapping/specs/p9-blocks.json';
const FIXED = { move_speeds: 'speed tables are set as numbers (object +$7A, bank $D4)', enemy_records: 'object +$18, bank $C1',
  sprite_animation: 'address of binary_01C83A set byte by byte for the DMA', text_engine: 'address of binary_02D99E set byte by byte for the DMA' };
const blocks = new Map(), owner = [];
for (const g of Object.values(JSON.parse(readFileSync('us/blocks.json', 'utf8')))) for (const [n, b] of Object.entries(g)) { blocks.set(n, Object.values(b.parts)); for (const p of Object.values(b.parts)) owner.push([p.start, p.end, n]); }
const blockAt = (a) => owner.find(([s, e]) => a >= s && a < e)?.[2];
const why = new Map([...blocks.keys()].map((n) => [n, new Set()])), pin = (n, r) => why.get(n)?.add(r);
pin('interrupts_and_main_loop', 'vectors');
for (const [n, r] of Object.entries(FIXED)) { if (!blocks.has(n)) throw new Error(`no block ${n}`); pin(n, `fixed bank: ${r}`); }
for (const n of blocks.keys()) if (/^raw_/.test(n)) pin(n, 'raw');
// the last known instruction of a block is not a jump or return: the code runs on
const rom = readFileSync(process.env.ROM_PATH), ins = JSON.parse(readFileSync('plans/mapping/mesen2-results/known-instructions.json', 'utf8')).map((v) => v[0]).sort((a, b) => a - b);
for (const [n, parts] of blocks) {
  const end = Math.max(...parts.map((p) => p.end)), last = ins.findLast((a) => a < end), next = blockAt(end);
  if (next && end - last <= 4 && ![0x6B, 0x60, 0x40, 0x5C, 0x4C, 0x80, 0x82, 0xDC, 0x6C, 0x7C].includes(rom[last])) { pin(n, `runs on: ${next}`); pin(next, `runs on: ${n}`); }
}
// room records: the objects keep only the low word of their event, trigger or spawn record
for (const [n, parts] of blocks) if (parts.some((p) => /^(event|trigger|spawn|door)(_list)?$/.test(p.type))) pin(n, 'fixed bank: room records, object +$16, bank $C5');
for (const e of JSON.parse(readFileSync('plans/mapping/specs/p14-bank-numbers.json', 'utf8'))) if (!e.word) { const t = blockAt(parseInt(e.target, 16)); if (t && t !== blockAt(parseInt(e.bank, 16)) && !/^DMA|compares/.test(e.why)) pin(t, `fixed bank: ${e.why}`); }
(function walk(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const f = `${d}/${e.name}`; if (e.isDirectory()) { walk(f); continue; }
    const n = e.name.replace(/\.asm$/, ''); if (!blocks.has(n)) continue;
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      const l = line.replace(/;.*$/, '');
      for (const m of l.matchAll(/(#\$)?&(\w+)\.\w/g)) if (!m[1] && m[2] !== n && blocks.has(m[2])) { pin(n, `short: ${m[2]}`); pin(m[2], `short: ${n}`); }
      const br = /^\s+(?:BRA|BRL|BCC|BCS|BEQ|BNE|BMI|BPL|BVC|BVS|PER)\s+(\w+)\.\w/.exec(l);
      if (br && br[1] !== n && blocks.has(br[1])) { pin(n, `branch: ${br[1]}`); pin(br[1], `branch: ${n}`); }
      for (const m of l.matchAll(/(?:(\w+)\.)?\w+(?:\+[0-9A-F]+)?\.b(?:00|40|80)\b/g)) pin(m[1] ?? n, 'mirror');
    }
  }
})('extracted');
const free = [...why].filter(([, r]) => !r.size).map(([n]) => n);
for (const [n, r] of why) if (r.size) console.log(`${n}: ${[...r].join('; ')}`);
console.log(`movable ${free.length} of ${blocks.size}`);
if (process.argv.includes('--write')) {
  const spec = JSON.parse(readFileSync(SPEC, 'utf8')), names = new Set(spec.map((e) => e.name));
  const missing = free.filter((n) => !names.has(n)); if (missing.length) console.log(`not in ${SPEC}: ${missing.join(', ')}`);
  const out = spec.map(({ movable, note, ...e }) => ({ ...e, ...(free.includes(e.name) ? { movable: true } : {}), ...(note === undefined ? {} : { note }) }));
  writeFileSync(SPEC, '[\n' + out.map((o) => '  ' + JSON.stringify(o)).join(',\n') + '\n]\n');
}
