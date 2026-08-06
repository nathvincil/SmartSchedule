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

## 2026-07-13 Capture

Source screenshots:
- `performance/2026-07-13-app-store-connect-dashboard.png`
- `performance/2026-07-13-app-store-connect-first-time-downloads.png`
- `performance/2026-07-13-app-store-connect-product-page-views.png`
- `performance/2026-07-13-app-store-connect-sources.png`
- `performance/2026-07-13-apple-ads-ad-groups.png`
- `performance/2026-07-13-apple-ads-keywords-school-tools.png`
- `performance/2026-07-13-apple-ads-keywords-school-tools-continued.png`

App Store Connect totals shown:
- First-time downloads: 30
- Redownloads: 6
- Product page views: 226
- Impressions: 6.52K
- Conversion rate: 0.7% daily average
- Updates: 45
- In-app purchases: 3
- Proceeds: $8
- Day 1 download-to-paid: 5.71%
- Day 7 download-to-paid: 8.33%

Visible App Store Connect daily table:

| Date | Product page views | First-time downloads |
| --- | ---: | ---: |
| Jul 12, 2026 | 15 | 1 |
| Jul 11, 2026 | 18 | 2 |
| Jul 10, 2026 | 13 | 2 |
| Jul 9, 2026 | 11 | 3 |
| Jul 8, 2026 | 20 | 3 |
| Jul 7, 2026 | 7 | - |
| Jul 6, 2026 | 5 | - |
| Jul 5, 2026 | 9 | 3 |
| Jul 4, 2026 | 3 | - |
| Jul 3, 2026 | 60 | 8 |
| Jul 2, 2026 | 19 | 2 |
| Jul 1, 2026 | 3 | 1 |
| Jun 30, 2026 | 9 | - |
| Jun 29, 2026 | 13 | 1 |
| Jun 28, 2026 | 6 | - |

Derived App Store Connect rates:
- Overall product-page-view-to-first-time-download estimate: 30 / 226 = 13.3%
- Jul 8-Jul 12 product-page-view-to-first-time-download estimate: 11 / 77 = 14.3%
- Since the 2026-07-07 capture: first-time downloads rose from 19 to 30 (+11), and product page views rose from 141 to 226 (+85).

Apple Ads totals shown:
- Spend: $47.03
- Impressions: 4,138
- Taps: 62
- Installs: 6
- Avg CPT: $0.76
- Avg CPA: $7.84
- Overall TTR: 62 / 4,138 = 1.50%
- Tap-to-install rate: 6 / 62 = 9.7%
- Impression-to-install rate: 6 / 4,138 = 0.15%

Apple Ads ad groups:

| Ad group | Status | Spend | Impressions | Taps | Installs | TTR | Tap-to-install | CPA |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| US Summer Shift Schedule | Paused | $19.24 | 1,492 | 23 | 3 | 1.54% | 13.0% | $6.41 |
| US - School Tool Intent | Running | $15.44 | 1,085 | 22 | 2 | 2.03% | 9.1% | $7.72 |
| US - Search Match Discovery | Running | $6.27 | 898 | 9 | 1 | 1.00% | 11.1% | $6.27 |
| US - Student Utility Adjacent | Running | $6.09 | 576 | 8 | 0 | 1.39% | 0.0% | - |
| US - Student Utility Apps | Running | $0.00 | 45 | 0 | 0 | 0.0% | - | - |
| US - Student Utility Keywords | Running | $0.00 | 15 | 0 | 0 | 0.0% | - | - |
| US - Work Shift Intent | Running | $0.00 | 27 | 0 | 0 | 0.0% | - | - |

