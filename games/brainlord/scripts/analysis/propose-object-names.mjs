// Writes the names spec for the object spawn handlers ($C1:6E01) and the enemy routines around them
// (plans/mapping/specs/p6-object-names.json, applied with `npm run names`). The names come from the screenshots and the
// gold values documented in docs/code/object-types.md; types that are not certain are left out.
// usage: node --env-file=.env.local scripts/analysis/propose-object-names.mjs
import { readFileSync, writeFileSync } from 'fs';

const rom = readFileSync(process.env.ROM_PATH);
const long = (a) => rom[a] | (rom[a + 1] << 8) | (rom[a + 2] << 16);
const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');

const types = {
  0x02: 'Mouse', 0x03: 'Eye', 0x04: 'SandWorm', 0x05: 'Skull', 0x06: 'BlueBat', 0x07: 'FireBall', 0x08: 'Scorpion',
  0x09: 'MagnetSphere', 0x0B: 'Mouse2', 0x0C: 'GiantBeetle', 0x0D: 'Tornado', 0x0E: 'LaserTurretA', 0x15: 'GiantSkeleton',
  0x16: 'DragQueen', 0x17: 'PigDrummer', 0x18: 'Woodnor', 0x19: 'ArmoredGiant', 0x1B: 'Harpy', 0x1C: 'LaserTurretB',
  0x1D: 'Tetsujin', 0x1E: 'MimicChest', 0x20: 'Hunchback', 0x21: 'GhostWarrior', 0x22: 'PigDrummer2', 0x23: 'Skeleton',
  0x24: 'MaceSwinger', 0x25: 'RoundSpinner', 0x26: 'StoneStatue', 0x27: 'StoneHead', 0x28: 'BombSkull', 0x29: 'Woodnor2',
  0x2A: 'Hunchback2', 0x2B: 'MaceSwinger2', 0x2D: 'Scorpion2', 0x2E: 'PigDrummer3', 0x2F: 'Woodnor3', 0x30: 'ArmoredGiant2',
  0x31: 'Skeleton2', 0x32: 'MaceSwinger3', 0x33: 'BossTowerOfLight', 0x34: 'BossAbellRuins', 0x35: 'BossIceCastle',
  0x37: 'BossPlatinumShrine', 0x3C: 'ArenaPigDrummerA', 0x3D: 'ArenaPigDrummerB', 0x3E: 'ArenaKnifeFighterA',
  0x3F: 'ArenaKnifeFighterB', 0x40: 'ArenaHunchbackA', 0x41: 'ArenaHunchbackB', 0x42: 'ArenaGhostWarriorA',
  0x43: 'ArenaGhostWarriorB', 0x44: 'ArenaMaceSwingerA', 0x45: 'ArenaMaceSwingerB', 0x46: 'ArenaArmoredGiantA',
  0x47: 'ArenaArmoredGiantB',
};
const spec = [];
const add = (address, name, note) => spec.push({ address, old: `code_${hex(address, 6)}`, new: name, note });
for (const [k, name] of Object.entries(types)) {
  add(long(0x016E01 + 3 * Number(k)) & 0x3FFFFF, `Spawn${name}`, `object type $${hex(Number(k), 2)}, evidence in docs/code/object-types.md`);
}
add(0x031D00, 'ObjectSetFromSpawn', 'object Y from the spawn record being read: tile X/Y ($7E/$7F) -> +$21/+$24, argument and flags -> +$5C, WRAM record pointer -> +$16');
add(0x031B5D, 'EnemyLoadStats', 'enemy id A: record from $C6:0084; HP -> +$42/+$44, attack -> +$48, record pointer -> +$18');
add(0x0336A4, 'EnemyInit', 'enemy id A -> +$34; loads its graphics ($C3:375E), stats and palette ($C3:3836)');
add(0x02F226, 'EnemyDie', 'death animation, then the drop or the gold');
add(0x020C79, 'GoldAdd', 'adds $72 to the 24-bit gold at $0374, capped at 9,999,999');
add(0x020A76, 'IsArenaEntry', 'carry set when the map entry is $C6:46DD or $C6:46F4 (the arena)');

const seen = new Set();
for (const e of spec) { if (seen.has(e.address)) throw new Error(`two names for ${e.old}`); seen.add(e.address); }
writeFileSync('plans/mapping/specs/p6-object-names.json', '[\n' + spec.map(e => '  ' + JSON.stringify(e)).join(',\n') + '\n]\n');
console.log(`${spec.length} names`);
// Extent of the enemy stat pointer table: consecutive pointers to consecutive 10-byte records
let n = 1; while (long(0x060084 + 3 * n) === 0xC17286 + 10 * (n - 1)) n++;
console.log(`stat table: ${n} pointers, ${n - 1} records, last id $${hex(n - 1, 2)}`);
