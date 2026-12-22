/**
 * SPC700 instruction decoder / tracer shared by the IoG sound-engine tooling.
 *
 * Used by:
 *   scripts/disasm-spc700.mjs       – annotated disassembly (US / JP variants)
 *   scripts/compare-spc-engines.mjs – structural US-vs-JP engine comparison
 *
 * Operand notation follows the standard SPC700 assembler syntax (as used by
 * the SFC wiki / bsnes docs):
 *   d = direct page, !a = absolute, #i = immediate, r = relative branch,
 *   m.b = 13-bit address + bit number, u = PCALL upage.
 */

import { readFileSync } from 'node:fs';

// ─── Opcode table ──────────────────────────────────────────────────────────
// 16 rows x 16 columns, row = high nybble, column = low nybble.
// The operand template string doubles as the size description.
const TABLE = `
NOP|TCALL 0|SET1 d.0|BBS d.0,r|OR A,d|OR A,!a|OR A,(X)|OR A,[d+X]|OR A,#i|OR dd,ds|OR1 C,m.b|ASL d|ASL !a|PUSH PSW|TSET1 !a|BRK
BPL r|TCALL 1|CLR1 d.0|BBC d.0,r|OR A,d+X|OR A,!a+X|OR A,!a+Y|OR A,[d]+Y|OR d,#i|OR (X),(Y)|DECW d|ASL d+X|ASL A|DEC X|CMP X,!a|JMP [!a+X]
CLRP|TCALL 2|SET1 d.1|BBS d.1,r|AND A,d|AND A,!a|AND A,(X)|AND A,[d+X]|AND A,#i|AND dd,ds|OR1 C,/m.b|ROL d|ROL !a|PUSH A|CBNE d,r|BRA r
BMI r|TCALL 3|CLR1 d.1|BBC d.1,r|AND A,d+X|AND A,!a+X|AND A,!a+Y|AND A,[d]+Y|AND d,#i|AND (X),(Y)|INCW d|ROL d+X|ROL A|INC X|CMP X,d|CALL !a
SETP|TCALL 4|SET1 d.2|BBS d.2,r|EOR A,d|EOR A,!a|EOR A,(X)|EOR A,[d+X]|EOR A,#i|EOR dd,ds|AND1 C,m.b|LSR d|LSR !a|PUSH X|TCLR1 !a|PCALL u
BVC r|TCALL 5|CLR1 d.2|BBC d.2,r|EOR A,d+X|EOR A,!a+X|EOR A,!a+Y|EOR A,[d]+Y|EOR d,#i|EOR (X),(Y)|CMPW YA,d|LSR d+X|LSR A|MOV X,A|CMP Y,!a|JMP !a
CLRC|TCALL 6|SET1 d.3|BBS d.3,r|CMP A,d|CMP A,!a|CMP A,(X)|CMP A,[d+X]|CMP A,#i|CMP dd,ds|AND1 C,/m.b|ROR d|ROR !a|PUSH Y|DBNZ d,r|RET
BVS r|TCALL 7|CLR1 d.3|BBC d.3,r|CMP A,d+X|CMP A,!a+X|CMP A,!a+Y|CMP A,[d]+Y|CMP d,#i|CMP (X),(Y)|ADDW YA,d|ROR d+X|ROR A|MOV A,X|CMP Y,d|RETI
SETC|TCALL 8|SET1 d.4|BBS d.4,r|ADC A,d|ADC A,!a|ADC A,(X)|ADC A,[d+X]|ADC A,#i|ADC dd,ds|EOR1 C,m.b|DEC d|DEC !a|MOV Y,#i|POP PSW|MOV d,#i
BCC r|TCALL 9|CLR1 d.4|BBC d.4,r|ADC A,d+X|ADC A,!a+X|ADC A,!a+Y|ADC A,[d]+Y|ADC d,#i|ADC (X),(Y)|SUBW YA,d|DEC d+X|DEC A|MOV X,SP|DIV YA,X|XCN A
EI|TCALL 10|SET1 d.5|BBS d.5,r|SBC A,d|SBC A,!a|SBC A,(X)|SBC A,[d+X]|SBC A,#i|SBC dd,ds|MOV1 C,m.b|INC d|INC !a|CMP Y,#i|POP A|MOV (X)+,A
BCS r|TCALL 11|CLR1 d.5|BBC d.5,r|SBC A,d+X|SBC A,!a+X|SBC A,!a+Y|SBC A,[d]+Y|SBC d,#i|SBC (X),(Y)|MOVW YA,d|INC d+X|INC A|MOV SP,X|DAS A|MOV A,(X)+
DI|TCALL 12|SET1 d.6|BBS d.6,r|MOV d,A|MOV !a,A|MOV (X),A|MOV [d+X],A|CMP X,#i|MOV !a,X|MOV1 m.b,C|MOV d,Y|MOV !a,Y|MOV X,#i|POP X|MUL YA
BNE r|TCALL 13|CLR1 d.6|BBC d.6,r|MOV d+X,A|MOV !a+X,A|MOV !a+Y,A|MOV [d]+Y,A|MOV d,X|MOV d+Y,X|MOVW d,YA|MOV d+X,Y|DEC Y|MOV A,Y|CBNE d+X,r|DAA A
CLRV|TCALL 14|SET1 d.7|BBS d.7,r|MOV A,d|MOV A,!a|MOV A,(X)|MOV A,[d+X]|MOV A,#i|MOV X,!a|NOT1 m.b|MOV Y,d|MOV Y,!a|NOTC|POP Y|SLEEP
BEQ r|TCALL 15|CLR1 d.7|BBC d.7,r|MOV A,d+X|MOV A,!a+X|MOV A,!a+Y|MOV A,[d]+Y|MOV X,d|MOV X,d+Y|MOV dd,ds|MOV Y,d+X|INC Y|MOV Y,A|DBNZ Y,r|STOP
`.trim().split('\n').flatMap((row) => row.split('|'));