Visible Apple Ads keyword notes:
- `gradekit`: $11.82 spend, 459 impressions, 17 taps, 2 installs, $5.91 CPA, 3.70% TTR, 11.8% tap-to-install.
- `student portal`: $1.23 spend, 447 impressions, 2 taps, 0 installs, 0.45% TTR.
- `agenda`: $1.00 spend, 29 impressions, 1 tap, 0 installs, 3.45% TTR.
- `calendar`: $0.77 spend, 19 impressions, 1 tap, 0 installs, 5.26% TTR.
- `school schedule`: $0.62 spend, 30 impressions, 1 tap, 0 installs, 3.33% TTR.
- `canvas`: 14 impressions, 0 taps.
- `semester planner`: 19 impressions, 0 taps.
- `course schedule`: 3 impressions, 0 taps.
- `college schedule`: 10 impressions, 0 taps.
- `student schedule`: 15 impressions, 0 taps.
- `class schedule`: 32 impressions, 0 taps.
- `school planner`: 7 impressions, 0 taps.

Working conclusion:
- Apple Ads is now producing measurable installs, but the cost is still learning-channel territory, not proven scalable growth.
- `gradekit` remains the clearest converting keyword signal.
- School-tool / school-portal style intent is outperforming generic schedule/planner keywords.
- The old shift campaign was not bad, but it was not clearly better than the school-tool campaign.
- `US - Student Utility Adjacent` has spent enough to be suspicious: 8 taps, 0 installs.
- The App Store page is not obviously broken: recent product-page-view-to-download rate is roughly 14%, despite the scary-looking 0.7% dashboard conversion rate caused by the large paid-impression denominator.

## 2026-07-14 Apple Ads Capture

Source screenshots:
- `performance/2026-07-14-apple-ads-ad-groups.png`
- `performance/2026-07-14-apple-ads-keywords-new-group.png`
- `performance/2026-07-14-apple-ads-keywords-school-tool-top.png`
- `performance/2026-07-14-apple-ads-keywords-school-tool-full.png`

Apple Ads totals shown:
- Spend: $54.45
- Impressions: 4,433
- Taps: 70
- Installs: 9
- Avg CPT: $0.78
- Avg CPA: $6.05
- Overall TTR: 70 / 4,433 = 1.58%
- Tap-to-install rate: 9 / 70 = 12.9%

Change vs 2026-07-13:
- Spend: +$7.42
- Impressions: +295
- Taps: +8
- Installs: +3
- Marginal CPA: about $2.47
- Marginal tap-to-install: 3 / 8 = 37.5%

Apple Ads ad groups:

| Ad group | Status | Spend | Impressions | Taps | Installs | CPA | Read |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| US Summer Shift Schedule | Paused | $19.24 | 1,492 | 23 | 3 | $6.41 | Keep paused as historical control |
| US - School Tool Intent | Running | $17.50 | 1,185 | 25 | 3 | $5.83 | Best scaled group so far |
| US - Student Utility Adjacent | Running | $9.73 | 707 | 11 | 1 | $9.73 | Watch closely, still expensive |
| US - Search Match Discovery | Running | $6.27 | 921 | 9 | 1 | $6.27 | Useful for mining, not scale yet |
| US - Student Utility Apps | Running | $1.71 | 60 | 2 | 1 | $1.71 | Tiny but promising |
| US - Student Utility Keywords | Running | $0.00 | 31 | 0 | 0 | - | Wait |
| US - Work Shift Intent | Running | $0.00 | 37 | 0 | 0 | - | Do not expand yet |

Visible keyword notes:
- `gradekit`: $13.88 spend, 532 impressions, 20 taps, 3 installs, $4.63 CPA, 3.76% TTR.
- `[gradekit]` in the new/smaller group: $1.71 spend, 60 impressions, 2 taps, 1 install, $1.71 CPA.
- `student portal`: 466 impressions, 2 taps, 0 installs. Weak fit despite volume.
- `college planner`: 94 impressions, 0 taps.
- `class schedule`: 34 impressions, 0 taps.
- `assignment tracker`: 20 impressions, 0 taps.
- `work shift` terms still have no taps or installs.

