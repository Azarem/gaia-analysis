// Lists every routine that writes VRAM, CGRAM, OAM or starts a DMA, with the operands loaded before the DMA source and the
// VRAM address, and the number of callers. Reads every extracted .asm file (run extract first). Read-only.
// usage: node scripts/analysis/upload-routines.mjs [--full]
import { readFileSync, readdirSync } from 'fs';

const dir = 'extracted/';
const blocks = [];
const text = {};
for (const f of readdirSync(dir, { recursive: true }).filter((n) => n.endsWith('.asm'))) {
  const lines = text[f] = readFileSync(dir + f, 'utf8').split(/\r?\n/);
  let cur = null;
  lines.forEach((l) => {
    const m = /^([A-Za-z_]\w*) \{/.exec(l);
    if (m) blocks.push(cur = { file: f, name: m[1], lines: [] });
    else if (/^\}/.test(l)) cur = null;
    else if (cur) cur.lines.push(l);
  });
}
const all = Object.values(text).flat();
const port = /\$(VMDATA[LH]?|CGDATA|OAMDATA|MDMAEN|APUIO\d)\b/;
for (const b of blocks) {
  const hits = b.lines.filter((l) => /\b(STA|STZ|STX|STY)\b/.test(l) && port.test(l));
  if (!hits.length) continue;
  const ports = {};
  for (const h of hits) { const p = port.exec(h)[1]; ports[p] = (ports[p] ?? 0) + 1; }
  const src = [], dst = [];
  b.lines.forEach((l, i) => {
    const m = /\bST([AXY]) \$(A1T\dL|A1B\d|VMADDL|DAS\dL|BBAD\d|CGADD)\b/.exec(l);
    if (!m) return;
    let k = i - 1;
    while (k >= 0 && !new RegExp(`\\bLD${m[1]}\\b|\\bADC\\b|\\bPLA\\b|\\bXBA\\b`).test(b.lines[k])) k--;
    const op = k < 0 ? 'on entry' : b.lines[k].replace(/;.*/, '').trim();
    (/VMADD/.test(m[2]) ? dst : src).push(`${m[2]}=${op}`);
  });
  const callers = all.filter((l) => new RegExp(`\\b(JSL|JSR|JML|JMP|BRA|BRL) .*\\b${b.name}\\b`).test(l)).length;
  console.log(`${b.file.slice(6, 12)} ${b.name} callers=${callers} ${JSON.stringify(ports)}`);
  if (process.argv.includes('--full')) console.log('    ' + [...src, ...dst].join('; '));
}
