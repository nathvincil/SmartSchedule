#!/usr/bin/env bash
# Render app icons for every platform. Prefer icon-source.png (see render-from-png.sh).
# Legacy vector path below requires icon-master.svg + rsvg-convert.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "$DIR/icon-source.png" ]; then
  exec "$DIR/render-from-png.sh" "$@"
fi

ROOT="$(cd "$DIR/.." && pwd)"
MASTER="$DIR/icon-master.svg"
FG="$DIR/icon-foreground.svg"

png() { rsvg-convert -w "$1" -h "$1" "$2" -o "$3"; }

splash() {
  local w="$1" h="$2" icon="$3" out="$4"
  mkdir -p "$(dirname "$out")"
  local tmp
  tmp="$(mktemp "/tmp/_fasti_splash_${w}x${h}.XXXXXX.png")"
  rsvg-convert -w "$icon" -h "$icon" "$MASTER" -o "$tmp"
  magick -size "${w}x${h}" xc:'#0a0a0f' "$tmp" -gravity center -compose over -composite -strip "$out"
  rm -f "$tmp"
}

echo "▸ iOS app icon (1024, flattened — App Store forbids alpha)"
IOS="$ROOT/ios/App/App/Assets.xcassets/AppIcon.appiconset"
png 1024 "$MASTER" /tmp/_fasti_ios.png
magick /tmp/_fasti_ios.png -background '#0c0c11' -alpha remove -alpha off "$IOS/AppIcon-512@2x.png"

echo "▸ Android adaptive foreground + legacy launcher"
RES="$ROOT/android/app/src/main/res"
# rows: "<density> <foreground-px> <legacy-px>"
for row in "mdpi 108 48" "hdpi 162 72" "xhdpi 216 96" "xxhdpi 324 144" "xxxhdpi 432 192"; do
  set -- $row
  d="$1"; fgpx="$2"; s="$3"
  mp="$RES/mipmap-$d"; mkdir -p "$mp"
  png "$fgpx" "$FG" "$mp/ic_launcher_foreground.png"
  png "$s" "$MASTER" "$mp/ic_launcher.png"
  # round = master masked to a circle
  magick "$mp/ic_launcher.png" \( -size "${s}x${s}" xc:none -fill white -draw "circle $((s/2)),$((s/2)) $((s/2)),0" \) \
    -alpha off -compose CopyOpacity -composite "$mp/ic_launcher_round.png"
done

echo "▸ Android launch splash"
# rows: "<density> <port-w> <port-h> <land-w> <land-h> <icon-px>"
for row in \
  "mdpi 320 480 480 320 96" \
  "hdpi 480 800 800 480 144" \
  "xhdpi 720 1280 1280 720 216" \
  "xxhdpi 960 1600 1600 960 288" \
  "xxxhdpi 1280 1920 1920 1280 384"; do
  set -- $row
  d="$1"; pw="$2"; ph="$3"; lw="$4"; lh="$5"; icon="$6"
  splash "$pw" "$ph" "$icon" "$RES/drawable-port-$d/splash.png"
  splash "$lw" "$lh" "$icon" "$RES/drawable-land-$d/splash.png"
done
splash 480 320 96 "$RES/drawable/splash.png"

echo "▸ Web favicons / touch icons / OG"
WEB="$ROOT/web"; mkdir -p "$WEB"
cp "$DIR/favicon.svg" "$WEB/favicon.svg" 2>/dev/null || true
cp "$DIR/favicon.svg" "$ROOT/public/favicon.svg" 2>/dev/null || true
png 32  "$MASTER" "$WEB/favicon-32.png"
png 180 "$MASTER" "$WEB/apple-touch-icon.png"
png 192 "$MASTER" "$WEB/icon-192.png"
png 512 "$MASTER" "$WEB/icon-512.png"
# Open Graph card (1200x630) — mark centered on dark
png 520 "$MASTER" /tmp/_fasti_og_icon.png
magick -size 1200x630 xc:'#0c0c11' /tmp/_fasti_og_icon.png -gravity center -compose over -composite -strip "$WEB/og-image.png"

echo "✓ icons rendered"
