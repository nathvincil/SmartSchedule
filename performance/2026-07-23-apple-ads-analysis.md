# 2026-07-23 Apple Ads analysis

## Source screenshots

- `performance/images/2026-07-23/2026-07-23-apple-ads-ad-groups.png`
- `performance/images/2026-07-23/2026-07-23-apple-ads-keywords-student-utility-apps-exact.png`
- `performance/images/2026-07-23/2026-07-23-apple-ads-keywords-school-tool.png`
- `performance/images/2026-07-23/2026-07-23-apple-ads-keywords-student-utility-adjacent.png`

Notes: some spend columns are hidden behind the fixed Apple Ads table overlay in the screenshots. Where needed, spend is inferred from installs x CPA or taps x CPT. Treat those rows as directionally accurate.

## Executive read

Do not scale the whole account. Scale only exact `[gradekit]`.

The account-level number looks decent: spend is now around $115.18, installs are 26, and blended CPA is $4.43. But the marginal data since July 20 shows a very concentrated winner:

- Total since July 20: +$16.90 spend, +20 taps, +4 installs, about $4.23 marginal CPA.
- Exact `[gradekit]` / `US - Student Utility Apps`: +$7.25 spend, +10 taps, +4 installs, about $1.81 marginal CPA.
- Everything else combined: about +$9.65 spend, +10 taps, 0 installs.

That is the whole story. The app has one paid-search lane worth funding right now. The rest should be treated as leakage until it proves otherwise.

## Account snapshot

| Metric | 2026-07-20 | 2026-07-23 | Change |
| --- | ---: | ---: | ---: |
| Spend | $98.28 | ~$115.18 | +$16.90 |
| Impressions | 6,757 | 7,781 | +1,024 |
| Taps | 122 | 142 | +20 |
| Installs | 22 | 26 | +4 |
| Avg CPT | $0.81 | $0.81 | flat |
| Avg CPA | $4.47 | $4.43 | -$0.04 |
| TTR | 1.81% | 1.82% | flat |
| Tap -> install | 18.0% | 18.3% | flat |

The blended account improved slightly, but only because exact `[gradekit]` carried the new installs.

## Ad group read

| Ad group | Status | Spend | Impressions | Taps | Installs | CPA | Read |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| US - Student Utility Apps | Running | $23.29 | 603 | 27 | 10 | $2.33 | Best group by far. New spend was excellent. |
| US - Student Utility Keywords | Running | $0.80 | 129 | 1 | 1 | $0.80 | Tiny signal, no new delivery. Keep tiny. |
| US - School Tool Intent | Running | ~$25.50 | 1,841 | 36 | 5 | $5.10 | Stable but not growing. Keep low only. |
| US - Student Utility Adjacent | Running | ~$36.42 | 2,386 | 41 | 6 | $6.07 | Biggest current leak. Spent more, no new installs. |
| US Summer Shift Schedule | Paused | ~$19.23 | 1,492 | 23 | 3 | $6.41 | Keep paused. |
| US - Search Match Discovery | Running | ~$9.91 | 1,249 | 14 | 1 | $9.91 | Discovery leak. Pause or hard cap. |
| US - Work Shift Intent | Paused | $0.00 | 81 | 0 | 0 | - | Keep paused. |

## Deltas since July 20

| Ad group | Spend delta | Impression delta | Tap delta | Install delta | Marginal CPA | Decision |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Student Utility Apps | +$7.25 | +176 | +10 | +4 | $1.81 | Scale carefully. |
| Student Utility Adjacent | +~$7.32 | +536 | +7 | +0 | - | Pause/cut hard. |
| Search Match Discovery | +~$2.31 | +165 | +3 | +0 | - | Pause unless mining terms. |
| School Tool Intent | ~$0.00 | +122 | +0 | +0 | - | Leave low. |
| Student Utility Keywords | $0.00 | +25 | +0 | +0 | - | Leave tiny. |

