# Organic reach experiment

Date started: 2026-08-18
Markets: United States, Canada, India, Brazil and Spanish-speaking South America

## Hypothesis

Fasti's recent store-page conversion is healthy when the visitor has clear timetable or class-schedule intent. The limiting factor is qualified reach, so the next test should improve discoverability without changing the App Store listing or restarting broad Apple Ads at the same time.

## Changes shipped

- Keep one canonical page for each high-intent workflow: class schedule planning, timetable planning, student schedule planning, schedule import and syllabus-to-calendar.
- Correct public copy that incorrectly described the desktop web app as Pro-only. The web app is free to start; sign-in is for cloud sync and account-backed features.
- Keep `robots.txt`, canonical URLs, structured data, `sitemap.xml`, and `llms.txt` aligned with the current product.
- Refresh sitemap dates for the homepage and primary acquisition pages so crawlers can discover the copy correction.

## Baseline to record

At the start of each weekly review, record the previous 28 days for:

- Google Search Console impressions and clicks for `class schedule`, `class timetable`, `student schedule`, `timetable app`, and `import schedule` queries.
- Bing Webmaster impressions and clicks for the same intent groups.
- App Store Search product-page views and first-time downloads.
- Successful imports per install and D7 retention after an import.

## Decision rules

- Do not restart broad Apple Ads during the first 14 days. Otherwise paid traffic and organic discovery cannot be separated.
- Do not create duplicate country pages unless the copy, store listing, and offer are genuinely localized.
- If impressions rise but product-page views do not, improve snippets and title alignment.
- If product-page views rise but downloads do not, run a controlled screenshot/subtitle test.
- If downloads rise but successful imports or D7 retention fall, the traffic is not qualified and the page/keyword needs to be narrowed.

## Account actions still required

1. Resubmit `https://getfasti.com/sitemap.xml` in Google Search Console and Bing Webmaster Tools.
2. Request indexing for the five primary acquisition pages after deployment.
3. Configure IndexNow only after generating a real Bing key; never commit a placeholder key.
4. Review results after 14 days and make one controlled change at a time.
