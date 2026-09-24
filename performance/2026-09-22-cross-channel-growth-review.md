# Fasti cross-channel growth review — September 22, 2026

Read-only review of the live App Store Connect, Google Play Console, RevenueCat, and first-party Firestore analytics surfaces, plus local release/feature definitions. No store, billing, product, or production data was changed.

## Executive read

Paid subscriber growth is positive but small. RevenueCat's 28-day chart shows active paid subscriptions increasing from 2 to 8 and MRR from US$15 to US$52. The current paid base is 7 iOS and 1 Android. Apple's own Productivity subscription peer set is encouraging: for the week of August 24, Apple's reported conversion rate and proceeds per paying user were between the 50th and 75th percentile, and D1/D7 app retention were above the 75th percentile. These are stronger, platform-matched retention/conversion signals than treating Fasti like a generic daily-open app.

This is not yet evidence of scalable or causally improving growth. Store bases and own-event cohorts are small, App Store Connect D28/D35 comparisons were not yet available for the selected cohort week, and the newest onboarding version is not fully rolled out on both stores. There is a critical Google Play payment-profile issue with an October 20 removal deadline.

## Store-by-store findings

### iOS — App Store Connect

The Analytics overview selected a 90-day date range ending September 21, 2026. It reported:

| Metric | Current dashboard value |
|---|---:|
| Day 1 download-to-paid | 0.6% |
| Day 7 download-to-paid | 1.99% |
| Day 35 download-to-paid | 1.63% |
| Net paid plans | 7 |
| Plan starts | 2 |
| Conversions to paid | 7 |
| Churned plans | 2 |

These overview conversion windows are iOS install cohorts and are not equivalent to RevenueCat's first-seen customer conversion chart. The Day 35 figure is below RevenueCat's broad freemium median of 2.1%, but this is only directional context; Apple's Productivity peer metrics below are more category-specific.

The App Store Connect Benchmarks view was set to **Productivity Apps**, **Subscription Business Model**, week of **August 24, 2026**:

| Metric | Fasti | Productivity peer band |
|---|---:|---|
| Conversion rate | 4.75%, between P50–P75 | P50 ~2.72%; P75 ~6.23% |
| Proceeds per paying user | $8.49, between P50–P75 | P50 ~$6.65; P75 ~$10.55 |
| Day 1 retention | 26.67%, above P75 | P75 ~25.67% |
| Day 7 retention | 20.00%, above P75 | P75 ~8.42% |
| Day 28 retention | Not available | Not enough time |
| D35 download-to-paid | Not available | Not enough time |

Do not mix Apple's “Conversion Rate” with D35 download-to-paid; they are separate dashboard measures. The unusually high D7 retention is promising, but it comes from a small account and should be checked against subsequent weeks before treating it as stable.

App Store Connect showed version **1.7.16** as **Waiting for Review**, with automatic release after approval and no earlier than September 22 at 5:00 PM local time. Version **1.7.15** was Ready for Distribution. Thus 1.7.16 was not yet confirmed as public iOS exposure during this review.

### Android — Google Play Console

The Fasti listing is `com.getfasti.app`. The current Play Statistics view covered August 25–September 21, 2026. Visible daily active-user values for September 10–19 ranged from **9 to 15** (15 on September 19); this is daily activity, not lifetime installs or a retention cohort.

The selected 28-day monthly-buyers report showed `-` for the latest visible dates (September 11–19), while RevenueCat showed one active Android paid subscriber, including a Play Store trial conversion on September 19. The owner reports that this Play report can lag by roughly three days; treat these latest blank dates as immature reporting, not evidence of zero Android sales or a confirmed mismatch. Recheck after the lag window has elapsed and compare the same cutoff period with RevenueCat.

Play Console reported that the app update was **published September 22**. Fasti build 76 / version 1.7.16 appears in the first-party telemetry, but some observations can predate the public rollout or come from testing tracks; do not count all of them as public production exposure.

**Critical account issue:** Google could not validate the merchant payment method. The Console warns that the developer profile and all apps will be removed from Google Play on **October 20, 2026** unless the issue is corrected and approved. An urgent notification dated September 20 links to payment settings. This needs owner attention in Play Console; this review did not change payment settings. The separate Android developer verification notice is resolved: Console says all apps are registered.

### Subscription source — RevenueCat

For August 25–September 22, RevenueCat showed **8 active subscriptions**, **US$52 MRR**, **US$175 revenue in the last 28 days**, and **449 new RevenueCat customers**. Active subscriptions grew from 2 to 8 through the period; the platform breakdown is 7 iOS / 1 Android.

The seven-day Conversion to Paying chart's row averages were **0.7% overall, 1.1% iOS, 0.7% Android**. This counts RevenueCat customers by first-seen date, not store downloads, and recent day cohorts are sparse/immature. The Trial Conversion Rate chart's 28-day **46.2% row average** is based on tiny daily trial cohorts (often one or two starts per day), so it is not a reliable pooled conversion estimate. Subscription retention and paid renewals should remain provisional until enough cohorts mature.

## First-party product and web analytics

A read-only, in-memory Firestore aggregate queried `analytics_events` from August 23 through September 22 and applied the registered-test/synthetic/sandbox exclusions. It read 58,775 event rows and excluded 2,606. Counts below are observed analytics identities per platform during the window, not certified unique people, store installs, ordered funnels, or new-user cohorts. The same person can appear on multiple platforms.

