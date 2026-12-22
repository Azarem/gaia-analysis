#!/usr/bin/env bash
# Regenerates the Japanese database (jp/) from the US one and rebuilds. Run from the repo root, after regenerate-blocks.sh.
# Expected at the end: "wrong: 0", the Japanese baseline SHA-1, strings wrong 0.
set -e
R=plans/mapping/mesen2-results/raw
K=plans/mapping/mesen2-results/jp-known-instructions.json
JP=$(node --env-file=.env.local -p "process.env.ROM_PATH_JP")
node --env-file=.env.local scripts/analysis/jp-crosswalk.mjs | grep runs,
node --env-file=.env.local scripts/analysis/port-to-jp.mjs
ROM_PATH="$JP" node scripts/analysis/extend-cdl-static.mjs $R/jp_matched.cdl $R/jp_static.cdl --entries=plans/mapping/specs/p13-entries.json --files=jp/files.json --instructions=$K
REGION=jp node --env-file=.env.local scripts/analysis/propose-labels.mjs $K
REGION=jp node --env-file=.env.local scripts/analysis/merge-ranges.mjs $K
for i in 1 2 3 4 5 6; do
  npm run extract-jp:lt > /dev/null
  REGION=jp node --env-file=.env.local scripts/analysis/check-immediates.mjs $K --fix | tee /tmp/check-immediates-jp.txt
  if grep -q "wrong: 0" /tmp/check-immediates-jp.txt; then break; fi
done
npm run extract-jp:lt | grep -iE "error|completed"
npm run rebuild-jp | grep -E "Pinned|SHA|Error"
