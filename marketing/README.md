# Fasti — Store & ad images

Screenshot-ready templates in the Fasti dark-glass aesthetic. They're built in **viewport
units**, so one template renders crisply at any store size — `capture.sh` drives the exact pixels.

## Generate every image
```bash
./marketing/capture.sh        # needs Google Chrome (headless) + ImageMagick
```
Output lands in `marketing/out/`:

| File | Size | Where it goes |
|------|------|----------------|
| `appstore-69-1..5.png` | 1320×2868 | App Store Connect — iPhone 6.9" (primary, required) |
| `appstore-65-1..5.png` | 1242×2688 | App Store Connect — iPhone 6.5" (fallback) |
| `play-phone-1..5.png` | 1080×1920 | Play Console — phone screenshots (min 2, up to 8) |
| `play-feature-1024x500.png` | 1024×500 | Play Console — **Feature graphic (required)** |
| `social-wide-1200x630.png` | 1200×630 | Open Graph / Twitter / ads |
| `social-square-1080x1080.png` | 1080×1080 | Instagram / square ads |

The 5 scenes (caption + phone): **1** the calm day · **2** snap-to-import · **3** leave-by alerts ·
**4** money forecast · **5** tailored personas.

## Edit
- Captions + phone screens: `frame.html` (the `SCENES` array).
- Brand lockup (feature graphic / social): `promo.html`.
- Shared styles: `marketing.css`.
Then re-run `capture.sh`.

## Store rules baked in
- App Store screenshots have **no transparency / no rounded device frame bleed** and use the
  required 6.9" + 6.5" sizes.
- Play **feature graphic is exactly 1024×500** (Play rejects anything else).
- Captions are truthful and avoid price/superlative claims that violate review guidelines.
- Use the **official** Apple "Download on the App Store" and Google Play badges in store/marketing
  contexts — the badges in the website are brand-styled buttons; swap in the official artwork
  before any paid campaign (Apple & Google require their own badge assets).
