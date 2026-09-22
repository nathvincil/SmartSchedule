# Fasti: activation, trust, and retention implementation handoff

Written September 17, 2026 (America/Toronto). Repository: `/Users/nathvincil/Desktop/SmartSchedule`.

## Status and authority

This is the implementation specification requested by the user after the recent business review. The current pass has implemented the local/testing changes recorded in the progress ledger below. A successor should use the remaining blocked checks when the user asks to continue implementation. Do not interpret this document as authorization to deploy, submit builds, purchase subscriptions, or modify real customer calendars/data.

Scope: implement the six focused improvements described below for local/testing review. Keep the recent product direction. Do not restart a broad redesign or silently expand scope.

- Keep current subscription prices, Plus/Pro tiers, trial durations, upload/AI limits, PPP settings, and feature entitlements unchanged.
- Keep import-first onboarding and background processing during questions.
- Keep a full-experience Plus/Pro paywall after the real preview. Calendar sync is one benefit, not the sole onboarding sales pitch.
- Preserve existing event selection, editing, calendar views, source identity, sharing permissions, and upgrade continuation.
- Do not delete features or add a hard paywall, new subscriptions, additional AI calls, or unapproved promotions.
- Do not bypass syllabus entitlements to offer a free demonstration. That was an earlier experiment suggestion, not part of this six-item pass. If the existing gate prevents preview-first for that document type, report the limitation and seek a product decision instead of changing the allowance.
- The working tree is heavily modified. Read applicable repository instructions, inspect current files/diffs, and preserve unrelated work. Do not reset, clean generated directories, or overwrite other agents' changes.
- Code references below were checked on September 17; search symbols again rather than relying on line numbers.

## 1. Evidence and interpretation to preserve

The previous 30-day analysis mixes older experiences. Do not reuse it as evidence that the latest onboarding is failing.

Fresh production read completed September 17 at 04:07 UTC. Reporting cutoff: September 17 00:00 Toronto / 04:00 UTC. Identity reconciliation joins observed install/auth/RevenueCat/email hashes, uses cached RevenueCat aliases from the September 14 audit, and excludes registered tests, known internal accounts, sandbox and simulated activity. These are observed identities, not certified distinct humans or store downloads. Historical alias coverage is imperfect.

| Measure | September 3–9 | September 10–16 |
| --- | ---: | ---: |
| Newly observed identities | 97 | 48 |
| New identities with a complete first 24h observation window | 97 | 43 |
| Onboarding completed after starting, within first 24h | 44/96 (45.8%) | 23/38 (60.5%) |
| Import ready after starting, within first 24h | 34/36 (94.4%) | 19/22 (86.4%) |
| Import accepted after starting, within first 24h | 30/36 (83.3%) | 13/22 (59.1%) |
| Client checkout success / paywall viewers, first 24h | 2/47 (4.3%) | 2/23 (8.7%) |
| Foreground return at age 24–48h, mature cohorts only | 9/97 (9.3%) | 1/31 (3.2%) |

Across both weeks, 46/61 newly observed import starters accepted an import before the reporting cutoff (75.4%); this is NOT the same fixed-24h denominator. Ordered import counts are person-level after-start matches, not necessarily same-job matches. Improve job-level attribution rather than claiming these are extraction-accuracy measurements.

`activation-continuation-v2` first appeared among non-test production events September 15 at 15:53 UTC, with only 14 observed identities by cutoff. These users span builds and may also have untagged events. This tag does not isolate the latest import-before-questions reorder. No September 10–16 new-user cohort has a complete D7 (age 7–8 days) window at cutoff. Do not claim a causal conversion lift, stable churn, or mature newest-version retention.

Checkout success can include trial/restore SDK outcomes; do not label it new paid revenue. Fresh RevenueCat aggregate reads were permission-blocked; September 14 subscription figures are historical, not a live snapshot. Widgets and exported calendars can deliver value without an app open; report delivery separately from human engagement.

Reference documents (context, not proof of current deployment):

- `performance/2026-09-14-business-review.md`
- `performance/2026-09-14-ui-ux-growth-audit.md`
- `docs/activation-continuation-2026-09-15.md`
- `docs/growth-experience-2026-09-15.md`
- `docs/calendar-sync-reliability-2026-09-15.md`
- `docs/calendar-combinations-2026-09-15.md`

## 2. Implementation order and progress ledger

