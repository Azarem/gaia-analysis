// Phase 1 seed: writes an all-Binary blocks.json, one block per 32 KB page, every byte in a part except the
// HiROM header $C0:FFB0-$FFFF (gaia-core writes it from config.json). The entry stubs at $C0:8000-$8016 get their
// own parts so the vector labels named in config.json exist.
// node scripts/import/baseline-blocks.mjs <eu|jp> <rom>
import { readFileSync, writeFileSync } from 'node:fs';
const [region, romPath] = process.argv.slice(2);
if (!region || !romPath) throw new Error('usage: baseline-blocks.mjs <eu|jp> <rom>');
const size = readFileSync(romPath).length;
const hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
// cuts inside page $C0:8000: entry stubs (SEI/CLC/XCE/JML, then one JML per vector)
const named = { 0x8000: 'emulation_reset_008000', 0x8007: 'native_nmi_008007', 0x800B: 'native_irq_00800B',
  0x800F: 'native_cop_00800F', 0x8013: 'native_brk_008013', 0x8017: null };
const HEADER = 0xFFB0;
const system = {};
for (let page = 0; page < size; page += 0x8000) {
  const end = Math.min(page + 0x8000, size);
  const cuts = [page, ...Object.keys(named).map(Number).filter((c) => c > page && c < end)];
  const parts = {};
  for (let i = 0; i < cuts.length; i++) {
    const s = cuts[i];
    let e = i + 1 < cuts.length ? cuts[i + 1] : end;
    if (page === 0x8000 && e === end) e = HEADER;
    parts[named[s] ?? `binary_${hex(s)}`] = { start: s, end: e, type: 'Binary' };
  }
  system[`chunk_${hex(page)}`] = { parts };
}
const out = { system };
// one part per line, the format of the other baseroms
const lines = ['{', '    "system": {'];
const blocks = Object.entries(system);
blocks.forEach(([name, b], bi) => {
  lines.push(`        "${name}": {`, '            "parts": {');
  const ps = Object.entries(b.parts);
  ps.forEach(([pn, p], pi) => lines.push(`                "${pn}": { "start": ${p.start}, "end": ${p.end}, "type": "${p.type}" }${pi < ps.length - 1 ? ',' : ''}`));
  lines.push('            }', `        }${bi < blocks.length - 1 ? ',' : ''}`);
});
lines.push('    }', '}', '');
writeFileSync(`${region}/blocks.json`, lines.join('\n'));
console.log(`${region}/blocks.json: ${blocks.length} blocks, ${blocks.reduce((n, [, b]) => n + Object.keys(b.parts).length, 0)} parts, ROM ${size} bytes`);
