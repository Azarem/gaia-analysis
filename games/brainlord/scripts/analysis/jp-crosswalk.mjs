// Aligns the US ROM with the Japanese ROM and writes the address crosswalk: runs [us, jp, length] in which every US byte has a
// Japanese byte at the same distance (the bytes themselves may differ, e.g. addresses in operands), and what is only in one of them.
// Reads both original ROMs only (ROM_PATH, ROM_PATH_JP); it never looks at a rebuilt ROM.
// usage: node --env-file=.env.local scripts/analysis/jp-crosswalk.mjs [out.json]   (default plans/mapping/specs/p13-crosswalk.json)
import { readFileSync, writeFileSync } from 'fs';
const read = (p) => { const b = readFileSync(p); return b.subarray(b.length % 1024); };
const U = read(process.env.ROM_PATH), J = read(process.env.ROM_PATH_JP);
const hex = (n) => n.toString(16).toUpperCase().padStart(6, '0');

// chain of anchors: k-byte strings that occur once in each range, in rising order in both
function anchors(us, ue, js, je, k) {
  const index = (B, s, e) => { const m = new Map(); for (let i = s; i + k <= e; i++) { const key = B.latin1Slice(i, i + k); m.set(key, m.has(key) ? -1 : i); } return m; };
  const a = index(U, us, ue), b = index(J, js, je), pairs = [];
  for (const [key, i] of a) if (i >= 0) { const j = b.get(key); if (j >= 0) pairs.push([i, j]); }
  pairs.sort((x, y) => x[0] - y[0]);
  const tails = [], prev = new Array(pairs.length), at = [];
  pairs.forEach(([, j], n) => { let lo = 0, hi = tails.length; while (lo < hi) { const m = (lo + hi) >> 1; if (pairs[tails[m]][1] < j) lo = m + 1; else hi = m; } prev[n] = lo ? tails[lo - 1] : -1; tails[lo] = n; });
  for (let n = tails.at(-1) ?? -1; n >= 0; n = prev[n]) at.unshift(pairs[n]);
  return at;
}
const runs = [];
const push = (u, j, n) => { if (n <= 0) return; const l = runs.at(-1); if (l && l[0] + l[2] === u && l[1] + l[2] === j) l[2] += n; else runs.push([u, j, n]); };
// the same all the way: no window of 48 bytes with less than a quarter of equal bytes
function even(u, j, n) {
  if (n <= 8) return true;
  for (let s = 0; s < n; s += 24) { const e = Math.min(n, s + 48), b = Math.max(0, e - 48); let eq = 0; for (let i = b; i < e; i++) if (U[u + i] === J[j + i]) eq++; if (eq < (e - b) / 4) return false; }
  return true;
}
const LEVELS = [24, 12, 8, 6, 5];
function align(us, ue, js, je, level) {
  if (us >= ue || js >= je) return;
  if (ue - us === je - js && even(us, js, ue - us)) return push(us, js, ue - us);
  // equal bytes at both ends
  let n = 0; while (us + n < ue && js + n < je && U[us + n] === J[js + n]) n++;
  if (n) { push(us, js, n); us += n; js += n; if (us >= ue || js >= je) return; }
  let t = 0; while (us < ue - t && js < je - t && U[ue - t - 1] === J[je - t - 1]) t++;
  if (level < LEVELS.length) {
    const k = LEVELS[level]; let u = us, j = js;
    for (const [a, b] of anchors(us, ue - t, js, je - t, k)) {
      if (a < u || b < j) { if (b - a === j - u && a + k > u) { push(u, j, a + k - u); j += a + k - u; u = a + k; } continue; }
      align(u, a, j, b, level + 1); push(a, b, k); u = a + k; j = b + k;
    }
    align(u, ue - t, j, je - t, level + 1);
  }
  push(ue - t, je - t, t);
}
for (let p = 0; p < U.length; p += 0x10000) align(p, p + 0x10000, p, p + 0x10000, 0);
// the same distance before and after a stretch: the stretch belongs together, also when most of its bytes are other addresses
for (let i = 0; i < runs.length - 1; i++) {
  const [u, j, n] = runs[i]; let inside = 0;
  for (let k = i + 1; k < runs.length && runs[k][0] - u - n <= 1600; k++) {
    const size = runs[k][0] - u - n; if (runs[k][0] - runs[k][1] === u - j && runs[k][0] >> 16 === u >> 16 && inside * 4 <= Math.max(size, 64) && n + runs[k][2] >= size / 2 && u >> 16 !== 0x17) { runs.splice(i, k - i + 1, [u, j, n + size + runs[k][2]]); i--; break; }
    inside += runs[k][2];
  }
}
// what moved to another place: ranges without a counterpart on both sides, matched by the distance most of their 10-byte strings agree on
const free = (side) => { const m = new Uint8Array(U.length); for (const r of runs) m.fill(1, r[side], r[side] + r[2]); return m; };
for (let round = 0; round < 12; round++) {
  const fu = free(0), fj = free(1), k = 10, index = new Map(), votes = new Map();
  const open = (m, i) => { for (let x = 0; x < k; x++) if (m[i + x]) return false; return true; };
  for (let i = 0; i + k <= J.length; i++) if (open(fj, i)) { const key = J.latin1Slice(i, i + k); index.set(key, index.has(key) ? -1 : i); }
  for (let i = 0; i + k <= U.length; i++) if (open(fu, i)) { const j = index.get(U.latin1Slice(i, i + k)); if (j >= 0) { const v = votes.get(i - j) ?? { n: 0, first: i, last: i }; v.n++; v.last = i + k; votes.set(i - j, v); } }
  const best = [...votes].sort((a, b) => b[1].n - a[1].n)[0]; if (!best || best[1].n < 24) break;
  const [shift, v] = best; let u = v.first, n = v.last - v.first;
  while (u > 0 && !fu[u - 1] && !fj[u - 1 - shift] && even(u - 48, u - 48 - shift, 48)) { u--; n++; }
  const at = []; for (let i = 0; i < n; i++) if (!fu[u + i] && !fj[u + i - shift]) at.push(i);
  let from = at[0], prev = at[0]; const add = []; for (const i of [...at.slice(1), Infinity]) { if (i !== prev + 1) { add.push([u + from, u + from - shift, prev + 1 - from]); from = i; } prev = i; }
  runs.push(...add); console.log(`moved: ${add.length} runs from ${hex(add[0][0])} to ${hex(add[0][1])}, ${add.reduce((s, r) => s + r[2], 0)} bytes`);
}
// tables of addresses whose values all changed, matched by hand: same count, same neighbours
runs.push([0x01F021, 0x01F6CE, 2271], [0x05000A, 0x05000A, 635]);
runs.sort((a, b) => a[0] - b[0]);
writeFileSync(process.argv[2] ?? 'plans/mapping/specs/p13-crosswalk.json', '[\n' + runs.map((r) => ' ' + JSON.stringify(r)).join(',\n') + '\n]\n');
let mapped = 0, same = 0; for (const [u, j, n] of runs) { mapped += n; for (let i = 0; i < n; i++) if (U[u + i] === J[j + i]) same++; }
console.log(`${runs.length} runs, ${mapped} of ${U.length} bytes have a counterpart, ${same} of them equal`);
for (const [name, side] of [['US', 0], ['JP', 1]]) {
  const m = free(side), holes = []; for (let i = 0; i < m.length; i++) if (!m[i]) { const s = i; while (i < m.length && !m[i]) i++; holes.push([s, i - s]); }
  console.log(`only in ${name}: ${holes.reduce((s, h) => s + h[1], 0)} bytes in ${holes.length} places; largest: ` + holes.sort((a, b) => b[1] - a[1]).slice(0, 40).map(([a, n]) => `${hex(a)}+${n}`).join(' '));
}
