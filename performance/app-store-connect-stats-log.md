# App Store Connect Stats Log

## 2026-07-09 Apple Ads Capture

Source screenshots:
- `performance/2026-07-09-apple-ads-ad-group-summary.png`
- `performance/2026-07-09-apple-ads-installs-summary.png`

Campaign/ad group:
- Campaign: Fasti
- Ad group: US Summer Shift Schedule
- Placement: Search Results
- Country: United States
- Bid strategy: Manage Bids
- Search Match: On
- Default max CPT bid: $1.25
- Date range shown: Last 7 days

Totals shown:
- Spend: $17.58
- Impressions: 1,310
- Taps: 20
- Installs: 2
- Avg CPT: $0.88
- Avg CPA: $8.79
- TTR: 1.53%

Derived rates:
- Tap rate: 20 / 1,310 = 1.53%
- Tap-to-install rate: 2 / 20 = 10.0%
- Impression-to-install rate: 2 / 1,310 = 0.15%

Notes:
- Apple Ads has moved from "no signal" to "some signal": it can produce installs.
- The install cost is too high to treat as proven scalable growth yet.
- With only 2 attributed installs, the sample is still very small.
- TTR around 1.5% suggests the ad is not completely mismatched, but it is not strongly compelling either.
- A 10% tap-to-install rate suggests the App Store page is converting some paid traffic, but not enough yet to justify scaling spend.

Working conclusion:
- Keep Apple Ads as a controlled learning channel, not the main growth engine.
- Do not increase budget yet.
- Split broad/Search Match traffic from exact high-intent keywords before judging what really works.
- The next decision should be made after roughly 50-100 taps or at least 10 installs, whichever comes first.

Keyword table follow-up:
- `performance/2026-07-09-apple-ads-keywords-top.png`
- `performance/2026-07-09-apple-ads-keywords-lower.png`

Manual keyword rows shown:
- Spend: $0.75
- Impressions: 370
- Taps: 1
- Installs: 0
- Avg CPT: $0.75
- Tap rate: 1 / 370 = 0.27%

Visible keyword details:
- `school planner`: 158 impressions, 1 tap, 0 installs, $0.75 spend
- `student planner`: 146 impressions, 0 taps
- `work schedule app`: 36 impressions, 0 taps
- `work calendar`: 19 impressions, 0 taps
- `shift planner`: 5 impressions, 0 taps
- `schedule planner`: 3 impressions, 0 taps
- `shift calendar`: 2 impressions, 0 taps
- `work shift planner`: 1 impression, 0 taps
- Exact-match bracketed variants shown had 0 impressions so far.

Implied comparison:
- Total ad group: 1,310 impressions, 20 taps, 2 installs, $17.58 spend.
- Manual keyword rows shown: 370 impressions, 1 tap, 0 installs, $0.75 spend.
- Everything outside those visible manual keyword rows: roughly 940 impressions, 19 taps, 2 installs, $16.83 spend.

Updated working conclusion:
- Search Match / non-visible matched traffic is likely doing most of the useful work.
- Manually chosen keywords are not validated yet.
- `school planner` and `student planner` are producing impressions but weak intent.
- Keep Search Match on as a discovery engine, but separate it from exact keywords.
- Next action: inspect Search Terms, find which actual terms produced taps/installs, then move winners into exact-match keywords and add bad terms as negatives.

Search terms follow-up:
- `performance/2026-07-09-apple-ads-search-terms-top.png`
- `performance/2026-07-09-apple-ads-search-terms-mid.png`
- `performance/2026-07-09-apple-ads-search-terms-bottom.png`

