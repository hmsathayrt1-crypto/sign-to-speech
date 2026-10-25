#!/bin/bash
# Prepares a fresh cloud session: web dependencies and the MediaPipe assets,
# so `npm run build`, previews and browser checks work straight away.
set -euo pipefail
[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0
cd "$CLAUDE_PROJECT_DIR/web"
npm ci --no-audit --no-fund --loglevel=error
npm run assets --silent
