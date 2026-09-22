# Fasti - Store & ad images

Screenshot-ready App Store and Play Store assets generated from the real local app.
The capture script starts Vite when needed, seeds realistic demo data in localStorage,
captures actual React screens in iPhone and Android mobile viewports, then places those
screens inside platform-specific device containers.

## Generate every image
```bash
./marketing/capture.sh        # needs Google Chrome (headless) + ImageMagick
npm run store:locales:capture # fr-FR, es-ES, de-DE, and pt-PT
```
Output lands in `marketing/out/`:

| File | Size | Where it goes |
|------|------|----------------|
| `appstore-69-1..8.png` | 1320x2868 | App Store Connect - iPhone 6.9" (primary, required) |
| `appstore-65-1..8.png` | 1242x2688 | App Store Connect - iPhone 6.5" (fallback) |
| `appstore-ipad-13-1..8.png` | 2064x2752 | App Store Connect - iPad 13" (required if iPad is supported) |
| `play-phone-1..8.png` | 1080x1920 | Play Console - phone screenshots (min 2, up to 8) |
| `play-feature-1024x500.png` | 1024×500 | Play Console — **Feature graphic (required)** |
| `social-wide-1200x630.png` | 1200×630 | Open Graph / Twitter / ads |
| `social-square-1080x1080.png` | 1080×1080 | Instagram / square ads |
| `social-reddit-grid-1800x1200.png` | 1800x1200 | Reddit / community launch posts, six real app panels |
| `screens/iphone-*.png` | raw app captures | Intermediate real iPhone app screenshots |
| `screens/ipad-*.png` | raw app captures | Intermediate real iPad app screenshots |
| `screens/android-*.png` | raw app captures | Intermediate real Android app screenshots |

Upload-ready Apple copies are also written with stable names:

| Folder | Size | Use |
|--------|------|-----|
| `marketing/ios-appstore-upload/` | 1320x2868 | Primary iPhone 6.9" App Store screenshots |
| `marketing/ios-65-appstore-upload/` | 1242x2688 | iPhone 6.5" fallback screenshots |
| `marketing/ipad-appstore-upload/` | 2064x2752 | iPad 13" App Store screenshots |
| `marketing/playstore-upload/` | 1080x1920 phone images + 1024x500 feature graphic + 512x512 icon | Ready-to-upload Play Store set |

Localized upload sets use the same structure under `marketing/localized/<locale>/`.
Each run launches the real app with the matching app language and country region, and
uses translated captions and a translated Play feature graphic. Supported storefront
locales are `en-US`, `fr-FR` (France), `es-ES` (Spain), `de-DE` (Germany), and `pt-PT`
(Portugal). Locale configuration lives in `store-locales.mjs`; store metadata lives in
the matching `playstore-listing.<locale>.json` and `appstore-listing.<locale>.json` files.

Validate and publish metadata/artwork with:

```bash
npm run store:locales:check
npm run store:locales:publish:android
npm run ios:listing:publish -- 1.7.7
npm run ios:screenshots:upload -- 1.7.7
```

Both uploaders accept `--locale=<locale>` for a focused retry. The iOS tools preserve
the existing English page by default; pass `--include-english` only when intentionally
refreshing it. The screenshot uploader refuses to substitute English artwork when a
locale-specific set is missing.

The 8 scenes are (student-features/moat-led as of the current lineup):

1. Import review
2. Today command center
3. Grades & GPA (weighted assignments, live grade, need-for-target)
4. Leaderboard (XP ranking against friends by course category)
5. AI flashcards (generated from the course's own syllabus)
6. Calendar weekly planning
7. People sharing and private schedule controls
8. Money forecast

## Edit
- App screenshot scenes, demo data, captions, and device containers: `capture.mjs`.
- Store locale captions, capture language/region, and demo-copy translations: `store-locales.mjs`.
- Brand lockup for feature graphic / social images: `promo.html`. The Play feature graphic is intentionally bright white to match the Apple screenshot family.
- Legacy static frame prototype: `frame.html`.
Then re-run `capture.sh`.

## Store rules baked in
- App Store screenshots have **no transparency / no rounded device frame bleed** and use the
  required 6.9" iPhone + 13" iPad sizes, with 6.5" iPhone fallback output too.
- Play **feature graphic is exactly 1024×500** (Play rejects anything else), and the packaged `app-icon-512.png` is 512×512 with an opaque background.
- Captions are truthful and avoid price/superlative claims that violate review guidelines.
- Use the **official** Apple "Download on the App Store" and Google Play badges in store/marketing
  contexts — the badges in the website are brand-styled buttons; swap in the official artwork
  before any paid campaign (Apple & Google require their own badge assets).
