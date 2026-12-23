# Mapping and auditing a ROM with gaia-analysis

This guide is for an AI agent (or a person) working in a `gaia-*-baserom` project. `gaia-analysis help <command>` prints one section of it.

A baserom project describes a ROM in a database folder (`us/`, `jp/`, ...). `@gaialabs/core` extracts the ROM to `.asm` text in `extracted/` and rebuilds the ROM from it. You map the game by improving the database and the notes, never by editing `extracted/`: the next extraction overwrites it.

## Rules

1. Change names, notes and blocks only with `names`, `merge` and `blocks`. Each takes a JSON spec, checks all of it first and writes nothing when one entry is wrong. Do not write a script or edit the JSON by hand for something these commands do.
2. Run every spec with `--dry-run` first and read the report.
3. Run `npm run extract:lt` before you write a spec. It puts a `; {39414}` tag (decimal file offset) on each line; specs use these offsets. The tools refuse a tree that is incomplete or has no tags where they need them.
4. Make one kind of change per step, then run the gate. When the SHA-1 changes, you then know why.
5. Do not guess. State in a note what you verified and how (code read, trace, value seen in RAM), and mark what is still open.
6. The exit code is 0 on success and 1 on any error.

The gate after each step:

```
npm run extract:lt
npm run rebuild                 compare the SHA-1 with the one from before
npm run merge -- --check
npm run names -- --check
```

Names and notes must never change the SHA-1. A regroup may, and `blocks` says so.

## Which command

| You want to | Use |
|---|---|
| See what is unmapped or undocumented, or who references a block | `audit` |
| Give a label a real name | `names` |
| Explain a block, a routine or a line | `merge` |
| Find notes that no longer point at anything | `merge --check` |
| Group routines into modules, cut or retype data, rename a block | `blocks` |

`--region=<name>` selects another region of the project (pass it to the `--check` commands too), `--project=<dir>` another project folder.

## audit

Read-only. Run it first to choose what to work on, and again to measure progress.

```
audit                    summary: coverage per group, most referenced labels, group matrix, findings
audit --blocks           one row per block (add --group=<name>)
audit --block=<name>     one block: its labels, notes, includes and references
audit --matrix           file-to-file references, sorted by count (--top=N)
audit --json=<path>      the full report as JSON; the only thing audit ever writes
```

Prefer `--json` when you want to process the result.

## names

```
names <spec.json> [--dry-run] [--local-only]
names --check
```

```json
[
  { "address": 49863, "old": "loc_00C2C7", "new": "BossRewardFindScene" },
  { "address": 244008, "old": null, "new": "SomeNewLabel" }
]
```

- `address`: decimal file offset, the `; {n}` tag of the first instruction.
- `old`: the label that the extracted text prints there now; `null` for a new name.
- `new`: an identifier that nothing else uses.
- `row` and `note` are free text and ignored.

The rename also reaches note keys, note text, the database, `baserom/` and `docs/`, and the folders in `relatedDirs` unless you pass `--local-only`. Applying a spec twice is safe. Sentences that called the old name wrong now read oddly: correct them with `merge`.

## merge

```
merge <spec.json> [--dry-run]
merge --check [--bank NN]
merge --prune <orphans.json> [--dry-run]
```

```json
{
  "system/engine/smooth_follow.asm": {
    "blockNote": ["First line.", "Second line."],
    "partNotes": { "SmoothFollowMain": "What the routine does, its inputs and outputs." },
    "comments": {
      "59011": "inline comment",
      "59015": { "text": "comment", "expect": "LDA $0A" },
      "59018": { "text": "new text", "expectOld": "part of the stored comment" },
      "59020": null
    }
  }
}
```

- File keys are relative to `extracted/`. Comment keys are `; {n}` offsets.
- A text is a string or an array of lines. `null` removes the entry.
- `expect` is text that the instruction line must contain. Use it on every comment: it catches an offset that is off by one line.
- To change part of a long note: `{ "edit": [ { "find": "old text", "with": "new text" } ] }`. `find` must occur exactly once. Add `"until": "..."` to replace everything from `find` up to that text.

`--check` compares the stored notes with the extraction. It reports orphans (a note whose label or line is gone), duplicates and notes in the wrong bank file. `--prune` removes only keys that `--check` reports:

```json
{ "comments": ["47052"], "partNotes": ["loc_03B928"], "blockNotes": ["bank13:CreditPositionLookup"] }
```

If an orphan still holds a fact, move it with a `merge` spec before you prune it.

## blocks

```
blocks <spec.json> [--dry-run]
```

The spec is an array of operations, applied in order. The tool extracts and rebuilds the project twice in a temporary folder, before and after, and refuses the change when a label is lost, its text changes, the rebuild fails or a 2-byte reference could leave its bank. It needs the ROM.

| Operation | Effect |
|---|---|
| `{ "op": "merge", "blocks": ["a", "b"], "into": "a" }` | One block from several. `scene`, `order`, `movable` and `group` must agree or be given. `"notes": "join"` joins block notes. |
| `{ "op": "move-part", "parts": ["code_012345"], "to": "b" }` | Moves parts. For a new block add `"create": { "group": "library" }`. |
| `{ "op": "split-part", "part": "p", "at": 2612, "name": "q" }` | Cuts a part at a file offset. For code, `name` is the label printed at `at`, and the instruction before must end the routine. |
| `{ "op": "join-parts", "part": "p", "with": "q", "type": "Code" }` | Undoes a wrong cut: `q` must start where `p` ends. |
| `{ "op": "type", "part": "p", "type": "Word" }` | Changes the type of a part. Add `"labels": "new"` when the type has pointers that create labels. |
| `{ "op": "to-file", "part": "p", "type": "Tilemap", "group": "system", "scene": "title" }` | Turns a `Binary` part into a file of `files.json`. |
| `{ "op": "file-tail", "file": "f", "at": 828176, "name": "rest", "type": "Byte", "block": "rest_block", "group": "system" }` | Ends a file at `at`; the bytes after it become a part of a new block. |
| `{ "op": "rename", "block": "lib_0100", "to": "text_renderer" }` | Renames a block and its mentions. |
| `{ "op": "set", "blocks": ["a", "b"], "scene": "engine", "order": 3, "movable": true }` | Sets properties, also `group` and `base`. `null` removes one. |

Splitting data, `type`, `join-parts`, `to-file` and `file-tail` require a byte-identical rebuild.