Update this ledger as work proceeds. Distinguish implemented, automated-test passed, browser verified, native verified, and blocked. Do not mark native verification complete based on a simulated adapter.

| Work item | Initial status | Evidence / remaining work |
| --- | --- | --- |
| A. Immediate upload and compact questions | Implemented; automated and browser-smoke verified | Import-first order, visible upload action, compact type disclosure, two-question personalization, minimal resumable draft. Real file upload requires the supplied fixture to be present and a browser file chooser; the referenced temporary image was not present in this workspace during verification. |
| B. Actual result before onboarding paywall | Implemented; state helper tested and skip/paywall browser path verified | Processing/error/empty/unselected/preview/skipped states are distinct. A real extraction response still needs an isolated backend fixture or live test account to verify the full ready-preview path. |
| C. Consistent personalization and concise paywall | Implemented; recommendation, i18n, onboarding, and paywall checks passed | Import type is independent from persona; neutral defaults remain neutral; Plus and Pro remain available; prices, tiers, quotas, trials, and entitlements were not changed. |
| D. Trust fixes and cross-device verification | Conflict suppression implemented and tested; native verification pending | Canonical overlap enumeration/filtering now drives cards and week health; stable keys, snooze expiry, never-ask, shared/duplicate exclusions covered. Calendar/message/widget/Pomodoro native matrix remains pending. |
| E. Calm first-week presentation | Implemented in code; local onboarding smoke path verified | Prompt eligibility suppresses automatic tour/What's New stacking after onboarding; existing Up Next/default Today ordering was preserved. Full post-completion fresh-session check remains part of the native/manual matrix. |
| F. Versioned outcome measurement | Implemented; analytics, activation, i18n, and server/dashboard checks passed | Flow/paywall versions and bounded milestone metadata are recorded; dashboard experience rows expose versions. Mature production cohort comparison must happen after an authorized release. |
| Real-device release gate | Pending | Requires isolated test accounts/calendars and available hardware |
| Production release | Not authorized by this document | Separate user request required |

### Current local verification record — September 17, 2026

- `npx tsc --noEmit` — passed.
- `npm run build` — passed; this generated local `dist` output only and did not deploy it.
- `npm run onboarding-flow:test` — passed.
- `npm run onboarding-tour:test` — passed, including the onboarding-flow and panel-priority checks.
- `npm run weekly-review:test` — passed, including stable conflict pairs, snooze/expiry, never-ask suppression, shared-event exclusion, and deterministic health calculation.
- `npm run i18n:test` — passed (2012 literal keys).
- `npm run analytics:test` — passed.
- Local browser smoke at the onboarding origin verified the import-first path, visible upload action, compact optional type selector, personalization step, explicit skip, and full Plus/Pro paywall entry. The browser showed unavailable web product prices as an unavailable/loading state; no price was fabricated and no checkout was attempted.
- The six supplied temporary attachment paths and the `UNI_SEMESTER*` folders were not present in the workspace during this pass, so document-level extraction accuracy and native calendar writes were not claimed.

Remaining order: run the full regression suite, repeat the browser matrix with the real document fixtures, then complete the isolated iPhone/Android calendar, widget, messaging, Pomodoro, conflict, and sandbox billing checks. If a current implementation already satisfies an item, verify it and record evidence instead of rewriting it.

## A. Make importing immediate; ask useful questions during processing

Primary files: `src/screens/Onboarding.tsx`, `src/lib/onboardingPaywall.ts`, `src/lib/i18n.ts`, relevant persisted types/store in `src/lib/types.ts` and `src/lib/store.ts`.

Current landmarks: `STEP`, `startImport`, `applyRole`, `importChoice`, `firstImportId`, `firstImportJob`, `VISIBLE_STEP_INDEX`, `ONBOARDING_STEP_KEYS`.

