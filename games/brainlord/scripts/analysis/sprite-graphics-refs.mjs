// Lists the sprite graphics and animations the code loads: enemy table $C3:375E, drop table $C2:E78D and the immediates
// in front of each call of SpriteSheetAlloc/SpriteSheetShare (graphics, $82 = long pointer) and AnimStart (animation).
// Animations give the highest 1 KB tile sheet their frames use. Read-only.
// usage: node --env-file=.env.local scripts/analysis/sprite-graphics-refs.mjs
import { readFileSync, readdirSync } from 'fs';
import { fileRanges } from './file-ranges.mjs';
const rom = readFileSync(process.env.ROM_PATH);
const hex = (n, w = 6) => n.toString(16).toUpperCase().padStart(w, '0');
const long = (a) => rom[a] | (rom[a + 1] << 8) | (rom[a + 2] << 16);
const gfx = new Map(), anim = new Map(), miss = [];
const add = (m, p, by) => { if (!m.has(p)) m.set(p, []); m.get(p).push(by); };
for (let i = 1; i < 72; i++) { const p = long(0x03375E + 3 * i); if (p) add(gfx, p & 0x3FFFFF, `enemy ${hex(i, 2)}`); }
for (let i = 0; i < 74; i++) { const a = 0x02E78D + 9 * i; add(gfx, long(a) & 0x3FFFFF, `drop ${i}`); add(anim, long(a + 3) & 0x3FFFFF, `drop ${i}`); }
for (const f of readdirSync('extracted', { recursive: true }).filter(f => f.endsWith('.asm'))) {
  const L = readFileSync('extracted/' + f, 'utf8').split(/\r?\n/);
  L.forEach((l, i) => {
    const m = l.match(/JSL .*\b(SpriteSheetAlloc|SpriteSheetShare|AnimStart)\b/); if (!m) return;
    let lo, bank, acc;
    for (let j = Math.max(0, i - 12); j < i; j++) {
      const im = L[j].match(/LDA #\$([0-9A-F]+)/); if (im) acc = parseInt(im[1], 16); else if (/LDA|TYA|TXA|PLA/.test(L[j])) acc = undefined;
      if (/STA \$82\b(?!,)/.test(L[j])) lo = acc; if (/STA \$84\b(?!,)/.test(L[j])) bank = acc;
    }
    const at = l.match(/\{(\d+)\}/)?.[1]; const by = at ? hex(+at) : f;
    if (lo === undefined || bank === undefined) miss.push(`${m[1]} ${by}`);
    else add(m[1] === 'C6CE' ? anim : gfx, ((bank << 16) | lo) & 0x3FFFFF, by);
  });
}
// Code that stores the pointer into the object itself: LDA #lo / STA $1A, X ... LDA #bank / STA $1C, X (Y index: $001A, Y)
for (const f of readdirSync('extracted', { recursive: true }).filter(f => f.endsWith('.asm'))) {
  const L = readFileSync('extracted/' + f, 'utf8').split(/\r?\n/);
  L.forEach((l, i) => {
    if (!/STA \$(00)?1A, [XY]/.test(l)) return;
    const lo = L[i - 1].match(/LDA #\$([0-9A-F]{4})\b/); if (!lo) return;
    for (let j = i + 1; j < i + 8; j++) if (/STA \$(00)?1C, [XY]/.test(L[j] ?? '')) {
      const bank = L[j - 1].match(/LDA #\$([0-9A-F]{2})\b/); const at = l.match(/\{(\d+)\}/)?.[1];
      if (bank) add(gfx, ((parseInt(bank[1], 16) << 16) | parseInt(lo[1], 16)) & 0x3FFFFF, 'direct ' + hex(+at)); break;
    }
  });
}
const blocks = JSON.parse(readFileSync('us/blocks.json', 'utf8')), files = JSON.parse(readFileSync('us/files.json', 'utf8'));
const parts = Object.values(blocks).flatMap(g => Object.values(g)).flatMap(b => Object.entries(b.parts ?? {}).map(([n, p]) => ({ n, ...p })));
for (const g of Object.values(files)) for (const s of Object.values(g)) for (const [n, p] of Object.entries(s)) for (const [start, end] of fileRanges(p)) parts.push({ n: 'FILE ' + n, ...p, start, end });
const starts = [...gfx.keys()].sort((a, b) => a - b);
starts.forEach((a, i) => { const p = parts.find(p => p.start <= a && p.end > a); console.log(hex(a), 'gap', starts[i + 1] ? hex(starts[i + 1] - a, 4) : '-', p ? `${p.n} ${hex(p.start)}-${hex(p.end)} ${p.type}` : 'no part', '|', gfx.get(a).slice(0, 4).join(', '), gfx.get(a).length > 4 ? `+${gfx.get(a).length - 4}` : ''); });
console.log(`${starts.length} graphics, ${anim.size} animations, ${miss.length} calls without immediates: ${miss.join('; ')}`);