if (TABLE.length !== 256) throw new Error('SPC700 opcode table must have 256 entries, has ' + TABLE.length);

/** Operand parts that consume one byte. */
const ONE_BYTE = new Set(['d', 'd+X', 'd+Y', '[d+X]', '[d]+Y', '#i', 'r', 'u', 'dd', 'ds']);
/** Operand parts that consume two bytes. */
const TWO_BYTE = new Set(['!a', '!a+X', '!a+Y', '[!a+X]', 'm.b', '/m.b']);

function partSize(part) {
  if (/^d\.[0-7]$/.test(part)) return 1;
  if (ONE_BYTE.has(part)) return 1;
  if (TWO_BYTE.has(part)) return 2;
  return 0; // registers, (X), (Y), (X)+, C, PSW, YA, SP …
}

export const OPCODES = TABLE.map((spec, code) => {
  const sp = spec.indexOf(' ');
  const mnemonic = sp < 0 ? spec : spec.slice(0, sp);
  const parts = sp < 0 ? [] : spec.slice(sp + 1).split(',');
  const size = 1 + parts.reduce((n, p) => n + partSize(p), 0);
  return { code, spec, mnemonic, parts, size };
});

export const hex = (v, w = 2) => v.toString(16).padStart(w, '0');

// ─── Decoder ───────────────────────────────────────────────────────────────

/**
 * Decode one instruction at `pc`.
 * Returns { pc, size, bytes, mnemonic, parts:[{kind,text,value?}], target?, flow }
 * where `flow` ∈ 'seq' | 'branch' | 'call' | 'jmp' | 'ret' | 'jmpInd' | 'halt'.
 */
