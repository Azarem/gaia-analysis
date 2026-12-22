// The menu texts and lists. $D2:0527-$D2:08AC holds the menu texts and the words of the dictionary, one after the other.
// A menu list is a step to the next line in bytes and a tilemap address in WRAM (struct menu_N for N lines), then one long pointer per
// line to a text in ROM or to one built at run time in $7E:43xx (MenuDrawItems draws it, MenuDrawCursor moves the cursor);
// after many of them follows its handlers. findMenus(rom) returns [{ start, items, end }].
// usage: node --env-file=.env.local scripts/analysis/find-menus.mjs
import { readFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { decode } from './text-codec.mjs';
export const MENU_TEXTS = [0x120527, 0x1208AD];
// Handler tables (long code pointers) after a list, by address; the count is read from the listing
export const HANDLERS = { 0x00165A: 6, 0x001986: 2, 0x001DD4: 2, 0x001EB6: 3, 0x002966: 6, 0x01DDDD: 11, 0x022339: 4, 0x023544: 3, 0x023EE1: 2, 0x02449A: 3, 0x025641: 1, 0x140A57: 2, 0x140CAC: 2 };
export function findMenus(rom) {
  const starts = new Set([0x066E83, 0x066E84]);
  for (let p = MENU_TEXTS[0]; p < MENU_TEXTS[1]; p = decode(rom, p, MENU_TEXTS[1]).end) starts.add(p);
  const long = (a) => rom[a] | (rom[a + 1] << 8) | (rom[a + 2] << 16);
  const place = (a) => rom[a] >= 0x10 && rom[a] <= 0x80 && !(rom[a] & 3) && rom[a + 3] === 0x7E && long(a + 1) >= 0x7ED000 && long(a + 1) < 0x7EF800 && !(rom[a + 1] & 1);
  const built = (v) => v >= 0x7E3600 && v < 0x7E4400, text = (v) => (v >> 16) >= 0xC0 && starts.has(v & 0x3FFFFF);
  const out = [];
  for (let p = 0; p < 0x150000; p++) {
    if (!place(p)) continue;
    let q = p + 4; while (text(long(q)) || built(long(q))) q += 3;
    if (q === p + 4) continue;
    out.push({ start: p, items: (q - p - 4) / 3, end: q }); p = q - 1;
  }
  return out;
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rom = readFileSync(process.env.ROM_PATH), hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');
  for (const m of findMenus(rom)) {
    const t = []; for (let i = 0; i < m.items; i++) { const a = m.start + 4 + 3 * i, v = rom[a] | (rom[a + 1] << 8) | (rom[a + 2] << 16); t.push(v < 0xC00000 ? '$' + hex(v) : decode(rom, v & 0x3FFFFF).text.replace('[END]', '')); }
    console.log(hex(m.start), hex(m.end), `step ${rom[m.start]}`, hex(rom[m.start + 1] | (rom[m.start + 2] << 8) | 0x7E0000), t.join(' | '));
  }
}
