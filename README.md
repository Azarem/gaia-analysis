# @gaialabs/analysis

Tools with which AI agents (and people) map and audit SNES ROMs in [GaiaLabs](https://github.com/sponsors/Azarem) baserom projects. An agent describes a change as a JSON spec; the tool checks the whole spec against the ROM's extraction and applies all of it or nothing.

| Command | Purpose |
|---|---|
| `audit` | Coverage, fan-in and cross-file references. Read-only. |
| `names` | Add or rename labels everywhere they are mentioned. |
| `merge` | Write block notes, routine notes and line comments; find and remove stale ones. |
| `blocks` | Group, cut, retype and rename blocks, verified by a scratch rebuild. |

[AGENTS.md](AGENTS.md) has the rules, the workflow and every spec format. Point your agent at `node_modules/@gaialabs/analysis/AGENTS.md`.

Extracting and rebuilding a ROM is `@gaialabs/core`. This package is only needed during development. It contains no ROM data: you supply the ROM.

Questions, ideas or bug reports? Join the [GaiaLabs Discord](https://discord.com/invite/TbeN7YA2F7).

## Setup in a baserom

Needs Node 22.18 or later and `@gaialabs/core` 1.0.14 or later.

```
npm install --save-dev @gaialabs/analysis
```

`gaia.config.ts` in the project root:

```ts
import * as core from '@gaialabs/core';
import { defineProject } from '@gaialabs/analysis';

export default defineProject({
    core,
    defaultRegion: 'us',
    regions: {
        us: {
            db: 'us',
            rom: { env: 'ROM_PATH', fallback: 'rebuilt/Game (USA).sfc' },
            load: async () => (await import('./src/index.ts')).db,
        },
    },
});
```

`RegionConfig` and `ProjectConfig` in [src/project.ts](src/project.ts) document the other settings. `.env.local` is read when it exists.

`package.json`:

```json
"scripts": {
    "audit": "gaia-analysis audit",
    "names": "gaia-analysis names",
    "merge": "gaia-analysis merge",
    "blocks": "gaia-analysis blocks"
}
```

With a hand-made link instead of an install there is no `gaia-analysis` command; use `node node_modules/@gaialabs/analysis/dist/cli.mjs audit` and so on.

## Setup in a repository with game folders

No config file: a game folder with `game.json` (gaia-core `loadGameFolder`) says everything. This needs a newer `@gaialabs/core` than 1.0.15.

```
gaia-analysis audit --game=terranigma --region=eu
```

See "Game folders" in [AGENTS.md](AGENTS.md).

## Repository

- `src/`: the package. `npm run build`, `npm run type-check`, `npm test`.
- `games/<name>/scripts/`: scripts written for one game, copied unchanged from its baserom on 2026-12-22. They still expect to be run inside that baserom, and some name local paths. They are not in the npm package.

## Credits

`games/rs1/` builds on data and code of [ViewtifulSlayer/rs1-baserom](https://github.com/ViewtifulSlayer/rs1-baserom), used under the MIT License; see [games/rs1/NOTICE.md](games/rs1/NOTICE.md).

## License

Licensed under the GNU General Public License, version 3 or (at your option) any later version (`GPL-3.0-or-later`); see [LICENSE](LICENSE).

Game data, and disassembly derived from the ROMs, belong to their respective rights holders and are not covered by this license.

Parts imported from ViewtifulSlayer/rs1-baserom keep their MIT License notice; see [games/rs1/NOTICE.md](games/rs1/NOTICE.md).
