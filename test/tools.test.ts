/** Project configuration, command line, names, audit, address arithmetic and the asm index. */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as core from '@gaialabs/core';
import { runAudit } from '../src/audit/audit.ts';
import { addressing, placementOf } from '../src/blocks/blocks-verify.ts';
import { loadAsmTree } from '../src/lib/asm-index.ts';
import { bankFromDirective } from '../src/lib/notes-common.ts';
import { applyNames, checkNames } from '../src/notes/names.ts';
import { resolveProject } from '../src/project.ts';
import { makeProject, quiet, readNotes, readText, writeJson, writeText } from './helpers.ts';
import type { TestProject } from './helpers.ts';

const PKG = join(import.meta.dirname, '..');
const withProject = (fn: (p: TestProject) => void, config = {}) => () => {
    const p = makeProject(config);
    try { fn(p); } finally { p.cleanup(); }
};

describe('project configuration', () => {
    const load = () => { throw new Error('not called'); };

    test('the default region has plain folder names, another region gets its suffix', withProject(({ root }) => {
        writeJson(root, 'jp/config.json', { memoryMode: 'Lo' });
        const config = { core, defaultRegion: 'us', regions: { us: { db: 'db-us', load }, jp: { db: 'jp', load } } };
        const us = resolveProject(root, config), jp = resolveProject(root, config, 'jp');
        assert.deepEqual([us.extracted, us.namesIndex, us.bankShift, us.commands.extractTagged], ['extracted', 'src/names.ts', 16, 'npm run extract:lt']);
        assert.deepEqual([jp.extracted, jp.namesIndex, jp.bankShift, jp.commands.extractTagged], ['extracted-jp', 'src/names-jp.ts', 15, 'npm run extract-jp:lt']);
        assert.equal(jp.notesDir, join(root, 'notes-jp'));
        assert.throws(() => resolveProject(root, config, 'eu'), /unknown region 'eu' \(configured: us, jp\)/);
    }));

    test('a memory mode the tools do not know is refused', withProject(({ root }) => {
        writeJson(root, 'db-us/config.json', { memoryMode: 'ExHi' });
        assert.throws(() => resolveProject(root, { core, defaultRegion: 'us', regions: { us: { db: 'db-us', load } } }), /memoryMode must be "Lo" or "Hi"/);
    }));

    test('a missing ROM says how to set it', withProject(({ root }) => {
        const p = resolveProject(root, { core, defaultRegion: 'us', regions: { us: { db: 'db-us', load, rom: { env: 'GAIA_TEST_NO_ROM', fallback: 'rebuilt/x.sfc' } } } });
        assert.throws(() => p.romPath(), /set GAIA_TEST_NO_ROM .* or put it at rebuilt\/x\.sfc/);
        writeText(root, 'rebuilt/x.sfc', '');
        assert.equal(p.romPath(), join(root, 'rebuilt', 'x.sfc'));
    }));
});

describe('memory modes', () => {
    test('?BANK to storage bank', () => {
        assert.equal(bankFromDirective('0A', 'Hi'), 0x0A);
        assert.equal(bankFromDirective('0B', 'Lo'), 0x05);
        assert.equal(bankFromDirective('8B', 'Lo'), 0x05);
    });

    test('LoROM addresses', () => {
        const a = addressing('Lo');
        assert.equal(a.fileOffset(0x03F0C0), 0x1F0C0);
        assert.equal(a.fileOffset(0x030000), -1);
        assert.equal(a.longAddress(0x1F0C0), '03F0C0');
        assert.equal(a.nearAddress(0x194), '8194');
    });

    test('HiROM addresses: both spellings give one offset, WRAM and registers give none', () => {
        const a = addressing('Hi');
        assert.equal(a.fileOffset(0xC18000), 0x18000);
        assert.equal(a.fileOffset(0x818000), 0x18000);
        assert.equal(a.fileOffset(0xC10010), 0x10010);
        assert.equal(a.fileOffset(0x812100), -1);
        assert.equal(a.fileOffset(0x7E8000), -1);
        assert.equal(a.longAddress(0x18000), 'C18000');
        assert.equal(a.nearAddress(0x10010), '0010');
    });

    test('the bank pin follows the bank size', () => {
        const blocks = { g: { b: { parts: { p: { start: 0x18000, end: 0x18010 } } } } };
        assert.equal(placementOf(blocks, 15).get('b')!.bank, 3);
        assert.equal(placementOf(blocks, 16).get('b')!.bank, 1);
    });
});

