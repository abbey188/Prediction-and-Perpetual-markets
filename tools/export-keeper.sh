#!/usr/bin/env bash
# Assemble a standalone repository that runs only the keeper tick: no program source, no app, no tests, no keys.
#   tools/export-keeper.sh /path/to/empty/dir
# The layout keeps the relative paths the keeper reads (../idl, ../app/src/lib/registry.json, ../tools/har_coeffs.json).
set -euo pipefail
OUT="${1:?usage: export-keeper.sh <empty directory>}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
[ -z "$(ls -A "$OUT" 2>/dev/null)" ] || { echo "$OUT is not empty" >&2; exit 1; }
mkdir -p "$OUT/keeper/src" "$OUT/idl" "$OUT/app/src/lib" "$OUT/tools" "$OUT/.github/workflows"
cp "$SRC"/keeper/src/{common,keeper,tick,doctor,keeper-key}.ts "$OUT/keeper/src/"
cp "$SRC"/keeper/{package.json,pnpm-lock.yaml,tsconfig.json} "$OUT/keeper/"
cp "$SRC/idl/wickless.json" "$OUT/idl/"
cp "$SRC/app/src/lib/registry.json" "$OUT/app/src/lib/"
cp "$SRC/tools/har_coeffs.json" "$OUT/tools/"
cp "$SRC/keeper/ci/tick.yml" "$OUT/.github/workflows/tick.yml"
cp "$SRC/docs/KEEPER-RUNBOOK.md" "$OUT/README.md"
printf 'node_modules\nstate\n*.json.key\n.env*\n' > "$OUT/.gitignore"
echo "exported to $OUT"
