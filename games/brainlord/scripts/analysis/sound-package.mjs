// The sound package at $C4:89A4, read the way the upload code does ($C4:8000-$89A3, SoundPackageFind and on).
// All numbers in it are big-endian. An offset runs through the upper halves of banks $C4, $C5, $C6, $C7 (32 KB each).
// Header: six 32-bit offsets from the start of the package:
//   0 sets         word count, then per set its size (little-endian word) and three lists (byte count, bytes): instruments, effects, songs (code_048308)
//   1 instruments  word count, then per instrument offset and size (words, from the section); 16 bytes per zone, byte 12 = sample
//   2 samples      8 bytes per sample: offset (32 bits, from the section), size, loop point (code_048619)
//   3 driver       SPC700 program in the format of the IPL boot ROM: size, address, data ... 0, start (code_048416)
//   4 effects      word count, then per entry offset (32 bits), a word that is 0, size (code_048706)
//   5 songs        the same (code_048809)
// usage: node --env-file=.env.local scripts/analysis/sound-package.mjs [--list]
import { readFileSync } from 'fs';
import { pathToFileURL } from 'url';

export const BASE = 0x0489A4;
/** package offset -> file offset */
export const toFile = (o) => { const l = 0x9A4 + o; return ((4 + (l >> 15)) << 16) | 0x8000 | (l & 0x7FFF); };

export function readPackage(rom) {
  const u8 = (o) => rom[toFile(o)], be = (o) => (u8(o) << 8) | u8(o + 1), be4 = (o) => be(o) * 0x10000 + be(o + 2);
  const le = (o) => u8(o) | (u8(o + 1) << 8);
  const [sets, instruments, samples, driver, effects, songs] = [0, 4, 8, 12, 16, 20].map(be4);
  const out = { sections: { sets, instruments, samples, driver, effects, songs }, ranges: [] };
  const add = (kind, id, start, size, extra = {}) => out.ranges.push({ kind, id, start, end: start + size, ...extra });
  add('header', 0, 0, 24);

  let p = sets + 2; out.sets = [];
  for (let i = 0; i < be(sets); i++) {
    const lists = [], next = p + 2 + le(p); p += 2;
    for (let k = 0; k < 3; k++) { const n = u8(p++); lists.push(Array.from({ length: n }, () => u8(p++))); }
    if (p !== next) throw new Error(`set ${i} ends at ${p}, not ${next}`);
    out.sets.push(lists);
  }
  add('sets', 0, sets, p - sets);

  const nInst = be(instruments); let highest = -1;
  add('instrument table', 0, instruments, 2 + 4 * nInst);
  for (let i = 0; i < nInst; i++) {
    const off = be(instruments + 2 + 4 * i), size = be(instruments + 4 + 4 * i), used = [];
    for (let z = 0; z < size >> 4; z++) used.push(u8(instruments + off + 16 * z + 12));
    highest = Math.max(highest, ...used);
    add('instrument', i, instruments + off, size, { used });
  }

  add('sample table', 0, samples, 8 * (highest + 1));
  for (let i = 0; i <= highest; i++) {
    const e = samples + 8 * i;
    add('sample', i, samples + be4(e), be(e + 4), { loop: be(e + 6) });
  }

  p = driver; out.driver = [];
  for (;;) { const size = le(p), at = le(p + 2); p += 4; out.driver.push({ size, at }); if (!size) break; p += size; }
  add('driver', 0, driver, p - driver);

  for (const [kind, s] of [['effect', effects], ['song', songs]]) {
    const n = be(s); add(`${kind} table`, 0, s, 2 + 8 * n);
    for (let i = 0; i < n; i++) { const e = s + 2 + 8 * i; add(kind, i, s + be4(e), be(e + 6), { last: be(e + 4) }); }
  }
  out.ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rom = readFileSync(process.env.ROM_PATH), pack = readPackage(rom);
  const hex = (n, w = 5) => n.toString(16).toUpperCase().padStart(w, '0'), snes = (o) => `$${hex(toFile(o) + 0xC00000, 6)}`;
  console.log(Object.entries(pack.sections).map(([n, o]) => `${n} ${hex(o)} ${snes(o)}`).join('\n'));
  console.log('driver blocks:', pack.driver.map((b) => `${b.size} bytes at $${hex(b.at, 4)}`).join(', '));
  pack.sets.forEach((s, i) => console.log(`set ${i}: instruments ${s[0].join(' ')} | effects ${s[1].join(' ')} | songs ${s[2].join(' ')}`));
  const count = {}, bytes = {}; let at = 0;
  for (const r of pack.ranges) {
    count[r.kind] = (count[r.kind] ?? 0) + 1; bytes[r.kind] = (bytes[r.kind] ?? 0) + r.end - r.start;
    if (r.start !== at) console.log(r.start > at ? 'gap' : 'overlap', hex(at), hex(r.start), `before ${r.kind} ${r.id}`, r.start > at ? Array.from({ length: Math.min(8, r.start - at) }, (_, i) => hex(rom[toFile(at + i)], 2)).join(' ') : '');
    if (process.argv.includes('--list')) console.log(r.kind, r.id, snes(r.start), r.end - r.start, r.loop ?? r.last ?? '', (r.used ?? []).join(' '));
    at = Math.max(at, r.end);
  }
  console.log(count, bytes); console.log('end', hex(at), snes(at));
}
