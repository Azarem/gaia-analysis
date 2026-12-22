/**
 * Instruction-level alignment of two SPC700 engine builds.
 *
 * A global (Needleman–Wunsch) alignment is run over the address-ordered code
 * instruction streams of both builds. Scoring favours literal matches, accepts
 * "shape" matches (same mnemonic + operand kinds but different constants /
 * addresses), and penalises gaps, so relocated code that is otherwise
 * identical lines up and genuinely changed instructions surface as
 * modifications, insertions and deletions.
 */

import { hex } from './spc700.mjs';

/** Operand text with rel targets replaced by byte displacement. */
function literalKey(ins) {
  const ops = ins.parts.map((p) => {
    if (p.kind === 'rel') return 'rel' + (p.value - ins.next);
    return p.text;
  });
  return ins.mnemonic + ' ' + ops.join(',');
}

/** Same, but constants / addresses erased. */
function shapeKey(ins) {
  const ops = ins.parts.map((p) => {
    switch (p.kind) {
      case 'rel': return 'rel';
      case 'imm': return '#i';
      case 'dp': return p.text.replace(/\$[0-9a-f]{2}/, 'd');
      case 'abs': return p.text.replace(/\$[0-9a-f]{4}/, '!a');
      case 'mbit': return 'm.b';
      default: return p.text;
    }
  });
  return ins.mnemonic + ' ' + ops.join(',');
}

export function prepare(codeMap) {
  const list = [...codeMap.values()].sort((a, b) => a.pc - b.pc);
  return list.map((ins) => ({ ins, lit: literalKey(ins), shape: shapeKey(ins) }));
}

const MATCH_LIT = 4;
const MATCH_SHAPE = 1;
const MISMATCH = -3;
const GAP = -2;

export function align(A, B) {
  const n = A.length;
  const m = B.length;
  const W = m + 1;
  const score = new Int32Array((n + 1) * W);
  const dir = new Uint8Array((n + 1) * W); // 1 = diag, 2 = up (A only), 3 = left (B only)
  for (let i = 1; i <= n; i++) { score[i * W] = i * GAP; dir[i * W] = 2; }
  for (let j = 1; j <= m; j++) { score[j] = j * GAP; dir[j] = 3; }
  for (let i = 1; i <= n; i++) {
    const a = A[i - 1];
    for (let j = 1; j <= m; j++) {
      const b = B[j - 1];
      const s = a.lit === b.lit ? MATCH_LIT : a.shape === b.shape ? MATCH_SHAPE : a.ins.mnemonic === b.ins.mnemonic ? MISMATCH + 1 : MISMATCH;
      let best = score[(i - 1) * W + j - 1] + s;
      let d = 1;
      const up = score[(i - 1) * W + j] + GAP;
      if (up > best) { best = up; d = 2; }
      const left = score[i * W + j - 1] + GAP;
      if (left > best) { best = left; d = 3; }
      score[i * W + j] = best;
      dir[i * W + j] = d;
    }
  }
  const pairs = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const d = dir[i * W + j];
    if (i > 0 && j > 0 && d === 1) {
      pairs.push({ a: A[i - 1], b: B[j - 1] });
      i--; j--;
    } else if (i > 0 && (d === 2 || j === 0)) {
      pairs.push({ a: A[i - 1], b: null });
      i--;
    } else {
      pairs.push({ a: null, b: B[j - 1] });
      j--;
    }
  }
  pairs.reverse();
  for (const p of pairs) {
    if (p.a && p.b) p.kind = p.a.lit === p.b.lit ? 'same' : p.a.shape === p.b.shape ? 'operand' : 'mnemonic';
    else p.kind = p.a ? 'usOnly' : 'jpOnly';
  }
  return pairs;
}

export { hex };
