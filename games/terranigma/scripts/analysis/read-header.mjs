// Prints the config.json header fields and the vectors of a ROM (gaia-core docs/rom-mapping/01-project-setup.md §5).
// node --env-file=.env.local scripts/analysis/read-header.mjs [rom]
import { readFileSync } from 'node:fs';
const rom = readFileSync(process.argv[2] ?? process.env.ROM_PATH);
if (rom.length % 0x8000 === 0x200) throw new Error('512-byte copier header: remove it first');
const u8 = (a) => rom[a], u16 = (a) => rom[a] | (rom[a + 1] << 8);
const base = [0x7F00, 0xFF00].find((b) => (u16(b + 0xDC) ^ u16(b + 0xDE)) === 0xFFFF && (u8(b + 0xD5) & 1) === (b >> 15));
if (base === undefined) throw new Error('no LoROM or HiROM header found');
const at = (n) => base + n, text = (a, n) => rom.toString('latin1', at(a), at(a) + n);
const vector = (a) => '$' + u16(at(a)).toString(16).toUpperCase().padStart(4, '0');
console.log(JSON.stringify({
  memoryMode: base === 0x7F00 ? 'Lo' : 'Hi',
  cpuMode: u8(at(0xD5)) & 0x10 ? 'Fast' : 'Slow',
  chipset: u8(at(0xD6)), ramSize: u8(at(0xD8)), countryCode: u8(at(0xD9)),
  developerId: u8(at(0xDA)), gameVersion: u8(at(0xDB)), gameTitle: text(0xC0, 21).trimEnd(),
  ...(u8(at(0xDA)) === 0x33 ? { makerCode: text(0xB0, 2), gameCode: text(0xB2, 4).trimEnd() } : {}),
}, null, 2));
const names = { FFE0: 'vectorFFE0', FFE2: 'vectorFFE2', FFE4: 'nativeCop', FFE6: 'nativeBrk', FFE8: 'nativeAbort', FFEA: 'nativeNmi',
  FFEC: 'vectorFFEC', FFEE: 'nativeIrq', FFF0: 'vectorFFF0', FFF2: 'vectorFFF2', FFF4: 'emulationCop', FFF6: 'vectorFFF6',
  FFF8: 'emulationAbort', FFFA: 'emulationNmi', FFFC: 'emulationReset', FFFE: 'emulationBrk' };
for (const [a, n] of Object.entries(names)) console.log(n.padEnd(15), vector(parseInt(a, 16) & 0xFF), u16(at(parseInt(a, 16) & 0xFF)));
