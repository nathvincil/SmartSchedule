# 2026-07-20 Apple Ads analysis

## Source screenshots

- `performance/images/2026-07-20/2026-07-20-apple-ads-ad-groups.png`
- `performance/images/2026-07-20/2026-07-20-apple-ads-keywords-student-utility-adjacent.png`
- `performance/images/2026-07-20/2026-07-20-apple-ads-keywords-school-tool.png`
- `performance/images/2026-07-20/2026-07-20-apple-ads-keywords-student-utility-apps-exact.png`
- `performance/images/2026-07-20/2026-07-20-apple-ads-search-terms-discovery.png`

## Snapshot

Apple Ads totals shown for the last 30 days:

| Metric | 2026-07-19 | 2026-07-20 | Change |
| --- | ---: | ---: | ---: |
| Spend | $90.79 | $98.28 | +$7.49 |
| Impressions | 6,493 | 6,757 | +264 |
| Taps | 114 | 122 | +8 |
| Installs | 21 | 22 | +1 |
| Avg CPT | $0.80 | $0.81 | +$0.01 |
| Avg CPA | $4.32 | $4.47 | +$0.15 |
| TTR | 1.76% | 1.81% | +0.05pp |
| Tap-to-install | 18.4% | 18.0% | -0.4pp |

Marginal read since the July 19 capture:

- Marginal CPA: $7.49 / 1 = $7.49.
- Marginal TTR: 8 / 264 = 3.03%.
- Marginal tap-to-install: 1 / 8 = 12.5%.

This is weaker than July 19. The campaign still looks better than it did earlier in the month, but the newest spend did not justify scaling. The cumulative CPA worsened from $4.32 to $4.47.

## Ad group read

| Ad group | Status | Spend | Impressions | Taps | Installs | CPA | TTR | Tap -> install | Read |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| US - Student Utility Apps | Running | $16.04 | 427 | 17 | 6 | $2.67 | 3.98% | 35.3% | Best cumulative performer, but newest spend was weaker. Keep capped. |
| US - Student Utility Keywords | Running | $0.80 | 104 | 1 | 1 | $0.80 | 0.96% | 100.0% | No new signal; keep tiny. |
| US - Student Utility Adjacent | Running | $29.10 | 1,850 | 34 | 6 | $4.85 | 1.84% | 17.6% | Spent more with no new install. Lower/cap. |
| US - School Tool Intent | Running | $25.51 | 1,719 | 36 | 5 | $5.10 | 2.09% | 13.9% | No meaningful new spend/install. Keep only if capped. |
| US Summer Shift Schedule | Paused | $19.24 | 1,492 | 23 | 3 | $6.41 | 1.54% | 13.0% | Keep paused. |
| US - Search Match Discovery | Running | $7.60 | 1,084 | 11 | 1 | $7.60 | 1.01% | 9.1% | Discovery only. No scale. |
| US - Work Shift Intent | Running | $0.00 | 81 | 0 | 0 | - | 0.0% | - | Pause or leave unfunded. |

Ad group deltas vs July 19:

- `US - Student Utility Apps`: +$6.78, +98 impressions, +7 taps, +1 install. Marginal CPA $6.78. This is the key warning.
- `US - Student Utility Adjacent`: +$0.72, +102 impressions, +1 tap, +0 installs.
- `US - School Tool Intent`: +28 impressions, but no new taps/spend/install.
- `US - Search Match Discovery`: +28 impressions, no new taps/spend/install.
- `US - Student Utility Keywords`: +3 impressions, no new taps/spend/install.
- `US - Work Shift Intent`: +5 impressions, no taps.

## Keyword read

### Student Utility Apps exact group