export function decode(mem, pc) {
  const info = OPCODES[mem[pc]];
  const bytes = [];
  for (let i = 0; i < info.size; i++) bytes.push(mem[(pc + i) & 0xffff]);
  const next = (pc + info.size) & 0xffff;

  // Operand bytes are consumed left-to-right in the *encoded* order, which
  // differs from the textual order for "d,#i" and "dd,ds" forms.
  let cursor = 1;
  const take1 = () => bytes[cursor++];
  const take2 = () => {
    const w = bytes[cursor] | (bytes[cursor + 1] << 8);
    cursor += 2;
    return w;
  };

  const raw = {};
  for (const p of info.parts) {
    if (/^d\.[0-7]$/.test(p)) raw[p] = take1();
    else if (p === 'ds') raw.ds = take1();
    else if (p === 'dd') raw.dd = take1();
    else if (p === '#i') raw['#i'] = take1();
    else if (p === 'd' || p === 'd+X' || p === 'd+Y' || p === '[d+X]' || p === '[d]+Y') raw[p] = take1();
    else if (p === 'u') raw.u = take1();
    else if (p === 'r') {
      const off = take1();
      raw.r = (next + (off > 127 ? off - 256 : off)) & 0xffff;
    } else if (p === 'm.b' || p === '/m.b') raw[p] = take2();
    else if (TWO_BYTE.has(p)) raw[p] = take2();
  }

  // Encoded order of "d,#i": imm first, then dp byte. Re-read to be explicit.
  if (info.parts.includes('d') && info.parts.includes('#i')) {
    raw['#i'] = bytes[1];
    raw.d = bytes[2];
  }
  if (info.parts.includes('dd')) {
    raw.ds = bytes[1];
    raw.dd = bytes[2];
  }
  // CBNE/DBNZ d,r  and  BBS/BBC d.b,r  put the dp byte first, rel second –
  // already handled by sequential consumption above.

  const parts = info.parts.map((p) => {
    if (/^d\.[0-7]$/.test(p)) return { kind: 'dp', value: raw[p], text: '$' + hex(raw[p]) + p.slice(1), reg: raw[p] };
    switch (p) {
      case 'd': return { kind: 'dp', value: raw.d ?? raw['d'], text: '$' + hex(raw.d ?? raw['d']) };
      case 'd+X': return { kind: 'dp', value: raw[p], text: '$' + hex(raw[p]) + '+X' };
      case 'd+Y': return { kind: 'dp', value: raw[p], text: '$' + hex(raw[p]) + '+Y' };
      case '[d+X]': return { kind: 'dp', value: raw[p], text: '[$' + hex(raw[p]) + '+X]' };
      case '[d]+Y': return { kind: 'dp', value: raw[p], text: '[$' + hex(raw[p]) + ']+Y' };
      case 'dd': return { kind: 'dp', value: raw.dd, text: '$' + hex(raw.dd) };
      case 'ds': return { kind: 'dp', value: raw.ds, text: '$' + hex(raw.ds) };
      case '#i': return { kind: 'imm', value: raw['#i'], text: '#$' + hex(raw['#i']) };
      case 'r': return { kind: 'rel', value: raw.r, text: '$' + hex(raw.r, 4) };
      case 'u': return { kind: 'upage', value: 0xff00 | raw.u, text: '$' + hex(0xff00 | raw.u, 4) };
      case '!a': return { kind: 'abs', value: raw[p], text: '$' + hex(raw[p], 4) };
      case '!a+X': return { kind: 'abs', value: raw[p], text: '$' + hex(raw[p], 4) + '+X' };
      case '!a+Y': return { kind: 'abs', value: raw[p], text: '$' + hex(raw[p], 4) + '+Y' };
      case '[!a+X]': return { kind: 'abs', value: raw[p], text: '[$' + hex(raw[p], 4) + '+X]' };
      case 'm.b':
      case '/m.b': {
        const w = raw[p];
        return {
          kind: 'mbit',
          value: w & 0x1fff,
          bit: w >> 13,
          text: (p[0] === '/' ? '/' : '') + '$' + hex(w & 0x1fff, 4) + '.' + (w >> 13),
        };
      }
      default: return { kind: 'reg', text: p };
    }
  });

  // Control-flow classification
  let flow = 'seq';
  let target = null;
  const m = info.mnemonic;
  if (m === 'RET' || m === 'RETI') flow = 'ret';
  else if (m === 'STOP' || m === 'SLEEP') flow = 'halt';
  else if (m === 'BRA') { flow = 'jmp'; target = raw.r; }
  else if (m === 'JMP') {
    if (info.parts[0] === '!a') { flow = 'jmp'; target = raw['!a']; } else flow = 'jmpInd';
  } else if (m === 'CALL') { flow = 'call'; target = raw['!a']; }
  else if (m === 'PCALL') { flow = 'call'; target = 0xff00 | raw.u; }
  else if (info.parts.includes('r')) { flow = 'branch'; target = raw.r; }

  return { pc, size: info.size, bytes, mnemonic: m, spec: info.spec, parts, flow, target, next };
}

