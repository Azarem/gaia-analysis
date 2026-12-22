// How the code uses each address inside the raw parts of blocks.json:
//   pointer loads  LDA #lo16 / STA p / (SEP) / LDA #bank / STA p+2   -> "ptr p" and the first call after it
//   table reads    LDA/ADC/... long,X ($BF ...)                      -> "read" and what the value is stored in
// usage: node --env-file=.env.local scripts/analysis/data-uses.mjs <known-instructions.json> [--json=out.json] [--all]
//        --all also reports addresses in typed parts
import { readFileSync, writeFileSync } from 'fs';

const rom = readFileSync(process.env.ROM_PATH), hex = (n, w = 6) => n.toString(16).toUpperCase().padStart(w, '0');
const ins = JSON.parse(readFileSync(process.argv[2], 'utf8')).sort((a, b) => a[0] - b[0]);
const all = process.argv.includes('--all'), json = process.argv.find((a) => a.startsWith('--json='))?.slice(7);
const parts = [];
(function walk(o) { for (const [name, v] of Object.entries(o)) if (typeof v?.start === 'number') parts.push({ name, ...v }); else if (v && typeof v === 'object') walk(v); })(JSON.parse(readFileSync('us/blocks.json', 'utf8')));
const partAt = (a) => parts.find((p) => p.start <= a && a < p.end);
const word = (a) => rom[a] | (rom[a + 1] << 8);
const STA = { 0x85: ['dp', 1], 0x95: ['dp,X', 1], 0x8D: ['', 2], 0x9D: [',X', 2], 0x99: [',Y', 2] };
const uses = new Map();
const add = (t, use) => { const p = partAt(t); if (!p || (!all && (p.type !== 'Binary' || !/^binary_/.test(p.name)))) return; if (!uses.has(t)) uses.set(t, new Set()); uses.get(t).add(use); };
const store = (i) => { const o = rom[ins[i][0]], m = STA[o]; if (!m) return null; const a = ins[i][0]; return { mode: m[0], at: m[1] === 1 ? rom[a + 1] : word(a + 1) }; };

for (let i = 0; i < ins.length - 8; i++) {
  const [a, s] = ins[i], o = rom[a];
  if (o === 0xA9 && !(s & 0x20)) {
    const st = store(i + 1); if (!st) continue;
    for (let j = i + 2; j < i + 6; j++) {
      if (rom[ins[j][0]] !== 0xA9) continue;
      const st2 = store(j + 1), bank = rom[ins[j][0] + 1];
      if (st2 && st2.mode === st.mode && st2.at === st.at + 2 && bank >= 0xC0 && bank < 0xD8) {
        let call = '';
        for (let k = j + 2; k < j + 10 && k < ins.length; k++) {
          const oo = rom[ins[k][0]];
          if (oo === 0x22 || oo === 0x5C) { call = hex((rom[ins[k][0] + 3] & 0x3F) << 16 | word(ins[k][0] + 1)); break; }
          if (oo === 0x20) { call = hex((ins[k][0] & 0xFF0000) | word(ins[k][0] + 1)); break; }
          if (oo === 0xB7 || oo === 0xA7) { call = `[$${hex(rom[ins[k][0] + 1], 2)}]${oo === 0xB7 ? ',Y' : ''} ${ins[k][1] & 0x20 ? 'byte' : 'word'}`; break; }
          if ([0x6B, 0x60, 0x80].includes(oo)) break;
        }
        add((bank & 0x3F) << 16 | word(a + 1), `ptr $${hex(st.at, 2)}${st.mode.replace('dp', '')} ${call}`);
      }
      break;
    }
  }
  if ([0xBF, 0x7F, 0x3F, 0xFF, 0x1F, 0xDF, 0x5F].includes(o) && rom[a + 3] >= 0xC0 && rom[a + 3] < 0xD8) {
    const st = store(i + 1) ?? store(i + 2);
    add((rom[a + 3] & 0x3F) << 16 | word(a + 1), `read ${s & 0x20 ? 'byte' : 'word'}${o === 0xBF ? '' : ' op' + hex(o, 2)}${st ? ` -> $${hex(st.at, 2)}${st.mode.replace('dp', '')}` : ''}`);
  }
}
const list = [...uses].sort((a, b) => a[0] - b[0]);
if (json) writeFileSync(json, JSON.stringify(list.map(([a, u]) => [hex(a), [...u]]), null, 0));
let last = '';
for (const [a, u] of list) {
  const p = partAt(a); if (p.name !== last) console.log(`${p.name} (${p.end - p.start})`); last = p.name;
  console.log(`  +${a - p.start}\t${[...u].join(' ; ')}`);
}