Working conclusion:
- This is a better Apple Ads update than the previous one: cumulative CPA fell from $7.84 to $6.05, and the latest marginal CPA was about $2.47.
- The strongest direction is still school-tool / student-tool intent, especially `gradekit`.
- Work-shift positioning is not getting Apple Search Ads demand yet, even though it sounds seasonally logical.
- Keep spending small, keep the split tests running, and move budget toward terms that show installs instead of terms that only show impressions.

## 2026-07-14 App Store Connect Capture (data through July 13)

Source screenshots:
- `performance/2026-07-14-app-store-connect-dashboard-jul13.png`
- `performance/2026-07-14-app-store-connect-first-time-downloads-jul13.png`
- `performance/2026-07-14-app-store-connect-sources-jul13.png`
- `performance/2026-07-14-app-store-connect-impressions-jul13.png`
- `performance/2026-07-14-app-store-connect-product-page-views-jul13.png`

Key numbers:
- First-time downloads: 35 total; July 13 added 5.
- Product page views: 238 total; July 13 added 12.
- Impressions: 7,104 total; July 13 added 588.
- Conversion rate card: 0.8%; use carefully because it is impression-based.
- Updates: 45; redownloads: 6; IAPs: 3; proceeds: $8.

Working conclusion:
- Since the prior snapshot, downloads rose faster than product page views (+5 downloads on +12 product page views), so the App Store page itself is not the obvious bottleneck.
- Overall product-page-view-to-download is about 14.7%; July 13 alone was 41.7%, but that is a tiny sample.
- The bigger bottleneck is qualified reach / tap quality: impressions are large, but only about 3.35% become product page views.

## 2026-07-16 Apple Ads Capture

Source screenshots:
- `performance/2026-07-16-apple-ads-ad-groups.png`
- `performance/2026-07-16-apple-ads-keywords-student-utility-keywords.png`
- `performance/2026-07-16-apple-ads-keywords-student-utility-exact.png`
- `performance/2026-07-16-apple-ads-keywords-school-tool-top.png`
- `performance/2026-07-16-apple-ads-keywords-school-tool-expanded.png`

Apple Ads totals shown:
- Spend: $68.57
- Impressions: 5,343
- Taps: 87
- Installs: 13
- Avg CPT: $0.79
- Avg CPA: $5.27
- Overall TTR: 87 / 5,343 = 1.63%
- Tap-to-install rate: 13 / 87 = 14.9%

Change vs 2026-07-14:
- Spend: +$14.12
- Impressions: +910
- Taps: +17
- Installs: +4
- Marginal CPA: about $3.53
- Marginal tap-to-install: 4 / 17 = 23.5%

Change vs 2026-07-15:
- Spend: +$7.24
- Impressions: +446
- Taps: +8
- Installs: +2
- Marginal CPA: about $3.62
- Marginal tap-to-install: 2 / 8 = 25.0%

Apple Ads ad groups:

| Ad group | Status | Spend | Impressions | Taps | Installs | CPA | Read |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| US - School Tool Intent | Running | $22.86 | 1,494 | 32 | 4 | $5.71 | Best scaled group so far |
| US Summer Shift Schedule | Paused | $19.24 | 1,492 | 23 | 3 | $6.41 | Keep paused as historical control |
| US - Student Utility Adjacent | Running | $15.40 | 1,126 | 18 | 2 | $7.70 | Some installs, but expensive |
| US - Search Match Discovery | Running | $6.27 | 962 | 9 | 1 | $6.27 | Keep for keyword mining |
| US - Student Utility Apps | Running | $4.00 | 141 | 4 | 2 | $2.00 | Promising, tiny sample |
| US - Student Utility Keywords | Running | $0.80 | 73 | 1 | 1 | $0.80 | Promising, tiny sample |
| US - Work Shift Intent | Running | $0.00 | 55 | 0 | 0 | - | No signal yet |

