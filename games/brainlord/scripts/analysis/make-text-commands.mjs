// Writes the names of the text routines into us/stringTypes.json and jp/stringTypes.json (`subNames` of the command FN), so that a text
// shows `[PlayerWalkUp]` instead of `[FN:5A]`. The names are those of the routines: `TextFn5APlayerWalkUp` -> `PlayerWalkUp`.
// Run after a routine `TextFn…` got a new name with `npm run names`, then extract again.
// usage: node scripts/analysis/make-text-commands.mjs
import { readFileSync, readdirSync, writeFileSync } from 'fs';
const names = [];
for (const f of readdirSync('us/names')) for (const n of Object.values(JSON.parse(readFileSync('us/names/' + f, 'utf8')))) {
  const m = /^TextFn([0-9A-F]{2})(\w+)$/.exec(n); if (m) names.push([parseInt(m[1], 16), m[2]]);
}
names.sort((a, b) => a[0] - b[0]);
const rows = [];
for (let i = 0; i < names.length; i += 6) rows.push('        ' + names.slice(i, i + 6).map(([id, n]) => `"${id}": "${n}"`).join(', '));
const block = `"subNames": {\n${rows.join(',\n')}\n      }`;
for (const r of ['us', 'jp']) {
  const f = `${r}/stringTypes.json`;
  let t = readFileSync(f, 'utf8').replaceAll('\r\n', '\n');
  const old = t.indexOf('"subNames": {');
  if (old >= 0) t = t.slice(0, old) + block + t.slice(t.indexOf('}', old) + 1);
  else { // behind the closing bracket of the subTypes of FN
    const end = t.indexOf('\n      }', t.indexOf('"FN":')) + '\n      }'.length;
    t = t.slice(0, end) + ', ' + block + t.slice(end);
  }
  JSON.parse(t); writeFileSync(f, t);
}
console.log(names.length, 'names');
