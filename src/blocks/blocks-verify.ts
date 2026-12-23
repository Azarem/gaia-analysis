/**
 * Verification of a regroup (`npm run blocks`): extract and rebuild the project twice in a scratch folder,
 * once with the blocks as they are and once with the blocks as the spec would leave them, and compare.
 * Nothing in the project is touched: the scratch folder lives under the system temp directory and is removed.
 *
 * Checks (all comparisons are between the two scratch trees, never against the source ROM):
 *
 *   text      every label (top-level and sub-label) has the same text before and after. The comparison ignores the
 *             part-note lines, the `block.` qualifier of cross-file references and the padding before trailing `;`
 *             comments (the extractor aligns them by printed width), all of which legitimately change
 *             when a label changes file; the `; {address}` tags are part of the text, so a label that moved to
 *             another address would be caught as well. Label set equal: no label lost, none created.
 *   rebuild   the "after" tree assembles as the normal build does, with baserom/ (an undefined reference, a duplicate
 *             label, a relative branch that no longer reaches, a bank that overflows all stop the rebuild). Its SHA-1 may
 *             change: the normal build places blocks where it likes, so a regroup moves code.
 *   exact     the byte-exact test of gaia-core (testByteExact: the tree alone, pinned, against the original ROM) passes
 *             after the change when it passed before. Splits of data, retypes, to-file and blocks.tolerantReferences
 *             need it to pass after the change.
 *   includes  every `?INCLUDE` names an existing block or asset, and every cross-file reference has its `?INCLUDE`
 *             (a gap that the "before" tree already had is only a warning), and `block.label` qualifiers name the
 *             block that holds the label.
 *   banks     the 2-byte references (`&`, `$&`, JSR/JMP, branches) that were guaranteed to stay in one bank before
 *             (same file, or two blocks pinned to the same bank) still are, and a block that is the target of a
 *             cross-file 2-byte reference keeps its bank pin. The `?BANK` of a non-movable block is the bank of its
 *             first part, so this also catches a part moved into a block of another bank.
 */

import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { DbGameRomModule } from '@gaialabs/core';
import { canonicalUnitText, listAssetNames, loadAsmTree } from '../lib/asm-index.ts';
import type { AsmTree } from '../lib/asm-index.ts';
import type { MemoryMode, Project } from '../project.ts';

/**
 * SNES addresses of file offsets. LoROM: $BB:8000-FFFF is offset (BB & $7F) * $8000. HiROM: the low 22 bits are the
 * offset, in banks $40-$7D and $C0-$FF, and in the upper half of banks $00-$3F and $80-$BF.
 * `fileOffset` is -1 for an address outside the ROM; `longAddress` and `nearAddress` give one canonical spelling.
 */
export function addressing(memoryMode: MemoryMode) {
    const hex = (n: number, digits: number) => n.toString(16).toUpperCase().padStart(digits, '0');
    if (memoryMode === 'Lo') return {
        fileOffset: (v: number) => (v & 0xFFFF) >= 0x8000 ? ((v >> 16) & 0x7F) * 0x8000 + (v & 0xFFFF) - 0x8000 : -1,
        longAddress: (o: number) => hex(((o >> 15) << 16) | (0x8000 + (o & 0x7FFF)), 6),
        nearAddress: (o: number) => hex(0x8000 + (o & 0x7FFF), 4),
    };
    return {
        fileOffset: (v: number) => {
            const bank = v >> 16;
            if (bank === 0x7E || bank === 0x7F) return -1;
            return (bank & 0x40) || (v & 0xFFFF) >= 0x8000 ? v & 0x3FFFFF : -1;
        },
        longAddress: (o: number) => hex(0xC00000 | o, 6),
        nearAddress: (o: number) => hex(o & 0xFFFF, 4),
    };
}

export type BlocksFile = Record<string, Record<string, any>>;

export interface Snapshot {
    blocks: BlocksFile;
    transforms: Record<string, unknown>;
    blockNotes: Record<string, string>;
    /** files.json; the module's own when absent. */
    files?: Record<string, Record<string, Record<string, any>>>;
}

export interface VerifyReport {
    errors: string[];
    warnings: string[];
    info: string[];
    /** Labels of the "before" tree (used by the caller for collision checks and text rewrites). */
    beforeLabels: Set<string>;
}

const SHOW = 8;

