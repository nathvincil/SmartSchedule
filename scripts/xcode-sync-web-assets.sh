#!/bin/sh
# Run before every Xcode launch so the native shell ships the latest web bundle.

set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v npm >/dev/null 2>&1; then
  echo "warning: [Fasti] npm not found — skipping web sync"
  exit 0
fi

echo "[Fasti] Syncing web assets before run…"
npm run build
CAPACITOR_PLATFORM=ios npx cap copy ios
