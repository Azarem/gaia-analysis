/**
 * Shared helpers for the notes tooling tests (`node --test test/`).
 *
 * `makeProject()` copies test/fixtures/mini into a temporary directory: every test that writes works on its own
 * copy.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as core from '@gaialabs/core';
import { saveJsonFile, serializeJson } from '../src/lib/notes-common.ts';
import { defineProject, resolveProject } from '../src/project.ts';
import type { Project, ProjectConfig } from '../src/project.ts';

export const FIXTURE = join(import.meta.dirname, 'fixtures', 'mini');

/** The fixture's configuration: one region `us` in `db-us/`. */
export function projectAt(root: string, config: Partial<ProjectConfig> = {}): Project {
    return resolveProject(root, defineProject({
        core, defaultRegion: 'us', regions: { us: { db: 'db-us', load: () => { throw new Error('the fixture has no game module'); } } }, ...config,
    }));
}

export interface TestProject {
    project: Project;
    root: string;
    cleanup(): void;
}

export function makeProject(config: Partial<ProjectConfig> = {}): TestProject {
    const root = mkdtempSync(join(tmpdir(), 'gaia-analysis-test-'));
    cpSync(FIXTURE, root, { recursive: true });
    return { root, project: projectAt(root, config), cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** Run `fn` with console.log / console.error captured (the tools print their whole report). */
export function quiet<T>(fn: () => T): { value: T; out: string } {
    const lines: string[] = [];
    const log = console.log, error = console.error;
    console.log = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
    console.error = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
    try {
        return { value: fn(), out: lines.join('\n') };
    } finally {
        console.log = log;
        console.error = error;
    }
}

export const bankFile = (bank: number) => `bank${bank.toString(16).toUpperCase().padStart(2, '0')}.json`;

export function notesPath(root: string, kind: 'blockNotes' | 'partNotes' | 'comments', bank: number): string {
    return join(root, 'notes', kind, bankFile(bank));
}

export function readNotes(root: string, kind: 'blockNotes' | 'partNotes' | 'comments', bank: number): Record<string, string> {
    const p = notesPath(root, kind, bank);
    return existsSync(p) ? JSON.parse(readFileSync(p, 'utf-8')) : {};
}

/** Add keys to a notes file with the repository's own serializer (so line numbers match what merge writes). */
export function addNotes(root: string, kind: 'blockNotes' | 'partNotes' | 'comments', bank: number, entries: Record<string, string>): void {
    const p = notesPath(root, kind, bank);
    saveJsonFile(p, { ...readNotes(root, kind, bank), ...entries });
}

export function writeText(root: string, rel: string, text: string): void {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text, 'utf-8');
}

export function writeJson(root: string, rel: string, value: unknown): string {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify(value, null, 2) + '\n', 'utf-8');
    return p;
}

export function readText(root: string, rel: string): string {
    return readFileSync(join(root, rel), 'utf-8');
}

/** Text of every notes file, for "nothing was written" assertions. */
export function snapshotNotes(root: string): string {
    const parts: string[] = [];
    for (const kind of ['blockNotes', 'partNotes', 'comments'] as const) {
        for (let bank = 0; bank < 32; bank++) {
            const p = notesPath(root, kind, bank);
            if (existsSync(p)) parts.push(`${kind}/${bankFile(bank)}\n${readFileSync(p, 'utf-8')}`);
        }
    }
    return parts.join('\n');
}

export { serializeJson };
