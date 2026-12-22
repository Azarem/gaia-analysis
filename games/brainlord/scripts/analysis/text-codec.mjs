// Text bytes <-> text with the rules of us/stringTypes.json, as gaia-core applies them on extract and rebuild
// (dictionary entries from left to right, the longest that fits at each place; first map slot with the character, commands by name). Used to find strings that do not
// encode back to their own bytes and therefore need the raw type `Text!`.
import { readFileSync } from 'fs';

export const type = JSON.parse(readFileSync(`${process.env.REGION ?? 'us'}/stringTypes.json`, 'utf8')).Text; // REGION=jp for the Japanese ROM
const map = type.layers[0].map;
const byId = Object.fromEntries(Object.entries(type.commands).map(([name, c]) => [c.id, { name, ...c }]));
const dicts = Object.values(type.dictionaries).flatMap(d => d.entries.map((text, i) => ({ text, id: ((d.command ?? 0) << 8) | ((d.base ?? 0) + i) }))); // a command byte before the index: $F5 nn
const byLength = [...dicts].sort((a, b) => b.text.length - a.text.length);
export const subs = new Map(Object.entries(type.commands).flatMap(([name, c]) => Object.entries(c.subNames ?? {}).map(([v, n]) => [n, [name, (+v).toString(16)]]))); // [PlayerWalkUp] = [FN:5A]
const size = { Byte: 1, Word: 2, Address: 3 };
const hx = (n) => n.toString(16).toUpperCase();

/** One string from `at` up to its halting command or `limit`; returns { text, end, halted } */
export function decode(rom, at, limit = rom.length) {
  let text = '', p = at;
  while (p < limit) {
    const c = rom[p++], cmd = byId[c], two = dicts.find(d => d.id === ((c << 8) | rom[p]) && d.id > 0xFF);
    if (two) { text += two.text; p++; continue; }
    if (cmd) {
      const word = cmd.subNames?.[rom[p]];
      const types = [...cmd.types, ...(cmd.subTypes?.[rom[p]] ?? [])]; // a sub-command byte may bring operands of its own
      const args = types.map(t => { let v = 0; for (let i = 0; i < size[t]; i++) v |= rom[p++] << (8 * i); return hx(v); });
      if (word) args.shift();
      text += `[${[word ?? cmd.name, args.join(',')].filter(Boolean).join(':')}]`;
      if (cmd.halt) return { text, end: p, halted: true };
    } else text += dicts.find(d => d.id === c)?.text ?? map[c] ?? `[${hx(c)}]`;
  }
  return { text, end: p, halted: false };
}

export function encode(text, raw = false) {
  if (!raw) {
    let t = '';
    for (let x = 0; x < text.length;) {
      const d = byLength.find(d => text.startsWith(d.text, x));
      const next = d ? x + d.text.length : text[x] === '[' ? text.indexOf(']', x) + 1 : x + 1;
      t += d ? `[${hx(d.id)}]` : text.slice(x, next);
      x = next;
    }
    text = t;
  }
  const out = [];
  for (let x = 0; x < text.length; x++) {
    if (text[x] !== '[') { const i = map.indexOf(text[x]); if (i >= 0) out.push(i); continue; }
    const end = text.indexOf(']', x), parts = text.slice(x + 1, end).split(/[:, ]/).filter(Boolean);
    x = end;
    if (subs.has(parts[0])) parts.splice(0, 1, ...subs.get(parts[0]));
    const cmd = type.commands[parts[0]];
    if (!cmd) { const v = parseInt(parts[0], 16); if (v > 0xFF) out.push(v >> 8); out.push(v & 0xFF); continue; }
    out.push(cmd.id);
    [...cmd.types, ...(cmd.subTypes?.[parseInt(parts[1], 16)] ?? [])].forEach((t, i) => { const v = parseInt(parts[i + 1], 16); for (let b = 0; b < size[t]; b++) out.push((v >> (8 * b)) & 0xFF); });
  }
  return out;
}

/** 'Text' when the text encodes back to its bytes, 'Text!' when only the raw form does (a text the game does not compress) */
export function typeFor(rom, at, end) {
  const { text } = decode(rom, at, end), want = [...rom.subarray(at, end)].join();
  if (encode(text).join() === want) return 'Text';
  if (encode(text, true).join() === want) return 'Text!';
  throw new Error(`no string type keeps the bytes of ${at.toString(16)}: ${text}`);
}