1. Retain the visible order: welcome → import → personalize → result. Do not revive legacy story/profile/permission steps merely because inactive JSX remains.
2. On the import screen, place heading, concise supported-input help, and primary **Upload schedule** / **Choose file** action before optional choices. Keep paste-text and skip paths available as secondary actions.
3. Replace six always-expanded type cards with a compact optional selector. Reuse the existing generic `other`/auto route if supported; do not create a new model call. Make detection editable. Capture chosen import metadata into the job when starting; later questions must not mutate it.
4. At 390×844 and 320×568, normal font scale, the upload action must be visible without scrolling. Respect safe areas, keyboard, minimum 44px tap targets, accessible names, and larger text. At enlarged text sizes allow scrolling rather than clipping or shrinking text.
5. Use exactly two compact questions, preferably one at a time within the personalize step: (a) what the user manages, mapped to existing role/area types; (b) the primary outcome they want. Example outcome options: organize classes/deadlines; balance classes and shifts; manage work/earnings; plan projects/personal time. Provide a neutral/skip option; avoid requiring six role cards plus eight area cards.
6. Start processing only once after the user chooses a file/submits text, and advance to questions once the job is durably handed off—not after extraction finishes. Guard double taps and return navigation against duplicate jobs/charges.
7. Keep a compact truthful progress indicator while answering. If ready early, show an unobtrusive notice; do not jump away mid-answer or auto-open the paywall.
8. Persist only minimal onboarding draft metadata using the existing storage conventions: schema/flow version, step, answers, job reference and reviewed selection as appropriate. Scope it to the current account/anonymous installation and clear/migrate safely on account changes and onboarding completion. Do not persist file bytes, document text or signed URLs in the draft or analytics.
9. On resume, reconnect to an existing valid job and restore answers. A stale/missing/failed job offers retry or a new upload. Never pretend an in-memory `File` survives an app restart; ask for reselection when necessary.
10. Add localization keys in every supported language; no hardcoded production English. Preserve keyboard/screen-reader operation and reduced-motion behavior.

Acceptance: uploading while answering produces one job; back/forward/resume preserves explicit answers and chosen source type; upload remains easy to find; skip remains possible; switching account cannot expose the previous draft.

## B. Gate the onboarding offer on a real, visible result

Primary files: `src/screens/Onboarding.tsx` (`startTrialOffer`, `finishAfterTrialOffer`, `tryApplyFirstImport`, footer handlers), `src/App.tsx` (background import integration), existing import/upgrade-intent helpers.

Implement a pure derived view-state helper and test the following table. Adapt to actual job status types; do not introduce conflicting second job state.

| State | Primary action | Secondary/recovery | Paywall behavior |
| --- | --- | --- | --- |
| Questions unfinished | Continue to next answer/result | Back/skip question | No automatic paywall |
| Uploading/processing | Honest progress; no fake actionable Continue-to-plans | Back; explicit continue without result if supported | Do not open onboarding paywall from waiting state |
| Failed to start / failed job | Retry or choose another file | Paste text; explicitly skip | No error-to-upgrade fallback |
| Ready with zero usable events | Explain no events found; retry/correct source | Explicitly skip | Do not sell as a successful import |
| Ready, nonempty, real preview shown | Continue / Choose your plan | Edit selection/details; back | User tap opens full Plus/Pro offer |
| Ready, nothing selected | Select events to continue | Explicitly discard/skip | No accidental save or misleading result offer |
| Deliberately skipped import | Clearly labeled sample or neutral setup | Try own schedule; proceed without importing | General offer allowed after explicit Continue; never imply sample is user's data |
| Existing paid user | Continue using current entitlement | Review/edit | Do not force redundant purchase |

Additional requirements:

- Preserve Day/Week/Month navigation, swiping, correct event duration blocks, visible time gutter, and collapsed-by-default event editor. Do not regress the previously fixed preview.
- Show real event count/date range where available; do not invent confidence, time-saved claims or extracted deadlines. Display existing uncertainty/review warnings without adding another AI pass.
- Distinguish step arrival from result actually presented: `onboarding_ready_reached` alone is not proof of a visible usable preview.
- Successful general checkout or explicit free continuation applies the exact reviewed selection once, respecting unchanged limits. Cancellation/back should preserve the selection. Audit the existing `onClose={finishAfterTrialOffer}` semantics; do not silently treat an ambiguous dismissal as purchase or acceptance. Make the free-continuation action explicit and test it.
- Preserve account-scoped upgrade intents, restoration behavior, expiry and idempotency. Never auto-execute a planner action after purchase.
- Calendar sync stays a separate optional action. Buying a tier does not itself authorize native calendar writes or permission requests; return to setup for a fresh explicit tap.
- Do not auto-save a late-arriving import merely because the user left processing. Keep it available to review unless the user explicitly accepted that exact result.
- Inspect the catch in `startImport`: it currently advances even when handoff throws. Record/display failure instead of letting a missing job look like an intentional skip.

