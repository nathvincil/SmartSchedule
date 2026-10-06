# Fasti growth review runbook

Purpose: let a future AI agent or analyst repeat a grounded review of Fasti's acquisition, activation, paid conversion, subscription growth, and retention without blending unlike dashboards or overlooking the paid calendar-sync gate.

## Before analyzing

1. Read this runbook, `FASTI_IMPLEMENTATION_HANDOFF.md`, the current business review in `performance/`, and any newer growth/onboarding release notes.
2. Establish the exact review cutoff and comparison windows. Use complete daily data; label partial current days and dashboard lag. Compare equivalent cohort ages, and call out back-to-school or other seasonality.
3. Inspect current shipped versions separately from local candidates. Verify App Store Connect release status and Google Play production-track release status. Local code, a TestFlight build, a closed-track build, or a telemetry tag is not proof that public users received a change.
4. Read, do not mutate, store and billing consoles. Do not update payment details, release an app, change a price, or alter subscribers as part of an analytics review.
5. Make a source ledger: source, date range, last complete date, metric definition, platform, filters, and caveats. Record mismatches instead of forcing totals to reconcile.

## Source order and what each source answers

| Source | Use it for | Keep in mind |
|---|---|---|
| App Store Connect Analytics | iOS downloads, acquisition, proceeds, paying users, subscriptions, retention, and Apple's own productivity peer set | Use Apple's own cohort and privacy rules. Separate product-page conversion from download-to-paid. Record the selected benchmark week and peer set. |
| Google Play Console Statistics, Monetize, orders, and release overview | Android installed audience, daily/monthly active users, store conversion, purchasers, gross sales, refunds, and production rollout | Statistics may lag; for this app, allow roughly three days for the monthly-buyers report before reading a latest blank date as zero. Compare identical cutoff dates and label immature dates. Distinguish gross estimates from settled proceeds and daily activity from install totals. Check both account-wide compliance and app-specific releases. |
| Fasti first-party `analytics_events` / authenticated admin analytics | Product onboarding, import results, feature use, sync, version exposure, platform and web-app behavior | Exclude registered test identities, internal users, sandbox/simulated data and IP-only web calls. The dashboard pages through events up to a 100,000-event safety cap; check `coverage.truncated` and the explicit Toronto-local `throughDay` cutoff before interpreting acquisition, activation, or retention. Report window days and historical cohort lookback are separate. Never expose raw identifiers or schedule contents in a report. |
| Fasti marketing-site first-party analytics (`category=site`, `site_*`) and GA4 | Landing-page visits, source/UTM signals, CTA intent, and web-to-store/web-app paths | Site visitors are not app installs. CTA sessions are not downloads or paid conversions. First-touch UTMs are frozen even for a direct first arrival; new observed app identities with a first-touch tag are not a deterministic website-to-install join. Do not merge the site with the web app. Check GA4 separately when logged-in access is available. |
| RevenueCat | Subscription state, trials, renewals, MRR, refunds and cross-store customer lifecycle | Use first-platform/store splits where supported. Customer-first-seen conversion is not store-download conversion. Some charts do not support segmentation; state that instead of implying they do. Client purchase-success analytics are not paid subscribers. |
| Source code and release notes | Feature gating, event semantics, app versions, onboarding variants, and what users can actually do | Source policy is not proof of a shipped build. Link each product claim to current code and each rollout claim to store release plus event-version evidence. |

If the requested console or first-party admin data is unavailable, say exactly which source is missing and keep the remaining conclusions bounded. Do not substitute one platform's analytics for another's.

## Fasti's product model and retention interpretation

- Fasti turns a schedule image, PDF, or text into a reviewable timetable; users can receive value from a useful saved schedule without returning to the app every day.
- Two-way device-calendar sync and cloud sync are Plus/Pro gated (`src/lib/tiers.ts`). A free user may be a successful one-time utility user even with low app-open retention. Conversely, a paying sync user can receive ongoing value through background/device-calendar updates without opening Fasti.
- Measure **free activation** as import started → usable result/preview → accepted/saved, with explicit states for empty/error, review seen, and abandon where instrumented. These are distinct-user observations unless a same-attempt join proves order.
- Measure **sync intent and paid value** as sync setup attempted → tier gate/offer → purchase/trial → sync enabled → successful sync → later updates delivered, plus failures and permission denial. Separate iOS and Android permission/API failures.
- Calendar-sync funnel events include `calendar_sync_intent`, `calendar_sync_paywall_shown`, `calendar_sync_scope_selected`, the existing `paywall_view` / `paywall_purchase_*` family (with `paywallContext=calendarSync`), `calendar_sync_access_unlocked`, `calendar_sync_permission_requested` / `calendar_sync_permission_result`, `calendar_sync_enabled` / `calendar_sync_disabled`, `calendar_sync_run_completed` / `calendar_sync_run_failed`, and `calendar_sync_changes_delivered`. Preserve `source`, `scope`, tier, platform, app/build version, and experience version when aggregating. The event-row free gate occurs before scope selection, so interpret its `feature_entry` gate separately from `single_event` or `full` choices by entitled users. Paywall `source` distinguishes Settings from event-row entry; paywall context identifies the calendar feature.
- `calendar_sync_run_completed` describes explicit/forced run outcomes and includes zero-change completions; `calendar_sync_changes_delivered` is emitted only when a run actually pulled/pushed changes or removed duplicates, including background runs. A missing change event means no recorded mutation, not necessarily a failed sync. Permission request/result rows occur only if access had not already been granted.
- Treat foreground D1/D7/D30 as diagnostic product visits. Pair it with accepted imports, successful syncs, calendar updates, widgets/reminders if measurable, and paid renewal. Do not optimize opens as the goal.
- A paywall view, checkout start, SDK success, trial, paid start, renewal, and net retained payer are different steps. Reconcile paid outcomes against store/RevenueCat records before calling anyone a new payer.

