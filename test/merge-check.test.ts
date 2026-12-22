/**
 * `merge --check` and `merge --prune` (src/merge-check.ts).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { runCheck, mergeCheckCli, pruneNotes, type CheckResult } from '../src/notes/merge-check.ts';
import { listAsmFiles } from '../src/lib/notes-common.ts';
import {
    addNotes, makeProject, projectAt, quiet, readNotes, readText, snapshotNotes, writeJson, writeText,
} from './helpers.ts';

const check = (root: string, bank?: number): CheckResult => quiet(() => runCheck(projectAt(root), { bank })).value;

describe('merge --check on the fixture', () => {
    test('a clean tree has no error and no orphan; the one warning is the tag-blocked rule of intolerant_like', () => {
        const p = makeProject();
        try {
            const r = check(p.root);
            assert.equal(r.fatal, null);
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.orphans, []);
            assert.deepEqual(r.duplicates, []);
            assert.equal(r.warnings.length, 1);
            assert.match(r.warnings[0], /intolerant_like\.asm: multi-line transform rule #1 .*not the text with its tags/);
            assert.deepEqual(r.stored, { blockNotes: 2, partNotes: 3, comments: 1 });
        } finally { p.cleanup(); }
    });

    test('mergeCheckCli returns true for a tree with warnings only, false for an error, false for a bad --bank', () => {
        const p = makeProject();
        try {
            assert.equal(quiet(() => mergeCheckCli(p.project)).value, true);
            assert.equal(quiet(() => mergeCheckCli(p.project, '00')).value, true);
            assert.equal(quiet(() => mergeCheckCli(p.project, 'ZZ')).value, false);
            addNotes(p.root, 'comments', 0, { '33001': 'inside an instruction' });
            assert.equal(quiet(() => mergeCheckCli(p.project)).value, false);
            // the orphan is in bank 00: filtering to bank 01 does not see it
            assert.equal(quiet(() => mergeCheckCli(p.project, '01')).value, true);
        } finally { p.cleanup(); }
    });

    test('check 1: a comment key inside an instruction is an orphan with the block-offset hint', () => {
        const p = makeProject();
        try {
            addNotes(p.root, 'comments', 0, { '33001': 'inside an instruction' });
            const r = check(p.root);
            assert.deepEqual(r.orphans, [{ kind: 'comments', key: '33001', bank: 0 }]);
            assert.match(r.errors.join('\n'), /comments bank00 '33001': no instruction line carries tag \{33001\} \(address is inside block 'alpha_block', offset \+1, type Code\)/);
        } finally { p.cleanup(); }
    });

    test('check 1: a key in the wrong bank file is an error (and an orphan hint is not needed)', () => {
        const p = makeProject();
        try {
            addNotes(p.root, 'comments', 1, { '33004': 'wrong bank file' });
            const r = check(p.root);
            assert.match(r.errors.join('\n'), /comments bank01 '33004': key is in bank01 but floor\(33004 \/ 65536\) is 00/);
        } finally { p.cleanup(); }
    });

    test('check 1: a tag on two lines is an error', () => {
        const p = makeProject();
        try {
            writeText(p.root, 'extracted/engine/twin.asm', 'TwinMain {\n    NOP                      ; {70010}\n    NOP                      ; {70010}\n}\n');
            addNotes(p.root, 'comments', 1, { '70010': 'ambiguous' });
            const r = check(p.root);
            assert.match(r.errors.join('\n'), /comments bank01 '70010': tag appears on 2 lines \(engine\/twin\.asm:2, engine\/twin\.asm:3\)/);
        } finally { p.cleanup(); }
    });

    test('check 2 / AC-3: a part-note key with no label gets the names hint; the live key passes', () => {
        const p = makeProject();
        try {
            assert.deepEqual(check(p.root).orphans, []);
            addNotes(p.root, 'partNotes', 3, { loc_03B928: 'the deleted name' });
            const r = check(p.root);
            assert.deepEqual(r.orphans, [{ kind: 'partNotes', key: 'loc_03B928', bank: 3 }]);
            assert.match(r.errors.join('\n'), /partNotes bank03 'loc_03B928': no label 'loc_03B928' in any extracted file; names maps 244008 to 'dialogstring_03B928', printed in engine\/dialog_like\.asm:3/);
        } finally { p.cleanup(); }
    });

    test('check 2: the old name of a rename rule is accepted, the new name stored by hand is an orphan-free label', () => {
        const p = makeProject();
        try {
            // sub_0B9CE8 is in the fixture notes and is not printed anywhere: it is valid because of the rename rule
            assert.equal(check(p.root).orphans.length, 0);
            // when the renamed label is no longer in the file, the alias no longer protects the key
            writeText(p.root, 'extracted/engine/rename_like.asm', '?BANK 00\n\nother_name {\n    RTL                      ; {60000}\n}\n');
            const r = check(p.root);
            assert.deepEqual(r.orphans, [{ kind: 'partNotes', key: 'sub_0B9CE8', bank: 0 }]);
        } finally { p.cleanup(); }
    });

    test('check 3: a block note with no file is an orphan; one in the wrong bank is an error', () => {
        const p = makeProject();
        try {
            addNotes(p.root, 'blockNotes', 0, { ghost_block: 'no file' });
            addNotes(p.root, 'blockNotes', 2, { combat_like: 'wrong bank' });
            const r = check(p.root);
            assert.deepEqual(r.orphans, [{ kind: 'blockNotes', key: 'ghost_block', bank: 0 }]);
            const text = r.errors.join('\n');
            assert.match(text, /blockNotes bank00 'ghost_block': no extracted file and no blocks\.json entry/);
            assert.match(text, /blockNotes bank02 'combat_like': stored in bank02 but the block starts at 50000 \(bank 00\)/);
        } finally { p.cleanup(); }
    });

    test('check 4: a key in two bank files is an error with the line of each copy and the block bank', () => {
        const p = makeProject();
        try {
            addNotes(p.root, 'blockNotes', 1, { alpha_block: 'second copy' });
            const r = check(p.root);
            assert.deepEqual(r.duplicates, [{ kind: 'blockNotes', key: 'alpha_block', banks: [0, 1] }]);
            assert.match(r.errors.join('\n'), /blockNotes 'alpha_block' is in bank00\.json:2 and bank01\.json:2; the block starts at 33000 \(bank 00\)/);
        } finally { p.cleanup(); }
    });

    test('check 5 / AC-6: a movable block with no ?BANK resolves by blocks.json and passes; ?BANK against blocks.json must agree', () => {
        const p = makeProject();
        try {
            // beta_block is movable, has no ?BANK and starts at 70000 (bank 01): no error, no warning
            assert.ok(!readText(p.root, 'extracted/engine/beta_block.asm').includes('?BANK'));
            const clean = check(p.root);
            assert.ok(!clean.errors.concat(clean.warnings).some(m => m.includes('beta_block')));

            const db = JSON.parse(readText(p.root, 'db-us/blocks.json'));
            db.engine.bank_mismatch = { start: 140000, end: 140002, type: 'Code' }; // bank 02
            writeJson(p.root, 'db-us/blocks.json', db);
            writeText(p.root, 'extracted/engine/bank_mismatch.asm', '?BANK 0A\n\nMismatchMain {\n    RTL                      ; {140000}\n}\n');
            const r = check(p.root);
            assert.match(r.errors.join('\n'), /engine\/bank_mismatch\.asm: \?BANK 0A differs from the bank of the block in blocks\.json \/ files\.json \(02\)/);
        } finally { p.cleanup(); }
    });

    test('check 5: a file with no blocks.json entry and no ?BANK is a warning naming the strategy', () => {
        const p = makeProject();
        try {
            writeText(p.root, 'extracted/engine/stray.asm', 'StrayMain {\n    RTL                      ; {70500}\n}\n');
            const r = check(p.root);
            assert.deepEqual(r.errors, []);
            assert.ok(r.warnings.some(w => /engine\/stray\.asm: no blocks\.json \/ files\.json entry and no \?BANK: bank 01 guessed by strategy S4/.test(w)));
        } finally { p.cleanup(); }
    });

    test('check 6: a stored note the guard refuses is an error', () => {
        const p = makeProject();
        try {
            addNotes(p.root, 'partNotes', 0, { diary_band_slot1: 'a note between the labels of the swap rule' });
            addNotes(p.root, 'comments', 0, { '50000': 'loads $8000' });
            addNotes(p.root, 'blockNotes', 0, { combat_like: 'the value $8000 is the mask' });
            const text = check(p.root).errors.join('\n');
            assert.match(text, /part note 'diary_band_slot1': the label is spanned by the multi-line transform rule #1 of block 'diary_like'/);
            assert.match(text, /comments bank00 '50000' .*text contains '\$8000', which transform rule #1 of block 'combat_like' rewrites to '\$0080'/);
            assert.match(text, /blockNotes bank00 'combat_like': text contains '\$8000'/);
        } finally { p.cleanup(); }
    });

    test('a tree that is not tagged is refused: plain marker, running marker, no tags at all', () => {
        const p = makeProject();
        try {
            const marker = (o: object) => writeJson(p.root, 'extracted/.extract-state.json', { startedAt: 'x', ...o });
            marker({ status: 'complete', mode: 'plain' });
            assert.equal(check(p.root).fatal, 'extracted/ has no address tags; run npm run extract:lt');
            marker({ status: 'running', mode: 'tagged' });
            assert.match(check(p.root).fatal ?? '', /extracted\/ is incomplete \(\.extract-state\.json says 'running'\)/);
            rmSync(join(p.root, 'extracted', '.extract-state.json'));
            for (const f of listAsmFiles(join(p.root, 'extracted'))) {
                writeText(p.root, f.slice(p.root.length + 1), readFileSync(f, 'utf-8').replace(/ ; \{\d+\}/g, ' ;'));
            }
            assert.equal(check(p.root).fatal, 'extracted/ has no address tags; run npm run extract:lt');
            assert.equal(quiet(() => mergeCheckCli(p.project)).value, false);
        } finally { p.cleanup(); }
    });
});

describe('merge --prune on a copy of the notes', () => {
    const orphanedProject = () => {
        const p = makeProject();
        addNotes(p.root, 'comments', 0, { '33001': 'inside an instruction' });
        addNotes(p.root, 'partNotes', 3, { loc_03B928: 'the deleted name' });
        addNotes(p.root, 'blockNotes', 0, { ghost_block: 'no file' });
        addNotes(p.root, 'blockNotes', 1, { alpha_block: 'second copy' });
        return p;
    };
    const prune = (root: string, spec: object, dryRun = false) => {
        const path = writeJson(root, 'orphans.json', spec);
        return quiet(() => pruneNotes(projectAt(root), path, { dryRun })).value;
    };

    test('removes exactly the listed orphans and one copy of a duplicate; the check is clean afterwards', () => {
        const p = orphanedProject();
        try {
            const before = {
                comments: readNotes(p.root, 'comments', 0),
                part0: readNotes(p.root, 'partNotes', 0),
                part3: readNotes(p.root, 'partNotes', 3),
                block0: readNotes(p.root, 'blockNotes', 0),
                block1: readNotes(p.root, 'blockNotes', 1),
            };
            const r = prune(p.root, {
                comments: ['33001'], partNotes: ['loc_03B928'], blockNotes: ['ghost_block', 'bank01:alpha_block'],
            });
            assert.equal(r.ok, true, r.errors.join('\n'));
            assert.equal(r.written, true);
            assert.equal(r.removed.length, 4);

            const { 33001: _c, ...comments } = before.comments as Record<string, string>;
            assert.deepEqual(readNotes(p.root, 'comments', 0), comments);
            assert.deepEqual(readNotes(p.root, 'partNotes', 0), before.part0);
            assert.deepEqual(readNotes(p.root, 'partNotes', 3), { dialogstring_03B928: 'Dialog string part note.' });
            assert.deepEqual(readNotes(p.root, 'blockNotes', 0), { alpha_block: 'Alpha block note.' });
            assert.deepEqual(readNotes(p.root, 'blockNotes', 1), { beta_block: 'Beta block note.' });

            const after = check(p.root);
            assert.deepEqual(after.errors, []);
            assert.deepEqual(after.orphans, []);
            assert.deepEqual(after.duplicates, []);
        } finally { p.cleanup(); }
    });

    test('--dry-run reports the keys and writes nothing', () => {
        const p = orphanedProject();
        try {
            const before = snapshotNotes(p.root);
            const r = prune(p.root, { comments: ['33001'], blockNotes: ['ghost_block'] }, true);
            assert.equal(r.ok, true);
            assert.equal(r.written, false);
            assert.equal(r.removed.length, 2);
            assert.equal(snapshotNotes(p.root), before);
        } finally { p.cleanup(); }
    });

    test('a live note is refused and nothing is written, even when other listed keys are orphans', () => {
        const p = orphanedProject();
        try {
            const before = snapshotNotes(p.root);
            const r = prune(p.root, { comments: ['33001', '33002'], partNotes: ['AlphaMain'], blockNotes: ['beta_block'] });
            assert.equal(r.ok, false);
            assert.equal(r.written, false);
            const text = r.errors.join('\n');
            assert.match(text, /comments '33002': refused: the check does not report it as an orphan/);
            assert.match(text, /partNotes 'AlphaMain': refused/);
            assert.match(text, /blockNotes 'beta_block': refused/);
            assert.doesNotMatch(text, /'33001'/);
            assert.equal(snapshotNotes(p.root), before);
        } finally { p.cleanup(); }
    });

    test('a rename-alias key is live and refused', () => {
        const p = orphanedProject();
        try {
            const r = prune(p.root, { partNotes: ['sub_0B9CE8'] });
            assert.equal(r.ok, false);
            assert.match(r.errors.join('\n'), /partNotes 'sub_0B9CE8': refused/);
        } finally { p.cleanup(); }
    });

    test('a duplicated key needs the bankNN: prefix; a wrong prefix and an unknown key are refused', () => {
        const p = orphanedProject();
        try {
            const before = snapshotNotes(p.root);
            let r = prune(p.root, { blockNotes: ['alpha_block'] });
            assert.match(r.errors.join('\n'), /the key is in bank00\.json and bank01\.json; write 'bankNN:alpha_block'/);
            r = prune(p.root, { blockNotes: ['bank05:alpha_block'] });
            assert.match(r.errors.join('\n'), /the key is not in bank05\.json \(it is in bank00, bank01\)/);
            r = prune(p.root, { comments: ['99999'] });
            assert.match(r.errors.join('\n'), /comments '99999': no such key in notes\/comments/);
            assert.equal(snapshotNotes(p.root), before);
        } finally { p.cleanup(); }
    });

    test('a bad file shape is refused; a key listed twice is refused', () => {
        const p = orphanedProject();
        try {
            assert.match(prune(p.root, { notes: ['x'] }).errors.join('\n'), /unknown key 'notes'/);
            assert.match(prune(p.root, { comments: [33001] }).errors.join('\n'), /'comments' must be an array of strings/);
            assert.match(prune(p.root, { comments: ['33001', '33001'] }).errors.join('\n'), /listed twice/);
            assert.equal(quiet(() => pruneNotes(p.project, join(p.root, 'missing.json'))).value.ok, false);
        } finally { p.cleanup(); }
    });

    test('an untagged tree is refused', () => {
        const p = orphanedProject();
        try {
            writeJson(p.root, 'extracted/.extract-state.json', { status: 'complete', mode: 'plain', startedAt: 'x' });
            const before = snapshotNotes(p.root);
            const r = prune(p.root, { comments: ['33001'] });
            assert.equal(r.ok, false);
            assert.match(r.errors.join('\n'), /no address tags/);
            assert.equal(snapshotNotes(p.root), before);
        } finally { p.cleanup(); }
    });
});
