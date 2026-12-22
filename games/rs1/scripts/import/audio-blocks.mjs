// Writes the specs that cut the audio data ($04:8602-$09:A874) into files.
// code_020008 uploads the SPC700 driver from binary_020602 (IPL blocks: size word, APU address word, data; size 0 ends
// with the jump address), $04:8602-$04:C74E. The sound service reads a 3-byte linear pointer from $04:C800 + 3*n
// (45 sequences, APU address $2000) or $04:C8C0 + 3*n (28 sample sets); code_0205B5 turns the linear pointer into
// bank:address (file offset = pointer - $28000), and the reader steps over bank ends ($xx:FFFF -> $xx+1:8000).
// Each block is a size word and that many bytes; the 73 blocks are contiguous from $04:D2C0 to $09:A874.
// A part cannot cross a bank, so the 5 blocks that do stay as two Binary parts (<name> and <name>_cont); the
// others become files.
// usage: node --env-file=.env.local scripts/import/audio-blocks.mjs -> plans/mapping/specs/p7-audio-{split,names,files}.json
import { readFileSync, writeFileSync } from 'node:fs';
const rom = readFileSync(process.env.ROM_PATH);
const hx = n => n.toString(16).padStart(2, '0');
const table = (base, n) => Array.from({ length: n }, (_, i) => { const o = base + i * 3; return (rom[o] | rom[o + 1] << 8 | rom[o + 2] << 16) - 0x28000; });
const blocks = [
    ...table(0x24800, 45).map((s, i) => ({ s, name: `audio_seq_${hx(i)}`, type: 'AudioSequence' })),
    ...table(0x248C0, 28).map((s, i) => ({ s, name: `audio_samples_${hx(i)}`, type: 'AudioSamples' })),
].sort((a, b) => a.s - b.s);
for (const b of blocks) b.e = b.s + 2 + rom.readUInt16LE(b.s);
for (let i = 0; i + 1 < blocks.length; i++) if (blocks[i].e !== blocks[i + 1].s) throw new Error(`gap after ${blocks[i].name}`);
const END = blocks.at(-1).e;
// cut points: [offset, name, file type or null]
const cuts = [
    [0x2474F, 'binary_02474F', null], [0x24800, 'audio_sequence_pointers', null], [0x248C0, 'audio_sample_pointers', null],
    [0x24980, 'audio_table_c980', null],
];
const BANK_PARTS = { 0x28000: 'bank05_audio', 0x30000: 'bank06_audio', 0x38000: 'bank07_audio', 0x40000: 'bank08_audio', 0x48000: 'binary_048000' };
for (const b of blocks) {
    cuts.push([b.s, b.name, b.type]);
    for (const bank of Object.keys(BANK_PARTS).map(Number)) if (bank > b.s && bank < b.e) { b.cross = true; cuts.push([bank, `${b.name}_cont`, null]); }
}
cuts.push([END, `binary_${END.toString(16).toUpperCase().padStart(6, '0')}`, null]);
cuts.sort((a, b) => a[0] - b[0]);
const split = [], names = [{ address: 0x20602, old: 'binary_020602', new: 'spc_driver' }], files = [];
files.push({ op: 'to-file', part: 'spc_driver', type: 'SpcProgram', group: 'system', scene: 'audio', note: 'IPL upload blocks, $04:8602-$04:C74E' });
let cur = 'binary_020602';
for (const [at, name, type] of cuts) {
    if (BANK_PARTS[at]) { names.push({ address: at, old: BANK_PARTS[at], new: name }); cur = BANK_PARTS[at]; }
    else { split.push({ op: 'split-part', part: cur, at, name }); cur = name; }
    const blk = blocks.find(b => b.name === name);
    if (type && !blk.cross) files.push({ op: 'to-file', part: name, type, group: 'system', scene: 'audio' });
}
const dir = 'plans/mapping/specs/';
for (const [k, v] of [['split', split], ['names', names], ['files', files]]) writeFileSync(`${dir}p7-audio-${k}.json`, JSON.stringify(v, null, 2) + '\n');
console.log(`${blocks.length} blocks to ${END.toString(16)}, ${blocks.filter(b => b.cross).length} cross a bank; ${split.length} splits, ${names.length} names, ${files.length} files`);