This is stronger evidence than the July 20 capture. The July 20 read was "cap everything." The July 23 read is "fund exact `[gradekit]`, but only from money pulled out of the bad groups."

## Keyword read

### Exact `[gradekit]`

`US - Student Utility Apps` is effectively exact `[gradekit]`:

| Keyword | Max CPT | Spend | Impressions | Taps | Installs | CPA | Avg CPT | Read |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `[gradekit]` | $1.00 | $23.29 | 603 | 27 | 10 | $2.33 | $0.86 | Winner. Keep and give it controlled budget. |

Since July 20:

- Spend: +$7.25.
- Impressions: +176.
- Taps: +10.
- Installs: +4.
- Marginal CPA: $1.81.
- Marginal tap-to-install: 40%.

This is the only thing in the account that deserves more money today.

### School Tool Intent

| Keyword | Spend | Impressions | Taps | Installs | CPA | Read |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `gradekit` | $17.50 | 742 | 25 | 4 | $4.37 | OK, but exact `[gradekit]` is much better. |
| `student portal` | $3.84 | 754 | 6 | 1 | $3.84 | One install, but low intent. Keep low only. |
| `school schedule` | ~$1.42 | 44 | 2 | 0 | - | Pause if it gets another no-install tap. |
| `agenda` | ~$1.00 | 40 | 1 | 0 | - | Pause. |
| `canvas` | ~$0.97 | 45 | 1 | 0 | - | Pause/negative if search terms confirm wrong intent. |
| `calendar` | ~$0.77 | 54 | 1 | 0 | - | Pause. |

This group is not a growth engine. Keep only `gradekit` and maybe `student portal` at low bid, or let it sit with a very small cap.

### Student Utility Adjacent

| Keyword | Impressions | Taps | Installs | Read |
| --- | ---: | ---: | ---: | --- |
| `gradekit` | 1,031 | 21 | 4 | No new installs since July 20. Exact is better. |
| `[gradekit]` | 260 | 8 | 0 | Paused; keep paused. |
| `academic calendar...` | 220 | 4 | 0 | Spending risk. Pause. |
| `school planner` | 102 | 3 | 0 | Paused; keep paused. |
| `student planner` | 253 | 2 | 0 | Paused; keep paused. |
| `study planner` | 44 | 1 | 1 | Keep only as exact small test. |
| `assignment tracker` | 122 | 1 | 1 | Keep only as exact small test. |
| `school schedule` | 48 | 1 | 0 | Pause. |
| `class schedule` | 144 | 0 | 0 | No value yet. |
| `college planner` | 121 | 0 | 0 | Earlier signal, but no current taps. Tiny exact only. |

The group-level delta is bad: +~$7.32 and +7 taps with 0 installs since July 20. It should not receive broad budget.

## What to do now

Do this in Apple Ads today:

1. Keep total spend capped around $5-$6/day for the next 48 hours.
2. Increase budget allocation to exact `[gradekit]`, not the full campaign. Put roughly $3.50-$4.00/day there.
3. Keep `[gradekit]` max CPT at $1.00 for now. If it stops delivering while CPA stays under $3.00, raise only to $1.10.
4. Pause or hard-cap `US - Student Utility Adjacent` to $0.50/day. It is now the main leak.
5. In Adjacent, pause `academic calendar`, `school schedule`, and any non-converting generic planner term. Keep `study planner` and `assignment tracker` only as exact tests in a separate tiny group.
6. Pause `US - Search Match Discovery` for 48 hours unless you are actively pulling Search Terms and adding negatives. If it stays on, cap it at $0.25-$0.50/day.
7. Keep `US - School Tool Intent` low. Do not raise bids. It can support learning, but exact `[gradekit]` is winning the same theme with better economics.
8. Keep `US Summer Shift Schedule` and `US - Work Shift Intent` paused.

## Suggested structure

Use four groups:

1. `US - Exact Winners`
   - `[gradekit]`
   - Budget: $3.50-$4.00/day.
   - Max CPT: $1.00, then $1.10 only if delivery is capped.