Visible keyword notes:
- `gradekit`: $16.50 spend, 724 impressions, 24 taps, 4 installs, $4.12 CPA, 3.31% TTR.
- `[gradekit]`: $4.00 spend, 141 impressions, 4 taps, 2 installs, $2.00 CPA, 2.84% TTR.
- `college planner`: $0.80 spend, 13 impressions, 1 tap, 1 install, $0.80 CPA, 7.69% TTR. Tiny sample, but worth testing.
- `student portal`: $2.19 spend, 544 impressions, 3 taps, 0 installs, 0.55% TTR. Weak despite volume.
- `school schedule`: $1.43 spend, 38 impressions, 2 taps, 0 installs, 5.26% TTR. Needs more data before judging.
- `canvas`, `calendar`, and `agenda` got a few taps but no installs.
- Work-shift terms still have no taps or installs.

Working conclusion:
- Apple Ads is improving, not exploding. Cumulative CPA moved from $6.05 on July 14 to $5.27 on July 16.
- The marginal CPA from the latest added spend is around $3.50-$3.60, which is encouraging.
- The strongest scalable lane remains school/student intent. `gradekit` is the clearest keyword winner.
- Work-shift intent still has no meaningful Apple Search Ads signal, so do not put more money there right now.
- Keep using Apple Ads as a controlled learning channel, not the main growth engine yet.

## 2026-07-16 App Store Connect Capture (data through July 14)

Source screenshots:
- `performance/2026-07-16-asc-overview-july14.png`
- `performance/2026-07-16-asc-first-time-downloads-july14.png`
- `performance/2026-07-16-asc-product-page-views-july14.png`
- `performance/2026-07-16-asc-source-product-page-views-july14.png`
- `performance/2026-07-16-asc-impressions-july14.png`

Key numbers:
- First-time downloads: 37 total; July 14 added 2.
- Product page views: 251 total; July 14 added 13.
- Impressions: 7,844 total; July 14 added 740.
- Conversion rate card: 0.8%; use carefully because it is impression-based.
- Updates: 46; redownloads: 6; IAPs: 3; proceeds: $8.

Change vs 2026-07-14 App Store Connect capture:
- First-time downloads: +2 (35 -> 37)
- Product page views: +13 (238 -> 251)
- Impressions: +740 (7,104 -> 7,844)
- Updates: +1 (45 -> 46)
- Redownloads, IAPs, and proceeds: no meaningful movement.

Visible daily rows:

| Date | Impressions | Product page views | First-time downloads |
| --- | ---: | ---: | ---: |
| Jul 14, 2026 | 740 | 13 | 2 |
| Jul 13, 2026 | 588 | 12 | 5 |
| Jul 12, 2026 | 1,112 | 15 | 1 |
| Jul 11, 2026 | 977 | 18 | 2 |
| Jul 10, 2026 | 889 | 13 | 2 |
| Jul 9, 2026 | 1,374 | 11 | 3 |
| Jul 8, 2026 | 1,238 | 20 | 3 |
| Jul 7, 2026 | 351 | 7 | - |
| Jul 6, 2026 | 326 | 5 | - |
| Jul 5, 2026 | 15 | 9 | 3 |
| Jul 4, 2026 | 11 | 3 | - |
| Jul 3, 2026 | 73 | 60 | 8 |
| Jul 2, 2026 | 31 | 19 | 2 |
| Jul 1, 2026 | 11 | 3 | 1 |

Derived rates:
- Cumulative product-page-view-to-download: 37 / 251 = 14.7%.
- July 14 product-page-view-to-download: 2 / 13 = 15.4%.
- Recent July 8-14 product-page-view-to-download: 18 / 102 = 17.6%.
- Cumulative impression-to-product-page-view: 251 / 7,844 = 3.2%.
- July 14 impression-to-product-page-view: 13 / 740 = 1.8%.
- Recent July 8-14 impression-to-product-page-view: 102 / 6,918 = 1.5%.

