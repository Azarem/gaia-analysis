// Writes us/mnemonics.json from the table "Named addresses" in docs/wram-memory-map.md.
import { readFileSync, writeFileSync } from 'fs';
const out = {}, seen = new Set();
for (const m of readFileSync('docs/wram-memory-map.md', 'utf8').matchAll(/^\| `\$([0-9A-F]{4}|7[EF][0-9A-F]{4})` \| `([a-z][a-z0-9_]*)` \|/gm)) {
  const a = parseInt(m[1], 16); if (out[a] || seen.has(m[2])) throw new Error('twice: ' + m[0]); out[a] = m[2]; seen.add(m[2]);
}
// the other bytes of a 2- or 3-byte row are name+1, name+2 (gaia-core writes `$name+1`), unless they have a name of their own
const sizes = new Map([...readFileSync('docs/wram-memory-map.md', 'utf8').matchAll(/^\| `\$([0-9A-F]{4}|7[EF][0-9A-F]{4})` \| `[a-z][a-z0-9_]*` \| ([23]) \|/gm)].map((m) => [parseInt(m[1], 16), +m[2]]));
for (const [a, size] of sizes) for (let k = 1; k < size; k++) if (!out[a + k]) out[a + k] = `${out[a]}+${k}`;
writeFileSync('us/mnemonics.json', JSON.stringify(out, null, 4) + '\n'); console.log(seen.size, 'names');
