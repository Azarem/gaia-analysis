// The world-map compression (decoder code_000CB4 in engine_core, $00:8CB4; source $19:<word from world_map_regions>,
// output 576 tilemap words = $480 bytes at $7F:2B50). Seven sections, read in order from one byte stream:
//   1. byte RLE (code_000E39) of 72 bytes, each bit (MSB first) -> bit 7 of a tilemap word's high byte (code_000E06)
//   2. byte RLE of 72 bytes -> bit 6 of the high bytes
//   3. nibble codes (code_000DE8, high nibble first) -> bits 2-4 of the high bytes: 0vvv = one entry v,
//      1vvv c c c = v repeated c times (c: 12 bits, high nibble first); a half-used byte is skipped at the end
//   4. byte RLE of 72 bytes -> bit 0 of the high bytes
//   5. byte RLE of 576 bytes -> the low bytes (the tile numbers)
// Byte RLE: a byte b; if the next byte is also b, a count byte follows and b is written count times (count 0 = 256);
// when exactly one byte is left to write, the next byte is taken as a literal without the pair check.
// usage: node --env-file=.env.local scripts/analysis/world-map-codec.mjs   (decodes every region map, re-encodes it and
//        compares with the ROM; exports decode/encode for other scripts)
import { readFileSync } from 'node:fs';

export function decode(src, at = 0) {
    let p = at;
    const out = new Uint8Array(0x480);
    const rle = n => {
        const o = [];
        while (o.length < n) {
            let b = src[p++], run = 1;
            if (n - o.length > 1 && src[p] === b) { p++; run = src[p++] || 256; }
            for (let k = 0; k < run && o.length < n; k++) o.push(b);
            // the game keeps writing a run past the end only up to n
        }
        return o;
    };
    const bits = (bytes, shift) => bytes.forEach((b, i) => { for (let k = 0; k < 8; k++) out[(i * 8 + k) * 2 + 1] |= ((b >> (7 - k)) & 1) << shift; });
    bits(rle(72), 7);
    bits(rle(72), 6);
    let half = true; // true: the next nibble is the high nibble of src[p]
    const nib = () => { if (half) { half = false; return src[p] >> 4; } half = true; return src[p++] & 15; };
    let e = 0;
    while (e < 576) {
        const n = nib();
        if (!(n & 8)) { out[e++ * 2 + 1] |= (n & 7) << 2; continue; }
        const c = (nib() << 8) | (nib() << 4) | nib();
        for (let k = 0; k < (c || 0x10000); k++) out[e++ * 2 + 1] |= (n & 7) << 2;
    }
    if (!half) p++;
    bits(rle(72), 0);
    rle(576).forEach((b, i) => { out[i * 2] |= b; });
    return { out, used: p - at };
}

// The encoder the original data uses: byte runs of 2 or more as b b count (split at 256), nibble runs of `minRun` or more
// as 1vvv + count. `decode(encode(x)).out` equals x; the ROM test below checks the encoder gives back the same bytes.
export function encode(map, minRun = 2) {
    const out = [];
    const rle = vals => {
        for (let i = 0; i < vals.length;) {
            let j = i; while (j < vals.length && vals[j] === vals[i] && j - i < 256) j++;
            const run = j - i;
            if (run === 1 || vals.length - i === 1) out.push(vals[i]);
            else out.push(vals[i], vals[i], run & 0xFF);
            i = j;
        }
    };
    const plane = shift => { const b = []; for (let i = 0; i < 72; i++) { let v = 0; for (let k = 0; k < 8; k++) v = v << 1 | ((map[(i * 8 + k) * 2 + 1] >> shift) & 1); b.push(v); } return b; };
    rle(plane(7)); rle(plane(6));
    const nibs = [];
    for (let i = 0; i < 576;) {
        const v = (map[i * 2 + 1] >> 2) & 7;
        let j = i; while (j < 576 && ((map[j * 2 + 1] >> 2) & 7) === v && j - i < 0xFFF) j++;
        if (j - i >= minRun) nibs.push(8 | v, (j - i) >> 8, ((j - i) >> 4) & 15, (j - i) & 15); else for (let k = i; k < j; k++) nibs.push(v);
        i = j;
    }
    for (let i = 0; i < nibs.length; i += 2) out.push(nibs[i] << 4 | (nibs[i + 1] ?? 0));
    rle(plane(0));
    const low = []; for (let i = 0; i < 576; i++) low.push(map[i * 2]); rle(low);
    return Uint8Array.from(out);
}

if (process.argv[1]?.endsWith('world-map-codec.mjs')) {
    const rom = readFileSync(process.env.ROM_PATH);
    const files = JSON.parse(readFileSync('jp/files.json', 'utf8')).world_map;
    for (const [scene, fs] of Object.entries(files)) for (const [name, f] of Object.entries(fs)) {
        const { out, used } = decode(rom, f.start);
        const size = f.end - f.start;
        const results = [2, 3, 4, 5].map(m => { const e = encode(out, m); return [m, e.length === used && e.every((b, i) => b === rom[f.start + i])]; });
        console.log(`${name.padEnd(22)} file ${String(size).padStart(5)} B, decoder used ${String(used).padStart(5)} B${used < size ? ` (+${size - used} after)` : ''}, re-encodes identically with minRun: ${results.filter(r => r[1]).map(r => r[0]).join(',') || 'none'}`);
    }
}