Working conclusion:
- July 14 was normal, not a breakout: Apple Ads added a lot of impressions, but only 13 product page views and 2 downloads.
- The App Store page still does not look like the main problem: page-view-to-download is holding around 15%-18%.
- The weak spot is traffic quality before the App Store page. Paid impressions are broad, so tightening ad groups and keywords matters more than raising budget.
- Revenue did not move yet: IAPs stayed at 3 and proceeds stayed at $8.

## 2026-07-18 Apple Ads Capture

Source screenshots:
- `performance/2026-07-18-apple-ads-ad-groups.png`
- `performance/2026-07-18-apple-ads-keywords-school-tool-selected.png`
- `performance/2026-07-18-apple-ads-keywords-school-tool-top.png`
- `performance/2026-07-18-apple-ads-keywords-student-utility-exact.png`
- `performance/2026-07-18-apple-ads-keywords-student-utility-lower.png`

Apple Ads totals shown:
- Spend: $84.18
- Impressions: 6,190
- Taps: 105
- Installs: 18
- Avg CPT: $0.80
- Avg CPA: $4.68
- Overall TTR: 105 / 6,190 = 1.70%
- Tap-to-install rate: 18 / 105 = 17.1%

Change vs 2026-07-16:
- Spend: +$15.61 ($68.57 -> $84.18)
- Impressions: +847 (5,343 -> 6,190)
- Taps: +18 (87 -> 105)
- Installs: +5 (13 -> 18)
- Cumulative CPA improved from $5.27 to $4.68.
- Marginal CPA: $15.61 / 5 = $3.12.
- Marginal tap-to-install: 5 / 18 = 27.8%.

Apple Ads ad groups:

| Ad group | Status | Spend | Impressions | Taps | Installs | CPA | Read |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| US - School Tool Intent | Running | $25.29 | 1,644 | 35 | 5 | $5.06 | Best scaled group |
| US - Student Utility Adjacent | Running | $24.43 | 1,611 | 28 | 4 | $6.11 | Growing, but expensive |
| US Summer Shift Schedule | Paused | $19.24 | 1,492 | 23 | 3 | $6.41 | Keep paused as historical control |
| US - Student Utility Apps | Running | $7.65 | 258 | 8 | 4 | $1.91 | Best CPA so far, small sample |
| US - Search Match Discovery | Running | $6.77 | 1,017 | 10 | 1 | $6.77 | Keep capped for keyword mining |
| US - Student Utility Keywords | Running | $0.80 | 99 | 1 | 1 | $0.80 | Promising, tiny sample |
| US - Work Shift Intent | Running | $0.00 | 69 | 0 | 0 | - | No traction |

Visible keyword notes:
- `gradekit`: $17.50 spend, 737 impressions, 25 taps, 4 installs, $4.37 CPA, 3.39% TTR.
- `[gradekit]`: $7.65 spend, 258 impressions, 8 taps, 4 installs, $1.91 CPA, about 3.1% TTR.
- `student portal`: $3.63 spend, 629 impressions, 5 taps, 1 install, $3.63 CPA, 0.79% TTR.
- `study planner`: $1.21 spend, 11 impressions, 1 tap, 1 install. Tiny but worth testing.
- `college planner`: $0.80 spend, 13 impressions, 1 tap, 1 install. Tiny but worth testing.
- `school schedule`, `school planner`, `student planner`, `class schedule`, and broad `college planner` are getting impressions but mostly not converting yet.

Working conclusion:
- Apple Ads improved meaningfully since July 16. The latest spend came in cheaper than the campaign average.
- Current winners are school/student utility intent, especially `gradekit`, `[gradekit]`, and tiny signals from `study planner` / `college planner`.
- Work-shift intent still has no signal and should not receive more budget right now.
- Do not blindly raise budget yet. Shift spend toward the winning ad groups/keywords and keep broad discovery capped.

## 2026-07-18 App Store Connect Capture (data through July 17)

