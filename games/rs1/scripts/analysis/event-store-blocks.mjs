// Phase 6 analysis: can the bank-$1D event-script store blocks be modelled with existing gaia-core string command
// types? Decodes every known segment with rs1-baserom's decoder (src/lib/scripts.mjs) and reports
//   - the command bytes in use (opcode + length field: gaia-core keys a command by its whole byte),
//   - store blocks whose operand bytes contain 0x1F (a `Binary` operand with delimiter 0x1F would stop early there),
//   - segments that end without a terminator or run into another segment.
// usage: node --env-file=.env.local scripts/analysis/event-store-blocks.mjs
import { readFileSync } from 'node:fs';
import { decodeScript } from '../../../rs1-baserom/src/lib/scripts.mjs';

const rom = readFileSync(process.env.ROM_PATH);
const ev = JSON.parse(readFileSync('../rs1-baserom/db-jp/code/event-scripts.json', 'utf8'));
const h = n => parseInt(n, 16);
const POOL_END = 0xD900;
const starts = new Set();
for (let i = 0; i < 13; i++) starts.add(rom.readUInt16LE(0x0E8000 + i * 2));
for (let i = 0; i < 26; i++) starts.add(rom.readUInt16LE(0x0E801C + i * 2));
for (const t of ev.scriptJsr.targets) starts.add(h(t));
for (const e of ev.entries) for (const k of ['goto', 'scriptJsr', 'call']) for (const t of e.targets?.[k] ?? []) if (k !== 'call') starts.add(h(t));

const queue = [...starts], seen = new Set(), segs = [];
while (queue.length) {
    const s = queue.shift();
    if (seen.has(s) || s < 0x8050 || s >= POOL_END) continue;
    seen.add(s);
    const d = decodeScript(rom, s, POOL_END);
    segs.push({ start: s, ...d });
    for (const c of d.commands) if (c.opcode === 0x02 || c.opcode === 0x05) queue.push(rom.readUInt16LE(0x0E8000 + c.address - 0x8000 + 1));
}
const bytesUsed = new Map(), storeWith1F = [], covered = new Set();
let commands = 0, stores = 0;
for (const s of segs) {
    for (const c of s.commands) {
        commands++;
        bytesUsed.set(c.byte, (bytesUsed.get(c.byte) ?? 0) + 1);
        for (let i = 0; i < c.width; i++) covered.add(c.address + i);
        if (!c.subs) continue;
        stores++;
        // every byte before the final store byte that is 0x1F
        const first = c.address, last = c.address + c.width - 1;
        for (let a = first + 1; a < last; a++) if (rom[0x0E8000 + a - 0x8000] === 0x1F) { storeWith1F.push({ at: a.toString(16), cmd: c.text }); break; }
    }
    if (s.terminator) covered.add(s.terminator);
}
const truncated = segs.filter(s => s.truncated);
console.log(`segments ${segs.length}, commands ${commands} (${stores} with a store block), distinct command bytes ${bytesUsed.size}`);
console.log(`pool bytes covered ${covered.size} of ${POOL_END - 0x8050} (${(100 * covered.size / (POOL_END - 0x8050)).toFixed(1)}%)`);
console.log(`store blocks with a 0x1F byte before their end: ${storeWith1F.length}`);
for (const x of storeWith1F.slice(0, 8)) console.log('  ', x.at, x.cmd);
console.log(`segments that stop without a terminator: ${truncated.length}`);
for (const s of truncated.slice(0, 6)) console.log('  ', s.start.toString(16), s.truncated.reason);
const byOp = {};
for (const [b, n] of bytesUsed) (byOp[(b & 0x1F).toString(16)] ??= []).push(`${b.toString(16)}×${n}`);
console.log('command bytes by opcode:', JSON.stringify(byOp));
const term = new Map(), subs = new Map();
for (const s of segs) {
    if (s.terminator) { const b = rom[0x0E8000 + s.terminator - 0x8000]; term.set(b, (term.get(b) ?? 0) + 1); }
    for (const c of s.commands) for (const x of c.subs ?? []) if (x.byte !== undefined) subs.set(x.byte, (subs.get(x.byte) ?? 0) + 1);
}
console.log('terminator bytes:', JSON.stringify(Object.fromEntries([...term].map(([b, n]) => [b.toString(16), n]))));
console.log(`store sub-command header bytes in use: ${subs.size}:`, [...subs.keys()].sort((a, b) => a - b).map(b => b.toString(16)).join(' '));
