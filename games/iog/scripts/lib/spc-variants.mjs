/**
 * Per-region description of the IoG SPC700 sound-engine binaries.
 *
 * Both regions upload a single IPL block to ARAM $0400 (see
 * docs/audio/spc-engine.md). The data-table layout below was derived by
 * recursive-descent tracing each engine from its entry point plus the opcode
 * handler table and then classifying the byte ranges the trace never reaches
 * (see docs/audio/spc-engine-us-vs-jp.md §Methodology).
 */

/** Region kinds understood by disasm-spc700.mjs. */
//  handlers    – u16 handler addresses (dispatched via PUSH/PUSH/RET)
//  paramcounts – byte per opcode
//  bytes       – raw bytes
//  freq        – u16 pitch table, one entry per semitone (+1 for the octave)
//  u16         – generic u16 table

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hex, parseUpload, readAsmBlob } from './spc700.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SPC_ENTRY = 0x0400;

export const VARIANTS = {
  us: {
    id: 'us',
    label: 'US',
    title: 'IoG (US)',
    asm: 'extracted/system/engine/spc_transfer.asm',
    blob: 'spc_sound_engine',
    romOffset: 168464,
    end: 0x0fca, // exclusive – 3018-byte payload
    firstOpcode: 0xe0,
    handlerTable: 0x0b49,
    paramTable: 0x0b89,
    opcodeCount: 32,
    data: [
      { start: 0x0b49, end: 0x0b89, name: 'OpHandlerTable', kind: 'handlers', desc: 'Command handler entry points for opcodes $E0-$FF (32 x u16; $0000 = unused)' },
      { start: 0x0b89, end: 0x0ba9, name: 'OpParamCountTable', kind: 'paramcounts', desc: 'Parameter byte count per command $E0-$FF (used by the scan-ahead pass)' },
      { start: 0x0e10, end: 0x0e25, name: 'PanCurveTable', kind: 'bytes', desc: 'Pan curve (21 entries, pan 0-20 -> 0..$7F); entry 21 aliases first byte of EchoFirTable' },
      { start: 0x0e25, end: 0x0e45, name: 'EchoFirTable', kind: 'bytes', cols: 8, desc: 'Echo FIR coefficient presets (4 sets x 8 bytes, selected by $F7 parameter)' },
      { start: 0x0e45, end: 0x0e4f, name: 'DspRegAddrTable', kind: 'bytes', desc: 'DSP register addresses for the init/echo refresh loop (index Y = 1..10)' },
      { start: 0x0e4f, end: 0x0e59, name: 'DspRegSourceTable', kind: 'bytes', desc: 'Direct-page source variable for each DSP register above (index Y = 1..10)' },
      { start: 0x0e59, end: 0x0e73, name: 'FreqTable', kind: 'freq', desc: 'Semitone pitch table, 13 x u16 (C .. C+1 octave)' },
      { start: 0x0e73, end: 0x0e87, name: 'VoiceRegBaseTable', kind: 'u16', desc: 'DSP voice register base per channel slot X (10 x u16; slots 8/9 = SFX voices 6/7)' },
    ],
  },
  jp: {
    id: 'jp',
    label: 'JP',
    title: 'IoG (JP)',
    asm: 'extracted-jp/system/chunk_028000.asm',
    blob: 'spc_0292D1',
    romOffset: 168657,
    end: 0x0f97, // exclusive – 2967-byte payload
    firstOpcode: 0xe0,
    handlerTable: 0x0a94,
    paramTable: 0x0aca,
    opcodeCount: 27,
    data: [
      { start: 0x0a94, end: 0x0aca, name: 'OpHandlerTable', kind: 'handlers', desc: 'Command handler entry points for opcodes $E0-$FA (27 x u16)' },
      { start: 0x0aca, end: 0x0ae5, name: 'OpParamCountTable', kind: 'paramcounts', desc: 'Parameter byte count per command $E0-$FA (used by the scan-ahead pass)' },
      { start: 0x0d39, end: 0x0d4e, name: 'PanCurveTable', kind: 'bytes', desc: 'Pan curve (21 entries, pan 0-20 -> 0..$7F)' },
      { start: 0x0d4e, end: 0x0d8e, name: 'SfxPanSweepTable', kind: 'bytes', cols: 16, desc: 'Pan sweep waveform used by the JP SFX stereo sweep (64 entries, 0..$14, centred on $0A)' },
      { start: 0x0d8e, end: 0x0dae, name: 'EchoFirTable', kind: 'bytes', cols: 8, desc: 'Echo FIR coefficient presets (4 sets x 8 bytes, selected by $F7 parameter)' },
      { start: 0x0dae, end: 0x0db8, name: 'DspRegAddrTable', kind: 'bytes', desc: 'DSP register addresses for the init/echo refresh loop (index Y = 1..10)' },
      { start: 0x0db8, end: 0x0dc2, name: 'DspRegSourceTable', kind: 'bytes', desc: 'Direct-page source variable for each DSP register above (index Y = 1..10)' },
      { start: 0x0dc2, end: 0x0ddc, name: 'FreqTable', kind: 'freq', desc: 'Semitone pitch table, 13 x u16 (C .. C+1 octave)' },
      { start: 0x0ddc, end: 0x0df0, name: 'VoiceRegBaseTable', kind: 'u16', desc: 'DSP voice register base per channel slot X (10 x u16; slots 8/9 = SFX voices 6/7)' },
    ],
  },
};

/** Read a variant's engine blob out of its extracted .asm and unpack it into an ARAM image. */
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