Source screenshots:
- `performance/2026-07-18-asc-overview-jul17.png`
- `performance/2026-07-18-asc-product-page-views-jul17.png`
- `performance/2026-07-18-asc-sources-product-page-views-jul17.png`

Key numbers:
- First-time downloads: 44
- Redownloads: 6
- Conversion rate card: 0.7%; use carefully because it is impression-based.
- Impressions: 9.78K
- Product page views: 275
- Updates: 47
- Proceeds: $8
- In-app purchases: 3
- Day 1 download-to-paid: 4.35%
- Day 7 download-to-paid: 6.06%

Change vs 2026-07-16 App Store Connect capture:
- First-time downloads: +7 (37 -> 44)
- Product page views: +24 (251 -> 275)
- Impressions: +1,936 (7,844 -> 9,780)
- Updates: +1 (46 -> 47)
- IAPs and proceeds: no movement.

Visible daily product page views:

| Date | Product page views |
| --- | ---: |
| Jul 17, 2026 | 6 |
| Jul 16, 2026 | 11 |
| Jul 15, 2026 | 7 |
| Jul 14, 2026 | 13 |
| Jul 13, 2026 | 12 |
| Jul 12, 2026 | 15 |
| Jul 11, 2026 | 18 |
| Jul 10, 2026 | 13 |
| Jul 9, 2026 | 11 |
| Jul 8, 2026 | 20 |
| Jul 7, 2026 | 7 |

Derived rates:
- Cumulative product-page-view-to-download: 44 / 275 = 16.0%.
- Cumulative impression-to-product-page-view: 275 / 9,780 = 2.81%.
- New capture impression-to-product-page-view: 24 / 1,936 = 1.24%.
- New capture product-page-view-to-download: 7 / 24 = 29.2%, but this is laggy and small-sample.

Working conclusion:
- App Store page view-to-download looks acceptable and may be improving.
- Impression-to-product-page-view is weak, meaning ads/placements are creating lots of exposure but not enough qualified taps to the product page.
- Monetization has not moved: more installs came in, but IAP and proceeds stayed flat.
- Current bottleneck sequence: ad targeting/intent quality first, then activation/paywall value. The App Store page itself is not the biggest fire.

## 2026-07-19 Apple Ads Capture

Source screenshots:
- `performance/images/2026-07-19/2026-07-19-apple-ads-ad-groups.png`
- `performance/images/2026-07-19/2026-07-19-apple-ads-keywords-school-tool.png`
- `performance/images/2026-07-19/2026-07-19-apple-ads-keywords-competitors-broad.png`
- `performance/images/2026-07-19/2026-07-19-apple-ads-keywords-student-utility-exact.png`
- `performance/images/2026-07-19/2026-07-19-apple-ads-keywords-student-utility-keywords.png`
- `performance/images/2026-07-19/2026-07-19-asc-first-time-downloads-through-jul18.png`
- `performance/2026-07-19-apple-ads-analysis.md`

Apple Ads totals shown:
- Spend: $90.79
- Impressions: 6,493
- Taps: 114
- Installs: 21
- Avg CPT: $0.80
- Avg CPA: $4.32
- Overall TTR: 114 / 6,493 = 1.76%
- Tap-to-install rate: 21 / 114 = 18.4%

App Store Connect first-time downloads shown:
- Total: 47
- Jul 18, 2026: 3
- Jul 17, 2026: 4
- Jul 16, 2026: 1
- Jul 15, 2026: 2
- Jul 14, 2026: 2
- Change vs 2026-07-18 App Store Connect capture: +3 first-time downloads (44 -> 47).

Change vs 2026-07-18:
- Spend: +$6.61 ($84.18 -> $90.79)
- Impressions: +303 (6,190 -> 6,493)
- Taps: +9 (105 -> 114)
- Installs: +3 (18 -> 21)
- Cumulative CPA improved from $4.68 to $4.32.
- Marginal CPA: $6.61 / 3 = $2.20.
- Marginal tap-to-install: 3 / 9 = 33.3%.