## Cohort and comparison rules

- Report iOS, Android, web app, and marketing site in separate rows. Show a combined number only as a clearly labeled aggregate after defining deduplication and ownership of cross-platform users.
- Separate new installs/downloads from RevenueCat customers first seen, Fasti observed identities, active devices, and website visitors. Do not use those denominators interchangeably.
- For onboarding, paywall, and import changes, compare users who actually received the released build/flow with a prior or control cohort. Preserve exposure version, store/build, assignment, and first-seen date. Exclude immature D7/D35 windows; show eligible denominator and numerator.
- Prefer same-store, same-country, same plan/trial, similar acquisition mix, and matched cohort-age comparisons. Treat tiny cohorts as counts plus wide uncertainty, not stable rates. Avoid causal language without randomized exposure or a defensible holdout.
- Report trial conversion on matured trial episodes; mark pending windows, extensions, billing recovery and refunds separately. Annual retention cannot be inferred from young annual plans.
- Check the store listing and production release timeline against telemetry version/build exposure. A build seen in internal testing is not public exposure.
- Historical hand analyses may use more complete identity reconciliation than a quick event query. State the identity key and excluded test/internal process. Do not silently compare their unique counts.

## Benchmarking rules

- Prefer App Store Connect's own Productivity subscription-business peer set for iOS when available, and Google Play's own category/peer reports for Android.
- State peer category, subscription filter, selected week, percentile, metric definition, and sample/data sufficiency. Apple app usage retention, Apple download-to-paid cohorts, Play active users, RevenueCat conversion, and Fasti event retention measure different things.
- RevenueCat's public category-wide subscription benchmarks are context, not an account-specific target. A public D35 download-to-paid median cannot be compared directly with a seven-day RevenueCat first-seen-customer rate.
- Do not recommend a hard paywall solely because a broad industry median is higher. Evaluate the paywall at the calendar-sync intent point against Fasti's bounded-free schedule value, paid conversion, refund, and renewal outcomes.

## Required report shape

1. **As-of / sources** — exact windows, freshness, and source limitations.
2. **Executive call** — early traction / validated growth / at risk, with the evidence and confidence.
3. **Platform scorecard** — acquisition, activation, paid conversion, active paid users/MRR or proceeds, and retention/renewal; each metric includes numerator, denominator, cohort age, and source.
4. **Product interpretation** — separate one-time import value from recurring calendar-sync value; explain the paywall's effect on the meaning of retention.
5. **Release trend** — actual public build dates and version-tagged outcomes, with immature cohorts clearly labeled.
6. **Benchmark read** — matched platform/category definition and caveats.
7. **Actions** — prioritize the measured bottleneck, state the event or report needed to validate it, and avoid policy/price changes unsupported by mature cohorts.
8. **Data quality / urgent account issues** — reconciliation gaps, missing analytics, truncation, store warnings, and specific deadlines.

## Safe implementation and access

- Use authenticated browser sessions or the established read-only data path. Do not print credentials, bearer tokens, emails, subscriber IDs, raw schedules, or document text.
- When querying Firestore for a one-off review, select only fields needed for aggregation, aggregate in memory, exclude known testers/internal/sandbox/synthetic events, and do not persist raw production rows. Follow repository privacy and account-deletion behavior.
- Do not change Firestore, store consoles, prices, entitlements, or releases while reviewing. Separate any requested remediation into a concrete follow-up task.
- Record contradictions explicitly (for example, an Android payer in RevenueCat but no buyer in a lagging Play report); check source timezones, metric definitions, transaction state, and data lag before resolving them. For the Play monthly-buyers report, apply this app's roughly three-day reporting lag before treating the newest dates as complete.