| Product surface | Observed identities | Event users: onboarding started / complete | Import started / ready / accepted | Paywall viewed | Purchase start / client success |
|---|---:|---:|---:|---:|---:|
| iOS | 259 | 212 / 128 | 120 / 111 / 65 | 142 | 14 / 10 |
| Android | 206 | 198 / 33 | 21 / 19 / 11 | 31 | 3 / 3 |
| Web app | 92 | 69 / 41 | 30 / 29 / 17 | 43 | 6 / 1 |

These are **distinct users per event across the whole period**, not stage-matched funnels. In particular, do not divide one event's unique users by another and call that a conversion rate. Client purchase success may include trial/SDK/restore states and is not the authoritative paid-subscriber count.

Calendar-related telemetry in this period recorded one iOS identity enabling sync and two identities completing sync runs. No Android sync-enable event appeared in this aggregate. This could mean low feature exposure, low sync use, or missing telemetry; it does not establish that Android users did not want sync. The free-to-paid sync gate makes blocked sync intent a key missing denominator.

The separate first-party marketing-site data recorded **855 `site_page_view` events from 727 observed identities** and **143 CTA-click events from 85 identities**. The most active recorded paths were `/` (469 events / 152 identities), `/support` (287 / 131), and `/privacy` (281 / 138); these path counts include site event types beyond page views, so they are not a page-view ranking. CTA clickers are not store downloads or attributed installs. GA4 is configured on the site, but this pass used first-party Firestore events and did not inspect the GA4 dashboard.

The first-party telemetry contains `activation-continuation-v2`, but that is a broad experience tag rather than proof of assignment to one exact onboarding build. `onboardingFlowVersion=import-first-preview-v1` appeared for 53 observed identities across the query window. Do not infer a before/after uplift from these tags alone. Confirm the flow version, public store build, assignment/exposure, and mature outcome cohort together.

## Product-aware conclusion

Fasti's strongest evidence right now is the iOS App Store peer comparison and small but upward paid-subscription trend. The app is not obviously underperforming Productivity on the iOS category metrics available; in particular, D1/D7 are above Apple's P75 for the selected week. Android has a tiny but real paid foothold and low daily actives. Its current acquisition-to-paid story is too small and too inconsistently reported to label it healthy or failing.

Because the core schedule import can be a one-time job and device-calendar sync is paid, a low general app-open rate is not itself the main red flag. The product question is whether users reach and keep a usable schedule, then whether people with recurring sync intent understand and take the paid step, and whether subscribers' sync continues to work. The currently observed import-ready-to-accepted gap is a candidate for journey diagnosis, not proof of extraction dissatisfaction: users may not share a single import attempt, and telemetry can miss the state.

## Prioritized actions

1. **Resolve the Google Play payment-profile verification warning before October 20.** Confirm the merchant payment method in Console and wait for Google's status to clear; this is a distribution-continuity issue, not a growth experiment.
2. **Compare Android buyers after Play's reporting delay.** Wait at least the reported roughly three-day lag, then match identical cutoff dates between Play Console and RevenueCat while keeping trial and paid buyer semantics separate.
3. **Report calendar-sync intent and outcome by store.** The app now emits explicit entry, paywall gate, selected scope, unlock, permission result, enablement, run outcome, and changes-delivered events. Use their source/scope metadata with existing paywall purchase events; split by platform and shipped version, and avoid treating passive opens as intent.
4. **Build ordered, attempt-level import funnels.** Join start → ready → preview viewed → accepted/saved by import/job ID and onboarding attempt, with explicit empty, failed, abandoned, duplicate and paywall states. Publish denominators by iOS/Android/web app and shipped version.
5. **Finish a real rollout comparison.** iOS 1.7.16 was waiting for review while Android 1.7.16 had just published. Keep prices fixed, compare exact released flow/build cohorts with eligible 7-/30-day windows, and do not claim uplift from telemetry tags alone.
6. **Preserve the distinction between site and product web analytics.** Review landing-page → store click → store download attribution using UTM/deep-link campaign and store acquisition data. Do not use site CTA clicks as download conversion.

## Sources and reproducibility

- App Store Connect, Fasti app 6775917727: Analytics overview and Productivity subscription-business benchmarks (week of August 24, 2026), plus distribution status for versions 1.7.15 and 1.7.16; read September 22.
- Google Play Console, Fasti `com.getfasti.app`: app dashboard, Statistics (August 25–September 21), release notification, account notifications and payment-profile issue; read September 22.
- RevenueCat, SmartScheduler project: Overview, Active Subscriptions, MRR, Conversion to Paying and Trial Conversion Rate (August 25–September 22); read September 22.
- Fasti first-party Firestore `analytics_events` and `analytics_test_identities`: read-only aggregate, August 23–September 22. No event rows or user-level identifiers were written to disk.
- Local interpretation references: [`FASTI_IMPLEMENTATION_HANDOFF.md`](../FASTI_IMPLEMENTATION_HANDOFF.md), [`docs/activation-continuation-2026-09-15.md`](../docs/activation-continuation-2026-09-15.md), and [`src/lib/tiers.ts`](../src/lib/tiers.ts).
- Future reviews: follow [`GROWTH_REVIEW_RUNBOOK.md`](GROWTH_REVIEW_RUNBOOK.md).