| Keyword | Spend | Impressions | Taps | Installs | CPA | Avg CPT | TTR | Read |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `[gradekit]` | $16.04 | 427 | 17 | 6 | $2.67 | $0.94 | 3.98% | Still the best cumulative keyword. |
| `[timetable planner]` | $0.00 | 0 | 0 | 0 | - | - | - | No delivery. |
| `[class timetable]` | $0.00 | 0 | 0 | 0 | - | - | - | No delivery. |
| `[istudiez pro]` | $0.00 | 0 | 0 | 0 | - | - | - | No delivery. |
| `[school assistant]` | $0.00 | 0 | 0 | 0 | - | - | - | No delivery. |
| `[power planner]` | $0.00 | 0 | 0 | 0 | - | - | - | No delivery. |
| `[my study life]` | $0.00 | 0 | 0 | 0 | - | - | - | No delivery. |

`[gradekit]` delta vs July 19:

- Spend: +$6.78.
- Impressions: +98.
- Taps: +7.
- Installs: +1.
- Marginal CPA: $6.78.
- Marginal tap-to-install: 14.3%.

Conclusion: keep `[gradekit]`, but cap it. The cumulative CPA is still good, but the new spend weakened.

### Student Utility Adjacent group

Visible rows:

| Keyword | Impressions | Taps | Installs | Avg CPA | Avg CPT | TTR | Read |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `gradekit` | 866 | 20 | 4 | $4.22 | $0.84 | 2.31% | Useful but worse than exact `[gradekit]`. |
| `[gradekit]` | 260 | 8 | 0 | $0.00 | $0.76 | 3.08% | Keep paused; this row spent without installs. |
| `school planner` | 100 | 3 | 0 | $0.00 | $0.83 | 3.0% | Pause/cap; no installs. |
| `student planner` | 247 | 1 | 0 | $0.00 | $1.22 | 0.4% | Weak. Pause/cap. |
| `study planner` | 14 | 1 | 1 | $1.21 | $1.21 | 7.14% | Keep as exact test, but tiny. |
| `assignment tracker` | 70 | 1 | 1 | $1.19 | $1.19 | 1.43% | Keep as exact test, but tiny. |
| `class schedule` | 121 | 0 | 0 | $0.00 | $0.00 | 0.0% | No delivery quality. |
| `college planner` | 108 | 0 | 0 | $0.00 | $0.00 | 0.0% | Has impressions but no taps here. |

Conclusion: this group is too mixed. Pull the winners into a smaller exact-test group and reduce the broader/default bid.

### School Tool Intent group

Visible rows:

| Keyword | Spend | Impressions | Taps | Installs | CPA | Avg CPT | Read |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `gradekit` | $17.50 | 741 | 25 | 4 | $4.37 | $0.70 | Stable, but not improving. |
| `student portal` | $3.84 | 671 | 6 | 1 | $3.84 | $0.64 | One install, but low intent/TTR. Keep low bid only. |
| `school schedule` | $1.43 | 44 | 2 | 0 | - | $0.71 | Pause after next no-install tap. |
| `agenda` | $1.00 | 37 | 1 | 0 | - | $1.00 | Pause/cap. |
| `canvas` | $0.97 | 42 | 1 | 0 | - | $0.97 | Pause/cap unless search terms show relevance. |
| `calendar` | $0.77 | 47 | 1 | 0 | - | $0.77 | Pause/cap. |

Conclusion: School Tool Intent has the right broad direction but too much waste. Exact `[gradekit]` is better than broad `gradekit`; keep broad only with a lower bid.

## Search Terms read

The Search Terms screenshot is the clearest evidence from July 20 because it shows what Search Match Discovery is actually buying.

Search Match Discovery totals:

| Metric | Value |
| --- | ---: |
| Spend | $7.60 |
| Impressions | 1,085 |
| Taps | 11 |
| Installs | 1 |
| Avg CPT | $0.69 |
| Avg CPA | $7.60 |
| TTR | 1.01% |
| Tap -> install | 9.1% |

Visible search terms:

| Search term | Spend | Impressions | Taps | Installs | CPA | Avg CPT | Read |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Low volume terms | $5.31 | 576 | 7 | 0 | - | $0.76 | Biggest waste bucket. Needs export/detail if possible; otherwise cap hard. |
| `parentvue` | $1.00 | 271 | 1 | 0 | - | $1.00 | Weak/likely wrong intent. Add as negative. |
| `gradekit` | $1.29 | 102 | 3 | 1 | $1.29 | $0.43 | Only visible Search Match winner. |
| `моя школа` | $0.00 | 47 | 0 | 0 | - | - | Irrelevant/non-English school-app intent. Negative if it starts spending. |
| `central reach` | $0.00 | 28 | 0 | 0 | - | - | Irrelevant/adjacent software intent. Negative if it starts spending. |
| `cornerstone` | $0.00 | 20 | 0 | 0 | - | - | Irrelevant/enterprise learning/HR intent. Negative if it starts spending. |
| `todesk` | $0.00 | 15 | 0 | 0 | - | - | Irrelevant. Negative. |
| `orah` | $0.00 | 14 | 0 | 0 | - | - | Unknown/low priority. Negative if it starts spending. |
| `meshcore` | $0.00 | 12 | 0 | 0 | - | - | Irrelevant. Negative. |

The key math:

- `gradekit` Search Match: $1.29 spend, 1 install.
- Everything else visible/hidden: $6.31 spend, 8 taps, 0 installs.
- So Search Match is currently only useful because it found `gradekit`; the rest is leakage.

Search Match decision:

- Do not scale Search Match Discovery.
- Keep it only if capped under $0.50/day and used for term mining.
- Add `parentvue`, `todesk`, `meshcore`, and other clearly irrelevant terms as negatives now.
- If the low-volume bucket keeps spending and Apple does not reveal usable terms, pause Discovery for 48 hours and let exact `[gradekit]` plus exact student-planner tests carry spend.
- Do not automatically negative `gradekit` out of Search Match yet: it is currently cheaper there than in the exact group. First lower exact `[gradekit]` bid and see whether exact can capture the traffic at acceptable CPA.

## What changed since yesterday

Yesterday's advice was "keep ads on, cap, and protect `[gradekit]`." Today's data strengthens the cap part.

The one new install came mostly from `US - Student Utility Apps`, but that group spent $6.78 to get it. That is much worse than its cumulative $2.67 CPA and worse than the target needed for confidence. Do not scale it just because the cumulative line still looks good.

## Immediate actions

Do these in Apple Ads now:

1. Set total campaign budget to no more than $5/day.
2. Put `US - Student Utility Apps` on a hard cap around $2/day.
3. Keep `[gradekit]` exact running, but do not raise its bid. If delivery remains high, lower max CPT from $1.25 to around $1.00-$1.10.
4. Lower `US - Student Utility Adjacent` default/max CPT from $1.50 to $0.75-$1.00.
5. Lower or pause `school planner`, `student planner`, `school schedule`, `agenda`, `canvas`, and `calendar` unless the Search Terms tab shows relevant converting queries.
6. Keep `study planner` and `assignment tracker`, but move/test them as exact keywords with tiny budget.
7. Keep `US - Search Match Discovery` only if it is capped to $0.50/day and you are actively exporting Search Terms.
8. Pause `US - Work Shift Intent`. No taps after 81 impressions.
9. Add negatives in Discovery: `parentvue`, `todesk`, `meshcore`, and any other clearly irrelevant terms from the export. Watch `моя школа`, `central reach`, `cornerstone`, and `orah`; negative them if they start spending.
10. If the hidden low-volume bucket spends another $2-$3 with no install, pause Search Match Discovery.

## Decision

Do not scale.

Keep Apple Ads alive as a capped learning channel. The campaign crossed from Apple-credit territory into your own-money territory. The July 20 marginal CPA of $7.49 is too high to treat as growth spend.

The current best wedge remains student utility / school-tool intent, especially exact `[gradekit]`. But the next step is not more budget. The next step is:

- Search Terms export
- negative keywords
- tighter exact groups
- Apple Ads attribution into activation/paywall/revenue

If the next $10-$15 does not produce at least 3-5 installs or a production subscriber/activation signal, reduce spend further until attribution is implemented.
