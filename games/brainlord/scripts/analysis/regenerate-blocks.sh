#!/usr/bin/env bash
# Regenerates us/blocks.json (and us/rewrites.json, us/labels.json, M/X overrides) from the Mesen2 code/data log, then runs the gate.
# Run from the repo root. Expected at the end: "wrong: 0", the baseline SHA-1, names/merge OK, audit only R-2 (2-byte references whose bank label stands next to them), 0 COP/WDM/STP, strings wrong 0.
set -e
R=plans/mapping/mesen2-results/raw
K=plans/mapping/mesen2-results/known-instructions.json
node --env-file=.env.local scripts/analysis/propose-room-parts.mjs --rewrites > us/rewrites.json
node --env-file=.env.local scripts/analysis/propose-room-parts.mjs > plans/mapping/specs/p2-typed-parts.json
node --env-file=.env.local scripts/analysis/extend-cdl-static.mjs $R/us_play4_merged.cdl $R/us_play4_static.cdl --table=0511C4:65 --table=051287:65 --table=016E01:100 --table=02C49B:140 --table=000F57:15 --table=00165A:6 --table=001986:2 --table=001DD4:2 --table=001EB6:3 --table=002966:6 --table=01DDDD:11 --table=022339:4 --table=023544:3 --table=023EE1:2 --table=02449A:3 --table=025641:1 --table=00A1D8:128 --table=140A57:2 --table=140CAC:2 --entry=021FDC --entries=plans/mapping/specs/p8-unused-code.json --files=us/files.json --instructions=$K --retrace=140000-142000 --trust=$R/us_play1.cdl --trust=$R/us_play3b_warps_only.cdl
node scripts/analysis/propose-cdl-blocks.mjs $R/us_play4_static.cdl --gap=0 --force=00F700-00FE8E --cut=027FFF-028002 --cut=007FFF-008001 --cut=037FFF-038003 --free=08AB72-08B800 --files=us/files.json --parts=plans/mapping/specs/p2-typed-parts.json --blocks=plans/mapping/specs/p9-blocks.json 2>/dev/null > us/blocks.json
node --env-file=.env.local scripts/analysis/propose-labels.mjs $K
node --env-file=.env.local scripts/analysis/merge-ranges.mjs $K --records=plans/mapping/mesen2-results/us-records.json
for i in 1 2 3 4 5 6; do
  npm run extract:lt > /dev/null
  node --env-file=.env.local scripts/analysis/check-immediates.mjs $K --fix | tee /tmp/check-immediates.txt
  if grep -q "wrong: 0" /tmp/check-immediates.txt; then break; fi
done
node --env-file=.env.local src/index.ts blocks plans/mapping/specs/p1-vectors-split.json | grep Wrote
npm run extract:lt | grep -iE "error|completed"
npm run rebuild | grep -E "Pinned|SHA|Error"
# the checks only read, so they run side by side; the output comes in a fixed order
T=$(mktemp -d)
npm run names -- --check 2>&1 | tail -1 > "$T/1" &
npm run merge -- --check 2>&1 | tail -1 > "$T/2" &
npm run audit 2>&1 | tail -1 > "$T/3" &
node scripts/analysis/cdl-garbage-roots.mjs $R/us_play4_static.cdl 2>&1 | tail -1 > "$T/4" &
node scripts/analysis/check-string-sizes.mjs 2>&1 | tail -1 > "$T/5" &
wait
cat "$T/1" "$T/2" "$T/3" "$T/4" "$T/5"
