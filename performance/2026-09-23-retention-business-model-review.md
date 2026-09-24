# Fasti retention and business-model review

Read September 23, 2026. Product analytics end at September 23 00:00 America/Toronto (04:00 UTC); RevenueCat includes a separately labeled current-day snapshot. Read-only production review. No product, price, entitlement, release, or customer data changed.

## Executive call

**Early traction; recurring value is unproven. Test a clearer hybrid offer and one focused recurring workflow before abandoning subscriptions.**

The owner's concern is plausible: a student who imports a fixed timetable once may finish their entire job in one session. Asking that person to pay every month creates a mismatch between purchase frequency and need. A shift worker receiving a new roster weekly has a different problem, even if both enter through the same upload button.

The fresh event data shows little recorded repeat importing, but does not establish that saved calendars stopped being useful. RevenueCat currently has seven active subscriptions, too few to establish a durable renewal pattern or reject subscriptions as a model. Device-calendar sync is paid; value can continue outside Fasti. Successful synchronization of an unchanged timetable alone may nevertheless be a weak perceived reason to renew.

Strategic recommendation: sell a bounded outcome to occasional importers; earn subscriptions by repeatedly handling schedule changes, conflicts, and dependent plans for people who face those problems frequently. Prioritize working students and variable-shift workers as a test segment, not as a proven audience pivot.

## Source ledger and freshness

| Source | Window / freshness | Definition and limitations |
| --- | --- | --- |
| Live first-party Firestore | August 24 00:00–September 23 00:00 Toronto; 30 complete days | 56,041 rows read with pagination and field projection; 14,611 excluded by conservative linked test/sandbox/synthetic/internal exclusions or identity/web qualification. Raw rows stayed in memory. Product counts exclude marketing-site events. |
| Live RevenueCat overview | September 23 current snapshot; rolling chart August 26–September 23 includes today | Sandbox toggle off. Seven active subscriptions, two active trials, displayed MRR about US$48. Dashboard totals were not individually audited for every possible production tester. |
| Live RevenueCat active-subscription chart | Daily August 26–September 23, segmented by Store | September 22: eight total, seven App Store and one Play Store. September 23 partial/current: seven total, six App Store and one Play Store; Web Billing zero. Counts are subscriptions, not unique people or downloads. |
| Live RevenueCat subscription-retention chart | Last 12 months, monthly product-duration filter | Showed nine subscriptions and Month 1 / Month 2 cells of 0.0%; the observed view did not expose usable cohort-specific eligible renewal denominators. Do not interpret this as nine failed first renewals. Store segmentation was not visibly retained on this chart. |
| Live Play Console | Dashboard's last 28 days, exact complete endpoint not exposed in observed card | 29 device acquisitions, 17 device first opens, 23 monthly active devices, CA$8.04 revenue. These are separate dashboard measures, not a joined funnel or retention cohort. |
| Live Play release detail | Released September 22, 12:38 as displayed; 100% rollout | Production version 1.7.16, Android bundle version code 74. Latest outcome statistics still unavailable. |
| App Store Connect | Existing benchmark page inspected, then refresh attempted | Refresh redirected to login with authentication failure. The August 24 benchmark values already on screen are cached/historical evidence, not a fresh successful analytics read. Current acquisition, renewal, and iOS release status remain unverified. |
| Local code and release notes | Working tree read September 23 | Feature and offer definitions only; do not prove public exposure. Existing unrelated changes preserved. |
| Marketing site / GA4 | Not refreshed in this focused review | No current website acquisition/conversion claims. Site visits are never used as app or payer denominators. |

Identity method: join co-occurring installation, authenticated-subject, and RevenueCat hashes within the selected window; propagate registered-test and sandbox signals across those links. Exclude explicit synthetic/simulated/test markers, internal email matches, and IP-only web activity. Retain unknown-environment activity unless excluded by another signal. These are observed identity groups, not certified people. Historical aliases and activity outside the window are not fully reconciled; shared-install links can overmerge, and anonymous resets can fragment people. Platform rows can overlap and must not be summed into unique humans.

This query differs from the September 22 review in window, identity reconciliation, and conservative exclusion propagation. Differences in identity totals are not evidence of a one-day business decline.

