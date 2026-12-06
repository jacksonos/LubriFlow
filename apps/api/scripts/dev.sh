#!/bin/sh
# tsc (not tsx/esbuild) is used so decorator metadata is emitted for Nest DI.
set -e
cd "$(dirname "$0")/.."
tsc -p tsconfig.build.json
tsc -p tsconfig.build.json --watch --preserveWatchOutput &
TSC_PID=$!
trap 'kill $TSC_PID 2>/dev/null' EXIT INT TERM
node --watch dist/main.js
