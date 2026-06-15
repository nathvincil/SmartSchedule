# Fasti — Brand assets

The Fasti mark: a gradient **F + clock + sparkle** on a violet→blue→teal tile.
Brand gradient: violet `#7C5CFF` → aqua-teal `#18E0C8` (135°).

## ✅ Active icon source: `icon-source.png`
The shipping app icon is rendered from **`branding/icon-source.png`** (a finished 1254² PNG).
Regenerate every iOS / Android / web size after replacing it:
```bash
./branding/render-from-png.sh            # uses branding/icon-source.png
# or: ./branding/render-from-png.sh path/to/new-icon.png
```
It squares off the rounded black corners into a full-bleed master (the OS applies its
own corner mask), flattens the iOS icon to remove alpha (App Store requirement), and
writes the Android adaptive/legacy mipmaps + web favicons.

> The SVG mark below (`icon-master.svg` + `render-icons.sh`) is the older vector version,
> kept for reference. Don't run `render-icons.sh` unless you want to revert to it.

---


## Source files (edit these)
- `icon-master.svg` — full icon with the dark tile (iOS + web + store).
- `icon-foreground.svg` — mark only, transparent, sized for Android's adaptive safe zone.
- `favicon.svg` — copy of the master, used by the website + in-app.

## Regenerate every platform size
```bash
./branding/render-icons.sh
```
Requires `rsvg-convert` + `magick` (ImageMagick). It writes:
- **iOS** → `ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png`
  (1024×1024, **flattened to remove alpha** — the App Store rejects icons with transparency).
- **Android** → `mipmap-*/ic_launcher.png`, `ic_launcher_round.png`, `ic_launcher_foreground.png`
  (adaptive background colour is `#14141A`, set in `res/values/ic_launcher_background.xml`).
- **Web** → `web/favicon.svg`, `favicon-32.png`, `apple-touch-icon.png` (180), `icon-192.png`,
  `icon-512.png`, `og-image.png` (1200×630), and copies `favicon.svg` into `public/`.

## App Store / Play marketing icon (1024)
App Store Connect pulls the icon from the build automatically. If a site or store asks for a
standalone 1024 PNG, reuse the no-alpha `ios/.../AppIcon-512@2x.png`.

## After changing the icon
- iOS: rebuild in Xcode (icons are read from the asset catalog at build time).
- Android: rebuild; clear the launcher cache if the old icon lingers on a test device.