Acceptance: slow, failed, empty, skipped, successful, purchased, restored, canceled and free-continuation paths are all distinct and tested. No repeated import charges or event insertion on retry/double tap/remount.

## C. Personalize the complete offer without changing products

Primary files: `src/lib/onboardingPaywall.ts`, `src/components/Paywall.tsx`, `src/screens/Onboarding.tsx`, `src/lib/i18n.ts`, `src/lib/tiers.ts` (read-only unless a genuine non-policy bug requires change).

1. Separate `importChoice` from persona/outcome. Remove `setImportChoice(...)` side effects from `applyRole`. Role defaults may initialize unanswered fields once; never overwrite an explicit answer or started job metadata.
2. Make recommendation selection a deterministic, tested function. Priority: explicit requested outcome → supported import context → explicit role/areas → neutral fallback. Default `work` area must not make every neutral user a money-forecast lead.
3. Suggested messaging mapping (verify every advertised benefit against actual entitlement):

| User intent | First benefits | Recommendation |
| --- | --- | --- |
| Classes/deadlines | Organize classes and deadlines; plan study time; relevant reminders/sync | Plus unless requested advanced study feature requires Pro |
| Classes + shifts | One combined week; actionable conflicts; upcoming-event guidance | Plus |
| Work/earnings | Shift planning; earnings forecast when wage setup is available; reminders/sync | Plus |
| Advanced study/project planning | Relevant game-plan/study capabilities | Pro only where an actual Pro feature is requested |
| Neutral/unknown | Import/review a schedule; plan the week; useful reminders/sync | Plus, neutral wording |

4. Keep both Plus and Pro accessible on the general onboarding paywall. Preserve the separate focused calendar-sync offer; do not let its single-tier presentation leak into the full onboarding offer.
5. Render one relevant headline, one supporting line, and three outcome-oriented benefits first. Put quotas/full comparison in expandable details. Preserve visibility of price, billing interval, trial/renewal terms, restore, legal links, and explicit free continuation. Do not hide the second tier or obscure the annual total.
6. Replace the unconditional “For students who work” tagline on unrelated personas. Remove coffee-price comparisons/rotation from onboarding and avoid repeated benefit-chip/paragraph/plan-card copy. Do not change unrelated settings paywalls without a reason.
7. Make update claims precise: connected calendar changes can sync; a static screenshot does not automatically reveal future employer/university changes. Describe re-upload/review where applicable. Never promise automatic external changes the app cannot observe.
8. Native store products remain the price authority. Missing local-web product data is not proof production checkout is broken; show a safe loading/unavailable state, never fabricate a price or successful purchase.

Acceptance: every persona/intent yields relevant copy and supported benefits; changed role preserves document type; both tiers remain available; no entitlement/price/trial/limit changes; free/paid/restore flows retain selection.

## D. Finish trust fixes and verify existing reliability work

### D1. Conflict suppression is shared across every attention surface

Files: `src/lib/retention.ts`, `src/lib/store.ts`, `src/components/OverlapFixSheet.tsx`, notification/widget consumers located by references. Search `conflictAlertKey`, `conflictReminders`, `conflictNeverAsk`, `firstOverlap`, `countOverlaps`, `computeWeekHealth`.

Observed defect: the first conflict action checks suppression, but `computeWeekHealth` counts raw overlaps. Also, choosing only the first pair before suppression can hide another legitimate actionable pair.

- Extract/reuse one canonical conflict enumeration and suppression predicate. Preserve exclusions for canceled events, received shared projections and duplicate-like events. Use existing stable occurrence-aware conflict keys; do not base identity on array order/display title alone.
- Enumerate candidates → filter suppressed pairs → choose actionable conflict. Use the same actionable set for cards, action counts, score penalties, “need action” copy and reminder scheduling. Inject `now` for deterministic tests and expiry handling.
- Snooze hides attention until expiry. Never-ask persists for its existing defined conflict scope, not every future unrelated overlap. Preserve recurrence/source identity semantics; document behavior for a materially rescheduled event instead of broadening suppression accidentally.
- Keep actual events and factual overlaps visible on the calendar. Suppression controls solicitation, not schedule data. If raw overlap information is shown, label it informational, not an outstanding action.
- Provide an existing or lightweight settings/review path to undo dismissal. Do not silently expire “never ask” through state truncation; inspect the existing bounded list before adding entries.
- Verify persistence and any supported cross-device propagation of reminder preferences; do not claim cloud behavior unless tested.

