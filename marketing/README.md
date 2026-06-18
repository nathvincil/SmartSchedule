# Fasti - Store & ad images

Screenshot-ready App Store and Play Store assets generated from the real local app.
The capture script starts Vite when needed, seeds realistic demo data in localStorage,
captures actual React screens in iPhone and Android mobile viewports, then places those
screens inside platform-specific device containers.

## Generate every image
```bash
./marketing/capture.sh        # needs Google Chrome (headless) + ImageMagick
```
Output lands in `marketing/out/`:

| File | Size | Where it goes |
|------|------|----------------|
| `appstore-69-1..6.png` | 1320x2868 | App Store Connect - iPhone 6.9" (primary, required) |
| `appstore-65-1..6.png` | 1242x2688 | App Store Connect - iPhone 6.5" (fallback) |
| `play-phone-1..6.png` | 1080x1920 | Play Console - phone screenshots (min 2, up to 8) |
| `play-feature-1024x500.png` | 1024×500 | Play Console — **Feature graphic (required)** |
| `social-wide-1200x630.png` | 1200×630 | Open Graph / Twitter / ads |
| `social-square-1080x1080.png` | 1080×1080 | Instagram / square ads |
| `screens/iphone-*.png` | raw app captures | Intermediate real iPhone app screenshots |
| `screens/android-*.png` | raw app captures | Intermediate real Android app screenshots |

The 6 scenes are:

1. Today command center
2. Calendar weekly planning
3. Import review
4. Course workspace
5. Money forecast
6. AI planner chat

## Edit
- App screenshot scenes, demo data, captions, and device containers: `capture.mjs`.
- Brand lockup for feature graphic / social images: `promo.html`.
- Legacy static frame prototype: `frame.html`.
Then re-run `capture.sh`.

## Store rules baked in
- App Store screenshots have **no transparency / no rounded device frame bleed** and use the
  required 6.9" + 6.5" sizes.
- Play **feature graphic is exactly 1024×500** (Play rejects anything else).
- Captions are truthful and avoid price/superlative claims that violate review guidelines.
- Use the **official** Apple "Download on the App Store" and Google Play badges in store/marketing
  contexts — the badges in the website are brand-styled buttons; swap in the official artwork
  before any paid campaign (Apple & Google require their own badge assets).
