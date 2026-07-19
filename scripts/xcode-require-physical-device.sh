#!/bin/sh
# Fail the build early when Xcode is pointed at a destination that cannot install to a phone.

if [ "${CONFIGURATION:-}" != "Debug" ]; then
  exit 0
fi

if [ "${FASTI_ALLOW_SIMULATOR_BUILD:-}" = "1" ]; then
  # Explicit local/CI opt-in only. Normal Xcode runs still require a real device.
  exit 0
fi

if [ "${EFFECTIVE_PLATFORM_NAME}" = "-iphonesimulator" ]; then
  echo "error: [Fasti] Run destination is a Simulator. Select your iPhone (e.g. Baldski0) in the toolbar, then press Run (⌘R)."
  exit 1
fi

if [ "${PLATFORM_NAME}" = "macosx" ]; then
  echo "error: [Fasti] Run destination is My Mac. Select your iPhone (e.g. Baldski0) in the toolbar, then press Run (⌘R)."
  exit 1
fi

if [ "${EFFECTIVE_PLATFORM_NAME}" = "-iphoneos" ] && [ -z "${TARGET_DEVICE_IDENTIFIER:-}" ]; then
  echo "error: [Fasti] Run destination is generic (Any iOS Device). Select your plugged-in iPhone (e.g. Baldski0) in the toolbar, then press Run (⌘R)."
  exit 1
fi
