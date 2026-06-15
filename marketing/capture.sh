#!/usr/bin/env bash
# Render every Fasti store / ad image to exact pixel sizes with headless Chrome.
# Output → marketing/out/*.png  (ready to upload to App Store Connect & Play Console)
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$DIR/out"; mkdir -p "$OUT"

CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
[ -x "$CHROME" ] || { echo "Chrome not found. Set CHROME=/path/to/chrome"; exit 1; }

shoot() { # <w> <h> <url> <outfile>
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --window-size="$1,$2" --screenshot="$OUT/$4" "$3" >/dev/null 2>&1
  echo "  ✓ $4  (${1}×${2})"
}

base="file://$DIR"

echo "▸ iPhone 6.9\" (1320×2868) — App Store primary"
for n in 1 2 3 4 5; do shoot 1320 2868 "$base/frame.html?n=$n" "appstore-69-$n.png"; done

echo "▸ iPhone 6.5\" (1242×2688) — App Store fallback"
for n in 1 2 3 4 5; do shoot 1242 2688 "$base/frame.html?n=$n" "appstore-65-$n.png"; done

echo "▸ Android phone (1080×1920) — Play Store"
for n in 1 2 3 4 5; do shoot 1080 1920 "$base/frame.html?n=$n" "play-phone-$n.png"; done

echo "▸ Play feature graphic (1024×500)"
shoot 1024 500 "$base/promo.html" "play-feature-1024x500.png"

echo "▸ Social / OG wide (1200×630)"
shoot 1200 630 "$base/promo.html" "social-wide-1200x630.png"

echo "▸ Social square (1080×1080)"
shoot 1080 1080 "$base/promo.html" "social-square-1080x1080.png"

echo "✓ all images in $OUT"
