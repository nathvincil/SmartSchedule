# 2026-07-19 Apple Ads analysis

Full since-day-one growth memo: `performance/2026-07-19-growth-decision-memo.md`

## Source screenshots

- `performance/images/2026-07-19/2026-07-19-apple-ads-ad-groups.png`
- `performance/images/2026-07-19/2026-07-19-apple-ads-keywords-school-tool.png`
- `performance/images/2026-07-19/2026-07-19-apple-ads-keywords-competitors-broad.png`
- `performance/images/2026-07-19/2026-07-19-apple-ads-keywords-student-utility-exact.png`
- `performance/images/2026-07-19/2026-07-19-apple-ads-keywords-student-utility-keywords.png`
- `performance/images/2026-07-19/2026-07-19-asc-first-time-downloads-through-jul18.png`

## Snapshot

Apple Ads totals shown for the last 30 days:

| Metric | Value |
| --- | ---: |
| Spend | $90.79 |
| Impressions | 6,493 |
| Taps | 114 |
| Installs | 21 |
| Avg CPT | $0.80 |
| Avg CPA | $4.32 |
| TTR | 1.76% |
| Tap-to-install | 18.4% |

Change vs 2026-07-18 Apple Ads capture:

| Metric | Change |
| --- | ---: |
| Spend | +$6.61 |
| Impressions | +303 |
| Taps | +9 |
| Installs | +3 |
| Marginal CPA | $2.20 |
| Marginal TTR | 2.97% |
| Marginal tap-to-install | 33.3% |

Read: the newest spend was stronger than the campaign average, but it is still a small sample. The campaign average improved from $4.68 CPA on July 18 to $4.32 CPA on July 19.

## Ad group read

| Ad group | Status | Spend | Impressions | Taps | Installs | CPA | Read |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| US - Student Utility Apps | Running | $9.26 | 329 | 10 | 5 | $1.85 | Best performer. Exact `[gradekit]` is doing the real work. |
| US - Student Utility Keywords | Running | $0.80 | 101 | 1 | 1 | $0.80 | Promising, but too tiny to scale yet. |
| US - Student Utility Adjacent | Running | $28.38 | 1,748 | 33 | 6 | $4.73 | Improved since July 18, but mixed keyword quality. |
| US - School Tool Intent | Running | $25.51 | 1,691 | 36 | 5 | $5.10 | Has volume, but generic school-tool traffic is less efficient. |
| US Summer Shift Schedule | Paused | $19.24 | 1,492 | 23 | 3 | $6.41 | Keep paused. |
| US - Search Match Discovery | Running | $7.60 | 1,056 | 11 | 1 | $7.60 | Keep only as capped search-term mining. |
| US - Work Shift Intent | Running | $0.00 | 76 | 0 | 0 | - | No traction. Do not fund right now. |

Marginal movement since July 18:

- `US - Student Utility Apps`: +$1.61 spend, +2 taps, +1 install, marginal CPA $1.61.
- `US - Student Utility Adjacent`: +$3.95 spend, +5 taps, +2 installs, marginal CPA $1.98.
- `US - School Tool Intent`: +$0.22 spend, +1 tap, +0 installs.
- `US - Search Match Discovery`: +$0.83 spend, +1 tap, +0 installs.

## Keyword read

Clear winners:

| Keyword | Group read | Spend | Impressions | Taps | Installs | CPA | TTR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `[gradekit]` | Student Utility Apps exact | $9.26 | 329 | 10 | 5 | $1.85 | 3.04% |
| `college planner` | Student Utility Keywords | $0.80 | 13 | 1 | 1 | $0.80 | 7.69% |
| `study planner` | Student Utility Adjacent | $1.21 | 14 | 1 | 1 | $1.21 | 7.14% |
| `assignment tracker` | Student Utility Adjacent | $1.19 | 60 | 1 | 1 | $1.19 | 1.67% |

Useful but expensive:

| Keyword | Group read | Spend | Impressions | Taps | Installs | CPA | TTR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `gradekit` | School Tool Intent | $17.50 | 740 | 25 | 4 | $4.37 | 3.38% |
| `gradekit` | Student Utility Adjacent | $16.18 | 821 | 19 | 4 | $4.05 | 2.31% |
| `student portal` | School Tool Intent | $3.84 | 653 | 6 | 1 | $3.84 | 0.92% |

