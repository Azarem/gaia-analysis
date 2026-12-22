// Prints docs/code/blocks.md from plans/mapping/specs/p9-blocks.json and us/blocks.json. Read-only.
// usage: node scripts/analysis/blocks-doc.mjs > docs/code/blocks.md
import { readFileSync } from 'fs';
const spec = new Map(JSON.parse(readFileSync('plans/mapping/specs/p9-blocks.json', 'utf8')).map((b) => [b.name, b]));
const groups = JSON.parse(readFileSync('us/blocks.json', 'utf8'));
const ABOUT = {
  system: 'Engine: boot, scenes, object lists, palettes, video, sound, text', menus: 'Menus', functions: 'Helpers that many other blocks call', player: 'The player, weapons, magic, jades',
  actors: 'People and enemies used in several areas', events: 'Load events, tile triggers and text routines used in several areas', tables: 'Data tables', texts: 'Texts', unknown: 'Bytes without a known reader',
};
const all = Object.values(groups).flatMap((g) => Object.values(g)), total = all.length, movable = all.filter((b) => b.movable).length;
const out = [`# Code and data blocks

Each block is one file in \`extracted/<group>/[<scene>/]<block>.asm\`. The list comes from \`plans/mapping/specs/p9-blocks.json\`; \`regenerate-blocks.sh\` cuts the ROM at these addresses. This page is printed by \`scripts/analysis/blocks-doc.mjs\`.

- The borders are places that no private reference crosses (\`scripts/analysis/module-borders.mjs --fan=2 --reach=1500\`), with a few set by hand between two handlers.
- Blocks are contiguous and stay at their original address, so the split does not change the ROM. A block cannot cross a 32 KB page; that is why some come in two halves.
- A block is in an area's group when only rooms of that area use it, and has a scene when only one room does. "Type" is the object type of [object-types.md](object-types.md), "event" and "trigger" are the numbers of [room-loading.md](room-loading.md).
- Names say what the code was read to do. Numbered names (\`event_0c\`, \`enemy_1f\`) are not identified further.

${movable} of ${total} blocks are marked \`movable\` ("yes" in the tables): a rebuild may place them in another bank, in the same half. The others keep their bank (\`?BANK\`). \`scripts/analysis/find-movable.mjs\` decides this from the listing and prints the reason for each pinned block:

- **vectors**, **mirror**: the interrupt code and the two sound blocks need a certain bank;
- **raw**: bytes no code is known to read;
- **short**: a 2-byte pointer goes to or comes from another block (enemies that share animations, speed tables);
- **runs on**, **branch**: code goes on in the next block over a 32 KB page border;
- **fixed bank**: the game keeps only two bytes of the address (room records, enemy records, speed tables), or code sets the address byte by byte.

A normal rebuild leaves unchanged movable blocks where they are, so the ROM stays byte-exact.
`];
const hex = (n) => { const h = (n + 0xC00000).toString(16).toUpperCase(); return `$${h.slice(0, 2)}:${h.slice(2)}`; };
for (const [g, bs] of Object.entries(groups)) {
  out.push(`## ${g}\n`, ABOUT[g] ?? 'Used only in this area', '', '| Start | Bytes | Block | Movable | Scene | What it holds |', '|---|---|---|---|---|---|');
  for (const [n, b] of Object.entries(bs)) {
    const p = Object.values(b.parts), a = Math.min(...p.map((x) => x.start)), e = Math.max(...p.map((x) => x.end));
    out.push(`| \`${hex(a)}\` | ${e - a} | \`${n}\` | ${b.movable ? 'yes' : ''} | ${b.scene ?? ''} | ${spec.get(n)?.note ?? ''} |`);
  }
  out.push('');
}
console.log(out.join('\n').trimEnd());