## Platform scorecard

First-party distinct identity counts, August 24–September 22 complete Toronto days:

| Measure | iOS | Android | Web app |
| --- | ---: | ---: | ---: |
| Observed product identities | 195 | 97 | 64 |
| Import started | 104 | 17 | 23 |
| Import ready | 96 | 15 | 22 |
| Import accepted | 60 | 10 | 12 |
| Course saved | 5 | 2 | 3 |
| Study plan published | 3 | 2 | 2 |
| Sync enabled | 1 | 0 | 0 |
| Sync run completed | 2 identities / 95 events | 0 | 0 |
| Schedule-update reviewed / applied | 0 / 0 | 0 / 0 | 0 / 0 |
| Upload-pack purchase started / completed | 0 / 0 | 0 / 0 | 0 / 0 |
| Later accepted import at age 24h–under 14d, among eligible observed acceptors | 0 / 39 | 0 / 5 | 0 / 5 |

The start/ready/accepted rows are distinct identities per event, not an ordered same-attempt funnel. Do not divide them to claim conversion or extraction accuracy. Paid conversion against these identities was not calculated. Store acquisition is unavailable for iOS in this pass; Play's device metrics appear separately in the ledger. Current paid counts are six App Store / one Play Store / zero Web Billing subscriptions in RevenueCat; store-level MRR was not extracted. Mature paid renewal remains unresolved.

Repeat-import calculation: take each platform identity's first observed `import_accepted` with `meta.events > 0` inside the window. Include it only if 14 full days have elapsed before cutoff. Count another qualifying acceptance at age >=24h and <14 days. This is an observed-acceptor cohort, not new installs or first-ever importers. Same-day setup imports do not count as recurrence. The iOS result supports investigating a one-time-use pattern. The Android/web samples are too small for a stable estimate. It does not measure a semester-length return cycle or use through calendars/widgets.

There were no recorded sync-intent, sync-paywall, or changes-delivered events in this aggregate. New instrumentation exposure is uncertain. Missing events are not proof of no demand or no successful background delivery. Ninety-five run-completed events from two iOS identities are not 95 recurring customers and can include zero-change runs.

## Release trend and benchmarks

Android 1.7.16 was verified on the production track at 100% rollout, released September 22. Store bundle code is **74**, whereas the product telemetry contains `1.7.16 (76)` / build `76`. Preserve this mismatch: verify how embedded app labels map to Android version codes before assigning exposed cohorts. Earlier telemetry may come from testing. No D7 verdict on yesterday's release is possible.

Current iOS release status could not be refreshed. September 22's report recorded 1.7.15 available and 1.7.16 awaiting review; that is historical, not today's confirmed status. September 22–23 local sync fixes and simulator checks do not establish shipped exposure.

The historical App Store benchmark for the week of August 24 used Productivity / Subscription Business Model peers: D1 26.67% and D7 20% were above P75. That weakens a blanket claim that Fasti has always had uniquely bad app-open retention, but neither validates paid renewal nor describes the current release. The denominator was not visible in the observed benchmark view. No matched current Android retention benchmark was obtained. Back-to-school season and immature cohorts prevent a broad growth claim.

## Product interpretation: where recurring value could come from

| Customer job | Natural repeat trigger | Offer to test |
| --- | --- | --- |
| Convert a fixed semester timetable | New semester or occasional correction | Bounded one-time conversion/export purchase |
| Bring new work rosters into a personal calendar | Weekly/fortnightly roster publication | Subscription if repeated import/update saves meaningful work |
| Balance changing shifts with classes and deadlines | New shift, changed deadline, genuine conflict | Subscription for reliable updates and practical replanning |
| Keep an active semester plan useful | Assignments, exams, progress and deadline changes | Subscription or clearly bounded term pass if that value is demonstrated |

Fasti already contains schedule-update review, preservation of personal edits, linked calendar identity, conflict handling, money forecasting, course planning, widgets, and sharing. More unrelated features are not the first answer. The problem to test is whether those pieces produce an obvious second useful outcome after importing.

The proposed core flow:

