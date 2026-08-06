# Fasti growth decision memo

Date: 2026-07-19

This memo combines the day-one App Store Connect history, Apple Ads screenshots, the performance tracker workbook, and the latest July 19 screenshots.

2026-07-20 update: see `performance/2026-07-20-apple-ads-analysis.md`. The July 20 capture weakens the scale case: total spend rose from $90.79 to $98.28 while installs rose from 21 to 22, making marginal CPA $7.49. Keep ads capped and focus on Search Terms, negatives, and attribution before adding budget.

## Executive read

Apple Ads is improving, but it is not yet proven profitable growth.

The strongest signal is not generic "planner" demand. The strongest signal is school/student utility intent, especially `gradekit` and nearby student-tool terms. The App Store page is not the main bottleneck: product-page-view-to-download has held around 13%-16% and may be improving. The bottleneck is paid traffic quality plus missing post-install attribution.

Because the first $100 was Apple credit and the account is now at $90.79 spend, the next dollars should be treated as real acquisition tests with strict stop rules. Do not scale total budget yet.

## Since-day-one acquisition

Known App Store Connect snapshots:

| Checkpoint | Data through | First-time downloads | Product page views | Impressions | PPV -> download | Impression -> PPV |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 2026-07-07 capture | 2026-07-06 | 19 | ~141 | 574 | ~13.5% | ~24.6% |
| 2026-07-14 capture | 2026-07-13 | 35 | 238 | 7,104 | 14.7% | 3.35% |
| 2026-07-16 capture | 2026-07-14 | 37 | 251 | 7,844 | 14.7% | 3.20% |
| 2026-07-18 capture | 2026-07-17 | 44 | 275 | 9,780 | 16.0% | 2.81% |
| 2026-07-19 capture | 2026-07-18 | 47 | n/a | n/a | n/a | n/a |

Interpretation:

- Downloads grew from 19 to 47 after Apple Ads became meaningful: +28 downloads.
- Apple Ads reports 21 installs over the same overall ramp. Attribution windows and reporting lag make this imperfect, but paid search is likely responsible for a large share of incremental downloads.
- Product-page conversion is holding up: roughly 13%-16% from product page view to download.
- Impression quality got worse as paid exposure grew: impression-to-product-page-view fell from roughly 24.6% in the early organic/community period to 2.81% by the July 18 capture.
- That means the App Store page is not the first fire. The problem is too many low-intent impressions and not enough qualified taps.

## Apple Ads trend

| Capture | Spend | Impressions | Taps | Installs | Avg CPA | TTR | Tap -> install |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2026-07-09 | $17.58 | 1,310 | 20 | 2 | $8.79 | 1.53% | 10.0% |
| 2026-07-13 | $47.03 | 4,138 | 62 | 6 | $7.84 | 1.50% | 9.7% |
| 2026-07-14 | $54.45 | 4,433 | 70 | 9 | $6.05 | 1.58% | 12.9% |
| 2026-07-16 | $68.57 | 5,343 | 87 | 13 | $5.27 | 1.63% | 14.9% |
| 2026-07-18 | $84.18 | 6,190 | 105 | 18 | $4.68 | 1.70% | 17.1% |
| 2026-07-19 | $90.79 | 6,493 | 114 | 21 | $4.32 | 1.76% | 18.4% |

Trend:

- CPA improved from $8.79 to $4.32.
- Tap-to-install improved from 10.0% to 18.4%.
- The latest marginal spend was strong: +$6.61 produced +3 installs, or $2.20 marginal CPA.
- This is a real improvement, not noise in the same direction. But the sample is still only 21 paid installs, and revenue has not moved with installs.

## Monetization reality

Current App Store Connect monetization evidence:

- 47 first-time downloads through July 18.
- 3 in-app purchases in earlier captures.
- $8 proceeds.
- Day 1 download-to-paid was previously shown at 4.35%.
- Day 7 download-to-paid was previously shown at 6.06%.

This is the part that matters most now:

