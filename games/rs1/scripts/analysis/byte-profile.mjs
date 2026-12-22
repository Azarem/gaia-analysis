// The byte make-up of a range, in windows: share of $00, share of $FF, entropy (bits per byte), share of words that
// read as BGR555 colours (high bit clear). Read-only.
// usage: node --env-file=.env.local scripts/analysis/byte-profile.mjs <start hex> <end hex> [window, default 512]
import { readFileSync } from 'node:fs';
const rom = readFileSync(process.env.ROM_PATH);
const [a, b, w = '512'] = process.argv.slice(2);
const start = parseInt(a, 16), end = parseInt(b, 16), win = +w;
export function profile(s, e) {
    const n = e - s, c = new Array(256).fill(0);
    for (let i = s; i < e; i++) c[rom[i]]++;
    let h = 0; for (const k of c) if (k) h -= (k / n) * Math.log2(k / n);
    let colour = 0; for (let i = s; i + 1 < e; i += 2) if (!(rom[i + 1] & 0x80)) colour++;
    return { zero: c[0] / n, ff: c[255] / n, entropy: h, colour: colour / Math.max(1, Math.floor(n / 2)) };
}
if (a) for (let s = start; s < end; s += win) {
    const p = profile(s, Math.min(end, s + win));
    console.log(`${s.toString(16).toUpperCase().padStart(6, '0')}  00 ${(p.zero * 100).toFixed(0).padStart(3)}%  FF ${(p.ff * 100).toFixed(0).padStart(3)}%  H ${p.entropy.toFixed(2)}  colour-words ${(p.colour * 100).toFixed(0)}%`);
}
