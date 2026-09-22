# Activation and continuation — local testing, 2026-09-15

Scope: recommendations **1, 2, 3 and 5**. No weekly value recap (#4), pricing/limit changes, production deployment, or store submission.

## Implemented

- Dedicated onboarding example: interactive Day/Week/Month sample, explicitly labeled as sample-only; no launch-week/no-import/trial cards or floating backdrop text. “Try with my schedule” returns to import without storing examples.
- Post-upgrade continuation: import source, setup, review selection and any selected in-memory file stay available. Planner restores the blocked draft and attachments, but does not execute it. Calendar settings and onboarding preview require another explicit action before requesting permission, accepting events or syncing. Restored subscriptions use the same continuation callback. Insufficient entitlements remain gated.
- Today retains its existing Up Next → Launch week default. Launch week shows one recommendation initially; other actions, details and the schedule-load estimate expand on request. The score is no longer presented as a dominant health/success judgment. Completion/undo controls remain in expanded details.
- Outcome dashboard: observed time to saved schedule, action completion within 24h of linked checkout, foreground return after import, actual preview corrections, explicit duplicate bug reports, and separate potential-duplicate review counts.
- Subscription lifecycle history: idempotent production/sandbox-tagged RevenueCat records with hashed account aliases and original transaction IDs. Trials, first positive-price trial-conversion renewal, early cancellation and refund/revocation signals are computed separately from entitlement snapshot estimates. Account deletion removes linked lifecycle records; clients have no Firestore rule granting access to this collection.
- Metadata-only, account-scoped upgrade intents expire after 24h (renewed at unlock), complete once, and do not store planner text or file contents. Account switching cannot complete another signed-in account’s intent; an explicit purchase callback may carry its anonymous intent through sign-in.

## Measurement boundaries

- Experience tag: `activation-continuation-v2`.
- First save is the **first observed nonempty accepted import in the selected/fetched range**, not a claim about lifetime activation. Time includes time away. Known identities reconcile across devices; ambiguous shared-device anonymous activity stays separate.
- Return windows: foreground open/resume or screen view 24–48h and 24h–under-7-days after import. Only full windows enter denominators.
- Upgrade metric uses client-reported nonsimulated checkout success and the same reconciled user + intent ID. A subsequent successful use of that feature within 24h counts. It is not necessarily a first paid payment, nor proof that every part of the original request succeeded. Restore-only flows are not new checkout denominators. Cross-device request continuation is not implemented.
- Trial cohorts count **subscription episodes, not people**. Cohort start is the recorded purchase time. Maturity is trial/extended expiry +48h; late billing recovery can revise prior results. Renewal-disabled does not equal immediate churn. Refund/revocation signals are event counts, not refunded amounts.
- Lifecycle data begins when this server code is deployed and receives webhooks. There is no historical backfill. The panel reports earliest observed history, pending cohorts, missing stable subscription identities, unavailable reads, and the 20,000-record cap. Lifecycle totals are global production (not restricted by app platform/version filters). Known test/internal aliases are excluded; unavailable tester exclusions make the panel unavailable.
- New reporting adds small batched metadata events and one idempotent lifecycle record per relevant webhook, not AI calls. No conversion uplift or cost-saving percentage is claimed without post-rollout data.

## Verification

- TypeScript and complete existing regression suite passed; new outcome tests cover mature/pending windows, account aliases/shared-device ambiguity, sandbox/test exclusion, duplicate delivery, delayed renewal, extensions, wrong transaction, missing prices, and intent ownership/idempotency.
- Local application bundle and server bundle compile. Build outputs are under `/tmp/fasti-activation-build.yUHqw9`, not published.
- Browser QA uses actual components in `scripts/fixtures/activation-review.html`, synthetic data and blocked/stubbed external API calls. At 390×844: example navigation and real-import CTA, collapsed/expanded Launch week, simulated Pro checkout restoring the exact planner draft without saving events, and simulated Plus checkout returning to text-import setup were checked. Calendar settings return unlocked while sync remains off; browser explicitly notes native-only support.
- Admin portal checked with its localhost-only mock dashboard: outcome data displays unavailable/pending states, and the lifecycle fixture correctly shows one conversion among two mature trials plus one pending trial. These are **synthetic numbers**, not this business’s live results.

Still required before release: real iOS/Android sandbox purchase/restore, OS permission and calendar-destination flows on hardware, authenticated webhook delivery against a test backend, and production catalog/release gates. No live purchases, production calendar writes, or production analytics data were used in this QA.

RevenueCat lifecycle semantics: [event fields](https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields), [event flows](https://www.revenuecat.com/docs/integrations/webhooks/event-flows). The 48h maturity buffer is Fasti’s conservative reporting choice, not a guarantee that billing recovery is finished.