Apple Ads ad groups:

| Ad group | Status | Spend | Impressions | Taps | Installs | CPA | Read |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| US - Student Utility Adjacent | Running | $28.38 | 1,748 | 33 | 6 | $4.73 | Improved marginally, mixed keyword quality |
| US - School Tool Intent | Running | $25.51 | 1,691 | 36 | 5 | $5.10 | Volume, but generic terms are expensive |
| US Summer Shift Schedule | Paused | $19.24 | 1,492 | 23 | 3 | $6.41 | Keep paused |
| US - Student Utility Apps | Running | $9.26 | 329 | 10 | 5 | $1.85 | Best current ad group |
| US - Search Match Discovery | Running | $7.60 | 1,056 | 11 | 1 | $7.60 | Keep only as capped keyword mining |
| US - Student Utility Keywords | Running | $0.80 | 101 | 1 | 1 | $0.80 | Promising, tiny sample |
| US - Work Shift Intent | Running | $0.00 | 76 | 0 | 0 | - | Do not fund right now |

Visible keyword notes:
- `[gradekit]` in Student Utility Apps: $9.26 spend, 329 impressions, 10 taps, 5 installs, $1.85 CPA, 3.04% TTR. Best signal.
- `college planner`: $0.80 spend, 13 impressions, 1 tap, 1 install, $0.80 CPA, 7.69% TTR. Tiny but worth exact testing.
- `study planner`: $1.21 spend, 14 impressions, 1 tap, 1 install, $1.21 CPA, 7.14% TTR. Tiny but worth exact testing.
- `assignment tracker`: $1.19 spend, 60 impressions, 1 tap, 1 install, $1.19 CPA, 1.67% TTR. Tiny but worth exact testing.
- `gradekit` broad/exact variants outside the strongest exact ad group are useful but more expensive: around $4.05-$4.37 CPA.
- `student portal` has volume but weak TTR: $3.84 spend, 653 impressions, 6 taps, 1 install, 0.92% TTR.
- `agenda`, `canvas`, and `calendar` have paid taps but no installs.
- Work-shift terms still have no taps or installs.

Working conclusion:
- The newest spend is better than the campaign average, but the signal is concentrated in a few student/school utility terms.
- The +3 App Store Connect first-time downloads line up with the +3 Apple Ads installs since the prior ad capture, so paid search may be carrying most current incremental downloads.
- Since the first $100 was Apple credit and the account is now close to that spend level, do not scale budget yet.
- Keep `[gradekit]` exact and small exact tests around `college planner`, `study planner`, and `assignment tracker`.
- Keep discovery/search match capped only for search-term mining.
- Pause or lower broad/generic terms that pass 3 paid taps with 0 installs, or spend more than the target CPA with 0 installs.
- Next serious product-side step is Apple Ads attribution: join ad group/keyword source to activation, paywall, purchase start, and production RevenueCat purchase events before increasing spend.

## 2026-07-20 Apple Ads Capture

Source screenshots:
- `performance/images/2026-07-20/2026-07-20-apple-ads-ad-groups.png`
- `performance/images/2026-07-20/2026-07-20-apple-ads-keywords-student-utility-adjacent.png`
- `performance/images/2026-07-20/2026-07-20-apple-ads-keywords-school-tool.png`
- `performance/images/2026-07-20/2026-07-20-apple-ads-keywords-student-utility-apps-exact.png`
- `performance/images/2026-07-20/2026-07-20-apple-ads-search-terms-discovery.png`
- `performance/2026-07-20-apple-ads-analysis.md`

Apple Ads totals shown:
- Spend: $98.28
- Impressions: 6,757
- Taps: 122
- Installs: 22
- Avg CPT: $0.81
- Avg CPA: $4.47
- Overall TTR: 122 / 6,757 = 1.81%
- Tap-to-install rate: 22 / 122 = 18.0%

