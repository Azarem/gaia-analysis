// Joins the parts of blocks.json that follow each other with the same struct or string type into one part per range: gaia-core goes
// on with a struct until a new type begins, and gives every record a typed pointer names (`@frame_def`) a label of its own.
// A record keeps its own part only where code names it (the operand of an instruction carries no type) or an untyped
// pointer does (data_pointer), because it would be written as label + offset otherwise.
// Texts need no part of their own at all: each ends with [END], and gaia-core gives the next one a label.
// Only a text that runs on into the next one without [END] keeps that one apart.
// The list before joining, one part per record, is kept in --records= : port-to-jp.mjs maps the records, not the ranges.
// Run after propose-labels.mjs, which needs the start of every record.
// usage: [REGION=jp] node --env-file=.env.local scripts/analysis/merge-ranges.mjs <known-instructions.json> --records=<file> [--dry-run]
import { readFileSync, writeFileSync } from 'fs';
import { decode, encode } from './text-codec.mjs';
const R = process.env.REGION ?? 'us', J = (f) => JSON.parse(readFileSync(f, 'utf8'));
const rom = readFileSync(R === 'jp' ? process.env.ROM_PATH_JP : process.env.ROM_PATH);
const S = J(`${R}/structs.json`); if (R !== 'us') Object.assign(S, { ...J('us/structs.json'), ...S });
const strings = Object.keys(J(`${R}/stringTypes.json`)), isString = (t) => strings.includes(t.replace(/!$/, ''));
const text = readFileSync(`${R}/blocks.json`, 'utf8'), blocks = JSON.parse(text);
const word = (a) => rom[a] | (rom[a + 1] << 8), long = (a) => word(a) | (rom[a + 2] << 16);
const keep = new Set();
// code: the word halves in labels.json (value = bank), long operands
for (const [at, v] of Object.entries(J(`${R}/labels.json`))) if (v[0] === '$') keep.add((parseInt(v.slice(1), 16) & 0x3F) << 16 | word(+at));
for (const [a] of J(process.argv[2])) if ((rom[a] & 0x0F) === 0x0F || rom[a] === 0x22 || rom[a] === 0x5C) { const v = long(a + 1); if (v >= 0xC00000) keep.add(v & 0x3FFFFF); }
// untyped pointers in data
for (const g of Object.values(blocks)) for (const b of Object.values(g)) for (const p of Object.values(b.parts)) if (p.type === 'data_pointer') for (let a = p.start; a < p.end; a += 3) keep.add(long(a) & 0x3FFFFF);
// A run of texts that holds a raw one (`Text!`) and none with dictionary words is raw as a whole, so it needs only one part
function rawRuns(list) {
  for (let i = 0, j; i < list.length; i = j) {
    for (j = i + 1; j < list.length && list[j].start === list[j - 1].end && /^Text/.test(list[j].type) && /^Text/.test(list[i].type);) j++;
    const run = list.slice(i, j);
    if (run.some((p) => p.type === 'Text!') && run.every((p) => encode(decode(rom, p.start, p.end).text, true).join() === [...rom.subarray(p.start, p.end)].join())) for (const p of run) p.type = 'Text!';
  }
}
let before = 0, after = 0;
for (const g of Object.values(blocks)) for (const b of Object.values(g)) {
  rawRuns(Object.values(b.parts).sort((x, y) => x.start - y.start));
  const parts = {}; let last = null, ends = true;
  for (const [name, p] of Object.entries(b.parts).sort((x, y) => x[1].start - y[1].start)) {
    before++;
    if (last && p.type === last.type && p.start === last.end && (isString(p.type) ? ends : (S[p.type] && !keep.has(p.start)))) last.end = p.end;
    else { parts[name] = last = { ...p }; after++; }
    ends = !/^Text/.test(p.type) || decode(rom, p.start, p.end).halted;
  }
  b.parts = parts;
}
console.log(`parts ${before} -> ${after}`);
const records = process.argv.find((a) => a.startsWith('--records='))?.slice(10);
if (process.argv.includes('--dry-run')) process.exit(0);
if (records) writeFileSync(records, text);
const out = ['{'], groups = Object.entries(blocks);
groups.forEach(([g, list], gi) => {
  out.push(`    "${g}": {`);
  const names = Object.entries(list);
  names.forEach(([n, { parts, ...rest }], i) => {
    out.push(`        "${n}": {`);
    for (const [k, v] of Object.entries(rest)) out.push(`            "${k}": ${JSON.stringify(v)},`);
    out.push('            "parts": {');
    const ps = Object.entries(parts);
    ps.forEach(([pn, p], j) => out.push(`                "${pn}": { "start": ${p.start}, "end": ${p.end}, "type": "${p.type}" }${j < ps.length - 1 ? ',' : ''}`));
    out.push('            }', `        }${i < names.length - 1 ? ',' : ''}`);
  });
  out.push(`    }${gi < groups.length - 1 ? ',' : ''}`);
});
writeFileSync(`${R}/blocks.json`, out.concat('}', '').join('\n'));
