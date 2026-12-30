#!/bin/sh
# Thin wrapper: the real backup (AES-256-GCM + verify) is scripts/backup.mjs.
set -eu
cd "$(dirname "$0")/.."
exec node scripts/backup.mjs "$@"