2. `US - Student Planner Exact Tests`
   - `[study planner]`
   - `[assignment tracker]`
   - `[college planner]`
   - `[class timetable]`
   - `[timetable planner]`
   - Budget: $1.00/day total.
   - Stop a keyword after 3 paid taps and 0 installs.

3. `US - School Tool Controlled`
   - `gradekit`
   - `student portal`
   - Budget: $0.50-$1.00/day.
   - Low bid only.

4. `US - Discovery`
   - Search Match or broad only when mining.
   - Budget: $0-$0.50/day.
   - Add exact winners as exact-match negatives if this stays active, so it does not compete with the exact winner group. Apple's own campaign-structure guidance says discovery campaigns should exclude keywords already covered by brand/category/competitor groups as exact negatives.

## Negative keywords

Add negatives from the earlier Search Terms screenshots, especially in Discovery:

- `parentvue`
- `todesk`
- `meshcore`
- `central reach`
- `cornerstone`
- `orah`
- `моя школа`

Consider exact negatives for low-intent terms that keep tapping without installs:

- `canvas`
- `calendar`
- `agenda`
- `student portal` if it spends another $3-$4 with no second install.

Apple Ads help explicitly frames negative keywords as a cost-control tool when performance data shows a term does not convert.

## Product next step

The paid winner is competitor/search-intent traffic around `gradekit`, not generic "student planner" yet. That means the App Store page and first-run app experience should answer this user immediately:

- "I need my class schedule, assignments, and school week organized fast."

Next product/marketing action:

1. Create a custom App Store product page or screenshot set for the student-tool lane.
2. First screenshot/value prop should emphasize class schedule, assignments, reminders, and quick import.
3. Keep "shifts & money" visible, but not as the lead for `[gradekit]` traffic.
4. In-app, measure whether Apple Ads installs complete one activation event: import a schedule, create 3 events, enable reminders/calendar sync, or open Weekly Review.

## Attribution next step

Before going past $6/day, wire Apple Ads attribution into activation and purchase analytics. Apple's current developer docs point to AdServices for Apple Ads campaign attribution on iOS 14.3 and later, and the older iAd attribution API is legacy/deprecated.

Minimum useful fields:

- campaign id/name
- ad group id/name
- keyword id/term where available
- first session activation
- paywall view
- trial/subscription purchase

Without that, Apple Ads can optimize only to installs. Installs are not enough once this is your money.

## Stop rules

For the next $15:

- Continue exact `[gradekit]` if CPA stays under $3.00 and at least some installs activate.
- Hold/cut if exact `[gradekit]` rises above $4.00 CPA over the next 5 installs.
- Pause any non-winner keyword after 3 paid taps and 0 installs.
- Pause any group that spends $5 with 0 installs.
- Do not raise total budget unless a keyword produces installs and activation, not just taps.

## Decision

Spend, but narrowly.

This is no longer "turn ads off." The exact `[gradekit]` lane is good enough to fund. But the account is also proving that broad/adjacent/discovery spend can quietly eat the same amount of money with no extra installs.

The next serious growth move is:

1. Pull money out of Adjacent and Discovery.
2. Put it into exact `[gradekit]`.
3. Build the student-tool product page angle.
4. Add Apple Ads attribution to activation and purchase.

That is how this becomes a growth system instead of just buying downloads.

## References

- Apple Ads help: keyword broad match can discover relevant search terms, and the Search Terms tab shows what broad match is matching to: https://ads.apple.com/app-store/help/keywords/0059-understand-keyword-match-types
- Apple Ads help: negative keywords can control costs and improve efficiency when search queries do not apply or do not convert: https://ads.apple.com/app-store/help/keywords/0060-use-negative-keywords
- Apple Ads best practices: discovery campaigns should add already-covered keywords as exact-match negatives: https://ads.apple.com/app-store/best-practices/campaign-structure
- Apple Developer: AdServices retrieves Apple Ads attribution data from Apple Ads campaigns: https://developer.apple.com/documentation/adservices
