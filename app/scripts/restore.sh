#!/bin/sh
# Thin wrapper: see scripts/restore.mjs (--verify-only first, always).
set -eu
cd "$(dirname "$0")/.."
exec node scripts/restore.mjs "$@"
