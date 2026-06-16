#!/bin/sh
# Post-launch helper: ensure the .app is pushed to a connected iPhone/iPad.
# Used as an Xcode scheme post-action so Run (⌘R) installs even when Xcode's
# generic device destination would otherwise only build.

set -e

if [ "${CONFIGURATION:-}" != "Debug" ]; then
  exit 0
fi

if [ "${EFFECTIVE_PLATFORM_NAME}" != "-iphoneos" ]; then
  exit 0
fi

APP="${TARGET_BUILD_DIR}/${WRAPPER_NAME}"
if [ ! -d "$APP" ]; then
  exit 0
fi

DEVICE_ID="${TARGET_DEVICE_IDENTIFIER:-}"
if [ -z "$DEVICE_ID" ]; then
  DEVICE_ID=$(xcrun xctrace list devices 2>/dev/null | awk '
    /^== / { section=$0; next }
    section != "== Devices ==" { next }
    /Simulator|Watch|Offline|Mac/ { next }
    match($0, /\(([0-9A-Fa-f-]{36})\)$/) {
      print substr($0, RSTART + 1, RLENGTH - 2)
      exit
    }
  ')
fi

if [ -z "$DEVICE_ID" ]; then
  echo "warning: [Fasti] No iPhone/iPad detected for install. Select your phone in the toolbar, then Run again."
  exit 0
fi

echo "[Fasti] Installing to device ${DEVICE_ID}…"
xcrun devicectl device install app --device "$DEVICE_ID" "$APP" || {
  echo "warning: [Fasti] devicectl install failed — unlock the phone and trust this Mac, then Run again."
  exit 0
}
