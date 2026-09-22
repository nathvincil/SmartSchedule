# Fasti business review — September 14, 2026

## Decision

Keep the subscription business and current prices for now. Change the emphasis: sell a reliable school/work week, demonstrate that value earlier, and turn it into recurring use. Prioritize payment recovery, first-result activation, and retention before a hard paywall, a broad price change, or tighter paid upload allowances.

There is a credible willingness-to-pay signal, including repeat monthly payments and upgrades. There is not yet evidence of repeatable acquisition, durable retention across a large cohort, or profitable unit economics. The business is promising but not validated at scale.

This was a read-only production audit. No product settings, prices, limits, customer records, deployments, or store submissions were changed. Local audit scripts and this report were added. The previously prepared cost changes remain a testing candidate, not savings already realized in production.

## Sources, dates, and limitations

- RevenueCat production overview, transaction history, subscriber records, conversion cohorts, and Education/Productivity benchmarks, read September 14. [Project overview](https://app.revenuecat.com/projects/fc4d0c9f/overview).
- Firestore: 82,773 analytics events, June 30–September 14; test identity registry, entitlement records, quota counters, upload-credit balances, and finance configuration.
- Product usage window: August 15–September 13 inclusive, 30 complete UTC days. Subscription status includes September 14. Do not compare partial September directly with full August.
- Reconciled observed install, authenticated subject, RevenueCat identity, original subscriber identity, and available email links. Removed registered test identities and linked internal/simulated traffic. This yielded 326 observed app identities in the 30-day window, not a guaranteed census of unique humans or store installs. Unlinked devices and missing telemetry remain possible.
- Current source tier policy and the same-day [cost opportunity review](./2026-09-14-cost-opportunity-review.md). The worktree contains unreleased changes; source configuration is not proof that every storefront/build has deployed it.

One paid account is linked to a test-registered installation. Firebase confirms that account is **not** the owner's main email account. The owner's main account instead has a promotional entitlement. Therefore, “6 after the test-registry exclusion” is the conservative operating count; “7 reported paid accounts” is the inclusive count. Review that installation flag before claiming the excluded payer is definitely a tester. No exclusion records were changed.

## 1. Revenue and subscription situation

| Measure | Current finding |
|---|---:|
| RevenueCat active paid subscriptions | 7 |
| Paid accounts after registered-test exclusion | 6 |
| Non-excluded paid accounts with renewal enabled | 5 |
| Non-excluded paid account canceled but still entitled | 1 |
| Active trials | 3 |
| Active trials with renewal enabled | 1 |
| Active trials already canceled | 2 |
| Historical non-excluded payer subsequently refunded | 1 |
| Expired trial windows with billing issues | 2 |
| RevenueCat MRR, before test exclusion | Approximately US$47 |
| RevenueCat revenue, trailing 28 days | Approximately US$170 |

Renewal enabled is not guaranteed future revenue. Canceled-but-active is not yet expired paid churn. Trial purchase success is not a paid conversion. Annual cash receipts are not monthly recurring revenue.

The six non-excluded active subscribers comprise:

| Product | Customers | Renewal state |
|---|---:|---|
| Pro monthly, CA$13.99 | 2 | Both enabled |
| Pro annual, US$89.99 | 1 | Enabled |
| Plus monthly, CA$6.99 | 1 | Canceled; access through October 5 |
| Plus monthly, US$4.99 | 1 | Enabled |
| Plus annual, US$44.99 | 1 | Enabled |

Their gross monthly-normalized price basket is **CA$34.97 + US$16.24**, before exchange conversion, fees, taxes, and refunds. Excluding the flagged CA$6.99 monthly subscriber puts the dashboard's US$47 MRR roughly around US$42, but the native-currency basket is the more precise statement. None of these numbers is profit or a reconciled store payout.

The remaining renewing trial is Android Plus monthly, scheduled to end September 19. The two canceled active trials expire September 17 and September 21. Another canceled Android trial ended September 14. Only one of the three currently active trials is still configured to charge automatically.

### Payment recovery is a concrete opportunity

Two first-trial payment attempts have billing issues, rather than simply a voluntary refusal to subscribe. One affected account was active on **20 distinct days** in the last 30-day window and was seen again September 14. Inspect its store billing-recovery state and the app's payment-update experience first. Its Plus annual product corresponds to US$44.99/year, or approximately US$3.75 gross MRR if recovered. That is a scenario, not a guaranteed recovery.

## 2. Conversion: use the correct denominator

### First trials, excluding the test-registered paid account

There are 14 observed first-trial customers after exclusion. Three still have active trial windows. Of the other 11, five have converted to paid at least once; one of those was refunded, leaving four with a retained payment today.

- Gross conversion so far among ended trial windows: **5/11 = 45.5%**.
- Payment retained after the observed refund: **4/11 = 36.4%**.
- Two of the 11 have billing issues, so these are current outcomes, not all permanently settled failures.

Do not count an existing Plus customer's Pro upgrade trial as a newly acquired first-trial customer. Do not count a refunded Plus-to-Pro journey as multiple users. Including the flagged paid account would instead give 6/12 gross and 5/12 after the observed refund.

The August first-seen cohort is particularly informative: **9 trial customers, 5 gross paid conversions, 4 retained payments, 2 billing issues, and 2 abandoned trials**. That is 55.6% gross and 44.4% after refund to date. Every additional outcome changes these percentages by 11.1 points. This is encouraging, but a very small sample.

RevenueCat's trial funnel retains a conversion even after a refund and groups customers by first-seen date. This explains why its converted-trial count can exceed its paying-conversion count. [Trial funnel definition](https://www.revenuecat.com/docs/dashboard-and-metrics/charts/trial-conversion-chart).

### Conversion across the whole app audience

| Population | Numerator / denominator | Interpretation |
|---|---:|---|
| July RevenueCat first-seen cohort, 30-day window | 2 / 238 = 0.84% | Mature RC cohort, before our identity/test reconciliation |
| August RevenueCat first-seen cohort, 30-day window | 4 / 325 = 1.23% | Still incomplete for later August arrivals |
| August first-observed app identities, reconciled | 4 / 194 = 2.06% | Payment retained to date; observed-app cohort, not certified download-to-paid |
| Same August observed cohort starting a first trial | 9 / 194 = 4.64% | To-date trial adoption, not a mature D30 acquisition benchmark |
| Last-30-day observed app audience with an active paid plan | 6 / 326 = 1.84% | Paid penetration, not new-user conversion |

These answer different questions. RevenueCat first-seen identities and observed app identities are different populations; the difference is not proof that the extra RC customers are fake. September's displayed zero paid conversion is also not a verdict on its new trials: they need time to finish.

RevenueCat's paying-conversion window can also exclude refunds within that window; subscriber filters do not necessarily filter the new-customer denominator. The final cohort figures above use the unfiltered chart. [Paying-conversion definition](https://www.revenuecat.com/docs/dashboard-and-metrics/charts/conversion-to-paying-chart).

### Category comparison

Live RevenueCat iOS scorecard on September 14:

| Metric | Education percentile | Productivity percentile |
|---|---|---|
| Initial conversion, 7 days | 50th–60th | 50th–60th |
| Trial conversion | 70th–80th | 80th–90th |
| Paying conversion, 7 days | 40th–50th | 40th–50th |
| Monthly churn performance | 90th–100th | 90th–100th |
| Refund performance | 0th–10th | 0th–10th |
| Realized value per customer, 30 days | 20th–30th | 20th–30th |
| Realized value per payer, 30 days | 20th–30th | 20th–30th |

Higher percentiles mean better performance, including for churn/refunds. These are the uncorrected account's rankings; several explicitly warn of limited data. Android's paying-conversion and value metrics are in the bottom decile, but it has no observed paid subscriber yet and only a tiny trial sample. Its Education initial-conversion ranking is 40th–50th; Productivity is 50th–60th.

**Interpretation:** trial conversion is not the largest apparent weakness. Audience-to-payer conversion and monetized value are weaker. Low churn rankings are not proof of product-market fit when most paying subscribers are new. The 7-day paying metric is particularly premature for a 14-day annual trial.

The 2026 industry report covers over 115,000 apps, largely using 2025 performance data and minimum activity/revenue thresholds. Its headline hard-paywall versus freemium D35 medians are 10.7% and 2.1%. That is a cross-app association, not evidence that changing Fasti's paywall would multiply its conversion. D35 download-to-paid is also not interchangeable with the observed-user or 7-day metrics above. [RevenueCat 2026 report](https://www.revenuecat.com/state-of-subscription-apps).

## 3. Activation and retention are the bigger business risks

Among 288 newly observed non-excluded app identities in August 15–September 13:

| Step | Users | Reading |
|---|---:|---|
| Started onboarding | 286 | Almost all newly observed identities |
| Completed onboarding after starting | 182 | 63.6% of starters |
| Started an import | 142 | 49.3% of new identities |
| Reached import-ready after starting | 137 | 96.5% of import starters |
| Tracked an accepted import after starting | 64 | 45.1% of import starters; 22.2% of new identities |

This is user-level event matching, not a manual judgment of each extraction. The ready-to-accepted gap can include review abandonment, result dissatisfaction, duplicate imports, gating, or incomplete instrumentation. It is not legitimate to call all missing acceptances AI failures. Some onboarding/paywall event order differs between builds; do not claim the paywall never appeared solely from event ordering.

Across the full 30-day audience: 183 paywall viewers, 18 purchase starters, and 12 users with a client purchase-success event. That last event includes trials and restores/SDK outcomes; it is not 12 newly paid people. Home-sourced paywall views reached 68 people with no matching home-sourced purchase starts; settings had only 12 viewers but four starts. This is directional evidence for better timing, not causal attribution across multiple paywall exposures.

There were 29 tracked purchase errors in the 30-day window, mostly `web_billing_disabled`, but **none in the last 14 complete days**. Do not describe this as a confirmed current blocker without reproducing it. The historical issue is relevant to the refunded/canceled journeys.

### Returning use

- 325 identities emitted tracked active-use events; 76 returned on at least two distinct UTC dates (23.4%); 15 were active on at least seven dates (4.6%). Late arrivals naturally have less time to return.
- Approximate first-observed retention: D1 60/442 (13.6%), D7 30/374 (8.0%), D14 15/266 (5.6%), D30 3/157 (1.9%). These are rolling 24-hour windows, not store install cohorts, and exclude the truncated June 30 opening cohort.
- A more forgiving “any return during days 7–13” measure is 42/285 (14.7%) for eligible identities first observed July 1 onward. Cohort ages and instrumentation differ; this is a diagnostic, not a published category comparison.
- Four of the six non-excluded paid customers used the app on 10–21 days in the last month. Two used it on only one or two days; one of those has already canceled.

An exported calendar, reminders, and widgets can deliver value without opening the app. Therefore, weak app-open retention alone does not prove dissatisfaction. Add privacy-conscious delivery/sync/update indicators before optimizing merely for more screen time. Still, the contrast between regular paid users and mostly one-session visitors warrants attention.

### Paid churn and refunds

One of six active non-excluded payers has disabled renewal: a 16.7% snapshot of cancellation intent, **not monthly churn**. One of seven non-excluded ever-paid customers was refunded: 14.3% customer-level incidence in this tiny observed set, **not the store's transaction refund rate**. Two earlier monthly payers have renewed/upgraded; most other subscribers have not yet faced a first paid renewal, and annual retention is not observable yet. There is no defensible stable churn rate or lifetime value estimate today.

## 4. What users actually use

In the 30-day window: calendar interactions from 164 identities; import 161; assistant 122; courses 97; people/sharing 87; money 50; themes seven. These are interactions, not completed valuable tasks. Stronger actions were course saves from 14 people, study-plan publishing from nine, and one tracked flashcard generation from one non-excluded person. No non-excluded upload-pack or theme purchase-completion event was observed in this window; that does not prove zero lifetime sales.

Keep the core: accurate schedule/syllabus extraction, correction and confirmation, calendar/reminders/widgets, sharing delivery, and useful study planning. Preserve inexpensive adjacent features that users already use. Simplify the front door so that these benefits are not buried under a broad “everything app” presentation.

Deprioritize new theme-shop work, persistent synthetic leaderboard activity, and unsolicited expensive AI extras. Low adoption of flashcards is not by itself a reason to delete them; current volume also means they are not the obvious dominant production cost. Previously prepared local cost controls address some of this already.

## 5. Prices, plans, and upload allowances

### Current policy and recommended next move

| Offer | Current reference price / allowance | Recommendation |
|---|---|---|
| Free | Two lifetime starter uploads; five AI asks/month; 60 active events; syllabus AI and sync gated | Keep bounded free access; test letting one of the two starter credits demonstrate a syllabus result, not just a schedule |
| Plus | CA$6.99/month or CA$59.99/year; 60 uploads, 100 AI asks, five performance insights/month | Keep price and allowances during the first activation experiment; make this the primary paid offer |
| Pro | CA$13.99/month or CA$119.99/year; 200 uploads, 300 AI asks, 30 insights/month | Keep available; market advanced study/planning outcomes, not just a larger quota |
| Upload pack | Two nonexpiring uploads for CA$4.99 reference price | Deemphasize in onboarding; later test five bounded successful imports at the same price for occasional users |
| Trials | Seven days monthly; 14 days annually | Keep during activation testing; no evidence yet that changing duration is the main lever |
| PPP | Source pilot: Plus in India and Brazil | Do not expand now; observed country signals were only 14 India and two Brazil users in the last 30 days |

These are reference/source-policy prices, not a promise that every regional catalog is provisioned identically. Native store product prices must remain the checkout authority. Existing US customer records show Plus US$4.99 monthly / US$44.99 annually and Pro US$89.99 annually. Do not compare CAD prices directly to USD benchmarks.

Three of six non-excluded subscribers have Pro, and two longstanding customers upgraded from Plus. Removing Pro or merging everything into the cheapest tier now would risk real existing revenue. Equally, six payers are too few to estimate demand elasticity and justify a broad price increase or decrease.

### Why I would not reduce paid limits immediately

In August's non-excluded upload quota counters, 116 subjects consumed 241 uploads; median one, 90th percentile five, maximum 14. No observed subject approached Plus's 60-upload allowance. September's paid/monthly counters cannot be compared directly because free starter credits live in a separate balance collection. Quota subjects are not perfectly reconciled humans and are not billed-token logs.

Reducing 60 to 20 or 200 to 60 would not reduce the observed August upload workload: everybody was already below 20. It could constrain future abuse, but it is not a present-day saving. Semester starts can also produce legitimate bursts not represented by a typical month.

If telemetry later shows heavy users with negative contribution, a **candidate**, not a release recommendation, is Plus 20 imports / 50 explicit AI actions and Pro 60 / 150. Choose final thresholds using paid-user P95 usage and cost, preserve a bounded semester-start burst, and grandfather existing commitments. Do not turn those numbers into production promises based on the current sample.

File count alone is a poor cost control: a one-page shift screenshot and a long scanned syllabus have very different workloads. Track processed pages, vision use, input/output/reasoning tokens, fallbacks, retries, cache hits, and accepted outcomes. Apply transparent document-size/page budgets and paid top-ups if needed. Never save money by silently dropping dates, times, categories, recurrence, or document sections.

### Changes I would test first

1. **A usable first result before the upgrade decision.** Onboarding already has a paywall; adding another is not the recommendation. Show the extracted week/deadlines, allow corrections, and explain the specific recurring benefit before asking for payment. Let a new student use one bounded starter credit on a syllabus. Keep existing error-credit refunds and verify recovery, zero-result, and duplicate-request behavior.
2. **Do not make a successful import unusable because of the free event cap.** Test preserving all events from the starter imports, with limits on future generation/additions instead of truncating the imported semester. Current `activeEventCount` counts non-canceled records, not just future events. The cap produced few tracked paywall users, so this is a correctness/activation safeguard, not a demonstrated major conversion driver.
3. **Separate automatic work from user AI asks.** Course classification shares the planner quota with explicit assistant/study actions. The prior route audit saw 464 classification 429 responses out of 964 requests, including tests and retries. That does not mean 464 people hit limits, but invisible background work should not consume the five free asks advertised to a user. Keep inexpensive deterministic/cached classification separate from the explicit-action allowance.
4. **Make Plus clear without hiding alternatives.** Keep monthly price and annual total transparent. Offer Pro in context when advanced planning/study value is relevant. The current paywall is already annual-first; test a monthly-first comparison only after holding the activation experience stable.
5. **Offer occasional-use monetization later.** The current two-upload pack is close to one month of Plus while granting far fewer imports. A five-upload pack may better serve genuine one-off users, but could also cannibalize subscriptions and increase cost. Test contribution per visitor, not pack sales alone. Do not add weekly, semester, lifetime, and extra tiers simultaneously.

### Hard paywall verdict

Not a universal hard paywall now. A user who does not yet trust the import result is unlikely to benefit from more payment friction. A better first experiment is a bounded free proof of value, followed by a contextual subscription offer. A later small hard-paywall experiment could be appropriate for high-intent acquisition cohorts, but judge it on retained paid customers and contribution at 35–60 days, not immediate trial starts. Keep the control, existing access, and cancellation/refund guardrails.

## 6. Costs and business economics

The shared Google Cloud project cost CA$172.12 during August 15–September 13. September 7–13 cost CA$23.64, equivalent to CA$101.30 over 30 days at that pace. This includes other apps/databases and development tests. It is **not an attributable Fasti production cost**. Consequently, dividing it by six payers would not establish Fasti's cost per subscriber or profit margin. [Detailed same-day billing audit](./2026-09-14-cost-opportunity-review.md).

The current finance dashboard's 3% conversion, 5% monthly churn, 25% D30 retention, zero variable cost, and 15% fee are saved modeling assumptions—not measured outcomes. They should be visually separated from actual data before using that dashboard to decide prices or advertising spend.

Illustrative CAD unit economics, assuming a 15% fee solely for modeling, before taxes, refunds, support, and infrastructure:

| Offer | Gross monthly equivalent | After assumed fee |
|---|---:|---:|
| Plus monthly | CA$6.99 | CA$5.94 |
| Plus annual | CA$5.00 | CA$4.25 |
| Pro monthly | CA$13.99 | CA$11.89 |
| Pro annual | CA$10.00 | CA$8.50 |

Do not assume the account qualifies for one fee rate on every store. Reconcile actual store proceeds. Annual subscriptions improve upfront cash collection, but provide less monthly revenue for funding recurring usage.

Suggested operating guardrail: aim for at least 70% contribution margin on attributable net receipts after variable delivery costs, while explicitly budgeting free-user acquisition/service costs. Start investigating a paid segment if AI plus variable infrastructure exceeds 20–30% of its net receipts. This is a proposed business target, not today's measured margin. At a hypothetical CA$100 fixed monthly cost, CA$6 contribution per payer requires about 17 payers before founder compensation and marketing; CA$8 requires about 13. Scale acquisition only when actual contribution and acquisition cost are known.

The testing-only telemetry/cost controls are essential to measure this, but must not be counted as released savings. Attribute by app, environment, feature, model, plan, country, user cohort, task outcome, and retry chain; avoid collecting document contents or unnecessary personal information in cost logs.

## 7. Practical 30–60 day plan

### First: make the baseline trustworthy

- Review the single test-flagged paid account; keep inclusive and excluded reporting until resolved.
- Join RevenueCat payments, refunds, cancellations, expirations, and billing recoveries to product identities. Separate first purchase, upgrade, renewal, trial, and promotional grants.
- Instrument import preview, edits, acceptance, abandonment reason, blocked allowance, and retained calendar use. Preserve event delivery/widget value that does not require opening the app.
- Keep candidate token telemetry in testing until the existing release/quality gate and explicit production approval. Then gather comparable production cost data before changing limits for margin reasons.
- Verify current Android/web purchase and recovery journeys. Historical errors do not establish a current defect. Do not send messages or alter customers' billing without a separate action request.

### Next: one coherent activation experiment

Test a simpler first session centered on schedule/syllabus → verified usable calendar → next useful action → contextual Plus offer. Keep price and trial duration unchanged so the result can be interpreted. Recruit a small usability sample of import abandoners and returning paid users, with consent, to distinguish confusion from extraction quality or subscription objections.

Proposed directional targets, not claimed industry averages:

- Onboarding completion: approximately 64% → at least 75%.
- Accepted import among new import starters: approximately 45% → at least 60%, without worse extraction correctness, duplicate imports, or time to first useful result.
- Return during days 7–13: approximately 15% → 20%+, supplemented by evidence of ongoing calendar/widget value.
- Keep gross and refund-adjusted trial outcomes separate; investigate every refund at this volume.

### Then: evaluate monetization

Accumulate roughly 50–100 completed trial windows before leaning on small differences in conversion; even that is not automatically sufficient for an A/B significance claim. Predefine the minimum worthwhile lift and required sample. At current traffic, do not fragment users into five pricing/paywall variants. Respect back-to-school seasonality and country/platform differences.

If activation improves but trial starts remain weak, test offer framing/monthly emphasis. If trial starts improve but retained payment does not, work on recurring value and expectation-setting. If paid-user variable cost is the issue, then test weighted allowances or top-ups. If recurring use remains absent despite a good import experience, consider emphasizing one-off packs for that segment rather than forcing a subscription.

For an illustrative 300 comparable new observed users, retained-payment conversion of 2%, 3%, or 4% produces six, nine, or 12 new paying customers. Moving from 2% to 3% is three additional payers—50% more from the same audience—without a price increase. It is a target scenario, not a prediction. Subsequent cancellations, refunds, plan mix, and costs determine whether it improves the business.

## Bottom line

Fasti has a reason to continue: real monthly renewals, upgrades, annual purchases, and a small group using it repeatedly. Its business risk is that most visitors do not yet become recurring users, and too few become retained payers. Preserve the import/calendar moat and the current price ladder. Improve the first useful result, recurring utility, payment recovery, and attribution before imposing a hard paywall or cutting allowances that users rarely reach.