/** Placement of every block: `bank` is the bank a non-movable block is pinned to, null for a movable block. */
export function placementOf(blocks: BlocksFile, bankShift: number): Map<string, { movable: boolean; bank: number | null }> {
    const out = new Map<string, { movable: boolean; bank: number | null }>();
    for (const group of Object.values(blocks)) {
        for (const [name, b] of Object.entries(group)) {
            const parts = Object.values<any>(b.parts ?? {});
            const first = parts.reduce((m, p) => (m === null || (p.order ?? p.start) < (m.order ?? m.start) ? p : m), null as any);
            out.set(name, { movable: b.movable === true, bank: b.movable === true || !first ? null : first.start >> bankShift });
        }
    }
    return out;
}

async function quiet<T>(fn: () => Promise<T>): Promise<T> {
    const saved = { log: console.log, warn: console.warn, info: console.info };
    console.log = console.warn = console.info = () => {};
    try { return await fn(); } finally { console.log = saved.log; console.warn = saved.warn; console.info = saved.info; }
}

function moduleOf(db: DbGameRomModule, s: Snapshot): DbGameRomModule {
    return {
        ...db,
        blocks: structuredClone(s.blocks) as DbGameRomModule['blocks'],
        transforms: structuredClone(s.transforms) as DbGameRomModule['transforms'],
        blockNotes: { ...s.blockNotes },
        files: structuredClone(s.files ?? db.files),
        config: { ...db.config, emitLineTracking: true },
    };
}

interface Build {
    tree: AsmTree; assets: Set<string>; rom: { sha1: string; size: number } | null; failure: string | null;
    /** The byte-exact test of the tree; null with `exactFailure` when it could not run */
    exact: { passed: boolean; differing: number } | null; exactFailure: string | null;
}

async function build(project: Project, db: DbGameRomModule, s: Snapshot, dir: string): Promise<Build> {
    const romPath = project.romPath();
    const { DbRootUtils, extractWithSweep, testByteExact } = project.core;
    const extracted = join(dir, 'extracted');
    // with the state marker that the byte-exact test asks for
    await quiet(async () => extractWithSweep(extracted, 'tagged', () => DbRootUtils.extractAllContent(DbRootUtils.fromGameModule(moduleOf(db, s)), romPath, extracted)));
    const tree = loadAsmTree(extracted);
    const assets = listAssetNames(extracted);
    let rom: Build['rom'] = null;
    let failure: string | null = null;
    try {
        const baserom = project.baseromDir;
        const inputs = existsSync(baserom) ? [extracted, baserom] : [extracted];
        const out = await quiet(async () => DbRootUtils.rebuildAllContent(DbRootUtils.fromGameModule(moduleOf(db, s)), inputs, join(dir, 'rebuilt.smc')));
        rom = { sha1: createHash('sha1').update(out.romData).digest('hex'), size: out.romData.length };
    } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
    }
    let exact: Build['exact'] = null;
    let exactFailure: string | null = null;
    try {
        const result = await quiet(async () => testByteExact(moduleOf(db, s), { romPath, extractedPath: extracted, outPath: join(dir, 'pinned-test.smc'), mapping: project.byteExact }));
        exact = { passed: result.passed, differing: result.differing };
    } catch (error) {
        exactFailure = error instanceof Error ? error.message : String(error);
    }
    return { tree, assets, rom, failure, exact, exactFailure };
}

