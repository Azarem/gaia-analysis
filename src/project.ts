/**
 * Project configuration: what the tools have to know about one baserom repository.
 *
 * A baserom has a `gaia.config.ts` in its root whose default export is `defineProject({ ... })`. `resolveProject`
 * turns one region of it into the `Project` that every tool takes as its first argument.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ByteExactOptions, DbGameRomModule } from '@gaialabs/core';

export type GaiaCore = typeof import('@gaialabs/core');
export type MemoryMode = 'Lo' | 'Hi';

export interface RegionConfig {
    /** Database folder with blocks.json, files.json, config.json and names/ (`us`, `db-us`, `jp`, `eu`). */
    db: string;
    /** The game module (`db` of the baserom's src/index.ts). Only called by tools that extract or rebuild. */
    load(): DbGameRomModule | Promise<DbGameRomModule>;
    /** Extracted tree. Default `extracted`; `extracted-<region>` for a region that is not the default one. */
    extracted?: string;
    /** Notes folder. Default `notes`; `notes-<region>` for a region that is not the default one. */
    notes?: string;
    /** Patch folder assembled on top of the extracted tree. Default `baserom`; `baserom-<region>` for another region. */
    baserom?: string;
    /** Source file that imports every names/bankNN.json. Default `src/names.ts`; `src/names-<region>.ts` for another region. */
    namesIndex?: string;
    /** Where the ROM is: an environment variable (also read from .env.local), then a path relative to the project. */
    rom?: { env?: string; fallback?: string };
    /** Commands named in messages. Default `npm run extract`, `extract:lt`, `rebuild`; with `-<region>` for another region. */
    commands?: Partial<Commands>;
    /**
     * `mapping` of the region's byte-exact test (gaia-core `testByteExact`), for a ROM whose asm is not exact; the same
     * value as the project's own `npm test` passes. `blocks` runs the test before and after a change.
     */
    byteExact?: ByteExactOptions;
}

export interface Commands { extract: string; extractTagged: string; rebuild: string }

export interface ProjectConfig {
    /** `import * as core from '@gaialabs/core'` in the baserom, so that the tools use the same core as its builds. */
    core: GaiaCore;
    defaultRegion: string;
    regions: Record<string, RegionConfig>;
    /** Folders (relative to the project) whose text follows a rename. The database folder is always included. Default `baserom` and `docs`. */
    textDirs?: string[];
    /** Folders outside the project whose text follows a label rename (skipped with `names --local-only`). */
    relatedDirs?: string[];
    blocks?: {
        /**
         * Compare references by address instead of by text when a regroup changes how the extractor writes them.
         * Off by default: the strict comparison refuses such a regroup. Use it only when the ROM rebuilds
         * byte-identical, which is then required.
         */
        tolerantReferences?: boolean;
    };
}

export interface Project {
    root: string;
    region: string;
    core: GaiaCore;
    memoryMode: MemoryMode;
    /** log2 of the size of a SNES bank in the file: 15 for LoROM, 16 for HiROM. */
    bankShift: 15 | 16;
    /** Folder names as configured (for messages) and as absolute paths. */
    db: string;
    dbDir: string;
    namesDir: string;
    extracted: string;
    extractedDir: string;
    notesDir: string;
    baseromDir: string;
    namesIndex: string;
    namesIndexPath: string;
    textDirs: string[];
    relatedDirs: string[];
    commands: Commands;
    /** What a command of this package needs after `--` to act on this region: empty for the default region. */
    regionFlag: string;
    tolerantReferences: boolean;
    /** `mapping` of the byte-exact test (RegionConfig.byteExact) */
    byteExact?: ByteExactOptions;
    /** Path of the ROM. Throws with the ways to set it when there is none. */
    romPath(): string;
    loadDb(): Promise<DbGameRomModule>;
}

/** Identity function that gives `gaia.config.ts` its types. */
export function defineProject(config: ProjectConfig): ProjectConfig {
    return config;
}

