// Decodes the bank-$18 map records the way code_00BAD6 reads them, and checks that the records tile $18:8228-$18:FD75.
// Layout (offsets from the record start):
//   word stream A ($15E4), word stream B ($15E6): tilemap streams, $16:8000 + w (w < $8000) or $17:w
//   byte tileset ($D8), byte $D9, byte palette set ($DA), byte area-name id ($11A3), byte $15FE, byte $15FF, byte flags ($DE): 11 bytes
//   flags & $80: byte $15DD, byte $15DE, byte $15DF (colour math); if $15DD & $02: byte n, n bytes
//   flags & $40: byte n; n x (byte kind, byte value)        (code_00ED55 / code_00ED74 ($9x) / code_00EE2B ($8x))
//   flags & $20: byte $EC, then objects until $FF:            (code_00CF0D)
//                id, gate, 6 bytes, byte n, n bytes   or   $FE, gate, 2 bytes (a copy of the object before)
//   flags & $10: byte $FE, byte $FF
//   flags & $08: byte n; n x 3 bytes                          (code_00A81C, from $E8)
//   flags & $04: byte $E6, byte $E7
// usage: node --env-file=.env.local scripts/analysis/map-records.mjs [--json]
import { readFileSync } from 'node:fs';
const rom = readFileSync(process.env.ROM_PATH);
const T = 0xC0000, cpu = o => '$18:' + ((o - T) + 0x8000).toString(16).toUpperCase();
const w = o => rom[o] | rom[o + 1] << 8;
export function parse(o) {
    const s = { start: o, sections: [] };
    const sec = (name, len) => { s.sections.push({ name, start: o, len }); o += len; };
    s.streamA = w(o); s.streamB = w(o + 2);
    s.tileset = rom[o + 4]; s.area = rom[o + 7]; s.flags = rom[o + 10];
    sec('header', 11);
    const f = s.flags;
    if (f & 0x80) { const dd = rom[o]; sec('colour', 3); if (dd & 2) { sec('colour_bytes', 1 + rom[o]); } }
    if (f & 0x40) { const n = rom[o]; sec('tiles', 1 + 2 * n); }
    if (f & 0x20) {
        const a = o; o++;
        for (;;) { const b = rom[o]; if (b === 0xFF) { o++; break; } if (b === 0xFE) o += 4; else { o += 8; o += 1 + rom[o]; } }
        const len = o - a; o = a; sec('objects', len);
    }
    if (f & 0x10) sec('fe_ff', 2);
    if (f & 0x08) { const n = rom[o]; sec('triggers', 1 + 3 * n); }
    if (f & 0x04) sec('e6_e7', 2);
    s.end = o;
    return s;
}
export function records() {
    const idx = []; for (let i = 0; ; i++) { const p = w(T + i * 2); if (T + i * 2 >= T + (w(T) - 0x8000)) break; idx.push(p); }
    const starts = [...new Set(idx.map(p => p & 0x7FFF ? T + (p & 0x7FFF) - 0 : 0))];
    return { idx, starts };
}
const MAIN = (process.argv[1] ?? '').replaceAll('\\', '/').endsWith('map-records.mjs');
if (MAIN) {
    const idx = []; const n = (w(T) - 0x8000) / 2;
    for (let i = 0; i < n; i++) idx.push(w(T + i * 2));
    const distinct = [...new Set(idx)].sort((a, b) => a - b);
    let ok = 0, bad = [];
    const recs = distinct.map(p => parse(T + (p & 0x7FFF)));
    recs.forEach((r, i) => { const next = recs[i + 1]?.start ?? T + 0x7D76; if (r.end === next) ok++; else bad.push(`${cpu(r.start)} ends ${cpu(r.end)} next ${cpu(next)}`); });
    console.log(`${n} index entries, ${distinct.length} records, ${ok} end where the next starts`);
    console.log(bad.slice(0, 20).join('\n'));
    const flags = {}; for (const r of recs) for (const s of r.sections) flags[s.name] = (flags[s.name] ?? 0) + 1;
    console.log(JSON.stringify(flags));
}
if (MAIN && process.argv.includes('--tails')) {
    const n = (w(T) - 0x8000) / 2, idx = []; for (let i = 0; i < n; i++) idx.push(w(T + i * 2));
    const recs = [...new Set(idx)].sort((a, b) => a - b).map(p => parse(T + (p & 0x7FFF)));
    const hist = {};
    recs.forEach((r, i) => { const next = recs[i + 1]?.start ?? T + 0x7D76; const t = next - r.end; hist[t % 2 ? 'odd' : t < 0 ? 'neg' : 'even'] = (hist[t % 2 ? 'odd' : t < 0 ? 'neg' : 'even'] ?? 0) + 1; if (t % 2 || t < 0) console.log(cpu(r.start), 'tail', t, 'flags', r.flags.toString(16)); });
    console.log(hist);
}