describe('names', () => {
    const NAMES_TS = "import bank03 from '../db-us/names/bank03.json' with { type: 'json' };\n\nconst bankNames: Record<string, string>[] = [\n    bank03,\n];\n";
    const rename = [{ address: 33000, old: 'AlphaMain', new: 'AlphaEntry' }];

    test('a rename moves the note key, rewrites docs and imports the new bank file', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeText(root, 'docs/a.md', 'AlphaMain runs first; AlphaMainLoop does not.\n');
        writeJson(root, 'notes/partNotes/bank00.json', { AlphaMain: 'AlphaMain is the entry.' });
        const spec = writeJson(root, 'spec.json', rename);
        assert.equal(quiet(() => applyNames(project, spec, { dryRun: true })).value.ok, true);
        assert.equal(readText(root, 'src/names.ts'), NAMES_TS, 'a dry run writes nothing');

        const { value } = quiet(() => applyNames(project, spec));
        assert.deepEqual(value.errors, []);
        assert.equal(readText(root, 'docs/a.md'), 'AlphaEntry runs first; AlphaMainLoop does not.\n');
        assert.deepEqual(readNotes(root, 'partNotes', 0), { AlphaEntry: 'AlphaEntry is the entry.' });
        assert.match(readText(root, 'src/names.ts'), /import bank00 from '\.\.\/db-us\/names\/bank00\.json'/);
        assert.equal(quiet(() => checkNames(project)).value, true);
    }));

    test('folders outside the project follow a rename unless localOnly is set', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeText(root, 'other/b.md', 'AlphaMain\n');
        const spec = writeJson(root, 'spec.json', rename);
        quiet(() => applyNames(project, spec, { dryRun: true, localOnly: true }));
        const local = quiet(() => applyNames(project, spec, { dryRun: true, localOnly: true })).value;
        const all = quiet(() => applyNames(project, spec, { dryRun: true })).value;
        assert.ok(!local.filesChanged.includes('other/b.md'));
        assert.ok(all.filesChanged.includes('other/b.md'));
    }, { relatedDirs: ['other'] }));

    test('an old label that is not in the extraction is refused', withProject(({ root, project }) => {
        const spec = writeJson(root, 'spec.json', [{ address: 33000, old: 'Nope', new: 'AlphaEntry' }]);
        assert.match(quiet(() => applyNames(project, spec)).value.errors.join('\n'), /old label 'Nope' is not defined in extracted\//);
    }));
});

describe('RAM names', () => {
    const NAMES_TS = "import bank03 from '../db-us/names/bank03.json' with { type: 'json' };\n\nconst bankNames: Record<string, string>[] = [\n    bank03,\n];\n";

    test('a RAM name is added, renamed in every printed form, and checked', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeJson(root, 'db-us/mnemonics.json', { '4624': 'old_seed' });
        writeText(root, 'docs/ram.md', 'old_seed, D_old_seed and F_old_seed; old_seeds is another word.\n');
        const twice = writeJson(root, 'twice.json', [
            { ram: '$1207', old: null, new: 'random_min' },
            { ram: 4615, old: null, new: 'random_low' },
        ]);
        assert.match(quiet(() => applyNames(project, twice)).value.errors.join('\n'), /RAM \$1207 appears twice/);
        const wrongOld = writeJson(root, 'wrong.json', [{ ram: '$1210', old: 'seed', new: 'random_seed' }]);
        assert.match(quiet(() => applyNames(project, wrongOld)).value.errors.join('\n'), /is named 'old_seed'/);
        writeJson(root, 'db-us/mnemonics.json', { '4624': 'old_seed', '4625': 'alpha_block' });
        const label = writeJson(root, 'label.json', [{ ram: '$1211', old: 'alpha_block', new: 'alphaRam' }]);
        assert.match(quiet(() => applyNames(project, label)).value.errors.join('\n'), /'alpha_block' is also a label or block name/);
        writeJson(root, 'db-us/mnemonics.json', { '4624': 'old_seed' });
        const prefixed = writeJson(root, 'prefixed.json', [{ ram: '$1211', old: null, new: 'D_step' }]);
        assert.match(quiet(() => applyNames(project, prefixed)).value.errors.join('\n'), /starts with D_, F_ or FL_/);

        const ok = writeJson(root, 'ok.json', [
            { ram: '$1207', old: null, new: 'random_min' },
            { ram: '$1210', old: 'old_seed', new: 'random_seed' },
        ]);
        const { value } = quiet(() => applyNames(project, ok));
        assert.deepEqual(value.errors, []);
        assert.deepEqual(JSON.parse(readText(root, 'db-us/mnemonics.json')), { '4615': 'random_min', '4624': 'random_seed' });
        assert.equal(readText(root, 'docs/ram.md'), 'random_seed, D_random_seed and F_random_seed; old_seeds is another word.\n');
        assert.equal(quiet(() => checkNames(project)).value, true);
        // applying it again changes nothing
        assert.deepEqual(quiet(() => applyNames(project, ok)).value.filesChanged, []);
    }));

    test('an offset name needs its base and follows a rename of it', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeJson(root, 'db-us/mnemonics.json', { '4253': 'region_word', '4255': 'area_109f' });
        writeText(root, 'docs/ram.md', 'region_word and area_109f, D_area_109f.\n');
        const noBase = writeJson(root, 'nobase.json', [{ ram: '$10A0', old: null, new: 'storyFlags+3' }]);
        assert.match(quiet(() => applyNames(project, noBase)).value.errors.join('\n'), /needs 'storyFlags' at \$109D, which is 'region_word'/);
        const ok = writeJson(root, 'ok.json', [
            { ram: '$109D', old: 'region_word', new: 'storyFlags' },
            { ram: '$109F', old: 'area_109f', new: 'storyFlags+2' },
            { ram: '$10A0', old: null, new: 'storyFlags+3' },
        ]);
        const { value } = quiet(() => applyNames(project, ok));
        assert.deepEqual(value.errors, []);
        assert.deepEqual(JSON.parse(readText(root, 'db-us/mnemonics.json')), { '4253': 'storyFlags', '4255': 'storyFlags+2', '4256': 'storyFlags+3' });
        assert.equal(readText(root, 'docs/ram.md'), 'storyFlags and storyFlags+2, D_storyFlags+2.\n');
        assert.equal(quiet(() => checkNames(project)).value, true);
        // renaming the base carries its offset names along
        const base = writeJson(root, 'base.json', [{ ram: '$109D', old: 'storyFlags', new: 'storyBits' }]);
        assert.deepEqual(quiet(() => applyNames(project, base)).value.errors, []);
        assert.deepEqual(JSON.parse(readText(root, 'db-us/mnemonics.json')), { '4253': 'storyBits', '4255': 'storyBits+2', '4256': 'storyBits+3' });
        assert.equal(readText(root, 'docs/ram.md'), 'storyBits and storyBits+2, D_storyBits+2.\n');
        assert.equal(quiet(() => checkNames(project)).value, true);
    }));
});

