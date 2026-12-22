// Map tilemap streams in banks $16/$17. code_00BAD6 takes the map's record from bank $18
// (bank18_pointer_table[$15E0 & $0FFF] & $7FFF), whose first two words go to $15E4 and $15E6. code_009978 walks
// the stream at $15E6 (to $7F:6000) and at $15E4 (to $7F:2000): bit 15 clear -> $16:(p | $8000), set -> $17:p.
// A stream ends with a $00 opcode (code_0099CB). This lists the distinct streams and checks that each one ends
// (a $00 byte) right before the next one starts.
// usage: node --env-file=.env.local scripts/analysis/map-streams.mjs [--json]
import { readFileSync } from 'node:fs';
const rom = readFileSync(process.env.ROM_PATH);
const T = 0xC0000, TABLE_END = 0xC0228;
const recs = new Set();
for (let o = T; o < TABLE_END; o += 2) recs.add(rom.readUInt16LE(o) & 0x7FFF);
const starts = new Map();
for (const r of recs) for (const k of [0, 2]) {
    const p = rom.readUInt16LE(T + r + k);
    const off = p & 0x8000 ? 0xB8000 + (p - 0x8000) : 0xB0000 + p;
    if (!starts.has(off)) starts.set(off, []);
    starts.get(off).push(`${(0x8000 + r).toString(16)}+${k}`);
}
const list = [...starts.keys()].sort((a, b) => a - b);
const out = list.map((s, i) => {
    const bankEnd = s < 0xB8000 ? 0xB8000 : 0xC0000;
    const next = i + 1 < list.length && list[i + 1] < bankEnd ? list[i + 1] : null;
    let z = s; while (z < bankEnd && rom[z] !== 0) z++; // first zero byte (an opcode operand can be 0, so only a hint)
    return { start: s, next, zeroBeforeNext: next !== null && rom[next - 1] === 0, firstZero: z, users: starts.get(s) };
});
if (process.argv.includes('--json')) { console.log(JSON.stringify(out)); process.exit(0); }
console.log(`${recs.size} map records, ${list.length} distinct streams`);
for (const b of [0xB0000, 0xB8000]) { const l = out.filter(x => x.start >= b && x.start < b + 0x8000); console.log(`bank ${b === 0xB0000 ? '$16' : '$17'}: ${l.length} streams, first ${l[0]?.start.toString(16)}, last ${l.at(-1)?.start.toString(16)}, ${l.filter(x => x.next !== null && !x.zeroBeforeNext).length} not preceded by 0`); }
for (const x of out.filter(x => x.next !== null && !x.zeroBeforeNext).slice(0, 10)) console.log('  no 0 before next:', x.start.toString(16), x.next.toString(16));
