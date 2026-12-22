// Assembles every extracted string on its own with gaia-core's string code and reports the parts whose texts
// together do not have the size of the part, and the texts whose bytes differ from what text-codec.mjs makes of the same text (the reason behind an "Unable to match … files" rebuild error). Read-only.
// usage: [REGION=jp] node scripts/analysis/check-string-sizes.mjs   (after an extract)
import { readFileSync, readdirSync } from 'fs';

import * as core from '@gaialabs/core';
import { encode } from './text-codec.mjs';
const { DbStringType } = core;

const R = process.env.REGION ?? 'us', OUT = R === 'jp' ? 'extracted-jp' : 'extracted'; // REGION=jp: the Japanese texts
const defs = JSON.parse(readFileSync(`${R}/stringTypes.json`, 'utf8'));
const lookup = {};
for (const [name, d] of Object.entries(defs)) {
  const commands = Object.fromEntries(Object.entries(d.commands).map(([n, c]) => [n, core.DbStringCommand ? new core.DbStringCommand({ name: n, ...c }) : { name: n, ...c }]));
  const st = new DbStringType({ name, ...d, commands }); lookup[st.delimiter] = st;
}
const sizes = {};
const walk = (o) => { for (const v of Object.values(o)) if (v?.parts) for (const [n, p] of Object.entries(v.parts)) sizes[n] = p.end - p.start; else if (v && typeof v === 'object') walk(v); };
walk(JSON.parse(readFileSync(`${R}/blocks.json`, 'utf8')));
let n = 0, bad = 0;
const sum = {}; // bytes of the texts of each part: the texts between its label and the next part's
for (const f of readdirSync(OUT, { recursive: true }).filter(f => f.endsWith('.asm'))) { let part = ''; for (const line of readFileSync(OUT + '/' + f, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^(\w+) (`.*)$/); const label = line.match(/^(\w+)\b/)?.[1]; if (label in sizes) part = label; if (!m) continue;
  const context = { root: { stringDelimiterLookup: lookup }, lineBuffer: m[2], currentBlock: { objList: [], size: 0 } };
  new core.StringProcessor(context).consumeString(m[2][0]); n++;
  const odd = context.currentBlock.objList.find(o => typeof o !== 'string' && !(o instanceof Uint8Array) && !(o && 'offset' in o)); if (odd !== undefined || context.currentBlock.objList.includes(undefined)) { bad++; console.log('not text:', JSON.stringify(odd), line.slice(0, 300)); continue; }
  const bytes = context.currentBlock.objList.flatMap(o => typeof o === 'string' ? [0, 0, 0] : 'offset' in o ? [] : [...o]);
  const text = m[2].slice(1, m[2].lastIndexOf(m[2][0])).replace('[::]', ''), raw = m[2].endsWith('!');
  if (!text.includes('@') && encode(text, raw).join() !== bytes.join()) { bad++; console.log('differs from text-codec.mjs:', line, '\n ', Buffer.from(bytes).toString('hex'), '\n ', Buffer.from(encode(text, raw)).toString('hex')); }
  sum[part] = (sum[part] ?? 0) + context.currentBlock.size;
} }
for (const [p, s] of Object.entries(sum)) if (s !== sizes[p]) { bad++; console.log(p, 'part', sizes[p], 'assembled', s); }
console.log(`strings: ${n}, wrong: ${bad}`);