- Apple Ads average CPA: $4.32 per paid install.
- App Store proceeds per first-time download so far: $8 / 47 = $0.17.
- Apple Ads spend so far: $90.79.
- Observed proceeds so far cover only about 8.8% of ad spend.

This does not mean Apple Ads is bad. It means installs are not enough evidence. If paid installs become retained students or annual subscribers, the economics can work. If they only download and churn, the campaign loses money.

Break-even frame:

- Plus is CA$6.99 monthly or CA$59.99 yearly.
- Pro is CA$13.99 monthly or CA$119.99 yearly.
- At a $4.32 install CPA, paid acquisition needs either strong annual conversion, strong monthly retention, or a much cheaper CPA.
- Until attribution connects keyword -> activation -> paywall -> production purchase, the safe operating assumption is: current paid ads are good for learning, not yet for scaling.

## What is working

### 1. Exact or near-exact school utility intent

Best current ad group:

| Ad group | Spend | Impressions | Taps | Installs | CPA | Read |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| US - Student Utility Apps | $9.26 | 329 | 10 | 5 | $1.85 | Best performer, small sample |

Best current keyword:

| Keyword | Spend | Impressions | Taps | Installs | CPA | TTR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `[gradekit]` | $9.26 | 329 | 10 | 5 | $1.85 | 3.04% |

This should get protected budget.

### 2. `gradekit` broadly, but not all placements equally

Visible `gradekit` variants:

| Keyword/group | Spend | Taps | Installs | CPA |
| --- | ---: | ---: | ---: | ---: |
| `[gradekit]` in Student Utility Apps | $9.26 | 10 | 5 | $1.85 |
| `gradekit` in School Tool Intent | $17.50 | 25 | 4 | $4.37 |
| `gradekit` in Student Utility Adjacent | $16.18 | 19 | 4 | $4.05 |

Combined visible `gradekit` spend is roughly $42.94 for 13 installs, or about $3.30 CPA. That is the strongest repeatable lane.

### 3. Tiny student-planner signals

These are too small to scale, but too good to ignore:

| Keyword | Spend | Impressions | Taps | Installs | CPA |
| --- | ---: | ---: | ---: | ---: | ---: |
| `college planner` | $0.80 | 13 | 1 | 1 | $0.80 |
| `study planner` | $1.21 | 14 | 1 | 1 | $1.21 |
| `assignment tracker` | $1.19 | 60 | 1 | 1 | $1.19 |

These should become exact-match tests with small budgets.

## What is not working

### 1. Work shift positioning

Work-shift intent has impressions but no taps or installs. The seasonal logic was reasonable, but the market signal is absent in Apple Ads right now.

Decision: pause or leave unfunded.

### 2. Search Match Discovery as a scale channel

Latest Search Match Discovery:

- Spend: $7.60
- Impressions: 1,056
- Taps: 11
- Installs: 1
- CPA: $7.60

Decision: keep it only as a search-term mining channel with a small daily cap.

### 3. Generic planner/schedule terms

Terms like `school planner`, `student planner`, `class schedule`, `timetable`, `due date tracker`, and `student calendar` have generated impressions but little conversion evidence. Some should still be tested as exact match, but broad/generic bidding should stay low.

Decision: do not give generic planner terms scale budget until they prove installs and post-install value.

### 4. Institution/portal mismatch terms

Earlier search terms included spend/taps with no installs from terms like `lausd`, `jcampus`, `jcampus student`, low-volume search-match buckets, and an irrelevant foreign-language countdown term.

Decision: export the current Search Terms report and add obvious irrelevant terms as negatives.

## Ad account actions

Do these now.

### Budget

Set a hard 7-day test cap:

- Recommended: $5/day total, $35/week.
- Absolute max before attribution: $7/day, $49/week.
- Do not exceed this until keyword-level activation or production purchase data exists.

Budget allocation:

| Bucket | Daily budget | What belongs here |
| --- | ---: | --- |
| Exact winner | $2.75-$3.25/day | `[gradekit]` and any exact converting school-tool terms |
| Student planner exact tests | $1.25-$1.50/day | `[college planner]`, `[study planner]`, `[assignment tracker]`, `[school schedule]`, `[due date tracker]` |
| Discovery/search-term mining | $0.50-$0.75/day | Search Match or broad discovery only |
| Generic/broad leftovers | $0-$0.50/day | Only if needed for coverage |
| Work shift | $0/day | Pause or leave unfunded |

### Bids

Immediate bid rules:

- `[gradekit]`: keep at $1.25 max CPT for now. Raise only by $0.10-$0.15 if CPA stays below $2.50 after another 5 installs.
- `gradekit` broad: keep, but do not let it outrank exact. Bid around $0.75-$1.00.
- `college planner`, `study planner`, `assignment tracker`: exact match only, $0.75-$1.00 max CPT.
- Search Match Discovery: lower to $0.50-$0.65 max CPT.
- Generic schedule/planner terms with no installs: $0.50-$0.75 max CPT.

### Pauses / negatives

Pause or negative:

- Work shift ad group.
- Summer Shift stays paused.
- Any keyword with 3 paid taps and 0 installs.
- Any keyword that spends more than your target CPA with 0 installs.
- Any irrelevant search term from Search Terms export, especially institution-only or foreign-language terms that do not match Fasti.

Watch but do not scale:

- `student portal`: it has one install, but weak TTR. Keep low bid and stop quickly if it spends without another install.
- `canvas`, `calendar`, `agenda`: paid taps but no installs. Low bid only; pause after the next no-install tap cluster.

### Structure

Use this Apple Ads structure:

1. `US - Exact Winners`
   - Exact match only.
   - `[gradekit]`, plus future proven exact winners.
   - Highest budget share.

2. `US - Student Planner Exact Tests`
   - Exact match only.
   - `[college planner]`, `[study planner]`, `[assignment tracker]`, `[school schedule]`, `[due date tracker]`, `[class timetable]`, `[timetable planner]`.
   - Small budget, strict stop rules.

3. `US - Discovery Search Match`
   - Search Match on.
   - No manual scale intent.
   - Add exact winners as exact negative keywords so discovery does not compete with winners.

4. `US - Broad Controlled`
   - Broad match only for terms already directionally relevant.
   - Lower bids.
   - Promote winners into exact, then add them as negatives here.

This follows Apple's own guidance: exact match gives tighter control, broad/Search Match can discover new terms, and non-performing or already-promoted terms should be handled with negative keywords.

## Product and analytics actions

### Highest leverage engineering task

Implement Apple Ads attribution before increasing spend.

The app already has:

- client analytics in `src/lib/analytics.ts`
- paywall event tracking in `src/components/Paywall.tsx`
- server analytics and activation/paywall/retention dashboard logic in `server.ts`
- RevenueCat purchase and production-revenue truth

Missing piece:

- Apple Ads campaign/ad group/keyword attribution is not attached to app users, activation, paywall, or purchases.

Build:

1. Add an iOS AdServices attribution bridge.
2. On first app open, request the Apple Ads attribution token.
3. Send the token to the server.
4. Resolve it with Apple's AdServices attribution API.
5. Store `campaignId`, `adGroupId`, `keywordId`, `conversionType`, and country/region.
6. Attach those fields to analytics events for that install.
7. Join those fields to paywall and RevenueCat production purchase events in the admin dashboard.

Dashboard questions this unlocks:

- Which keyword creates onboarded users?
- Which keyword creates first value within 72 hours?
- Which keyword creates return visits?
- Which keyword creates paywall views?
- Which keyword creates purchase starts?
- Which keyword creates real production subscribers?
- Which keyword has positive payback?

Without this, the ad account can look healthy while the business loses money.

### Second product task

Add a `Search Terms` tab/process to the performance tracker.

Minimum columns:

