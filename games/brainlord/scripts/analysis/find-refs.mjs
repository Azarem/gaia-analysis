// Finds what points into a ROM range: long pointers in data, long operands, and "LDA #word ... LDA #bank" pairs in code.
// Hits in graphics and sound files are left out, and data pointers inside code. A 24-bit value can match by chance: read the place before believing it.
// usage: node --env-file=.env.local scripts/analysis/find-refs.mjs <start-end hex>...
import { readFileSync } from 'fs';
import { fileRanges } from './file-ranges.mjs';

const rom = readFileSync(process.env.ROM_PATH), hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
const files = [], parts = [];
function walk(node, list) {
  for (const [name, v] of Object.entries(node)) {
    if (!v || typeof v !== 'object') continue;
    if (v.parts) for (const [n, p] of Object.entries(v.parts)) list.push({ name: n, ...p });
    else if (typeof v.start === 'number') for (const [start, end] of fileRanges(v)) list.push({ name, ...v, start, end });
    else walk(v, list);
  }
}
walk(JSON.parse(readFileSync('us/files.json', 'utf8')), files);
walk(JSON.parse(readFileSync('us/blocks.json', 'utf8')), parts);
const inFile = new Uint8Array(rom.length);
for (const f of files) inFile.fill(1, f.start, f.end);
const quiet = new Uint8Array(rom.length); // code, texts, animations: pointers there would be typed already or are chance
for (const p of parts) if (/^(Code|Text!?|anim_def|frame_def|Byte)$/.test(p.type) || /^arena_moves/.test(p.name)) quiet.fill(1, p.start, p.end);
const owner = (a) => { const p = parts.find((q) => q.start <= a && q.end > a); return p ? `${p.name}+${a - p.start} (${p.type})` : '?'; };

for (const range of process.argv.slice(2)) {
  const [s, e] = range.split('-').map((x) => parseInt(x, 16));
  console.log(`-- ${hex(s)}-${hex(e)}`);
  for (let p = 0; p < rom.length - 12; p++) {
    if (inFile[p]) continue;
    const at = rom[p] | (rom[p + 1] << 8) | (rom[p + 2] << 16);
    if (!quiet[p] && at >= 0xC00000 && at < 0xD80000 && (at & 0x3FFFFF) >= s && (at & 0x3FFFFF) < e) console.log('pointer', hex(p), hex(at), owner(p));
    if (rom[p] !== 0xA9 && rom[p] !== 0x69) continue;
    for (let q = p + 3; q < p + 10; q++) {
      if (rom[q] !== 0xA9 || rom[q + 1] < 0xC0) continue;
      const v = ((rom[q + 1] & 0x3F) << 16) | rom[p + 1] | (rom[p + 2] << 8);
      if (v >= s && v < e) console.log('immediate', hex(p), hex(v | 0xC00000), owner(p));
    }
  }
}
