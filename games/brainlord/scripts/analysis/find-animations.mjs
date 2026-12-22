// Finds sprite animations and frames by format (docs/code/object-types.md, Sprite graphics) in the never-executed data of the ROM.
// Animation: count byte, count x (long frame pointer, duration). Frame: count byte, count x 5 bytes.
// An animation counts only if all its pointers lead to frames that parse; prints the regions they fill. Read-only.
// Single-frame hits whose frame lies in another region are chance matches (pointer tables) and are left out.
// usage: node --env-file=.env.local scripts/analysis/find-animations.mjs [--json]
//        --json > plans/mapping/specs/p2-animations.json is what propose-room-parts.mjs types
import { readFileSync } from 'fs';
const rom = readFileSync(process.env.ROM_PATH);
const hex = (n, w = 6) => n.toString(16).toUpperCase().padStart(w, '0');
const parts = Object.values(JSON.parse(readFileSync('us/blocks.json', 'utf8'))).flatMap(g => Object.values(g)).flatMap(b => Object.values(b.parts ?? {}));
const data = new Uint8Array(rom.length);
for (const p of parts) if (['Binary', 'Byte', 'anim_def', 'frame_def'].includes(p.type)) data.fill(1, p.start, p.end);
const frameAt = (a) => { // end address of a plausible frame, or 0
  const n = rom[a]; if (!data[a] || n < 1 || n > 64) return 0;
  const end = a + 1 + 5 * n; if (end > rom.length) return 0;
  for (let i = a; i < end; i++) if (!data[i]) return 0;
  for (let i = 0; i < n; i++) if (rom[a + 5 + 5 * i] & 3) return 0; // the sheet byte of a piece has bits 0-1 clear
  return end;
};
const animAt = (a) => {
  const n = rom[a]; if (!data[a] || n < 1 || n > 100) return null;
  const end = a + 1 + 4 * n; if (end > rom.length) return null;
  const frames = [];
  for (let i = 0; i < n; i++) {
    const o = a + 1 + 4 * i, bank = rom[o + 2]; if (!data[o] || !data[o + 3] || bank < 0xC0 || bank > 0xD7) return null;
    const f = (rom[o] | (rom[o + 1] << 8) | (bank << 16)) & 0x3FFFFF;
    if (Math.abs(f - a) > 0x4000 || !frameAt(f)) return null; frames.push(f);
  }
  return { start: a, end, frames };
};
let anims = [];
for (let a = 0; a < rom.length; a++) { const r = animAt(a); if (r) { anims.push(r); a = r.end - 1; } }
const merge = (list) => { const out = []; for (const [s, e] of [...list].sort((a, b) => a[0] - b[0])) { const l = out[out.length - 1]; if (l && s <= l[1]) l[1] = Math.max(l[1], e); else out.push([s, e]); } return out; };
const runs = merge(anims.flatMap(r => [[r.start, r.end], ...r.frames.map(f => [f, frameAt(f)])]));
const runOf = (a) => runs.findIndex(([s, e]) => s <= a && a < e);
anims = anims.filter(r => r.frames.length > 1 || runOf(r.start) === runOf(r.frames[0]));
const frames = new Map(anims.flatMap(r => r.frames).map(f => [f, frameAt(f)]));
const all = [...anims.map(r => [r.start, r.end, 'A']), ...[...frames].map(([s, e]) => [s, e, 'F'])].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
let overlaps = 0; const regions = [];
for (const [s, e, k] of all) {
  const l = regions[regions.length - 1];
  if (l && s < l.end) { overlaps++; if (overlaps < 25) console.error('overlap', k, hex(s), hex(e), 'in', hex(l.end)); }
  if (l && s <= l.end) { l.end = Math.max(l.end, e); l[k]++; } else regions.push({ start: s, end: e, A: k === 'A' ? 1 : 0, F: k === 'F' ? 1 : 0 });
}
if (process.argv.includes('--json')) console.log(JSON.stringify({ animations: anims.map(r => [r.start, r.end]), frames: [...frames].sort((a, b) => a[0] - b[0]) }));
else { for (const r of regions) console.log(hex(r.start), hex(r.end), `animations ${r.A}, frames ${r.F}`); console.log(`${anims.length} animations, ${frames.size} frames, ${overlaps} overlaps, ${regions.length} regions`); }
