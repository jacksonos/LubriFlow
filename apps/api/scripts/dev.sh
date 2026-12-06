#!/bin/sh
# tsc (not tsx/esbuild) is used so decorator metadata is emitted for Nest DI.
set -e
cd "$(dirname "$0")/.."
tsc -p tsconfig.build.json
tsc -p tsconfig.build.json --watch --preserveWatchOutput &
TSC_PID=$!
trap 'kill $TSC_PID 2>/dev/null' EXIT INT TERM
# Load apps/api/.env if present; already-exported variables win.
node --env-file-if-exists=.env --watch dist/main.js
