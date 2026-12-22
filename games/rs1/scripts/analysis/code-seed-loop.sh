#!/bin/sh
# Phase 2 helper: repeat missing-targets --write -> code.mjs -> copy the proposal into jp/ -> extract:lt until no new seed.
# usage: sh scripts/analysis/code-seed-loop.sh [max passes]
max=${1:-15}
i=1
while [ $i -le $max ]; do
  out=$(node --env-file=.env.local scripts/analysis/missing-targets.mjs --write | tail -1)
  echo "pass $i: $out"
  case "$out" in "added 0 seed(s)"*) break;; esac
  node --env-file=.env.local scripts/import/code.mjs > /dev/null || exit 1
  cp plans/mapping/specs/p2-blocks.json jp/blocks.json
  cp plans/mapping/specs/p2-overrides.json jp/overrides.json
  npm run extract:lt > /dev/null 2>&1
  i=$((i+1))
done
