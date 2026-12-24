/**
 * aliases.json of a game folder: version -> old name -> new name, so that mods written for an older map can follow
 * a rename. Renames since the last version are under `unreleased`; a release moves them to its version.
 */
import { existsSync, readFileSync } from 'node:fs';

const UNRELEASED = 'unreleased';

/**
 * The text of aliases.json with `renames` (old -> new) added, or null when nothing changes. A name renamed twice since
 * the last version keeps one entry, from the name mods know to the current one; renamed back, it has none.
 */
export function addAliases(path: string, renames: ReadonlyMap<string, string>): string | null {
    const text = existsSync(path) ? readFileSync(path, 'utf-8') : '';
    const all = (text ? JSON.parse(text) : {}) as Record<string, Record<string, string>>;
    const before = all[UNRELEASED] ?? {};
    const next: Record<string, string> = {};
    const passed = new Set<string>();       // names that only existed since the last version
    for (const [old, name] of Object.entries(before)) {
        const now = renames.get(name) ?? name;
        if (renames.has(name)) passed.add(name);
        if (now !== old) next[old] = now;
    }
    for (const [old, name] of renames) if (!passed.has(old) && old !== name) next[old] = name;
    if (JSON.stringify(Object.entries(next).sort()) === JSON.stringify(Object.entries(before).sort())) return null;

    const { [UNRELEASED]: _, ...released } = all;
    const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : 1)));
    const out = JSON.stringify(Object.keys(next).length > 0 ? { [UNRELEASED]: sorted, ...released } : released, null, 2) + '\n';
    return text.includes('\r\n') ? out.replace(/\n/g, '\r\n') : out;
}
