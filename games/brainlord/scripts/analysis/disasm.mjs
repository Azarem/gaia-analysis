// Straight 65816 listing of a ROM range, for reading code that is still Binary. REP/SEP set the immediate sizes; after a
// return or jump the state goes back to the start state (--m1 / --x1, else 16 bit). Read-only.
// usage: node --env-file=.env.local scripts/analysis/disasm.mjs <start hex> <end hex> [--m1] [--x1]
import { readFileSync } from 'fs';

const rom = readFileSync(process.env.ROM_PATH);
const [start, end] = process.argv.slice(2, 4).map(v => parseInt(v, 16));
const m0 = process.argv.includes('--m1'), x0 = process.argv.includes('--x1');
// mnemonic + addressing mode for each opcode
const T = `BRK i8|ORA dxi|COP i8|ORA sr|TSB d|ORA d|ASL d|ORA dil|PHP|ORA m|ASL|PHD|TSB a|ORA a|ASL a|ORA al
BPL r|ORA diy|ORA di|ORA sriy|TRB d|ORA dx|ASL dx|ORA dily|CLC|ORA ay|INC|TCS|TRB a|ORA ax|ASL ax|ORA alx
JSR a|AND dxi|JSL al|AND sr|BIT d|AND d|ROL d|AND dil|PLP|AND m|ROL|PLD|BIT a|AND a|ROL a|AND al
BMI r|AND diy|AND di|AND sriy|BIT dx|AND dx|ROL dx|AND dily|SEC|AND ay|DEC|TSC|BIT ax|AND ax|ROL ax|AND alx
RTI|EOR dxi|WDM i8|EOR sr|MVP mv|EOR d|LSR d|EOR dil|PHA|EOR m|LSR|PHK|JMP a|EOR a|LSR a|EOR al
BVC r|EOR diy|EOR di|EOR sriy|MVN mv|EOR dx|LSR dx|EOR dily|CLI|EOR ay|PHY|TCD|JML al|EOR ax|LSR ax|EOR alx
RTS|ADC dxi|PER rl|ADC sr|STZ d|ADC d|ROR d|ADC dil|PLA|ADC m|ROR|RTL|JMP ai|ADC a|ROR a|ADC al
BVS r|ADC diy|ADC di|ADC sriy|STZ dx|ADC dx|ROR dx|ADC dily|SEI|ADC ay|PLY|TDC|JMP axi|ADC ax|ROR ax|ADC alx
BRA r|STA dxi|BRL rl|STA sr|STY d|STA d|STX d|STA dil|DEY|BIT m|TXA|PHB|STY a|STA a|STX a|STA al
BCC r|STA diy|STA di|STA sriy|STY dx|STA dx|STX dy|STA dily|TYA|STA ay|TXS|TXY|STZ a|STA ax|STZ ax|STA alx
LDY x|LDA dxi|LDX x|LDA sr|LDY d|LDA d|LDX d|LDA dil|TAY|LDA m|TAX|PLB|LDY a|LDA a|LDX a|LDA al
BCS r|LDA diy|LDA di|LDA sriy|LDY dx|LDA dx|LDX dy|LDA dily|CLV|LDA ay|TSX|TYX|LDY ax|LDA ax|LDX ay|LDA alx
CPY x|CMP dxi|REP i8|CMP sr|CPY d|CMP d|DEC d|CMP dil|INY|CMP m|DEX|WAI|CPY a|CMP a|DEC a|CMP al
BNE r|CMP diy|CMP di|CMP sriy|PEI d|CMP dx|DEC dx|CMP dily|CLD|CMP ay|PHX|STP|JML ai|CMP ax|DEC ax|CMP alx
CPX x|SBC dxi|SEP i8|SBC sr|CPX d|SBC d|INC d|SBC dil|INX|SBC m|NOP|XBA|CPX a|SBC a|INC a|SBC al
BEQ r|SBC diy|SBC di|SBC sriy|PEA a|SBC dx|INC dx|SBC dily|SED|SBC ay|PLX|XCE|JSR axi|SBC ax|INC ax|SBC alx`.split(/[|\n]/).map(s => s.split(' '));
const F = { i8: [1, '#%'], d: [1, '%'], dx: [1, '%, X'], dy: [1, '%, Y'], di: [1, '(%)'], dil: [1, '[%]'], dxi: [1, '(%, X)'], diy: [1, '(%), Y'], dily: [1, '[%], Y'], sr: [1, '%, S'], sriy: [1, '(%, S), Y'], a: [2, '%'], ax: [2, '%, X'], ay: [2, '%, Y'], ai: [2, '(%)'], axi: [2, '(%, X)'], al: [3, '%'], alx: [3, '%, X'], mv: [2, '%'] };
const hx = (n, w) => '$' + n.toString(16).toUpperCase().padStart(w, '0');
let m = m0, x = x0;
for (let a = start; a < end;) {
  const [op, mode] = T[rom[a]]; let n = 0, text = '';
  if (mode === 'm') { n = m ? 1 : 2; text = '#%'; } else if (mode === 'x') { n = x ? 1 : 2; text = '#%'; } else if (mode === 'r') n = 1; else if (mode === 'rl') n = 2; else if (mode) [n, text] = F[mode];
  let v = 0; for (let i = 0; i < n; i++) v |= rom[a + 1 + i] << (8 * i);
  if (mode === 'r') text = hx((a + 2 + (v << 24 >> 24)) & 0xFFFF, 4); else if (mode === 'rl') text = hx((a + 3 + v) & 0xFFFF, 4); else text = text.replace('%', hx(v, n * 2));
  if (op === 'REP') { if (v & 0x20) m = false; if (v & 0x10) x = false; } else if (op === 'SEP') { if (v & 0x20) m = true; if (v & 0x10) x = true; }
  else console.log(`${a.toString(16).toUpperCase().padStart(6, '0')} ${op} ${text}`);
  a += 1 + n;
  if (['RTL', 'RTS', 'RTI', 'JMP', 'JML'].includes(op)) { console.log(''); m = m0; x = x0; }
}