/**
 * Render an instruction as text. `sym(addr, kind)` may return a label name
 * (or null) for rel/abs targets that should be shown symbolically.
 */
export function formatInstr(ins, sym = null) {
  const text = ins.parts.map((p) => {
    if (sym && (p.kind === 'rel' || (p.kind === 'abs' && (ins.mnemonic === 'CALL' || ins.mnemonic === 'JMP')))) {
      const s = sym(p.value);
      if (s) return p.text.replace('$' + hex(p.value, 4), s);
    }
    return p.text;
  });
  return text.length ? `${ins.mnemonic} ${text.join(', ')}` : ins.mnemonic;
}

// ─── Engine blob loading ───────────────────────────────────────────────────

/**
 * Parse a `name #HEX…` binary line from an extracted .asm file and return the
 * raw bytes of the whole blob.
 */
export function readAsmBlob(file, label) {
  const re = new RegExp('^' + label + '\\s+#([0-9A-Fa-f]+)');
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(re);
    if (m) return Buffer.from(m[1], 'hex');
  }
  throw new Error(`Label ${label} not found in ${file}`);
}

/**
 * Parse an IPL-style upload stream: repeated [u16 size][u16 target][payload],
 * terminated by size == 0 (target = entry point). Returns the blocks, the
 * entry address and a 64 KiB ARAM image with the blocks applied.
 */
export function parseUpload(blob) {
  const blocks = [];
  const aram = new Uint8Array(0x10000);
  let off = 0;
  while (off + 4 <= blob.length) {
    const size = blob.readUInt16LE(off);
    const target = blob.readUInt16LE(off + 2);
    off += 4;
    if (size === 0) return { blocks, entry: target, aram, consumed: off };
    const data = blob.subarray(off, off + size);
    if (data.length !== size) throw new Error('Truncated upload block');
    aram.set(data, target);
    blocks.push({ target, size, data });
    off += size;
  }
  throw new Error('Upload stream has no terminator block');
}

// ─── Reachability trace ────────────────────────────────────────────────────

/**
 * Recursive-descent trace over [start, end). Returns a Map pc → decoded
 * instruction, plus the set of branch/call/jump targets.
 */
export function trace(mem, seeds, start, end) {
  const code = new Map();
  const targets = new Set();
  const queue = [...seeds];
  while (queue.length) {
    let pc = queue.pop();
    while (pc >= start && pc < end && !code.has(pc)) {
      const ins = decode(mem, pc);
      if (pc + ins.size > end) break;
      code.set(pc, ins);
      if (ins.target != null) {
        targets.add(ins.target);
        queue.push(ins.target);
      }
      if (ins.flow === 'ret' || ins.flow === 'jmp' || ins.flow === 'jmpInd' || ins.flow === 'halt') break;
      pc = ins.next;
    }
  }
  return { code, targets };
}
