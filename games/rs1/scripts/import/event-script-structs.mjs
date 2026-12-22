// Phase 6: the bank-$1D event-script bytecode as gaia-core structs (no new gaia-core feature): a script is a struct
// array whose elements are picked by their first byte (`parent` + `discriminator` 0), and a store block is a nested
// struct array of expression sub-commands ended by the byte 0x1F (the store). Writes the `ev_*` / `ex_*` structs into
// jp/structs.json (other structs are kept) and a blocks spec plans/mapping/specs/p6-event-script-types.json.
//
// Encoding (rs1-baserom src/lib/scripts.mjs, from the bank-0 handlers): a command byte is LLLOOOOO, opcode = low five
// bits, field = top three bits. Opcodes:
//   $00 store-address: address byte (+ high byte when field 5-7), then a store block
//   $01 store-constant: one operand (two when field 7), then a store block
//   $02 goto, $05 script-jsr: a 16-bit pointer in bank $1D (label references)
//   $03 call: a 24-bit code address; $04 operand bank; $06 return; $07/$08 inc/dec (field = repeat count - 1);
//   $09 jump-table index; $0A block copy: a 16-bit address (field 0-2) or a page-$13 byte, then a store block;
//   $0B/$0C mirror. A byte whose opcode is $1F ends a segment: 0x1F and 0xFF occur.
// Store-block sub-command header: field = operand form (0-2 word at $13:xx, 3-4 pointer at $13:xx, 5 random, 6 byte
// literal, 7 word literal), low five = handler. Width 3 for handler $13 and for field 7 (except $12/$14), else 2.
//
// The array delimiter is 0xFF (190 of the 309 terminators); 0x1F is the `ev_end` element. Bytes whose opcode is
// above $0C fall back to the parent struct (one Byte), so data in the pool round-trips.
//
// usage: node scripts/import/event-script-structs.mjs; npm run blocks -- plans/mapping/specs/p6-event-script-types.json
import { readFileSync, writeFileSync } from 'node:fs';

const OPS = ['set', 'setc', 'goto', 'call', 'bank', 'jsr', 'return', 'inc', 'dec', 'jtable', 'copy', 'mirror_up', 'mirror_down'];
const SUB = ['push', 'mul', 'div', 'add', 'sub', 'and', 'or', 'andnot', 'xor', 'not', 'shr', 'shl',
    'var0c', 'var0d', 'var0e', 'var0f', 'var10', 'subz', 'randvar', 'varabs', 'var7f',
    'push15', 'push16', 'push17', 'push18', 'push19', 'push1a', 'push1b', 'push1c', 'push1d', 'push1e'];
const FORM = ['v0', 'v1', 'v2', 'p3', 'p4', 'rnd', 'imm', 'imm16'];

const structs = {};
structs['event_script'] = { delimiter: 0xFF, discriminator: 0, types: ['Byte'] };
for (let b = 0; b < 0xFF; b++) {
    const op = b & 0x1F, f = b >> 5;
    if (op === 0x1F) { structs[`ev_end${f ? `_${f}` : ''}`] = { parent: 'event_script', discriminator: b, types: [] }; continue; }
    if (op > 0x0C) continue;
    const name = `ev_${OPS[op]}${f ? `_${f}` : ''}`;
    let types;
    switch (op) {
        case 0x00: types = [f >= 5 ? 'Word' : 'Byte', 'event_expr']; break;
        case 0x01: types = [f === 7 ? 'Word' : 'Byte', 'event_expr']; break;
        case 0x0A: types = [f < 3 ? 'Word' : 'Byte', 'event_expr']; break;
        case 0x02: case 0x05: types = ['&event_script']; break;
        case 0x03: types = ['Word', 'Byte']; break;
        case 0x06: types = []; break;
        default: types = ['Byte'];
    }
    structs[name] = { parent: 'event_script', discriminator: b, types };
}
structs['event_expr'] = { delimiter: 0x1F, discriminator: 0, types: ['Byte', 'Byte'] };
for (let b = 0; b < 0x100; b++) {
    if (b === 0x1F) continue;
    const ix = b & 0x1F, f = b >> 5;
    const wide = ix === 0x13 || (f === 7 && ix !== 0x12 && ix !== 0x14);
    structs[`ex_${SUB[ix]}_${FORM[f]}`] = { parent: 'event_expr', discriminator: b, types: [wide ? 'Word' : 'Byte'] };
}

const path = 'jp/structs.json';
const all = JSON.parse(readFileSync(path, 'utf8'));
for (const k of Object.keys(all)) if (k === 'event_script' || k === 'event_expr' || /^e[vx]_/.test(k)) delete all[k];
Object.assign(all, structs);
writeFileSync(path, JSON.stringify(all, null, 2).replace(/\[\n\s+("[^\]]*?)\n\s+\]/g, (m, inner) => '[ ' + inner.split(/,\n\s+/).join(', ') + ' ]') + '\n');

const blocks = JSON.parse(readFileSync('jp/blocks.json', 'utf8'));
const spec = [];
for (const g of Object.values(blocks)) for (const b of Object.values(g)) for (const [n, p] of Object.entries(b.parts)) {
    if (p.start >= 0x0E8050 && p.end <= 0x0ED900 && (n === 'event_script_pool' || n.startsWith('event_script_'))) spec.push({ op: 'type', part: n, type: 'event_script', labels: 'new' });
}
spec.push({ op: 'type', part: 'event_script_table', type: '&event_script', labels: 'new' });
spec.push({ op: 'type', part: 'event_script_secondary_table', type: '&event_script', labels: 'new' });
writeFileSync('plans/mapping/specs/p6-event-script-types.json', JSON.stringify(spec, null, 2) + '\n');
console.log(`${Object.keys(structs).length} structs, ${spec.length} type operations`);
