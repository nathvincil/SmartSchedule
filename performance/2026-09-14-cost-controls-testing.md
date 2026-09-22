# Cost controls — local test record (2026-09-14)

This is a local-only experiment. No deployment, store submission, production environment change, or production database write was made.

## Changes under test

- Every provider generation now goes through one wrapper that records model, route, stage, attempt, elapsed time, outcome, normalized token usage, and an estimated token cost.
- Usage metadata is allowlisted. Prompts, generated text, document contents, raw emails, user IDs, and provider metadata are not written to telemetry. Request subjects are hashed.
- A timed-out request first records unknown usage. If the provider returns later, a same-call-ID late event replaces it in reports, preventing double counting while retaining the possible charge.
- Explicitly requested AI work keeps its existing behavior. Automatic recommendation and link suggestions are disabled by default behind `ENABLE_AUTOMATIC_AI_EXTRAS=0`; local link suggestions continue using deterministic heuristics.
- Synthetic leaderboard top-up is disabled by default behind `ENABLE_SYNTHETIC_XP=0`. Existing synthetic profiles are not deleted.
- Admin analytics uses a bounded per-process incremental cache. New events are picked up on normal refreshes; the manual refresh button sends `refresh=1` for a full window refresh.
- Shared-people reads use a short-lived cache and a one-minute failed-auth backoff so repeated background refreshes do not hammer Firestore after sign-out or account changes.

## Telemetry report

The report reads Cloud Logging JSON or a local NDJSON capture and groups by route, model, environment, and actor type:

```sh
npm run ai:usage:report -- /path/to/ai-events.ndjson
cat /path/to/ai-events.ndjson | npm run ai:usage:report
```

The USD number is a rate-card estimate, not the Cloud Billing invoice. It excludes provider tools, cache storage, storage/network charges, taxes, FX, and account-specific credits. Unknown and unpriced calls remain visible so they cannot silently appear as zero-cost.

## Verification run

Passed on this checkout:

- `npx tsc --noEmit`
- `npm run cost-controls:test`
- `npm run ai:model-migration:test`
- `npm run ai:test`
- schedule, up-next, calendar, and weekly-review self-tests
- people auth, people activity, people-sharing matrix, and share-hub self-tests
- analytics, leaderboard, challenge, and flashcards self-tests
- course import, course category, and i18n self-tests
- protected browser smoke test: local event creation/persistence and no automatic AI route call

The new cost-controls test covers telemetry privacy, pricing, late usage reconciliation, duplicate-call coalescing, incremental analytics, auth backoff, and zero-call automatic routes.

## Expected savings and rollout gate

The changes target at least 10% of the recent shared AI-related spend by removing unrequested automatic AI work, deduplicating identical in-flight requests, reducing redundant analytics reads, and avoiding synthetic leaderboard writes. The exact percentage is intentionally not claimed yet: production did not previously contain complete per-call `ai_usage` telemetry, so the baseline must be measured after a controlled canary.

Before enabling these flags or deploying, compare a seven-day before/after window using both the telemetry report and Cloud Billing. Keep the change only if:

1. billed AI cost per active user falls by at least 10%;
2. import, syllabus, planner, assistant, flashcard, and schedule-quality regression tests remain green;
3. automatic-feature opt-in or explicit planner behavior is acceptable in product review; and
4. unknown-usage calls are investigated rather than treated as free.