Tests: snoozed/never pair plus second actionable pair; pair order reversal; recurrence occurrences; expiry; account switch; genuine edits; deleted event; duplicate/shared events; score/card/notification agreement; no deletion of events.

### D2. Calendar, Hub, and widget release checks

Existing relevant modules include `src/lib/calendarSync.ts`, `src/lib/eventIdentity.ts`, `src/lib/deviceCalendar.ts`, `src/components/CalendarSyncController.tsx`, `src/lib/peopleHub.ts`, `src/lib/peopleActivity.ts`, `src/lib/widgetSnapshot.ts`, `src/lib/widgetBridge.ts`, `src/components/WidgetController.tsx`, `src/lib/pomodoro.ts`, and native iOS/Android widget implementations. Read the prior calendar reliability/combinations documents before editing.

- Preserve merged source links, recurring occurrence identity, shared-owner permissions, explicit keep-both decisions, user edits and undo. Do not implement destructive fuzzy merging because names/times are merely similar.
- A message counts read when its content is actually opened/seen according to the chat read model, not only after replying. Opening Hub alone must not mark every hidden conversation read. New messages arriving during read acknowledgement must remain unread. Aggregate all Hub categories from one source of truth; no hardcoded counts or stale hydration resurrecting acknowledgements. Hub remains navigable while badged.
- App and widgets consume the same current event/Pomodoro state. Verify refresh requests and native snapshots, foreground/background/time transitions, and timezone boundaries. State OS scheduling constraints honestly; do not promise immediate background refresh unsupported by the OS.
- First reproduce with tests and inspect prior fixes. Change only unresolved defects; this is not a new sync-engine rewrite.
- Never clean historical real customer duplicates as part of this testing pass. Use synthetic fixtures and isolated explicitly authorized test calendars/accounts.

## E. Make the first week calm

Files: `src/screens/HomeScreen.tsx`, `src/App.tsx`, `src/lib/panelPriority.ts`, existing Today customizer, feature-prompt, tour, check-in and Whats New helpers/components.

1. Preserve default widget order Up Next → compact Launch week. Preserve explicit user customization; migrate legacy default order only if distinguishable from a deliberate custom order. If already correct, record regression coverage rather than reimplementing.
2. Launch week shows one relevant actionable recommendation, with details expandable. Respect suppression and avoid punitive “at risk” judgments for knowingly accepted conflicts. Do not recreate a large dashboard above the user's next event.
3. Add a centralized unsolicited-prompt eligibility policy alongside existing panel priority. Priority prevents overlap but currently allows queued prompts to appear consecutively; eligibility must prevent the queue from opening tour → Whats New → upgrade immediately after onboarding.
4. Exact initial policy: after onboarding, no automatic tour, Whats New, or extra upgrade modal for the remainder of that foreground session. Show at most one inline relevant next-action card. On subsequent foreground sessions, allow at most one unsolicited modal per local day and none while a user-initiated flow is active. Persist the daily budget/dismissal and scope it appropriately to the account. This is a testable policy, not an established benchmark.
5. User-initiated purchases, settings, help/tour, import review, messages, necessary errors and security/permission flows are not promotional prompts and must remain accessible. Suppressing a prompt must not mark its content as read or the tour completed.
6. Discard ineligible queued promotional requests instead of displaying them all when the current modal closes. Dismissal must survive rerenders/resume as designed; do not turn permanent opt-out into a session-only flag.
7. Keep optional evening check-in/weekly review available. Do not add new recurring notifications, change permission choices, or auto-reschedule tasks. Replanning stays preview → explicit confirmation.

Acceptance: finish/skip paywall → usable Today with no popup chain; manually opening help/paywall still works; foreground resume does not reset cooldown; a new day allows only the eligible single prompt; no interference with error recovery.

## F. Version and measure the actual experience

Files: `src/lib/growthCopy.ts`, `src/lib/analytics.ts`, `src/lib/activationOutcomes.ts`, `src/screens/Onboarding.tsx`, `src/components/Paywall.tsx`, analytics ingestion/aggregation in `server.ts`, dashboard in `web/portal.js`, associated tests.