describe('asm index and audit', () => {
    test('a string line continued with `\\` does not open a label', withProject(({ root }) => {
        writeText(root, 'tree/g/s.asm', '---------------------------------------------\ntext_a `one\\\nlooks_like [a label\\\nend`\n---------------------------------------------\ntext_b `two`\n');
        assert.deepEqual([...loadAsmTree(join(root, 'tree')).labels.keys()], ['text_a', 'text_b']);
    }));

    test('the audit reads the fixture and writes its JSON report', withProject(({ root, project }) => {
        const { value } = quiet(() => runAudit(project, { json: join(root, 'audit.json') }));
        assert.equal(value, true);
        assert.equal(JSON.parse(readText(root, 'audit.json')).files, 7);
    }));
});

describe('command line', () => {
    const cli = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [join(PKG, 'src', 'cli.ts'), ...args], { cwd, encoding: 'utf-8' });
    const configured = (fn: (p: TestProject) => void) => withProject(p => {
        const url = (path: string) => JSON.stringify(pathToFileURL(join(PKG, path)).href);
        writeText(p.root, 'gaia.config.mjs', `import * as core from ${url('node_modules/@gaialabs/core/dist/index.mjs')};\nexport default { core, defaultRegion: 'us', regions: { us: { db: 'db-us', load() { throw new Error('unused'); } } } };\n`);
        fn(p);
    });

    test('the project is found from a folder below it', configured(({ root }) => {
        mkdirSync(join(root, 'docs', 'deep'), { recursive: true });
        const r = cli(join(root, 'docs', 'deep'), 'merge', '--check');
        assert.equal(r.status, 0, r.stderr);
        assert.match(r.stdout, /against 7 extracted files/);
    }));

    test('--bank NN and --bank=NN give the same report; a bad value exits 1', configured(({ root }) => {
        const a = cli(root, 'merge', '--check', '--bank', '00'), b = cli(root, 'merge', '--check', '--bank=00');
        assert.match(a.stdout, /Checked bank 00 of /);
        assert.equal(a.stdout, b.stdout);
        const bad = cli(root, 'merge', '--check', '--bank=ZZ');
        assert.equal(bad.status, 1);
        assert.match(bad.stderr, /got 'ZZ'/);
    }));

    test('an unknown flag stops the run instead of being ignored', configured(({ root }) => {
        const spec = writeJson(root, 'spec.json', { 'engine/alpha_block.asm': { blockNote: 'changed' } });
        const r = cli(root, 'merge', spec, '--dry-rum');
        assert.equal(r.status, 1);
        assert.match(r.stderr, /--dry-rum/);
        assert.equal(readNotes(root, 'blockNotes', 0).alpha_block, 'Alpha block note.');
    }));

    test('missing arguments, a missing config and unknown commands exit 1', configured(({ root }) => {
        assert.match(cli(root, 'merge').stderr, /merge --check \[--bank NN\] \| merge --prune/);
        assert.equal(cli(root, 'merge').status, 1);
        assert.equal(cli(root, 'nope').status, 1);
        assert.match(cli(join(root, '..'), 'audit').stderr, /No gaia\.config\.ts/);
    }));

    test('every command has a help section', () => {
        for (const name of ['audit', 'names', 'merge', 'blocks']) {
            const r = cli(PKG, 'help', name);
            assert.equal(r.status, 0, name);
            assert.ok(r.stdout.startsWith(`## ${name}\n`), name);
        }
    });
});
