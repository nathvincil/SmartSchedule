#!/usr/bin/env bash
# Render every iOS / Android / web icon size from a finished PNG icon.
# The source has black rounded corners; we square them off into a full-bleed
# master (the OS applies its own corner mask) and regenerate all platforms.
# Usage: ./branding/render-from-png.sh [source.png]   (default: branding/icon-source.png)
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$DIR/.." && pwd)"
SRC="${1:-$DIR/icon-source.png}"
[ -f "$SRC" ] || { echo "source not found: $SRC"; exit 1; }

W=$(magick identify -format "%w" "$SRC")
FULL="/tmp/fasti-fullbleed.png"
PNG_OPTS=(-strip -define png:exclude-chunk=date,time -depth 8)
# Square off the rounded black corners: zoom 13% + center-crop so the gradient
# fills the whole frame, then flatten (no alpha — App Store requires it).
magick "$SRC" -resize 113% -gravity center -extent "${W}x${W}" -background black -alpha remove -alpha off "${PNG_OPTS[@]}" "$FULL"

sq()  { magick "$FULL" -resize "$1x$1" "${PNG_OPTS[@]}" "$2"; }                 # square
circ(){ # circle-masked PNG
  sq "$1" "/tmp/_sq.png"; local s="$1"
  magick "/tmp/_sq.png" \( -size "${s}x${s}" xc:none -fill white -draw "circle $((s/2)),$((s/2)) $((s/2)),0" \) \
    -alpha off -compose CopyOpacity -composite "${PNG_OPTS[@]}" "$2"
}

echo "▸ iOS app icon (1024, no alpha)"
IOS="$ROOT/ios/App/App/Assets.xcassets/AppIcon.appiconset"
magick "$FULL" -resize 1024x1024 -background black -alpha remove -alpha off "${PNG_OPTS[@]}" "$IOS/AppIcon-512@2x.png"

echo "▸ Android adaptive foreground + legacy launcher (full-bleed → OS masks it)"
for row in "mdpi 108 48" "hdpi 162 72" "xhdpi 216 96" "xxhdpi 324 144" "xxxhdpi 432 192"; do
  set -- $row; d="$1"; fg="$2"; lg="$3"
  mp="$ROOT/android/app/src/main/res/mipmap-$d"; mkdir -p "$mp"
  sq   "$fg" "$mp/ic_launcher_foreground.png"
  sq   "$lg" "$mp/ic_launcher.png"
  circ "$lg" "$mp/ic_launcher_round.png"
done

echo "▸ Web favicons / touch icons / OG"
WEB="$ROOT/web"; mkdir -p "$WEB"
sq 32  "$WEB/favicon-32.png"
sq 180 "$WEB/apple-touch-icon.png"
sq 192 "$WEB/icon-192.png"
sq 512 "$WEB/icon-512.png"
# SVG favicon that simply embeds the PNG, so the tab icon matches exactly
B64=$(base64 < "$WEB/icon-512.png" | tr -d '\n')
printf '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><image href="data:image/png;base64,%s" width="512" height="512"/></svg>\n' "$B64" > "$WEB/favicon.svg"
cp "$WEB/favicon.svg" "$ROOT/public/favicon.svg"
magick -size 1200x630 xc:'#0c0c11' \( "$FULL" -resize 520x520 \) -gravity center -composite "${PNG_OPTS[@]}" PNG24:"$WEB/og-image.png"
cp "$WEB/og-image.png" "$ROOT/public/og-image.png"

echo "✓ icons rendered from $SRC"