1. Add explicit constants such as `onboardingFlowVersion = "import-first-preview-v1"` and `paywallVersion = "personalized-outcomes-v1"`. These identifiers are proposed for THIS implementation, not claims that it is already deployed. Keep the existing global experience tag for compatibility. Assign the flow at onboarding start, persist it through resume, and mark migrations explicitly; do not relabel historical events.
2. Reuse existing events where their semantics fit. Extend with bounded metadata: flow/paywall version, platform/build, onboarding-attempt ID, existing job/upgrade-intent reference, source category, selected outcome, status/reason enum, result/selected counts. Reuse privacy-safe IDs according to current conventions; no emails, raw titles, document text, file URLs or planner prompts. Inspect server validation/allowlists and dashboard parsing so new fields survive ingestion.
3. Add or clearly define missing milestones:

| Milestone | Emit when | Never equate with |
| --- | --- | --- |
| Import handoff/start | A job is accepted once | File-picker open |
| Processing ready/error/empty | Actual job transition | Accuracy or user approval |
| Real preview viewed | Nonempty actual result is rendered and visible | Entering ready step / viewing sample |
| Preview edited | Explicit selection/detail change | Merely changing calendar date/view |
| Import accepted | Successful nonempty application of the reviewed job | Tapping Continue or opening paywall |
| Paywall viewed | Offer actually presented, version recorded | Queued modal request |
| Checkout/restore | Actual corresponding client outcome, separately | Confirmed new paid conversion |
| Useful return | Foreground return plus separately recorded useful action | Background refresh / push delivery |
| Calendar/widget delivery | Confirmed relevant delivery/update result | Human engagement |

4. Deduplicate rerenders/retries using attempt/job plus milestone semantics. Existing date/view interaction analytics remain valid; do not double-count them as accepted activation. Tie all steps in a job funnel to the SAME job/attempt, not just any later event by that person.
5. Inspect a bounded metadata-only sample of recent ready→not-accepted and start→not-ready journeys. Classify observable stages: handoff failure, processing error/empty, preview unseen, preview seen/not accepted, paywall/cancellation, limit/gate, missing telemetry. Unobserved intent remains unknown; do not label it dissatisfaction without evidence. This is read-only production analysis, not customer-data repair.
6. Extend the existing admin outcome view rather than creating a duplicate dashboard. Filter/break down by flow version, first-exposure cohort, platform/build and acquisition where captured. Display numerator, denominator, pending/mature counts, reporting timezone and last refresh. A person may cross builds; cohort assignment must be stable, with crossover visible.
7. Activation window: first 24h after first observed use/flow start, clearly named; only complete windows in comparisons. D1 = age 24–48h, D7 = age 7–8 days; optionally show any return days 7–13 with a complete 14-day observation window. Never count pending cohorts as failures. Keep app-open retention and useful-action retention separate.
8. Use existing server subscription lifecycle evidence for trial, first positive-price conversion, refund/revocation and first renewal, with its existing maturity/recovery semantics. Restore is not a new trial/payment; cancel-auto-renew is not immediate paid churn. Handle absent permissions/history as unavailable, never zero. No speculative billing reconstruction.
9. Keep test/internal/sandbox/simulated exclusions, account reconciliation, deletion/privacy controls and the production/test split. No raw user schedules in admin audit exports.
10. Read the new cohort after rollout, not before. Do not promise uplift or stop an experiment on two purchases. Keep prices and major acquisition changes documented/stable where practical. One coherent release versus prior releases is observational; it is not a randomized A/B test.

## 3. Verification plan

### Automated checks

Inspect each script for live side effects before running. The repository has many pre-existing tests; extend behavior tests rather than relying only on source-string assertions. Add a pure onboarding transition/recommendation test if current coverage is insufficient and wire it into the appropriate package script.

Minimum relevant existing commands (verified in package.json at writing):

```sh
npm run lint
npm run onboarding-tour:test
npm run analytics:test
npm run billing:test
npm run tier-gating:test
npm run i18n:test
npm run retention-card:test
npm run up-next-filter:test
npm run calendar:test
npm run cloud:test
npm run hub-attention:test
npm run people-activity:test
npm run chat-cross-platform:test
npm run widget-snapshot:test
npm run pomodoro:test
npm run native-controller:test
git diff --check
```