Weak or not proven:

- `agenda`, `canvas`, and `calendar` have paid taps but no installs.
- `school schedule` has taps and good TTR, but no installs yet.
- `school planner`, `student planner`, `class schedule`, `timetable`, `due date tracker`, and `student calendar` have impressions but little or no conversion signal.
- The paused `[gradekit]` inside Student Utility Adjacent spent $6.09 for 8 taps and 0 installs. Keep it paused.

## Money read

The campaign can produce cheap installs when spend is concentrated: the newest marginal CPA is $2.20, and the best exact ad group is at $1.85 CPA.

The business is not proven profitable yet. The July 18 App Store Connect capture showed 44 first-time downloads, 3 IAPs, and $8 proceeds. Against the July 19 Apple Ads average CPA of $4.32, installs alone are not enough. The serious question is not "Can ads buy installs?" It is "Which paid keywords produce retained users or subscribers?"

Until keyword-level revenue or activation is visible, do not scale the budget aggressively.

## App Store Connect addendum

The added App Store Connect screenshot shows first-time downloads at 47 total, with these visible daily rows:

| Date | First-time downloads |
| --- | ---: |
| Jul 18, 2026 | 3 |
| Jul 17, 2026 | 4 |
| Jul 16, 2026 | 1 |
| Jul 15, 2026 | 2 |
| Jul 14, 2026 | 2 |

Change vs the July 18 App Store Connect capture: first-time downloads increased from 44 to 47, so July 18 added 3 downloads. That matches the +3 installs shown in the Apple Ads delta since the previous ad capture. Treat this as directional rather than perfect attribution, but it suggests paid search may be responsible for most of the current incremental downloads.

## Next step

Run a 7-day controlled spend test, capped at about $5/day, with hard stop rules:

| Area | Daily budget share | Action |
| --- | ---: | --- |
| Exact winner | 55-60% | Keep `[gradekit]` exact live. Raise max CPT only in small steps if CPA stays below $2.50. |
| Student intent exact tests | 25-30% | Test exact `college planner`, `study planner`, `assignment tracker`, `school schedule`, and `due date tracker`. |
| Discovery | 10-15% | Keep Search Match or broad match only for search-term mining. Low bid, low cap. |
| Work shift | 0% | Pause or leave unfunded. No evidence yet. |

Immediate Apple Ads changes:

- Export Search Terms for all running ad groups.
- Add converting search terms as exact keywords in the right exact ad group.
- Add those exact winners as negatives in discovery/broad groups so you do not bid against yourself.
- Add obvious non-converting terms as negatives once they hit either 3 paid taps with 0 installs or spend above your target CPA with 0 installs.
- Lower generic/broad bids to $0.50-$0.75 unless they have already converted.
- Keep total daily spend capped until there is a production purchase or activation signal by keyword.

Product-side next step:

Implement Apple Ads attribution before scaling. The app already has analytics and RevenueCat purchase tracking. Add a small iOS attribution bridge that requests the Apple AdServices attribution token, resolves campaign/ad group/keyword attribution server-side, and attaches those IDs to existing analytics and RevenueCat/purchase events. This lets the dashboard answer:

- cost per activated user
- cost per paywall view
- cost per purchase start
- cost per production subscription
- revenue by keyword/ad group

Without that join, the campaign can look good on installs while still losing money after onboarding.

## References checked

- Apple Ads bid guidance: https://ads.apple.com/app-store/help/bids-and-budget/0062-set-and-adjust-bids
- Apple Ads match types: https://ads.apple.com/app-store/help/keywords/0059-understand-keyword-match-types
- Apple Ads negative keywords: https://ads.apple.com/app-store/help/keywords/0060-use-negative-keywords
- Apple Ads campaign structure: https://ads.apple.com/app-store/best-practices/campaign-structure
- Apple Ads performance measurement and AdServices attribution: https://ads.apple.com/app-store/help/attribution/0028-measuring-ad-performance
