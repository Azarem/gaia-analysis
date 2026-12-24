/**
 * Project configuration: what the tools have to know about one baserom repository.
 *
 * A baserom has a `gaia.config.ts` in its root whose default export is `defineProject({ ... })`. `resolveProject`
 * turns one region of it into the `Project` that every tool takes as its first argument.
 *
 * A game folder (`game.json`, gaia-core `loadGameFolder`) needs no config: `loadGameProject` makes its `Project`.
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
    /** Null in a game folder: its names files are found by themselves */
    namesIndex: string | null;
    namesIndexPath: string | null;
    /** aliases.json, where renames are recorded for mods. Null in a project without one. */
    aliasesPath: string | null;
    /** File types of the region with those it takes over from another one. Null: <db>/fileTypes.json has them all. */
    fileTypes: Record<string, unknown> | null;
    /** Notes of the region with those it takes over from another one. Null: `notesDir` has them all. */
    sharedNotes: { blockNotes: Record<string, string>; partNotes: Record<string, string> } | null;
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
        aliasesPath: null,
        fileTypes: null,
        sharedNotes: null,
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

export interface GameProjectOptions {
    region?: string;
}

/** The game folder at or above `from`, or with `id` the folder `games/<id>` of the repository around `from`. */
export function findGameFolder(from: string, id?: string): string | null {
    for (let dir = resolve(from); ; dir = dirname(dir)) {
        const folder = id === undefined ? dir : join(dir, 'games', id);
        if (existsSync(join(folder, 'game.json'))) return folder;
        if (dirname(dir) === dir) return null;
    }
}

/**
 * One region of a game folder. Runs the code its game.json declares, as `loadProject` runs gaia.config.ts. Extracts and builds are in `local/` of the repository (gaia-core `gameWorkspace`).
 */
export async function loadGameProject(folder: string, options: GameProjectOptions = {}): Promise<Project> {
    const core: GaiaCore = await import('@gaialabs/core');
    if (!core.loadGameFolder) throw new Error('this @gaialabs/core cannot load game folders; it needs a newer version');
    folder = resolve(folder);
    const manifest = core.readGameManifest(folder);
    const names = Object.keys(manifest.regions), region = options.region ?? names[0];
    if (options.region === undefined && names.length > 1) console.log(`Region: ${region} (--region=${names.join('|')})`);
    const { root } = core.gameWorkspace(folder, region);
    const env = join(root, '.env.local');
    if (existsSync(env)) process.loadEnvFile(env);
    const { extractedDir, romVariable } = core.gameWorkspace(folder, region);   // again: .env.local may move local/

    const load = async () => (await core.loadGameFolder(folder, region, { allowCode: true })).module;
    const module = await load();
    const memoryMode = module.config.memoryMode as MemoryMode;
    const show = (path: string) => relative(root, path).split(sep).join('/');
    const dbDir = join(folder, 'regions', region), baseromDir = join(folder, 'patches', region);
    const target = root === folder ? region : `${manifest.id} ${region}`;
    const byteExact = join(dbDir, 'byteExact.json');
    return {
        root, region, core, memoryMode,
        bankShift: memoryMode === 'Lo' ? 15 : 16,
        db: show(dbDir), dbDir,
        namesDir: join(dbDir, 'names'),
        extracted: show(extractedDir), extractedDir,
        notesDir: join(folder, 'notes', region),
        baseromDir,
        namesIndex: null, namesIndexPath: null,
        aliasesPath: join(dbDir, 'aliases.json'),
        fileTypes: module.fileTypes as Record<string, unknown>,
        sharedNotes: { blockNotes: module.blockNotes ?? {}, partNotes: module.partNotes ?? {} },
        textDirs: [dbDir, baseromDir, join(folder, 'docs')],
        relatedDirs: [],
        commands: { extract: `npm run extract ${target}`, extractTagged: `npm run extract ${target}`, rebuild: `npm run rebuild ${target}` },
        regionFlag: ` --game=${manifest.id} --region=${region}`,
        tolerantReferences: false,
        byteExact: existsSync(byteExact) ? JSON.parse(readFileSync(byteExact, 'utf-8')) as ByteExactOptions : undefined,
        romPath() {
            const path = process.env[romVariable];
            if (path) return path;
            throw new Error(`no ROM for region '${region}': set ${romVariable} (for example in .env.local)`);
        },
        loadDb: load,
    };
}

/** Path relative to the project, with `/` separators (for messages). */
export const relPath = (project: Project, path: string) => relative(project.root, path).split(sep).join('/');