export function resolveProject(root: string, config: ProjectConfig, regionName?: string): Project {
    const region = regionName ?? config.defaultRegion;
    const r = Object.hasOwn(config.regions, region) ? config.regions[region] : undefined;
    if (!r) throw new Error(`unknown region '${region}' (configured: ${Object.keys(config.regions).join(', ')})`);
    const suffix = region === config.defaultRegion ? '' : `-${region}`;
    root = resolve(root);
    const abs = (p: string) => resolve(root, p);

    const dbDir = abs(r.db);
    const configPath = join(dbDir, 'config.json');
    if (!existsSync(configPath)) throw new Error(`${r.db}/config.json does not exist (region '${region}', 'db' in the project config)`);
    const { memoryMode } = JSON.parse(readFileSync(configPath, 'utf-8')) as { memoryMode?: string };
    if (memoryMode !== 'Lo' && memoryMode !== 'Hi') throw new Error(`${r.db}/config.json: memoryMode must be "Lo" or "Hi", got ${JSON.stringify(memoryMode)}`);

    const extracted = r.extracted ?? `extracted${suffix}`;
    const namesIndex = r.namesIndex ?? `src/names${suffix}.ts`;
    const baserom = r.baserom ?? `baserom${suffix}`;
    return {
        root,
        region,
        core: config.core,
        memoryMode,
        bankShift: memoryMode === 'Lo' ? 15 : 16,
        db: r.db,
        dbDir,
        namesDir: join(dbDir, 'names'),
        extracted,
        extractedDir: abs(extracted),
        notesDir: abs(r.notes ?? `notes${suffix}`),
        baseromDir: abs(baserom),
        namesIndex,
        namesIndexPath: abs(namesIndex),
        textDirs: [...new Set([...(config.textDirs ?? [baserom, 'docs']), r.db].map(abs))],
        relatedDirs: (config.relatedDirs ?? []).map(abs),
        commands: {
            extract: `npm run extract${suffix}`,
            extractTagged: `npm run extract${suffix}:lt`,
            rebuild: `npm run rebuild${suffix}`,
            ...r.commands,
        },
        regionFlag: suffix && ` --region=${region}`,
        tolerantReferences: config.blocks?.tolerantReferences ?? false,
        byteExact: r.byteExact,
        romPath() {
            const fromEnv = r.rom?.env ? process.env[r.rom.env] : undefined;
            if (fromEnv) return fromEnv;
            if (r.rom?.fallback && existsSync(abs(r.rom.fallback))) return abs(r.rom.fallback);
            throw new Error(`no ROM for region '${region}': ${[r.rom?.env && `set ${r.rom.env} (for example in .env.local)`, r.rom?.fallback && `put it at ${r.rom.fallback}`].filter(Boolean).join(' or ') || "add 'rom' to the project config"}`);
        },
        loadDb: async () => r.load(),
    };
}

export const CONFIG_FILES = ['gaia.config.ts', 'gaia.config.mjs', 'gaia.config.js'];

/** The nearest folder at or above `from` that has a project config. */
export function findProjectRoot(from: string): string | null {
    for (let dir = resolve(from); ; dir = dirname(dir)) {
        if (CONFIG_FILES.some(f => existsSync(join(dir, f)))) return dir;
        if (dirname(dir) === dir) return null;
    }
}

/** Load the project config at `root` (and `.env.local`, whose values do not replace variables already set). */
export async function loadProject(root: string, region?: string): Promise<Project> {
    const file = CONFIG_FILES.map(f => join(root, f)).find(existsSync);
    if (!file) throw new Error(`no ${CONFIG_FILES[0]} in ${root}`);
    const env = join(root, '.env.local');
    if (existsSync(env)) process.loadEnvFile(env);
    const config = (await import(pathToFileURL(file).href)).default as ProjectConfig | undefined;
    if (!config?.regions || !config.core) throw new Error(`${file}: the default export must be defineProject({ core, defaultRegion, regions })`);
    return resolveProject(root, config, region);
}

/** Path relative to the project, with `/` separators (for messages). */
export const relPath = (project: Project, path: string) => relative(project.root, path).split(sep).join('/');
