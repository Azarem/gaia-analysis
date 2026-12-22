#!/usr/bin/env node
/**
 * SPC700 disassembler for the IoG N-SPC sound engine (US and JP builds).
 *
 * Usage:
 *   node scripts/disasm-spc700.mjs --variant us [-o docs/audio/spc-disassembly.md]
 *   node scripts/disasm-spc700.mjs --variant jp [-o docs/audio/spc-disassembly-jp.md]
 *   node scripts/disasm-spc700.mjs --aram temp/spc_aram.bin --variant us     (pre-built 64 KiB ARAM image)
 *
 * The engine blob is read straight out of the extracted .asm (`spc_sound_engine`
 * for US, `spc_0292D1` for JP), unpacked as an IPL upload stream and placed at
 * ARAM $0400. Code is discovered by recursive descent from the entry point and
 * the command handler table; known data tables are rendered as .db/.dw blocks.
 *
 * Output is annotated markdown (one fenced block) with labels for every
 * branch / call target.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, formatInstr, hex, parseUpload, readAsmBlob, trace } from './lib/spc700.mjs';
import { SPC_ENTRY, VARIANTS } from './lib/spc-variants.mjs';
import { NAMES, OPCODE_NAMES } from './lib/spc-names.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ─── CLI ───────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const opt = (name, def = null) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const variantId = opt('--variant', 'us');
const variant = VARIANTS[variantId];
if (!variant) {
  console.error(`Unknown variant "${variantId}" (expected: ${Object.keys(VARIANTS).join(', ')})`);
  process.exit(1);
}
const outPath = resolve(ROOT, opt('-o', variantId === 'us' ? 'docs/audio/spc-disassembly.md' : `docs/audio/spc-disassembly-${variantId}.md`));
const aramPath = opt('--aram');

// ─── Load engine ───────────────────────────────────────────────────────────
export function loadVariant(v) {
  const blob = readAsmBlob(resolve(ROOT, v.asm), v.blob);
  const up = parseUpload(blob);
  if (up.blocks.length !== 1 || up.blocks[0].target !== SPC_ENTRY) {
    throw new Error(`${v.label}: expected a single upload block at $${hex(SPC_ENTRY, 4)}`);
  }
  if (up.entry !== SPC_ENTRY) throw new Error(`${v.label}: unexpected entry $${hex(up.entry, 4)}`);
  if (SPC_ENTRY + up.blocks[0].size !== v.end) {
    throw new Error(`${v.label}: payload ends at $${hex(SPC_ENTRY + up.blocks[0].size, 4)}, config says $${hex(v.end, 4)}`);
  }
  return { blob, ...up };
}

let mem;
let blobBytes;
if (aramPath) {
  mem = new Uint8Array(readFileSync(resolve(ROOT, aramPath)));
  blobBytes = null;
} else {
  const up = loadVariant(variant);
  mem = up.aram;
  blobBytes = up.blob.length;
}

const START = SPC_ENTRY;
const END = variant.end;

// ─── Handler seeds ─────────────────────────────────────────────────────────
const handlers = [];
for (let i = 0; i < variant.opcodeCount; i++) {
  const a = mem[variant.handlerTable + i * 2] | (mem[variant.handlerTable + i * 2 + 1] << 8);
  handlers.push(a);
}
const seeds = [SPC_ENTRY, ...handlers.filter((a) => a >= START && a < END)];
const { code, targets } = trace(mem, seeds, START, END);

// ─── Labels ────────────────────────────────────────────────────────────────
const callTargets = new Set();
for (const ins of code.values()) if (ins.flow === 'call') callTargets.add(ins.target);

const labels = new Map();
const handlerOps = new Map(); // addr -> [opcodes]
handlers.forEach((a, i) => {
  if (!handlerOps.has(a)) handlerOps.set(a, []);
  handlerOps.get(a).push(variant.firstOpcode + i);
});
for (const t of targets) {
  if (t < START || t >= END) continue;
  labels.set(t, (callTargets.has(t) ? 'sub_' : 'loc_') + hex(t, 4));
}
for (const [a, ops] of handlerOps) {
  if (a < START || a >= END) continue;
  const op = ops[0];
  labels.set(a, `op_${hex(op).toUpperCase()}_${OPCODE_NAMES[op] ?? 'Unknown'}`);
}
for (const [a, n] of Object.entries(NAMES[variantId] ?? {})) labels.set(Number(a), n);
labels.set(SPC_ENTRY, 'EngineEntry');
for (const r of variant.data) labels.set(r.start, r.name);

const sym = (a) => labels.get(a) ?? null;

// Hardware register comments for direct-page I/O.
const IO = {
  0xf1: 'CONTROL', 0xf2: 'DSPADDR', 0xf3: 'DSPDATA',
  0xf4: 'PORT0', 0xf5: 'PORT1', 0xf6: 'PORT2', 0xf7: 'PORT3',
  0xfa: 'T0TARGET', 0xfb: 'T1TARGET', 0xfc: 'T2TARGET',
  0xfd: 'T0OUT', 0xfe: 'T1OUT', 0xff: 'T2OUT',
};
function ioComment(ins) {
  const notes = [];
  for (const p of ins.parts) {
    if (p.kind === 'dp' && IO[p.value]) notes.push(IO[p.value]);
    if (p.kind === 'abs' && p.value >= 0x00f0 && p.value <= 0x00ff && IO[p.value]) notes.push(IO[p.value]);
  }
  return notes.length ? '; ' + [...new Set(notes)].join(', ') : '';
}

// ─── Render ────────────────────────────────────────────────────────────────
const size = END - START;
const lines = [];
lines.push(`# ${variant.title} SPC700 Sound Engine — Full Disassembly`);
lines.push('');
lines.push('```');
lines.push(`; Illusion of Gaia N-SPC Sound Engine — ${variant.label} build`);
lines.push(`; ARAM $${hex(START, 4)}–$${hex(END - 1, 4)} (${size} bytes)`);
lines.push(`; Execution entry: $${hex(SPC_ENTRY, 4)}`);
lines.push(`; Source: \`${variant.blob}\` in ${variant.asm} (ROM offset ${variant.romOffset}${blobBytes ? `, ${blobBytes} bytes incl. IPL block headers` : ''})`);
lines.push(`; Generated by scripts/disasm-spc700.mjs --variant ${variantId}`);
lines.push(`; Code instructions: ${code.size}   Labels: ${labels.size}`);
lines.push('');

const dataAt = new Map(variant.data.map((r) => [r.start, r]));
const FREQ_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B', 'C+'];

function banner(r) {
  lines.push('');
  lines.push('; ═══════════════════════════════════════════════════════════');
  lines.push(`; ${r.name}: ${r.desc}`);
  lines.push('; ═══════════════════════════════════════════════════════════');
  lines.push(r.name + ':');
}

function emitData(r) {
  banner(r);
  if (r.kind === 'handlers') {
    for (let a = r.start, i = 0; a < r.end; a += 2, i++) {
      const v = mem[a] | (mem[a + 1] << 8);
      const op = '$' + hex(variant.firstOpcode + i).toUpperCase();
      const target = v === 0 ? '(unused)' : sym(v) ?? '$' + hex(v, 4);
      lines.push(`${hex(a, 4)}:  .dw $${hex(v, 4)}        ; ${op} -> ${target}`);
    }
  } else if (r.kind === 'paramcounts') {
    for (let a = r.start, i = 0; a < r.end; a += 8) {
      const row = [];
      for (let j = 0; j < 8 && a + j < r.end; j++) row.push(hex(mem[a + j]));
      const first = variant.firstOpcode + i;
      const last = Math.min(first + 7, variant.firstOpcode + (r.end - r.start) - 1);
      lines.push(`${hex(a, 4)}:  .db ${row.join(' ').padEnd(23)}  ; $${hex(first).toUpperCase()}-$${hex(last).toUpperCase()}`);
      i += 8;
    }
  } else if (r.kind === 'freq') {
    for (let i = 0; i < (r.end - r.start) / 2; i++) {
      const a = r.start + i * 2;
      const v = mem[a] | (mem[a + 1] << 8);
      lines.push(`${hex(a, 4)}:  .dw $${hex(v, 4)}        ; ${FREQ_NOTES[i].padEnd(2)} = ${v}`);
    }
  } else if (r.kind === 'u16') {
    for (let a = r.start, i = 0; a < r.end; a += 2, i++) {
      const v = mem[a] | (mem[a + 1] << 8);
      lines.push(`${hex(a, 4)}:  .dw $${hex(v, 4)}        ; slot X=$${hex(i * 2)}`);
    }
  } else {
    const cols = r.cols ?? 16;
    for (let a = r.start; a < r.end; a += cols) {
      const row = [];
      for (let j = 0; j < cols && a + j < r.end; j++) row.push(hex(mem[a + j]));
      lines.push(`${hex(a, 4)}:  .db ${row.join(' ')}`);
    }
  }
}

let pc = START;
while (pc < END) {
  const region = dataAt.get(pc);
  if (region) {
    emitData(region);
    pc = region.end;
    continue;
  }
  const ins = code.get(pc);
  if (ins) {
    if (labels.has(pc)) {
      lines.push('');
      lines.push(labels.get(pc) + ':');
    }
    const hexBytes = ins.bytes.map((b) => hex(b)).join(' ').padEnd(9);
    const text = formatInstr(ins, sym);
    const io = ioComment(ins);
    lines.push(`${hex(pc, 4)}:  ${hexBytes} ${io ? text.padEnd(28) + io : text}`.trimEnd());
    pc = ins.next;
    continue;
  }
  // Byte not covered by the trace and not in a known data table.
  lines.push(`${hex(pc, 4)}:  .db $${hex(mem[pc])}            ; unreached`);
  pc++;
}
lines.push('```');
lines.push('');

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, lines.join('\n'));
console.log(`Wrote ${lines.length} lines to ${outPath}`);
console.log(`Code range: $${hex(START, 4)}-$${hex(END - 1, 4)}  instructions: ${code.size}  labels: ${labels.size}`);
