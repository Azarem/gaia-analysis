#!/usr/bin/env node
/** Command line of @gaialabs/analysis. The commands and their spec formats are described in AGENTS.md (`help <command>`). */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { ParseArgsConfig } from 'node:util';
import { CONFIG_FILES, findGameFolder, findProjectRoot, loadGameProject, loadProject } from './project.ts';
import type { Project } from './project.ts';
import { merge } from './notes/merge.ts';
import { mergeCheckCli, pruneNotes } from './notes/merge-check.ts';
import { applyNames, checkNames } from './notes/names.ts';
import { runAudit } from './audit/audit.ts';
import { applyBlocks } from './blocks/blocks-edit.ts';

type Values = Record<string, string | boolean | undefined>;
interface Command {
    usage: string;
    summary: string;
    options: NonNullable<ParseArgsConfig['options']>;
    /** Returns whether the command succeeded, or null when the arguments do not fit the usage. */
    run(project: Project, args: string[], values: Values): boolean | null | Promise<boolean | null>;
}

const flag = { type: 'boolean' } as const, text = { type: 'string' } as const;
const str = (v: string | boolean | undefined) => (typeof v === 'string' ? v : undefined);

const COMMANDS: Record<string, Command> = {
    audit: {
        usage: 'audit [--blocks] [--group=<name>] [--block=<name>] [--matrix] [--top=N] [--json=<path>]',
        summary: 'report coverage, fan-in and cross-file references (read-only)',
        options: { blocks: flag, group: text, block: text, matrix: flag, top: text, json: text },
        run(project, args, v) {
            const top = v.top === undefined ? undefined : Number(v.top);
            if (args.length > 0 || (top !== undefined && (!Number.isInteger(top) || top < 1))) return null;
            return runAudit(project, { group: str(v.group), block: str(v.block), blocks: v.blocks === true, matrix: v.matrix === true, top, json: str(v.json) });
        },
    },
    names: {
        usage: 'names <spec.json> [--dry-run] [--local-only] | names --check',
        summary: 'add or rename labels everywhere they are mentioned',
        options: { check: flag, 'dry-run': flag, 'local-only': flag },
        run(project, args, v) {
            if (v.check) return args.length > 0 ? null : checkNames(project);
            return args.length !== 1 ? null : applyNames(project, args[0], { dryRun: v['dry-run'] === true, localOnly: v['local-only'] === true }).ok;
        },
    },
    merge: {
        usage: 'merge <spec.json> [--dry-run] | merge --check [--bank NN] | merge --prune <orphans.json> [--dry-run]',
        summary: 'write block notes, part notes and comments; check or prune the stored ones',
        options: { check: flag, bank: text, prune: flag, 'dry-run': flag },
        run(project, args, v) {
            if (v.check) return args.length > 0 || v.prune ? null : mergeCheckCli(project, str(v.bank));
            if (args.length !== 1 || v.bank !== undefined) return null;
            const options = { dryRun: v['dry-run'] === true };
            return (v.prune ? pruneNotes(project, args[0], options) : merge(project, args[0], options)).ok;
        },
    },
    blocks: {
        usage: 'blocks <spec.json> [--dry-run]',
        summary: 'regroup, cut, retype and rename blocks, verified by a scratch rebuild',
        options: { 'dry-run': flag },
        async run(project, args, v) {
            return args.length !== 1 ? null : (await applyBlocks(project, args[0], { dryRun: v['dry-run'] === true })).ok;
        },
    },
};

const COMMON = { project: text, game: text, region: text, 'allow-code': flag, help: { type: 'boolean', short: 'h' } } as const;

function printHelp(name?: string): boolean {
    if (name !== undefined) {
        const guide = readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf-8').replace(/\r\n/g, '\n');
        const section = guide.split(/^(?=## )/m).find(s => s.startsWith(`## ${name}\n`));
        if (section) { console.log(section.trim()); return true; }
        console.error(`Unknown command: ${name}`);
    }
    const lines = Object.entries(COMMANDS).map(([n, c]) => `  ${n.padEnd(8)} ${c.summary}`);
    (name === undefined ? console.log : console.error)(`Usage: gaia-analysis <command> [options]\n\n${lines.join('\n')}\n  help     help <command> prints the options and the spec format\n\nOptions of every command: --project=<dir> (default: the nearest folder with gaia.config.ts), --region=<name>\nIn a repository with games/<id>/game.json: --game=<id> --region=<name>, --allow-code for a game that contains code`);
    return name === undefined;
}

async function main(argv: string[]): Promise<boolean> {
    const [name, ...rest] = argv;
    if (name === undefined || name === '--help' || name === '-h') return printHelp();
    if (name === 'help') return printHelp(rest[0]);
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
    if (!command) return printHelp(name);

    const usage = (message?: string) => { console.error(`${message ? `${message}\n` : ''}Usage: ${command.usage}\nDetails: help ${name}`); return false; };
    let parsed;
    try { parsed = parseArgs({ args: rest, options: { ...COMMON, ...command.options }, allowPositionals: true }); } catch (e) { return usage((e as Error).message); }
    const values = parsed.values as Values;
    if (values.help) return printHelp(name);

    const from = str(values.project) ?? process.cwd(), id = str(values.game), region = str(values.region);
    let project: Project;
    const root = id === undefined ? str(values.project) ?? findProjectRoot(from) : null;
    const game = id !== undefined || root === null || !CONFIG_FILES.some(f => existsSync(join(root, f))) ? findGameFolder(from, id) : null;
    if (game !== null) project = await loadGameProject(game, { region, allowCode: values['allow-code'] === true });
    else if (id !== undefined) { console.error(`There is no games/${id}/game.json in this folder or above it.`); return false; }
    else if (root === null) { console.error('No gaia.config.ts in this folder or above it; use --project=<dir>, or --game=<id> in a repository with game folders.'); return false; }
    else project = await loadProject(root, region);
    const ok = await command.run(project, parsed.positionals, values);
    return ok ?? usage();
}

main(process.argv.slice(2)).then(
    ok => { if (!ok) process.exitCode = 1; },
    error => { console.error(`Error: ${error instanceof Error ? error.message : error}`); process.exitCode = 1; },
);
