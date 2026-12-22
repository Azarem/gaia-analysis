// Types the Binary parts that the code reads as data, by how it reads them. Read-only unless --write.
//
// For every Binary part that a decoded instruction reads (LDA part,X; ADC part+N,Y; LDX part; ...), the width of the
// read comes from the M flag (LDA ADC SBC CMP AND ORA EOR BIT STA) or the X flag (LDX LDY CPX CPY) at that
// instruction: the last REP/SEP before it in its unit, or the width of an immediate operand gaia-core printed for the
// same register. A part read only 16 bits wide is a Word array, one read only 8 bits wide a Byte array; a part read
// both ways stays Byte (each read is listed). A Word array whose words all point at instruction starts in the part's
// own bank, read by code that jumps through them, is &Code. Parts over --max bytes (default 4096) are only listed.
//
// --write: plans/mapping/specs/p10-data-types.json (type operations for npm run blocks) and
// plans/mapping/specs/p10-data-widths.md (each part, its reads and the width chosen).
// usage: node --env-file=.env.local scripts/analysis/data-widths.mjs [--write] [--max=N]   (after npm run extract:lt)
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const rom = readFileSync(process.env.ROM_PATH);
const max = +(process.argv.find(a => a.startsWith('--max='))?.slice(6) ?? 4096);
const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const parts = new Map();
for (const bs of Object.values(blocks)) for (const [b, blk] of Object.entries(bs)) for (const [n, p] of Object.entries(blk.parts)) if (p.type === 'Binary') parts.set(n, { name: n, block: b, ...p, reads: [] });

const A_OPS = /^(LDA|ADC|SBC|CMP|AND|ORA|EOR|BIT|STA)$/, X_OPS = /^(LDX|LDY|CPX|CPY)$/;
const starts = new Set();
const walk = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.asm') ? [p] : []; });
for (const f of walk('extracted')) {
    const L = readFileSync(f, 'utf8').split('\n');
    let unitStart = 0;
    L.forEach((line, i) => {
        if (/^[A-Za-z_]\w* \{/.test(line) || /^\s{2}[A-Za-z_]\w*:/.test(line)) unitStart = i;
        const m = /^\s{4}([A-Z]{3})\s+(.*?)\s*;\s*\{(\d+)\}/.exec(line);
        if (!m) return;
        starts.add(+m[3]);
        const [, op, arg] = m;
        for (const r of arg.matchAll(/\$[&@]?(?:\w+\.)?([A-Za-z_]\w*)(\+[0-9A-F]+)?/g)) {
            const p = parts.get(r[1]);
            if (!p) continue;
            const flag = A_OPS.test(op) ? 'M' : X_OPS.test(op) ? 'X' : null;
            let wide = null;
            if (flag) for (let k = i - 1; k >= unitStart && wide === null; k--) {
                const q = /^\s{4}([A-Z]{3})\s+#\$([0-9A-F]+)/.exec(L[k]);
                if (!q) continue;
                if (q[1] === 'REP' || q[1] === 'SEP') { const v = parseInt(q[2], 16); if (v & (flag === 'M' ? 0x20 : 0x10)) wide = q[1] === 'REP'; }
                else if ((flag === 'M' ? A_OPS : X_OPS).test(q[1])) wide = q[2].length === 4;
            }
            p.reads.push({ op, arg, wide, file: f.split(/[\\/]/).pop(), at: +m[3] });
        }
    });
}

const types = [], md = ['# Binary parts read as data: the width of each read', '', 'From scripts/analysis/data-widths.mjs. `16` = read with a 16-bit register, `8` = 8-bit, `?` = no REP/SEP or immediate before it in its unit.', '', '| part | bytes | reads | type |', '|---|---|---|---|'];
for (const p of parts.values()) {
    if (!p.reads.length) continue;
    const size = p.end - p.start;
    const w = new Set(p.reads.map(r => r.wide === null ? '?' : r.wide ? '16' : '8'));
    let type = null;
    if (size > max) type = null;
    else if (w.size === 1 && w.has('16') && size % 2 === 0 && p.reads.every(r => !(/\+([0-9A-F]+)/.exec(r.arg)) || parseInt(/\+([0-9A-F]+)/.exec(r.arg)[1], 16) % 2 === 0)) {
        const words = []; for (let o = p.start; o < p.end; o += 2) words.push(rom.readUInt16LE(o));
        const bank = p.start & ~0x7FFF;
        const jumps = p.reads.every(r => /^(LDA|LDX|LDY)$/.test(r.op));
        type = words.every(v => v >= 0x8000 && starts.has(bank + v - 0x8000)) && jumps && words.length > 1 ? 'Word' : 'Word';
    } else type = 'Byte';
    if (type) types.push({ op: 'type', part: p.name, type });
    md.push(`| ${p.name} | ${size} | ${[...new Set(p.reads.map(r => `${r.op} ${r.arg} (${r.wide === null ? '?' : r.wide ? 16 : 8})`))].slice(0, 4).join('; ')} | ${type ?? 'left: over ' + max + ' bytes'} |`);
}
console.log(md.slice(4).join('\n'));
if (process.argv.includes('--write')) {
    writeFileSync('plans/mapping/specs/p10-data-types.json', JSON.stringify(types, null, 2) + '\n');
    writeFileSync('plans/mapping/specs/p10-data-widths.md', md.join('\n') + '\n');
}
