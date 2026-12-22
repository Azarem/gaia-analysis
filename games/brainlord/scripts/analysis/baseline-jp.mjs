// Rebuilds the Japanese ROM from plain Binary pieces only (no code, no files, no types): the baseline SHA-1 that the
// typed database (npm run rebuild-jp) must give as well. Writes to the folder given.
// usage: node --env-file=.env.local scripts/analysis/baseline-jp.mjs <work folder>
import { createHash } from 'crypto';
import { DbRootUtils } from '@gaialabs/core';
import { jp } from '../../src/index.ts';
const work = process.argv[2]; if (!work) throw new Error('give a work folder');
const hex = (n) => n.toString(16).toUpperCase().padStart(6, '0'), blocks = { all: {} };
for (let a = 0; a < 0x180000; a += 0x8000) {
  const cuts = [a, a + 0x8000], names = { 0xF700: 'native_cop', 0xF701: 'native_irq', 0xF74A: 'native_nmi', 0xF7FA: 'emulation_reset' };
  if (a === 0x8000) { cuts.splice(1, 1, 0xF700, 0xF701, 0xF74A, 0xF7FA, 0xFFB0); }
  const parts = {}; for (let i = 0; i + 1 < cuts.length; i++) parts[`${names[cuts[i]] ?? 'binary'}_${hex(cuts[i])}`] = { start: cuts[i], end: cuts[i + 1], type: 'Binary' };
  blocks.all[`page_${hex(a)}`] = { parts };
}
const db = { ...jp, blocks, files: {}, names: {}, labels: {}, rewrites: {}, overrides: {} };
await DbRootUtils.extractAllContent(DbRootUtils.fromGameModule(db), process.env.ROM_PATH_JP, `${work}/extracted`);
const out = await DbRootUtils.rebuildAllContent(DbRootUtils.fromGameModule(db), [`${work}/extracted`], `${work}/baseline-jp.smc`);
console.log('baseline SHA-1:', createHash('sha1').update(out.romData).digest('hex'));