- Date exported
- Campaign
- Ad group
- Search term
- Matched keyword
- Match source
- Spend
- Impressions
- Taps
- Installs
- CPA
- TTR
- Decision: exact winner / negative / watch / ignore
- Date action taken

This is the weekly operating system for Apple Ads. Screenshots are useful, but exports are how you stop waste.

### Third product task

Create custom product page variants for the winning intent buckets:

1. `Gradekit / school utility`
   - Message: class schedule + assignments in one student planner.
   - Avoid implying gradebook replacement unless Fasti truly does that.

2. `Study planner / assignment tracker`
   - Message: turn classes, exams, and due dates into a real weekly plan.

3. `College planner`
   - Message: classes, deadlines, work, money, and schedule in one place.

Use these in Apple Ads once each ad group has enough data. This should improve tap-to-install and post-install fit.

## Organic growth actions

The July 3 organic/community day was the best quality spike: 60 product page views and 8 first-time downloads. That is stronger than most paid traffic.

Do not abandon organic/community while tuning Apple Ads.

Next organic plays:

1. Repeat the student/community push, but with a clearer offer.
   - "I built a class schedule planner that turns courses, assignments, exams, and work shifts into one plan."
   - Include real screenshots.
   - Ask for feedback, not downloads.

2. Use the keyword winners as content.
   - `class schedule planner`
   - `college planner`
   - `study planner`
   - `assignment tracker`
   - `syllabus to calendar`
   - `student calendar`

3. Keep the web landing pages aligned to those terms.
   - The repo already has pages like `web/student-planner.html`, `web/study-planner.html`, `web/class-schedule-planner.html`, and `web/syllabus-to-calendar.html`.
   - Each page should have one clear App Store CTA with UTM tags so web traffic can be joined to app opens.

4. Build a small student referral loop.
   - The product is naturally social: classmates share schedules, links, course plans, or study planning.
   - Push sharing only after a user creates something valuable.

## 7-day scorecard

Review once per day, but make decisions after enough volume.

| Metric | Target | Action if missed |
| --- | ---: | --- |
| Apple Ads CPA | below $3.00 marginal, below $4.50 cumulative | Cut broad/generic spend first |
| Tap -> install | above 18% | If below, tighten terms or custom product page |
| TTR | above 2.0% on exact winners | If below, lower bid or rewrite metadata/CPP |
| Paid installs | 8-12 in 7 days at $5/day | If lower, bids may be too low or market too narrow |
| First value within 72h | needs dashboard attribution | If weak, fix onboarding before more spend |
| Production purchase | at least 1 from paid cohort before scaling | If zero after 30 paid installs, pause scaling |

## Decision rule

For the next week:

Keep Apple Ads on, but cap it.

Do not spend to "grow" yet. Spend to identify the first profitable wedge. The wedge is probably student utility / school-tool intent, not generic calendar/planner and not work shift.

Scale only when one of these happens:

- a keyword/ad group reaches 5+ installs with CPA below $2.50 and acceptable activation, or
- a keyword/ad group produces a real production subscriber, or
- attribution shows a paid cohort activating and returning better than organic.

Until then, the correct move is disciplined learning, not bigger budget.

## Sources

Local evidence:

- `performance/app-store-connect-stats-log.md`
- `performance/fasti-performance-tracker.xlsx`
- `performance/2026-07-19-apple-ads-analysis.md`
- `performance/images/2026-07-19/`

Apple references checked:

- Apple Ads bid guidance: https://ads.apple.com/app-store/help/bids-and-budget/0062-set-and-adjust-bids
- Apple Ads match types: https://ads.apple.com/app-store/help/keywords/0059-understand-keyword-match-types
- Apple Ads negative keywords: https://ads.apple.com/app-store/help/keywords/0060-use-negative-keywords
- Apple Ads campaign structure: https://ads.apple.com/app-store/best-practices/campaign-structure
- Apple Ads AdServices attribution: https://ads.apple.com/app-store/help/attribution/0028-measuring-ad-performance
