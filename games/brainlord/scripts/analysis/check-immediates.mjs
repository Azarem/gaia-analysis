// Checks the extracted code against the known instructions (extend-cdl-static.mjs --instructions): every immediate
// must have the width its M/X state gives. Prints the wrong ones; --fix adds the M/X override for the first wrong
// instruction of each stretch to us/overrides.json (extract again and repeat until it reports 0).
// usage: [REGION=jp] node --env-file=.env.local scripts/analysis/check-immediates.mjs <instructions.json> [--fix]
import { readFileSync, writeFileSync, readdirSync } from 'fs';
const ins = new Map(JSON.parse(readFileSync(process.argv[2], 'utf8')));
const R = process.env.REGION ?? 'us'; // REGION=jp: the Japanese ROM, jp/ and extracted-jp/
const rom = readFileSync(R === 'jp' ? process.env.ROM_PATH_JP : process.env.ROM_PATH);
const M = new Set([0x09, 0x29, 0x49, 0x69, 0x89, 0xA9, 0xC9, 0xE9]), X = new Set([0xA0, 0xA2, 0xC0, 0xE0]);
const got = new Set();
const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) walk(`${d}/${e.name}`); else if (e.name.endsWith('.asm')) for (const m of readFileSync(`${d}/${e.name}`, 'utf8').matchAll(/;\s*\{(\d+)\}/g)) got.add(+m[1]); };
walk(R === 'jp' ? 'extracted-jp' : 'extracted');
const next = (a) => { for (let k = 1; k <= 4; k++) if (got.has(a + k)) return k; return 0; };
const wrong = []; let missing = 0, checked = 0, stray = 0, last = -99;
for (const [a, s] of [...ins].sort((p, q) => p[0] - q[0])) {
  if (!got.has(a)) { missing++; continue; }
  const o = rom[a], f = M.has(o) ? 0x20 : X.has(o) ? 0x10 : 0; if (!f) continue;
  checked++; const want = s & f ? 2 : 3, n = next(a);
  if (n && n !== want) { stray++; if (a - last > 24) wrong.push([a, s]); last = a; }
}
console.log({ known: ins.size, extracted: got.size, missing, checked, wrong: stray, stretches: wrong.length });
for (const [a, s] of wrong.slice(0, 20)) console.log(a.toString(16).toUpperCase().padStart(6, '0'), `M=${s >> 5 & 1} X=${s >> 4 & 1}`);
if (process.argv.includes('--fix') && wrong.length) {
  const p = `${R}/overrides.json`, ov = JSON.parse(readFileSync(p, 'utf8'));
  for (const [a, s] of wrong) ov[a] = { M: s >> 5 & 1, X: s >> 4 & 1 };
  writeFileSync(p, JSON.stringify(Object.fromEntries(Object.entries(ov).sort((x, y) => x[0] - y[0])), null, 2) + '\n');
}
