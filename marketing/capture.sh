#!/usr/bin/env bash
# Render every Fasti store / ad image from real local app screens.
# Output: marketing/out/*.png
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
node "$DIR/capture.mjs"