const SUB_LINE = /^\s{2}(\w+):\s*(?:;.*)?$/;
const BARE_HEADER = /^\w+\s+[{\[]\s*$/;

function sample(list: string[], n = SHOW): string {
    return list.slice(0, n).join('; ') + (list.length > n ? `; ... (+${list.length - n})` : '');
}

function closureGaps(tree: AsmTree): Set<string> {
    const gaps = new Set<string>();
    for (const r of tree.refs) {
        if (r.fileName !== r.toFile && !tree.files.get(r.fileName)!.includes.includes(r.toFile)) gaps.add(`${r.fileName} -> ${r.toFile}`);
    }
    return gaps;
}

/**
 * `binarySplits` (new label -> the Binary part it was cut from): labels a `split-part` of raw data creates on purpose.
 * They may appear and their source part's hex text may shorten, but only if the byte-exact test passes.
 */
export async function verifyRegroup(project: Project, db: DbGameRomModule, before: Snapshot, after: Snapshot, binarySplits: ReadonlyMap<string, string> = new Map(), retyped: ReadonlySet<string> = new Set(), labelsMayAppear = false, toFiles: ReadonlySet<string> = new Set(), joined: ReadonlySet<string> = new Set()): Promise<VerifyReport> {
    const report: VerifyReport = { errors: [], warnings: [], info: [], beforeLabels: new Set() };
    const scratch = mkdtempSync(join(tmpdir(), 'gaia-blocks-'));
    try {
        let b: Build, a: Build;
        try {
            b = await build(project, db, before, join(scratch, 'before'));
        } catch (error) {
            report.errors.push(`the current blocks do not extract (${error instanceof Error ? error.message : error}); fix the project before regrouping`);
            return report;
        }
        if (b.failure) { report.errors.push(`the current blocks do not rebuild (${b.failure}); fix the project before regrouping`); return report; }
        report.beforeLabels = new Set(b.tree.labels.keys());
        try {
            a = await build(project, db, after, join(scratch, 'after'));
        } catch (error) {
            report.errors.push(`extraction with the new blocks failed: ${error instanceof Error ? error.message : error}`);
            return report;
        }

        // ---------------------------------------------------------------- rebuild
        if (a.failure) report.errors.push(`rebuild with the new blocks failed: ${a.failure.split(/\r?\n/).slice(0, 4).join(" / ")}`);
        else if (b.rom && a.rom) {
            const same = a.rom.sha1 === b.rom.sha1;
            report.info.push(`rebuild: OK, ${a.rom.size} bytes, SHA-1 ${a.rom.sha1.slice(0, 12)}... (${same ? 'identical to the current build' : `current build ${b.rom.sha1.slice(0, 12)}..., ${b.rom.size} bytes`})`);
            if (!same) report.info.push('the normal build changes: it places blocks where it likes, so a regroup may move code (the byte-exact test checks the bytes)');
        }

        // ---------------------------------------------------------------- byte-exact test
        const exactAfter = a.exact?.passed === true;
        if (a.exactFailure) report.errors.push(`the byte-exact test does not run with the new blocks: ${a.exactFailure.split(/\r?\n/)[0]}`);
        else if (b.exactFailure) report.warnings.push(`the byte-exact test does not run with the current blocks (${b.exactFailure.split(/\r?\n/)[0]}); not compared`);
        else if (b.exact && a.exact) {
            if (b.exact.passed && !a.exact.passed) report.errors.push(`the byte-exact test fails with the new blocks: ${a.exact.differing} bytes differ from the original ROM`);
            else if (!b.exact.passed) report.warnings.push(`the byte-exact test fails already with the current blocks (${b.exact.differing} bytes differ), and ${a.exact.passed ? 'passes' : `${a.exact.differing} bytes differ`} with the new ones`);
            else report.info.push('byte-exact test: passes with the current and the new blocks');
        }
        if (!exactAfter && binarySplits.size) report.errors.push(`${binarySplits.size} Binary part split(s) must keep the byte-exact test passing`);
        if (!exactAfter && retyped.size) report.errors.push(`${retyped.size} retyped part(s) must keep the byte-exact test passing`);
        if (!exactAfter && joined.size) report.errors.push(`${joined.size} joined part(s) must keep the byte-exact test passing`);
        if (!exactAfter && toFiles.size) report.errors.push(`${toFiles.size} part(s) that became files must keep the byte-exact test passing`);

        // ---------------------------------------------------------------- label sets and text
        for (const [label, files] of a.tree.duplicates) report.errors.push(`label '${label}' is defined in ${files.join(' and ')} after the change`);
        // a generated label may change its prefix when a retype makes its address a pointer target (`loc_008AD0` ->
        // `code_008AD0`): the same address, so the same label
        const GEN = /^(?:loc|code|sub)_([0-9A-F]{6})$/;
        const renamedGen = (l: string, tree: AsmTree) => { const m = GEN.exec(l); return !!m && labelsMayAppear && ['loc', 'code', 'sub'].some(k => tree.labels.has(`${k}_${m[1]}`)); };
        const lost = [...b.tree.labels.keys()].filter(l => !a.tree.labels.has(l) && !(toFiles.has(l) && a.assets.has(l)) && !joined.has(l) && !renamedGen(l, a.tree));
        if (toFiles.size) report.info.push(`files: ${toFiles.size} part(s) became files, ${[...toFiles].filter(l => a.assets.has(l)).length} found as assets; checked by the byte-exact test`);
        const gained = [...a.tree.labels.keys()].filter(l => !b.tree.labels.has(l) && !binarySplits.has(l));
        const splitSources = new Set([...binarySplits.values(), ...retyped]);
        if (retyped.size && a.failure) report.errors.push('retyped parts need a rebuild to prove the bytes are unchanged');
        if (retyped.size) report.info.push(`retyped: ${retyped.size} part(s), their text changes and is checked by the byte-exact test`);
        if (binarySplits.size && a.failure) report.errors.push('Binary part splits need a rebuild to prove the bytes are unchanged');
        if (binarySplits.size) report.info.push(`binary splits: ${binarySplits.size} new data label(s), checked by the byte-exact test`);
        if (lost.length) report.errors.push(`${lost.length} label(s) disappear: ${sample(lost)}`);
        if (gained.length && labelsMayAppear && retyped.size) report.info.push(`labels: ${gained.length} new label(s) at targets of the retyped parts' pointers, checked by the byte-exact test`);
        else if (gained.length) report.errors.push(`${gained.length} label(s) appear: ${sample(gained)}`);

        const names = new Set<string>([...b.tree.files.keys(), ...a.tree.files.keys()]);
        const none = new Map<string, string>();
        // One entry per label, top-level or sub-label: the lines up to the next label of either kind. Braces are cosmetic
        // (the flat namespace ignores them), and a `split-part` may cut at a sub-label, which then opens a unit of its own.
        const unitOf = new Map<string, string>(); // label (top or sub) -> its unit's top label, in the new tree
        const textOf = (tree: AsmTree) => {
            const m = new Map<string, string>();
            const own = tree === a.tree;
            for (const f of tree.files.values()) for (const u of f.units) {
                let label = u.label;
                if (own) unitOf.set(label, u.label);
                let buf: string[] = [];
                const flush = () => {
                    while (buf.length > 0 && /^[}\]]\s*$/.test(buf[buf.length - 1])) buf.pop();
                    m.set(label, buf.join('\n'));
                };
                canonicalUnitText(u, names, none).split('\n').forEach((line, i) => {
                    if (i === 0 && BARE_HEADER.test(line)) return;
                    const sub = i > 0 ? line.match(SUB_LINE) : null;
                    if (sub) { flush(); label = sub[1]; buf = []; if (own) unitOf.set(label, u.label); return; }
                    buf.push(line);
                });
                flush();
            }
            return m;
        };
        const genKey = (m: Map<string, string>) => labelsMayAppear ? new Map([...m].map(([k, v]) => [k.replace(GEN, 'gen_$1'), v.replace(/\b(?:loc|code|sub)_([0-9A-F]{6})\b/g, 'gen_$1')])) : m;
        const tb = genKey(textOf(b.tree)), ta = genKey(textOf(a.tree));
        if (labelsMayAppear) for (const [l, u] of [...unitOf]) unitOf.set(l.replace(GEN, 'gen_$1'), u);
        // A Binary split gives the bytes at the cut a label, so a reference that read `source+N` now reads `name` (or
        // `name+M`): write such references back in the old form before comparing.
        const partStart = new Map<string, number>();
        for (const s of [before, after]) for (const g of Object.values(s.blocks)) for (const blk of Object.values(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(blk.parts)) if (!partStart.has(n) || s === before) partStart.set(n, q.start);
        const splitBack: [RegExp, string, number][] = [];
        // a raw long address of the old text (`$@1CAE20`, no label there before) that a split now labels
        const rawAt = new Map<number, string>();
        for (const [name, source] of binarySplits) {
            let src = source, delta = (partStart.get(name) ?? 0) - (partStart.get(source) ?? 0);
            // a part cut from a part that was itself cut in this run: follow the chain to a label that existed before
            while (binarySplits.has(src)) { const up = binarySplits.get(src)!; delta += (partStart.get(src) ?? 0) - (partStart.get(up) ?? 0); src = up; }
            splitBack.push([new RegExp(`\\b${name}(?:\\+([0-9A-F]+))?\\b`, 'g'), src, delta]);
            rawAt.set(partStart.get(name) ?? -1, `${src}+${delta.toString(16).toUpperCase()}`);
        }
        const unsplit = (s: string) => splitBack.reduce((acc, [re, src, delta]) => acc.replace(re, (_m, off) => `${src}+${(delta + (off ? parseInt(off, 16) : 0)).toString(16).toUpperCase()}`), s);
        if (splitBack.length) for (const [label, text] of ta) ta.set(label, unsplit(text));
        const { fileOffset, longAddress, nearAddress } = addressing(project.memoryMode);
        const bankSize = 1 << project.bankShift;
        // (a field of the labelled data, `$@03F0C1` = label + 1: a few bytes back)
        // the nearest cut at or before it in the same bank: the new text names that part plus the distance
        const cutsAt = [...rawAt.keys()].filter(o => o >= 0).sort((x, y) => x - y);
        const rawLong = (o: number) => {
            let at = -1;
            for (const c of cutsAt) { if (c > o) break; at = c; }
            if (at < 0 || (at >> project.bankShift) !== (o >> project.bankShift)) return null;
            const [src, d] = rawAt.get(at)!.split('+');
            return `${src}+${(parseInt(d, 16) + o - at).toString(16).toUpperCase()}`;
        };
        // (both sides: the new text may keep a raw address far from the cut)
        if (rawAt.size) for (const m of [tb, ta]) for (const [label, text] of m) m.set(label, text.replace(/\$@([0-9A-F]{6})\b/g, (m, h) => { const o = fileOffset(parseInt(h, 16)); const r = o >= 0 ? rawLong(o) : null; return r ? `$@${r}` : m; }));
        // the same for a raw 2-byte address (`LDA $C800, X` with the data bank set at run time): the bank is not in the
        // text, so it is matched by its offset within a bank, and only when exactly one new label has that offset
        // (the byte-exact test checks the rest)
        if (rawAt.size) {
            const byInBank = new Map<number, string[]>();
            for (const [o, ref] of rawAt) if (o >= 0) byInBank.set(o % bankSize, [...(byInBank.get(o % bankSize) ?? []), ref]);
            for (const [label, text] of tb) tb.set(label, text.replace(/\$([0-9A-F]{4})\b/g, (m, h) => {
                const v = parseInt(h, 16);
                if (v < 0x8000) return m;
                // a field of the labelled data (`$C801` = label + 1): look a few bytes back
                for (let k = 0; k < 4; k++) {
                    const refs = byInBank.get(v % bankSize - k);
                    if (!refs) continue;
                    if (refs.length !== 1) return m;
                    const [src, d] = refs[0].split('+');
                    return `$&${src}+${(parseInt(d, 16) + k).toString(16).toUpperCase()}`;
                }
                return m;
            }));
        }
        // A 2-byte operand that the extractor reads as a reference to a part (`AND #$&bank05_audio+3000`) may read as a
        // number after a cut or a move between blocks, or the other way: compare both sides with references to parts
        // written as the raw address (the byte-exact test checks the bytes).
        // Always for a Binary split; for any other regroup only with `blocks.tolerantReferences`.
        const blockOfPart = (s: Snapshot) => { const m = new Map<string, string>(); for (const g of Object.values(s.blocks)) for (const [bn, blk] of Object.entries(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(blk.parts)) m.set(n, bn + ':' + q.start + ':' + q.end); return m; };
        const pb = blockOfPart(before), pa = blockOfPart(after);
        const regrouped = [...pa].some(([n, v]) => pb.has(n) && pb.get(n) !== v) || pa.size !== pb.size;
        if (project.tolerantReferences && regrouped && !exactAfter) report.errors.push('blocks.tolerantReferences compares references by address, so this regroup must keep the byte-exact test passing');
        if (binarySplits.size || (project.tolerantReferences && regrouped)) {
            const raw = (s: string) => s.replace(/\$&([A-Za-z_][A-Za-z0-9_]*)(?:\+([0-9A-F]+))?/g, (m, n, off) => {
                // a part start, or a generated label whose name ends in its file offset (`loc_000194`)
                const at = partStart.get(n) ?? (/_([0-9A-F]{6})$/.test(n) ? parseInt(n.slice(-6), 16) : undefined);
                if (at === undefined) return m;
                const o = at + (off ? parseInt(off, 16) : 0);
                return `$${nearAddress(o)}`;
            });
            // the RAM/register names (<db>/mnemonics.json) that a block defines depend on what else is in the block: write
            // `$party_record0_name_lo` back as `$0000`
            const value = new Map<string, number>();
            for (const [o, n] of Object.entries(db.mnemonics ?? {})) { const [base, off] = String(n).split(/(?=[+-])/); value.set(base, +o - (off ? parseInt(off, 16) * (off[0] === '-' ? -1 : 1) : 0)); }
            const unname = (s: string) => s.replace(/\$([A-Za-z_][A-Za-z0-9_]*)(?:\+([0-9A-F]+))?/g, (m, n, off) => {
                const v = value.get(n);
                return v === undefined ? m : `$${(v + (off ? parseInt(off, 16) : 0)).toString(16).toUpperCase().padStart(4, '0')}`;
            });
            for (const [label, text] of tb) tb.set(label, unname(raw(text)));
            for (const [label, text] of ta) ta.set(label, unname(raw(text)));
        }
        // a unit that was cut or retyped, or that a new label now cuts (labels: "new"), may read differently in all its labels
        // A part that became a file is a label the extractor may now use for a long address it printed raw before
        // (`$@03D79A` -> `$@title_map_d400+39A`): write long references to parts and files as raw addresses on both sides
        if (toFiles.size) {
            const startOf = new Map<string, number>(partStart);
            for (const s of [before, after]) for (const g of Object.values(s.files ?? {})) for (const sc of Object.values(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(sc)) if (!startOf.has(n)) startOf.set(n, q.start);
            // a HiROM offset has two spellings ($C1:8000 = $81:8000): bring raw addresses to the canonical one first
            const canonical = (t: string) => project.memoryMode === 'Lo' ? t : t.replace(/\$@([0-9A-F]{6})\b/g, (m, h) => { const o = fileOffset(parseInt(h, 16)); return o < 0 ? m : `$@${longAddress(o)}`; });
            const rawLongRefs = (t: string) => canonical(t).replace(/\$@(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)(?:\+([0-9A-F]+))?/g, (m, n, off) => { const at = startOf.get(n); return at === undefined ? m : `$@${longAddress(at + (off ? parseInt(off, 16) : 0))}`; });
            for (const m of [tb, ta]) for (const [label, text] of m) m.set(label, rawLongRefs(text));
        }
        const changedUnits = new Set<string>([...splitSources].map(l => unitOf.get(l) ?? l));
        if (labelsMayAppear && retyped.size) for (const l of gained) changedUnits.add(unitOf.get(l) ?? l);
        // the same by location: a generated label (`name_0E97D8`) inside such a part, found by its file-offset suffix
        const partRanges: [number, number, string][] = [];
        for (const g of Object.values(after.blocks)) for (const blk of Object.values(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(blk.parts)) partRanges.push([q.start, q.end, n]);
        const offsetOf = (l: string) => { const m = l.match(/_([0-9A-F]{6})$/); return m ? parseInt(m[1], 16) : -1; };
        const partAt = (o: number) => partRanges.find(([s, e]) => o >= s && o < e)?.[2];
        const changedParts = new Set<string>(splitSources);
        for (const [name] of binarySplits) changedParts.add(name);
        if (labelsMayAppear && retyped.size) for (const l of gained) { const p = partAt(offsetOf(l)); if (p) changedParts.add(p); }
        // a named label inside such a part (a routine of a part with direct page names) has no offset in its name: take the
        // line-tracking offset of its first line
        const firstOffset = (t: string | undefined) => { const m = t?.match(/\{(\d+)\}/); return m ? parseInt(m[1], 10) : -1; };
        const inChangedPart = (l: string, t?: string) => { const o = offsetOf(l); const p = partAt(o >= 0 ? o : firstOffset(t)); return p !== undefined && changedParts.has(p); };
        const different: string[] = [];
        let firstDiff: string | null = null;
        let compared = 0;
        for (const [label, text] of tb) {
            const other = ta.get(label);
            if (other === undefined || splitSources.has(label) || changedUnits.has(unitOf.get(label) ?? label) || inChangedPart(label, text)) continue;
            compared++;
            if (other !== text) {
                different.push(label);
                if (firstDiff === null) {
                    const x = text.split('\n'), y = other.split('\n');
                    let i = 0;
                    while (i < x.length && i < y.length && x[i] === y[i]) i++;
                    firstDiff = `first difference in ${label}, line ${i + 1}: '${(x[i] ?? '(end)').trim()}' became '${(y[i] ?? '(end)').trim()}'`;
                }
            }
        }
        if (different.length) report.errors.push(`the text of ${different.length} label(s) changes: ${sample(different)}; ${firstDiff}`);
        report.info.push(`text: ${compared} labels compared, ${compared - different.length} identical; ${b.tree.labels.size} labels before, ${a.tree.labels.size} after`);

        // ---------------------------------------------------------------- includes and qualifiers
        const dangling = new Set<string>();
        for (const f of a.tree.files.values()) for (const inc of f.includes) if (!a.tree.files.has(inc) && !a.assets.has(inc)) dangling.add(`${f.name} -> ${inc}`);
        if (dangling.size) report.errors.push(`${dangling.size} ?INCLUDE target(s) do not exist: ${sample([...dangling])}`);
        const badQualifier = a.tree.refs.filter(r => r.qualifier !== null && r.qualifier !== r.toFile).map(r => `${r.fileName}: ${r.qualifier}.${r.to}`);
        if (badQualifier.length) report.errors.push(`${badQualifier.length} qualified reference(s) name the wrong block: ${sample(badQualifier)}`);
        const gapsBefore = closureGaps(b.tree), gapsAfter = closureGaps(a.tree);
        if (gapsAfter.size > gapsBefore.size) report.errors.push(`?INCLUDE closure: ${gapsAfter.size} file pair(s) reference each other without an ?INCLUDE (${gapsBefore.size} before): ${sample([...gapsAfter])}`);
        else if (gapsAfter.size > 0) report.warnings.push(`?INCLUDE closure: ${gapsAfter.size} file pair(s) reference each other without an ?INCLUDE (already so before): ${sample([...gapsAfter])}`);
        const incBefore = new Set([...b.tree.files.values()].flatMap(f => f.includes.map(i => `${f.name}>${i}`)));
        const incAfter = new Set([...a.tree.files.values()].flatMap(f => f.includes.map(i => `${f.name}>${i}`)));
        const crossBefore = b.tree.refs.filter(r => r.fileName !== r.toFile).length, crossAfter = a.tree.refs.filter(r => r.fileName !== r.toFile).length;
        report.info.push(`files: ${b.tree.files.size} -> ${a.tree.files.size}; ?INCLUDE lines ${incBefore.size} -> ${incAfter.size}; cross-file references ${crossBefore} -> ${crossAfter} (of ${b.tree.refs.length} -> ${a.tree.refs.length})`);

        // ---------------------------------------------------------------- bank pins for 2-byte references
        const pinBefore = placementOf(before.blocks, project.bankShift), pinAfter = placementOf(after.blocks, project.bankShift);
        const fixed = (m: Map<string, { movable: boolean; bank: number | null }>, file: string) => m.get(file)?.bank ?? null;
        const broken = new Map<string, string>();
        const pinLost = new Map<string, string>();
        let checked = 0;
        for (const r of b.tree.refs) {
            if (r.form !== 'short' && r.form !== 'rel') continue;
            const sf = a.tree.labels.get(r.fromLabel)?.file, tf = a.tree.labels.get(r.to)?.file;
            if (sf === undefined || tf === undefined) continue;
            const s0 = fixed(pinBefore, r.fileName), t0 = fixed(pinBefore, r.toFile);
            const sameBefore = r.fileName === r.toFile || (s0 !== null && s0 === t0);
            if (sameBefore) {
                checked++;
                const sameAfter = sf === tf || (fixed(pinAfter, sf) !== null && fixed(pinAfter, sf) === fixed(pinAfter, tf));
                if (!sameAfter) broken.set(`${r.fromLabel} -> ${r.to}`, `${r.fromLabel} (in ${sf}) -> ${r.to} (in ${tf})`);
            } else if (r.fileName !== r.toFile && t0 !== null) {
                checked++;
                if (fixed(pinAfter, tf) !== t0) pinLost.set(r.to, `${r.to} (in ${tf}, pinned to bank ${t0} before)`);
            }
        }
        if (broken.size) report.errors.push(`${broken.size} 2-byte reference(s) were guaranteed to stay in one bank (same file, or both blocks pinned to the same bank) and no longer are: ${sample([...broken.values()], 4)}`);
        if (pinLost.size) report.errors.push(`${pinLost.size} label(s) that other files reach with a 2-byte reference lose their bank pin: ${sample([...pinLost.values()], 4)}`);
        report.info.push(`banks: ${checked} 2-byte references with a bank guarantee checked, ${broken.size + pinLost.size} broken`);
    } finally {
        try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* temp dir cleanup is best effort */ }
    }
    return report;
}