1. Import and accept the actual schedule.
2. Make the schedule's source and intended use clear: fixed term, periodically replaced roster, or changing commitments. Capture expected update cadence with minimal friction.
3. When the next schedule arrives, reopen that source and review only changed/new/ambiguous entries. Preserve notes, personal edits and calendar links. Require review for uncertain matches; cropped screenshots must not silently delete events.
4. Show concrete consequences: a new work/class overlap, changed hours, a displaced study block. Offer an explicit correction or approval.
5. Deliver approved changes to connected calendars and permitted shared views. Make pending/failure states clear and provide undo where supported.

Example value proposition to test: **“When your work schedule changes, keep your classes, plans, and calendars in order.”** This is a product hypothesis. Do not claim the app automatically observes a changed employer screenshot: another upload or an authorized live source is required.

For fixed-schedule students, the stronger recurring job is managing deadlines and feasible study time. But generic weekly summaries of an unchanged timetable add little. A useful prompt concerns an actual approaching deadline or changed workload, followed by a concrete action. Existing LMS connection code explicitly requires school/provider access; do not promise universal automatic LMS updates based on that code alone.

## Moat assessment

Uploading a screenshot is a compelling entry point, but not demonstrated defensibility. A directly inspected competitor, [The Shift's App Store listing](https://apps.apple.com/us/app/shift-work-schedule-calendar/id6782529001), already advertises screenshot-based schedule import, calendar export, and widgets. This establishes feature overlap, not its extraction quality, profitability, or customer retention.

Fasti's potential advantage is reliable handling of the messy subsequent steps: recognizing a revised source, avoiding duplicates across devices, retaining user corrections and recurrence exceptions, resolving ambiguity safely, and keeping useful context attached. That advantage must be earned through measurable quality and trust. A collection of integrations or more AI features alone is not a moat.

Longer-term defensibility could come from proven support for difficult schedule formats, an opt-in correction workflow that improves reliability, accumulated user preferences that reduce repeated setup, and distribution within a narrow community. No claim is made that those advantages currently exist at scale. Sharing creates a network benefit only when recipients repeatedly participate; sending a calendar once is insufficient evidence.

## Business-model recommendation

**Test a hybrid; retain the existing subscription while learning.**

The local code already defines two free starter upload credits and a two-upload consumable pack (`fasti_upload_pack_2`, fallback CA$4.99). The pack is presented only for a free user in the `uploadLimit` paywall context. Native catalog pricing/availability was not verified in this review. This is not a proposed new SKU or proof that users currently see it.

That placement cannot monetize someone who completes their entire task within the free allowance. A useful hybrid test must distinguish the paid outcome, not merely expose additional credits that a one-time user does not need.

Candidate: a clearly bounded conversion/export outcome for occasional users, and continuing management for frequent users. One-time static calendar export would be a product/entitlement change to evaluate; current device-calendar sync is Plus/Pro gated. Buying upload credits currently does not unlock sync. Do not describe the existing pack as already providing the full proposed one-time outcome.

Show relevant options at the moment of demonstrated intent. Explain what is delivered once and what keeps updating under a subscription. Preserve existing customer entitlements and avoid turning previously saved calendars into leverage for renewal. Confirm store rules and implementation details before shipping a new offer.

A term pass might fit active semester management, but it is a later alternative to test, not an additional plan to launch alongside every other option. Lifetime unlimited AI/cloud service would create ongoing cost exposure; a bounded local-feature purchase and capped processing credits have different economics.

Do not choose a price from intuition alone. Compare net receipts after store fees/refunds with extraction retries, ongoing delivery, support, and acquisition costs. Track cumulative contribution per qualified user at matched 30/60/90-day ages, alongside renewal and repeat purchase. A higher first-purchase rate can still produce a worse business if it replaces valuable subscriptions. Annual prepayment improves cash timing but does not establish recurring product value.

## Prioritized validation plan

1. **Audit the second outcome.** Reproduce a first upload followed by a real revised schedule on isolated accounts. Verify matching, personal-edit preservation, conflicts, destination-calendar updates, and clear failure/permission states. Build on existing components. Confirm the exact shipped version and event coverage before judging adoption.
2. **Learn frequency before building more.** Recruit a small directional sample across fixed-timetable students, working students, and variable-shift workers. Ask about the last actual schedule change, how they handled it, and what happens after export. Include current payers, canceled trials, and successful free importers. No outreach was sent in this review.
3. **Pilot one recurring workflow.** For users expecting weekly/fortnightly changes, make “Update this schedule” easy to find and reconnect it to their original source. A reminder should follow the user's chosen cadence or a real impending gap, not a generic daily-open campaign.
4. **Measure real repeated outcomes.** Primary product measure: eligible activated users who complete a second useful outcome in a later week. Record revised-schedule application, substantive planning actions, and actual changes delivered separately. Count users, not background event volume. Track sync delivery independently from human engagement; a routine zero-change run is not a new outcome. Report platform, persona/cadence, store build, flow version, eligible numerator/denominator and pending windows.
5. **Test packaging after the workflow is understandable.** Present a concrete bounded purchase and the existing recurring offer to appropriate new users. At present volume, interviews and a small directional pilot are more informative than splitting traffic across many underpowered A/B tests. Do not promise statistical validation from 20–30 people or a fixed four-week calendar deadline.
6. **Judge renewal only when due.** Follow first positive-price subscription starts through their actual renewal dates, grace/recovery and refund states. Separate monthly and annual plans. A four-week product pilot can establish repeated use; it will not mature every monthly renewal and cannot assess annual retention.

Decision rule: expand the recurring offer when eligible users repeatedly complete real follow-up work and later renew. If recurring need exists but execution fails, repair reliability. If users repeatedly report their job was complete after conversion, one-time monetization should become the default for that segment. If fixed-schedule students use deadline planning but not re-imports, evaluate that distinct workflow rather than declaring all retention failed. At small samples use counts, observed behavior, and interviews; predefine a minimum economically useful result before a larger pricing experiment.

## Data quality and urgent account issue

- App Store Connect authentication prevented a fresh store review. iOS public release status and current store acquisition/retention are unresolved.
- RevenueCat's displayed retention table needs eligible renewal-denominator reconciliation. The current overview and yesterday's report differ; current active counts and rolling revenue can change with expiration, refunds and moving windows. Do not assign a cancellation reason from that difference alone.
- Play reports 23 monthly active devices while first-party telemetry has 97 Android identity groups in a different 30-day window. These are not equivalent populations; investigate version/platform labeling, install resets, qualification, testing tracks and exclusion coverage before using first-party identities as install counts.
- No claim of complete new sync-event exposure, successful background delivery coverage, or causal onboarding uplift.
- Fresh Play Console still warns that the developer profile and all apps will be removed **October 20, 2026** unless the merchant payment-method verification issue is resolved and approved. This is a separate distribution risk requiring owner action; no payment settings were changed.

## Source links and code references

- [RevenueCat overview](https://app.revenuecat.com/projects/fc4d0c9f/overview)
- [RevenueCat active subscriptions](https://app.revenuecat.com/projects/fc4d0c9f/charts/actives_v3)
- [RevenueCat subscription retention](https://app.revenuecat.com/projects/fc4d0c9f/charts/subscription_retention_v3)
- [Play production release](https://play.google.com/console/u/0/developers/8808352415684785269/app/4972056327261602291/tracks/4698620976033527436/releases/19/details)
- [Play account issue](https://play.google.com/console/u/0/developers/8808352415684785269/account/issues/4987925191082141882/details)
- [Historical September 22 review](2026-09-22-cross-channel-growth-review.md)
- [Tier definitions](../src/lib/tiers.ts), [upload credits](../src/lib/uploadCredits.ts), [offer placement](../src/components/Paywall.tsx)
- [Import/update flow](../src/screens/ImportScreen.tsx), [schedule revision logic](../src/lib/scheduleRevision.ts), [weekly review](../src/lib/weeklyReview.ts), [LMS provider requirements](../src/lib/lms.ts)
- [Implementation handoff](../FASTI_IMPLEMENTATION_HANDOFF.md), [latest sync reliability record](../docs/calendar-sync-reliability-2026-09-22.md)
