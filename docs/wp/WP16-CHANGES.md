# WP16 — Tier-gating security & consistency refactor

## Completed fixes

### 1. Syllabus import bypass

- Added one shared `tierAllowsImportKind()` policy backed by `TIERS[tier].limits.syllabusAi`.
- The School import-kind selector now shows Syllabus as locked for an ineligible tier and opens the existing syllabus-AI paywall when selected. Schedule imports remain available to every tier.
- File, pasted-text, and alternate-schedule submissions re-check the entitlement immediately before starting an import.
- `App.tsx` independently enforces the same policy before creating a background job and again before syllabus extraction. A client that bypasses the Import screen therefore cannot reach extraction through this app path as Free.

### 2. Course classification quota

- `/api/course/classify` now maps to the existing `planner` quota bucket; no new quota namespace or storage was introduced.
- Classification failures refund the reserved unit, matching the existing AI-route behavior.
- The current Free allowance remains useful: `SERVER_QUOTAS.free.planner` is 30, so classification is not silently disabled or reduced to zero.

### 3. Trusted server tier checks

- Planner assistant calendar edits now use an effective server-derived flag: a client-provided `allowEdits: true` is honored only when the trusted tier has `aiEdits`.
- The same trusted tier source already used for `allowAppChanges` is reused; app changes remain Pro-only.
- `/api/gameplan` now requires the trusted tier's `gamePlan` feature (Pro).
- `/api/checkin` now requires the trusted tier's `aiEdits` feature (Plus or Pro).
- Rejected feature calls return the established HTTP 403 shape: `{ ok: false, error: "upgrade_required", tier: "plus" | "pro" }`. Any quota unit reserved by the central middleware is refunded on this feature denial.

### 4. Formal study-tools gate

- Added `TierLimits.studyTools`: `false` for Free and `true` for Plus/Pro.
- Flashcard generation checks this boolean before the existing monthly AI-ask check. The empty-deck and generate-more states show a localized locked teaser and open a `studyTools` paywall.
- `/api/course/flashcards` also enforces `studyTools` from the trusted server tier, closing direct-API access rather than relying on the client gate alone.
- Added the study-tools perk to Plus and Pro and added real English, Spanish, French, German, and Portuguese strings for the perk, paywall, locked teaser, and syllabus-upgrade feedback.
- No WP17 performance-analytics functionality was added.

### 5. Upload quota reconciliation

Chose the requested non-regressive direction: client `uploadsPerMonth` values were raised from 2/10/30 to **20/60/200**, exactly matching the already-shipped `SERVER_QUOTAS` values for Free/Plus/Pro. The visible Plus/Pro perk copy and import paywall copy were updated accordingly in all five languages.

This preserves the real allowances users may already rely on. The server was not tightened to the older display values.

### 6. Dead tier fields

- Confirmed with a repository-wide search that `limits.accents` and `limits.eventWeather` had no read sites.
- Removed `accents` and `eventWeather` from `TierLimits` and all three tier objects.
- Accent eligibility continues to use `ACCENT_META[accent].minTier`; no accent behavior changed.

## Self-test and test-chain wiring

Added `scripts/tier-gating-self-test.ts` and the `tier-gating:test` package script. It is part of the main `npm test` chain and therefore runs within `npm run verify`.

The self-test checks:

- Free schedule imports remain allowed while Free syllabus imports are blocked in both Import screen and app-level paths;
- `/api/course/classify` is in the guarded route list, consumes the real `planner` bucket for every tier, and retains a practical Free allowance;
- forged `allowEdits`/`allowAppChanges` claims are reduced by trusted-tier policy;
- Free is rejected for `aiEdits` (`/api/checkin`) and Plus is rejected for `gamePlan`, using the actual server feature guard and upgrade response;
- `studyTools` blocks Free flashcard generation on both client and server while Plus/Pro are enabled;
- all five languages contain the new user-facing strings;
- client and server upload numbers match for every tier; and
- the removed dead fields do not remain in tier definitions.

## Release-gate compatibility alignment

The first full verification run exposed a pre-existing stale whole-app assertion: the store's current untouched-dock migration defaults to both `courses` and `people`, while the gate still expected only `people`. The assertion was aligned to the existing `DEFAULT_BOTTOM_TABS` behavior. No runtime dock behavior was changed. The whole-app release gate then passed all 18,432 scenarios.

## Final gates

The exact required chain `npm run i18n:test && npx tsc --noEmit && npm run verify` completed successfully with exit code 0.

- `npm run i18n:test` — PASS: `i18n self-test passed (1452 literal keys)`
- `npx tsc --noEmit` — PASS: exit 0 with no diagnostics
- `npm run verify` — PASS: `whole-app release gate passed (seed=whole-app-release-v1, date=2026-07-13)`

Final verification total: `TOTAL: 18,432 scenarios, 406,606 assertions, 0 network calls`.