Search terms shown:
- Low volume search-match bucket: 426 impressions, 8 taps, 0 installs, $8.23 spend, $1.03 avg CPT
- `lausd`: 219 impressions, 4 taps, 0 installs, $2.77 spend, $0.69 avg CPT
- Low volume from `school planner`: 99 impressions, 1 tap, 0 installs, $0.75 spend
- Low volume from `student planner`: 91 impressions, 0 taps, 0 installs
- `gradekit`: 78 impressions, 4 taps, 2 installs, $3.60 spend, $1.80 avg CPA, $0.90 avg CPT
- `jcampus`: 62 impressions, 1 tap, 0 installs, $0.41 spend
- `gradescope`: 59 impressions, 0 taps, 0 installs
- `mcgraw hill connect`: 41 impressions, 0 taps, 0 installs
- `gcu student app`: 40 impressions, 0 taps, 0 installs
- Low volume from `work schedule app`: 36 impressions, 0 taps, 0 installs
- Foreign-language countdown/search term: 33 impressions, 1 tap, 0 installs, $0.95 spend
- `jcampus student`: 15 impressions, 1 tap, 0 installs, $0.87 spend
- Other visible terms had impressions but 0 taps/installs.

Updated working conclusion:
- `gradekit` is the only visible converting search term so far: 4 taps, 2 installs.
- That suggests Fasti may be resonating with students searching for school/admin tools, not necessarily generic "planner" terms.
- Many matched terms are competitor/institution/school portal terms, not direct schedule-planner intent.
- Some of that traffic can still convert, but it is risky because it may be users looking for a specific school app.
- `lausd`, `jcampus`, `jcampus student`, and the low-volume bucket have spend/taps with no installs so far.
- The best next move is not to scale budget; it is to split experiments:
  - Discovery/Search Match ad group with low budget.
  - Exact `gradekit`/school-admin competitor-style test with low bid.
  - Exact high-intent schedule terms test.
  - Add negatives for obvious irrelevant foreign-language/non-student terms if they keep spending.

## 2026-07-07 Capture

Source screenshots:
- `performance/2026-07-07-impressions.png`
- `performance/2026-07-07-product-page-views.png`
- `performance/2026-07-07-conversion-rate.png`
- `performance/2026-07-07-first-time-downloads.png`
- `performance/2026-07-07-active-devices.png`

Context:
- Apple Ads likely started contributing to impressions.
- User-reported Apple Ads result so far: 1 tap, 0 installs.
- App Store Connect data appears to be available through July 6, 2026.

Totals shown:
- Impressions: 574
- Product page views: 141
- Conversion rate daily average: 5.93%
- First-time downloads: 19
- Active devices: opt-in only, no total shown

Daily table:

| Date | Impressions | Product page views | Conversion rate | First-time downloads | Active devices |
| --- | ---: | ---: | ---: | ---: | ---: |
| Jul 6, 2026 | 325 | 4 | - | - | 1 |
| Jul 5, 2026 | 15 | 9 | 33.33% | 3 | 1 |
| Jul 4, 2026 | 11 | 3 | - | - | 2 |
| Jul 3, 2026 | 73 | 60 | 20.51% | 8 | 3 |
| Jul 2, 2026 | 31 | 19 | 25.00% | 2 | 3 |
| Jul 1, 2026 | 11 | 3 | 25.00% | 1 | 1 |
| Jun 30, 2026 | 31 | 9 | 6.67% | - | 2 |
| Jun 29, 2026 | 35 | 13 | 10.00% | 1 | 2 |
| Jun 28, 2026 | 23 | 6 | 18.18% | 2 | - |
| Jun 27, 2026 | 19 | 15 | 66.67% | 2 | 2 |
| Jun 26, 2026 | - | - | - | - | - |

Notes:
- July 6 is the outlier: 325 impressions but only 4 product page views and 0 first-time downloads.
- That points to low-intent exposure, not a proven product-page conversion problem.
- July 3 was the strongest quality day: 60 product page views and 8 first-time downloads.
- The conversion-rate trend is noisy because the sample is still small and App Store Connect lags.
- Early Apple Ads signal is weak: visibility increased, but tap/install intent has not followed yet.

Working conclusion:
- Organic/community traffic looks more qualified than the first Apple Ads traffic.
- Apple Ads should stay in test mode, not scale mode.
- Judge Apple Ads after roughly 20-30 taps or a small fixed spend window, not after 1 tap.
- If impressions remain high while taps stay low, tighten keywords and audience.
- If taps rise but installs stay flat, improve App Store screenshots/subtitle/positioning.
