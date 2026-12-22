/**
 * The transform guard (src/transform-guard.ts) as `merge` uses it, and the bank-detection helpers it relies on.
 * Fixture project: test/fixtures/mini (copied per test). The real-tree test only dry-runs.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { merge } from '../src/notes/merge.ts';
import { runCheck } from '../src/notes/merge-check.ts';
import { TransformGuard, literalOfKey, parseRule } from '../src/notes/transform-guard.ts';
import { detectBankDetailed, loadDbStartLookup } from '../src/lib/notes-common.ts';
import { makeProject, projectAt, quiet, readNotes, snapshotNotes, writeJson } from './helpers.ts';

const run = (root: string, spec: object, dryRun = false) => {
    const path = writeJson(root, 'spec.json', spec);
    return quiet(() => merge(projectAt(root), path, { dryRun }));
};

describe('part notes on a label named by a multi-line key (AC-7)', () => {
    test('a part note on diary_band_slot1 is refused and nothing is written', () => {
        const p = makeProject();
        try {
            const before = snapshotNotes(p.root);
            const { value, out } = run(p.root, { 'engine/diary_like.asm': { partNotes: { diary_band_slot1: 'between the labels' } } });
            assert.equal(value.ok, false);
            assert.match(value.errors.join('\n'), /part note 'diary_band_slot1': the label is spanned by the multi-line transform rule #1 of block 'diary_like'/);
            assert.match(out, /Nothing written/);
            assert.equal(snapshotNotes(p.root), before);
        } finally { p.cleanup(); }
    });

    test('diary_band_empty is refused too; removing a note and a block note are allowed', () => {
        const p = makeProject();
        try {
            let r = run(p.root, { 'engine/diary_like.asm': { partNotes: { diary_band_empty: 'x' } } }).value;
            assert.equal(r.ok, false);
            r = run(p.root, { 'engine/diary_like.asm': { partNotes: { diary_band_empty: null }, blockNote: 'A block note is outside the swap rule.' } }, true).value;
            assert.equal(r.ok, true, r.errors.join('\n'));
        } finally { p.cleanup(); }
    });
});

describe('comments on a line inside a multi-line rule (AC-8)', () => {
    test('a comment on the first line of the span is refused: the plain build would not apply the rule', () => {
        const p = makeProject();
        try {
            const r = run(p.root, { 'engine/intolerant_like.asm': { comments: { 41000: { text: 'loads one', expect: 'LDA #$01' } } } }).value;
            assert.equal(r.ok, false);
            assert.match(r.errors.join('\n'), /comment \{41000\}: line 4 is inside the multi-line transform rule #1 of block 'intolerant_like' .*the plain build would not apply the rule/);
        } finally { p.cleanup(); }
    });

    test('a comment after the match (last line of the span, or outside it) keeps the rule and is accepted', () => {
        const p = makeProject();
        try {
            const r = run(p.root, { 'engine/intolerant_like.asm': { comments: { 41002: { text: 'stores one', expect: 'STA $10' }, 41004: 'returns' } } }, true).value;
            assert.equal(r.ok, true, r.errors.join('\n'));
        } finally { p.cleanup(); }
    });

    test('removing a comment is never refused', () => {
        const p = makeProject();
        try {
            const r = run(p.root, { 'engine/alpha_block.asm': { comments: { 33002: null } } }, true).value;
            assert.equal(r.ok, true, r.errors.join('\n'));
        } finally { p.cleanup(); }
    });

    test('a block with no multi-line rule takes any comment', () => {
        const p = makeProject();
        try {
            const r = run(p.root, { 'engine/alpha_block.asm': { comments: { 33000: { text: 'loads one', expect: 'LDA #$01' } } } }, true).value;
            assert.equal(r.ok, true, r.errors.join('\n'));
        } finally { p.cleanup(); }
    });
});

describe('literal rewrites (combat_collision style: $8000 becomes $0080)', () => {
    const literal = (extra: object) => ({ 'engine/combat_like.asm': extra });

    test('a comment, a part note and a block note that contain the literal are refused', () => {
        const p = makeProject();
        try {
            const c = run(p.root, literal({ comments: { 50000: 'loads $8000' } })).value;
            assert.equal(c.ok, false);
            assert.match(c.errors.join('\n'), /comment \{50000\}: text contains '\$8000', which transform rule #1 of block 'combat_like' rewrites to '\$0080' everywhere in the block/);
            const pn = run(p.root, literal({ partNotes: { CombatMain: 'mask $8000' } })).value;
            assert.match(pn.errors.join('\n'), /part note 'CombatMain': text contains '\$8000'/);
            const bn = run(p.root, literal({ blockNote: 'mask $8000' })).value;
            assert.match(bn.errors.join('\n'), /block note: text contains '\$8000'/);
        } finally { p.cleanup(); }
    });

    test('the value the build produces is accepted', () => {
        const p = makeProject();
        try {
            const r = run(p.root, literal({ comments: { 50000: 'loads $0080' }, blockNote: 'mask $0080' }), true).value;
            assert.equal(r.ok, true, r.errors.join('\n'));
        } finally { p.cleanup(); }
    });

    test('the same text in a block without the rule is accepted, and a dead transform key (no such block) guards nothing', () => {
        const p = makeProject();
        try {
            const r = run(p.root, { 'engine/alpha_block.asm': { comments: { 33000: 'mask $8000' } } }, true).value;
            assert.equal(r.ok, true, r.errors.join('\n'));
            const guard = TransformGuard.load(p.project, new Set(['combat_like']));
            assert.equal(guard.block('no_such_block'), undefined);
            assert.deepEqual(guard.blockNames, ['combat_like']);
        } finally { p.cleanup(); }
    });
});

describe('rename rules', () => {
    test('a part note written for the new name is stored under the old name, with a warning', () => {
        const p = makeProject();
        try {
            const { value } = run(p.root, { 'engine/rename_like.asm': { partNotes: { sub2_0B9CE8: 'about the renamed label' } } });
            assert.equal(value.ok, true, value.errors.join('\n'));
            assert.ok(value.warnings.some(w => /part note 'sub2_0B9CE8' is stored under 'sub_0B9CE8'/.test(w)));
            const stored = readNotes(p.root, 'partNotes', 0);
            assert.equal(stored.sub_0B9CE8, 'about the renamed label');
            assert.equal('sub2_0B9CE8' in stored, false);
            // and the check accepts it
            const c = quiet(() => runCheck(p.project)).value;
            assert.deepEqual(c.errors, []);
        } finally { p.cleanup(); }
    });

    test('a part note on an ordinary label is stored under that label', () => {
        const p = makeProject();
        try {
            const { value } = run(p.root, { 'engine/alpha_block.asm': { partNotes: { AlphaLoop: 'spins' } } });
            assert.equal(value.ok, true, value.errors.join('\n'));
            assert.equal(readNotes(p.root, 'partNotes', 0).AlphaLoop, 'spins');
        } finally { p.cleanup(); }
    });
});

describe('regression: what merge did before the guard', () => {
    test('re-applying the stored comment changes nothing', () => {
        const p = makeProject();
        try {
            const before = snapshotNotes(p.root);
            const { value, out } = run(p.root, { 'engine/alpha_block.asm': { comments: { 33002: { text: 'stores the flag', expect: 'STA $10' } } } });
            assert.equal(value.ok, true, value.errors.join('\n'));
            assert.match(out, /comments \+0 ~0 -0 =1/);
            assert.deepEqual(value.notesFilesChanged, []);
            assert.equal(snapshotNotes(p.root), before);
        } finally { p.cleanup(); }
    });

    test('a comment, a part note and a block note are written and verified', () => {
        const p = makeProject();
        try {
            const { value } = run(p.root, {
                'engine/beta_block.asm': { blockNote: 'new', partNotes: { BetaMain: 'main' }, comments: { 70001: { text: 'returns', expect: 'RTL' } } },
            });
            assert.equal(value.ok, true, value.errors.join('\n'));
            assert.equal(readNotes(p.root, 'blockNotes', 1).beta_block, 'new');
            assert.equal(readNotes(p.root, 'partNotes', 1).BetaMain, 'main');
            assert.equal(readNotes(p.root, 'comments', 1)['70001'], 'returns');
        } finally { p.cleanup(); }
    });
});

describe('transform-guard helpers', () => {
    test('literalOfKey: plain text un-escaped, regex syntax null', () => {
        assert.equal(literalOfKey('\\$8000'), '$8000');
        assert.equal(literalOfKey('sub_0B9CE8'), 'sub_0B9CE8');
        assert.equal(literalOfKey('a\\sb'), null);
        assert.equal(literalOfKey('(a|b)'), null);
        assert.equal(literalOfKey(''), null);
    });

    test('parseRule: multi-line, label-spanning, rename and literal-rewrite flags', () => {
        const swap = parseRule(1, 'x(diary_band_empty\\s\\[\\s*\\])\\s*(diary_band_slot1\\s\\[[^\\]]*\\])', '$2$1');
        assert.equal(swap.multiLine, true);
        assert.deepEqual(swap.labels, ['diary_band_empty', 'diary_band_slot1']);
        const rename = parseRule(2, 'sub_0B9CE8', 'sub2_0B9CE8');
        assert.equal(rename.renameFrom, 'sub_0B9CE8');
        assert.equal(rename.renameTo, 'sub2_0B9CE8');
        const same = parseRule(3, '\\$8000', '$$8000');
        assert.equal(same.rewritesLiteral, false);
        const rewrite = parseRule(4, '\\$8000', '$$0080');
        assert.equal(rewrite.rewritesLiteral, true);
        const group = parseRule(5, '\\$8000', '$1');
        assert.equal(group.rewritesLiteral, true);
    });
});

describe('detectBankDetailed: which of the six strategies decides', () => {
    const names = new Map([['NamedFile', 7], ['TopLabel', 8]]);
    const db = new Map([['in_db', 3]]);

    test('strategies 1 to 6 in order', () => {
        assert.deepEqual(detectBankDetailed(['?BANK 0A', 'x'], 'in_db', names, db, 'Hi'), { bank: 10, strategy: 1 });
        assert.deepEqual(detectBankDetailed(['x'], 'in_db', names, db, 'Hi'), { bank: 3, strategy: 2 });
        assert.deepEqual(detectBankDetailed(['JSL code_050000'], 'other', names, db, 'Hi'), { bank: 5, strategy: 3 });
        assert.deepEqual(detectBankDetailed(['NOP ; {131072}'], 'other', names, db, 'Hi'), { bank: 2, strategy: 4 });
        assert.deepEqual(detectBankDetailed(['NOP'], 'NamedFile', names, db, 'Hi'), { bank: 7, strategy: 5 });
        assert.deepEqual(detectBankDetailed(['TopLabel {'], 'other', names, db, 'Hi'), { bank: 8, strategy: 6 });
        assert.equal(detectBankDetailed(['NOP'], 'other', names, db, 'Hi'), null);
    });

    test('a sprite map name resolves through the block name', () => {
        assert.deepEqual(detectBankDetailed(['x'], 'in_db.sprite', names, db, 'Hi'), { bank: 3, strategy: 2 });
    });
});

describe('loadDbStartLookup', () => {
    test('blocks.json (single start, lowest part start) and files.json (group / scene / file)', () => {
        const p = makeProject();
        try {
            writeJson(p.root, 'db-us/blocks.json', { g: { single: { start: 100, end: 120, type: 'Code' }, multi: { parts: { b: { start: 300 }, a: { start: 200 } } } } });
            writeJson(p.root, 'db-us/files.json', { g: { scene: { sprite_x: { start: 70000, end: 70010, type: 'Sprite' } } } });
            const m = loadDbStartLookup(join(p.root, 'db-us'));
            assert.equal(m.get('single'), 100);
            assert.equal(m.get('multi'), 200);
            assert.equal(m.get('sprite_x'), 70000);
        } finally { p.cleanup(); }
    });
});
