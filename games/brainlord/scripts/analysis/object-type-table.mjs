// Prints one Markdown row per object type: spawn handler, HP, attack, gold (enemy stat table) and spawn list records.
// usage: node --env-file=.env.local scripts/analysis/object-type-table.mjs
import { readFileSync } from 'fs';
const rom = readFileSync(process.env.ROM_PATH);
const long = (a) => (rom[a] | (rom[a + 1] << 8) | (rom[a + 2] << 16)) & 0x3FFFFF;
const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');
const spec = JSON.parse(readFileSync('plans/mapping/specs/p6-object-names.json', 'utf8'));
const names = new Map(spec.map(e => [e.address, e.new]));
const blocks = JSON.parse(readFileSync('us/blocks.json', 'utf8'));
const count = new Map(), lists = new Map();
for (const group of Object.values(blocks)) for (const block of Object.values(group)) for (const part of Object.values(block.parts ?? {})) {
  if (part.type !== 'spawn_list') continue;
  for (let a = part.start; a + 6 <= part.end && !(rom[a] === 0xFF && rom[a + 1] === 0xFF); a += 6) {
    const t = rom[a + 2]; count.set(t, (count.get(t) ?? 0) + 1);
    if (!lists.has(t)) lists.set(t, new Set()); lists.get(t).add(part.start);
  }
}
for (let t = 0; t <= 0x62; t++) {
  const h = long(0x016E01 + 3 * t); if (h === 0x016E00 && !count.has(t)) continue;
  const s = 0x017286 + 10 * (t - 1), stats = t >= 1 && t <= 0x50;
  console.log(`| \`${hex(t, 2)}\` | \`${names.get(h) ?? 'code_' + hex(h, 6)}\` | ${stats ? `${rom[s]} | ${rom[s + 1]} | ${rom[s + 2] | (rom[s + 3] << 8)}` : '– | – | –'} | ${count.get(t) ?? 0} in ${lists.get(t)?.size ?? 0} |`);
}