Relevant test files: `scripts/onboarding-tour-self-test.ts`, `scripts/panel-priority-self-test.ts`, `scripts/activation-outcomes-self-test.ts`, `scripts/analytics-self-test.ts`, `scripts/retention-card-animation-self-test.ts`, `scripts/calendar-sync-self-test.ts`, `scripts/schedule-revision-self-test.ts`, `scripts/hub-attention-self-test.ts`, `scripts/widget-snapshot-self-test.ts`.

Run the broader `npm run verify` after inspecting its chained scripts, reporting pre-existing failures separately. Do not blindly run `npm run build`: it chains `clean:reset`. Inspect that script first and use an isolated output build procedure to preserve user artifacts. Do not use deployment scripts to test a local build.

### Manual browser matrix

Use an isolated local origin and existing actual-component fixtures (`scripts/fixtures/activation-review.html`, `scripts/fixtures/growth-review.html`) where suitable. Mock external APIs/billing only in fixtures; never ship mock bypasses. Test the real onboarding integration as well, not only a fixture that can hide routing bugs.

- 320×568, 390×844, tablet; light/dark; all supported locales; enlarged text; keyboard/screen reader names; reduced motion.
- Fast import, slow import, handoff throw, processing failure, zero events, retry, explicit skip, sample, back, refresh/resume, account switch.
- Two questions with explicit answers; no overwrite of import type; early-ready notice without navigation interruption.
- Select/edit events; correct duration/time gutter; Day/Week/Month navigation; list starts collapsed.
- General Plus/Pro offer; each persona/outcome; free continuation; cancellation/back; restore; paid user; unavailable products; selection applied exactly once.
- Return from sync-specific upgrade without native writes until explicitly requested.
- Fresh Today with no automatic modal chain; manual help/settings access; dismissal and next-day eligibility.
- Conflict cards, summary and score consistent; another valid conflict still offered after one is dismissed.
- Dashboard with fixtures for mature/pending, excluded users, versions, crossover, missing history, restores, refunds and no data.

Record screenshots and concrete observed results. Do not call static rendering an end-to-end test.

### Native hardware matrix (required before claiming production readiness)

Use isolated test accounts/calendars on iPhone and Android, plus a second Apple device for the reported cross-device problem if available. Do not write to the user's real calendars without explicit authorization.

1. Import synthetic known dates/times/categories, review/save, sync A → B → A, repeat unchanged. No duplicate records/conflicts; recurring boundaries and source links remain intact.
2. Modify one occurrence and a native event, sync again; verify correct linked update, preserved personal edits, and ambiguity review rather than unsafe merge. Test undo and keep-both.
3. Read messages without replying; leave, resume/relaunch, receive a new message, sync another device. Read counts stay cleared; new unseen activity remains; Hub options remain accessible.
4. Edit an upcoming event and start/modify Pomodoro; verify in-app and native widget state, background/foreground, midnight and timezone transitions. Record observed OS refresh delays.
5. Snooze/never a conflict; relaunch/resume; check cards, score, push scheduling and widgets. Test expiry and undo.
6. Sandbox checkout/restore for Plus/Pro and unchanged product mappings, interruption/retry, explicit permission flow, and denied/revoked calendar permission. Never make a real charge for QA.

If hardware/accounts are unavailable, finish safe local work and list the exact remaining checks as blocked. Do not claim “all fixed/tested” or manufacture device evidence.

## 4. Completion, rollout and successor instructions

Before handing back the implementation:

- Update the progress ledger and list changed files, tests with actual results, screenshots, limitations and remaining hardware steps.
- Confirm no pricing, entitlement, quota, production data or release changes occurred.
- Describe what users will see, not just internal refactors. Attach a usable local testing entry point if available.
- Record exact build/flow versions when a release is eventually authorized. Presence in source, a passing test, or an older store “Ready for Sale” status is not deployment evidence.
- For a later authorized release, follow the repository's production catalog gates for subscriptions, PPP, upload packs and theme products; verify store products and actual native checkout availability. This specification does not authorize provisioning or release.
- Do not claim improved conversion/retention until the released cohort has sufficient mature observations. No automatic monitoring/scheduled task is requested here.

Suggested prompt for a successor:

> Read FASTI_IMPLEMENTATION_HANDOFF.md completely, inspect the current code and working tree, and implement the unfinished A–F items for local testing. Preserve existing work and current prices/tiers/limits. Verify each acceptance criterion, update the progress ledger with evidence, and report real-device blockers honestly. Do not deploy, submit, purchase, or alter real customer calendars/data without a separate explicit request.