Change vs 2026-07-19:
- Spend: +$7.49 ($90.79 -> $98.28)
- Impressions: +264 (6,493 -> 6,757)
- Taps: +8 (114 -> 122)
- Installs: +1 (21 -> 22)
- Cumulative CPA worsened from $4.32 to $4.47.
- Marginal CPA: $7.49 / 1 = $7.49.
- Marginal tap-to-install: 1 / 8 = 12.5%.

Apple Ads ad groups:

| Ad group | Status | Spend | Impressions | Taps | Installs | CPA | Read |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| US - Student Utility Adjacent | Running | $29.10 | 1,850 | 34 | 6 | $4.85 | Spent slightly more with no new install |
| US - School Tool Intent | Running | $25.51 | 1,719 | 36 | 5 | $5.10 | No meaningful new spend/install |
| US Summer Shift Schedule | Paused | $19.24 | 1,492 | 23 | 3 | $6.41 | Keep paused |
| US - Student Utility Apps | Running | $16.04 | 427 | 17 | 6 | $2.67 | Best cumulative group, but latest marginal CPA was weak |
| US - Search Match Discovery | Running | $7.60 | 1,084 | 11 | 1 | $7.60 | Discovery only, no scale |
| US - Student Utility Keywords | Running | $0.80 | 104 | 1 | 1 | $0.80 | Tiny, no new signal |
| US - Work Shift Intent | Running | $0.00 | 81 | 0 | 0 | - | Pause/unfund |

Visible keyword notes:
- `[gradekit]` in Student Utility Apps: $16.04 spend, 427 impressions, 17 taps, 6 installs, $2.67 CPA, 3.98% TTR. Best cumulative keyword, but July 19 -> July 20 marginal CPA was $6.78.
- `gradekit` in Student Utility Adjacent: 866 impressions, 20 taps, 4 installs, $4.22 CPA, 2.31% TTR. Useful but worse than exact `[gradekit]`.
- `gradekit` in School Tool Intent: $17.50 spend, 741 impressions, 25 taps, 4 installs, $4.37 CPA. Stable, but not improving.
- `study planner`: still 1 tap / 1 install; no meaningful new volume.
- `assignment tracker`: still 1 tap / 1 install; additional impressions but no new taps.
- `school planner`, `student planner`, `school schedule`, `agenda`, `canvas`, and `calendar` have taps/impressions but weak or no installs.
- Work-shift terms still have no taps.

Search Terms notes:
- `US - Search Match Discovery` totals: $7.60 spend, 1,085 impressions, 11 taps, 1 install, $7.60 CPA.
- `gradekit` is the only visible converting Search Match term: $1.29 spend, 102 impressions, 3 taps, 1 install, $1.29 CPA.
- Everything outside visible `gradekit` spent $6.31 for 8 taps and 0 installs.
- Low-volume terms: $5.31 spend, 576 impressions, 7 taps, 0 installs. Biggest waste bucket.
- `parentvue`: $1.00 spend, 271 impressions, 1 tap, 0 installs. Add negative.
- `моя школа`, `central reach`, `cornerstone`, `todesk`, `orah`, and `meshcore` have impressions but no taps/spend yet; add obvious irrelevant ones as negatives if they start spending.

Working conclusion:
- July 20 weakens the scale case. The campaign is still directionally better than early July, but the newest spend was expensive.
- Keep exact `[gradekit]`, but cap the ad group. Do not raise bids.
- Lower/cap Student Utility Adjacent and broad/generic school-tool terms.
- Keep Search Match only if capped tightly and used for Search Terms mining. The current Search Match value is basically `gradekit`; the rest is leakage.
- Add Search Match negatives now, especially `parentvue`, `todesk`, and `meshcore`; pause Discovery if the low-volume bucket keeps spending without installs.
- Do not cross into higher daily spend with personal cash until attribution connects keywords to activation/paywall/revenue.
