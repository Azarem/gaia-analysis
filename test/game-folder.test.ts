/** Game folders (game.json) as projects, and the record of renames in aliases.json. */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addAliases } from '../src/lib/aliases.ts';
import { applyNames, checkNames } from '../src/notes/names.ts';
import { findGameFolder, loadGameProject } from '../src/project.ts';
import { FIXTURE, quiet, readText, writeJson, writeText } from './helpers.ts';

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const SHA = 'a'.repeat(40), GAME = 'games/mini';

async function withGame(fn: (root: string) => Promise<void> | void) {
    const root = mkdtempSync(join(tmpdir(), 'gaia-analysis-game-'));
    try {
        cpSync(join(FIXTURE, 'db-us'), join(root, GAME, 'regions/us'), { recursive: true });
        cpSync(join(FIXTURE, 'notes'), join(root, GAME, 'notes/us'), { recursive: true });
        cpSync(join(FIXTURE, 'extracted'), join(root, 'local/mini/extracted/us'), { recursive: true });
        writeJson(root, `${GAME}/regions/us/fileTypes.json`, { Bitmap: { extension: 'bin', type: 'Binary' } });
        writeJson(root, `${GAME}/regions/jp/config.json`, { gameTitle: 'JP' });
        writeJson(root, `${GAME}/game.json`, { format: 1, id: 'mini', title: 'Mini', version: '0.1.0', credits: [], regions: { us: { sha1: SHA }, jp: { sha1: SHA, extends: 'us' } } });
        await fn(root);
    } finally { rmSync(root, { recursive: true, force: true }); }
}
const project = async (root: string, region = 'us') => loadGameProject(join(root, GAME), { region });
const aliases = (root: string) => JSON.parse(readText(root, `${GAME}/regions/us/aliases.json`));

describe('game folders', () => {
    test('paths come from game.json, and a region sees what it takes over', () => withGame(async root => {
        const us = await project(root), jp = await project(root, 'jp');
        assert.deepEqual([us.db, us.extracted, us.memoryMode, us.regionFlag], [`${GAME}/regions/us`, 'local/mini/extracted/us', 'Hi', ' --game=mini --region=us']);
        assert.deepEqual([jp.memoryMode, Object.keys(jp.fileTypes!)], ['Hi', ['Bitmap']]);
        assert.equal(jp.sharedNotes!.partNotes.AlphaMain, 'Alpha main part note.');
        assert.equal(jp.sharedNotes!.partNotes.sub_0B9CE8, undefined);
        assert.throws(() => us.romPath(), /set MINI_US_ROM/);
        mkdirSync(join(root, 'docs'));
        assert.equal(findGameFolder(join(root, 'docs'), 'mini'), join(root, GAME));
        assert.equal(findGameFolder(join(root, GAME, 'notes')), join(root, GAME));
    }));

    test('a rename needs no names index, and is recorded for mods', () => withGame(async root => {
        const p = await project(root);
        writeText(root, `${GAME}/patches/us/a.patch.asm`, 'JSL AlphaMain\n');
        const apply = (...entries: object[]) => quiet(() => applyNames(p, writeJson(root, 'local/spec.json', entries))).value;
        assert.deepEqual(apply({ address: 33000, old: 'AlphaMain', new: 'AlphaEntry' }).errors, []);
        assert.equal(readText(root, `${GAME}/patches/us/a.patch.asm`), 'JSL AlphaEntry\n');
        assert.deepEqual(aliases(root), { unreleased: { AlphaMain: 'AlphaEntry' } });
        assert.ok(existsSync(join(root, GAME, 'regions/us/names/bank00.json')));
        // a second rename points the name mods know at the newest one; the old name in aliases.json is not rewritten
        assert.deepEqual(apply({ address: 33000, old: 'AlphaEntry', new: 'AlphaStart' }).errors, []);
        assert.deepEqual(aliases(root), { unreleased: { AlphaMain: 'AlphaStart' } });
        // a name for something that had none is not a rename
        assert.deepEqual(apply({ address: 33010, old: null, new: 'BrandNew' }).errors, []);
        assert.deepEqual(aliases(root), { unreleased: { AlphaMain: 'AlphaStart' } });
        assert.equal(quiet(() => checkNames(p)).value, true);
    }));

    test('RAM names are recorded without the forms the extraction prints', () => withGame(async root => {
        writeJson(root, `${GAME}/regions/us/mnemonics.json`, { '4253': 'flags', '4255': 'flags+2' });
        const spec = writeJson(root, 'local/spec.json', [{ ram: '$109D', old: 'flags', new: 'storyFlags' }]);
        const p = await project(root);
        assert.deepEqual(quiet(() => applyNames(p, spec)).value.errors, []);
        assert.deepEqual(aliases(root), { unreleased: { flags: 'storyFlags' } });
    }));

    test('the command line finds a game by --game and from inside its folder', () => withGame(root => {
        const cli = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf-8' });
        const a = cli(root, 'merge', '--check', '--game=mini', '--region=us'), b = cli(join(root, GAME, 'notes'), 'merge', '--check', '--region=us');
        assert.equal(a.status, 0, a.stderr);
        assert.match(a.stdout, /against 7 extracted files/);
        assert.equal(a.stdout, b.stdout);
        assert.match(cli(root, 'audit', '--game=nope').stderr, /no games\/nope\/game\.json/);
        assert.match(cli(root, 'audit').stderr, /or --game=<id>/);
    }));
});

describe('aliases', () => {
    test('chains, swaps, renames back and released versions', () => withGame(root => {
        const path = writeJson(root, 'aliases.json', { unreleased: { a: 'b', x: 'y' }, '0.1.0': { b: 'old' } });
        const next = (renames: Record<string, string>) => { const t = addAliases(path, new Map(Object.entries(renames))); return t === null ? null : JSON.parse(t); };
        assert.deepEqual(next({ b: 'c' }), { unreleased: { a: 'c', x: 'y' }, '0.1.0': { b: 'old' } });
        assert.deepEqual(next({ b: 'a', y: 'x' }), { '0.1.0': { b: 'old' } });
        assert.deepEqual(next({ m: 'n', n: 'm' })?.unreleased, { a: 'b', m: 'n', n: 'm', x: 'y' });
        assert.equal(next({}), null);
    }));
});
