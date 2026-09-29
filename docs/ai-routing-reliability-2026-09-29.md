# AI routing and timeout resilience — 2026-09-29

Implemented locally; no deployment, store submission, or production account changes.

## Model policy

| Work | Primary | Fallback order |
| --- | --- | --- |
| Routine Planner, grounded read-only screenshot questions | Gemini 3.5 Flash-Lite | 3.6 Flash, 3.1 Flash-Lite |
| Complex Planner, multi-action planning, visual mutations classified complex | Gemini 3.6 Flash | 3.5 Flash-Lite, 3.1 Flash-Lite |
| Screenshot schedule extraction, course classification | Gemini 3.5 Flash-Lite | 3.6 Flash, 3.1 Flash-Lite |
| Text/PDF schedule extraction and syllabus | Gemini 3.6 Flash | 3.1 Flash-Lite |
| Flashcards | Gemini 3.5 Flash | 3.1 Flash-Lite, with unchanged deck-quality audit/repair |
| Structured performance insights | Gemini 3.5 Flash-Lite | 3.1 Flash-Lite |

Uncertain timetable reads retain the stronger audit and geometry correction. Geometry now matches within day columns: a misread start time cannot move a course to another weekday. Matching total block counts alone is not sufficient to accept mismatched per-day counts. This is a deterministic identity fix, not a prompt workaround or sample-specific title substitution.

`GEMINI_RELEASE_ENV` is the checked-in policy. `scripts/deploy-api.ts` updates only the model/budget environment keys, preserving unrelated service configuration. This matters because Cloud Run's previous explicit Planner model overrides otherwise survive source-only deploys. `--dry-run` is non-mutating. Normal release gates remain before deployment.

## Timeout behavior

- A shared fallback executor deduplicates models, reserves budget for remaining candidates, respects parent deadlines, and does not retry a timed-out model in the same chain. Optional second attempts visit all distinct candidates first.
- SDK calls receive cancellation signals; ignored/late responses cannot overwrite the winner. Unknown provider billing stays unknown; a later usage response replaces the same call ID rather than double-counting.
- Model-attempt and fallback telemetry contain model, budget, remaining time and coarse reason, not prompts or provider error bodies.
- Malformed JSON and empty syllabus model results move to a fallback instead of being accepted and cached as a successful model extraction.
- Planner and shared-chat Planner reserve backup time. Other direct interactive AI surfaces now use bounded failover too.
- Defaults after the timeout revision: simple Planner 15s; complex Planner 75s (hard cap 90s); schedule extraction 240s end-to-end (hard cap 300s); generic extraction pass 90s; strong visual-grid pass 100s; verification 75s; standalone syllabus model pass 150s plus a 30s focused grading repair; whole flashcard deck including repair 180s. The app uses durable extraction jobs and polls for up to 45 minutes; synchronous fallbacks have 300s client ceilings, standalone syllabus and flashcards 210s. Each model chain still has an operation deadline and reserves time for distinct fallback candidates.
- Visual-grid reconstruction now tries the configured grid/strong model(s) before Lite recovery. The old 30-second total cap could leave the strong model only ~15 seconds after reserving its fallback; the new total budget addresses that observed failure mode. These longer windows are ceilings, not target latency: successful fast-path imports still return immediately.
- Optional extraction audits leave a 1s finishing margin so an audit stall can preserve the existing draft through the existing error handling. This is not evidence that an unaudited draft is perfect.
- Duplicate speculative hedges are suppressed; losing hedge transports are cancelled. Release configuration keeps hedging disabled.
- Total provider outage gives Planner an explicitly flagged safe fallback with no invented calendar/app edits. Imports/cards can still fail safely if every usable model fails or quality gates reject the result. No claim of zero outages or universal quality parity.

## Real-provider validation

Local route handlers used actual image/PDF source bytes and the real provider; not UI screenshots of a mock. Isolated identities and pre-signed local vision sessions avoided production account/quota writes. `PORT=0` alone is not a database-write guard.

Final six-case replay before the timeout revision: `tmp/cost-quality/candidate-2026-09-29T13-07-56-057Z-5275.json`.

| Source / operation | Result | Wall time |
| --- | --- | --- |
| Class grid | 14/14 exact title/date/start/end assertions | 5.46s |
| Dense academic grid with labs | 15/15 exact title/date/start/end assertions | 3.87s |
| Saved user IMG_7114 September schedule | 19/19 exact dates/times; BX286/work classification | 5.85s |
| Planner reads September screenshot | Correct 19 shifts and Sep 23/25 hours; no mutations | 6.17s |
| Planner proposes Sep 23 shift | Correct add preview, 14:00–21:15 on Sep 23 | 9.19s |
| Real ENGR 233 syllabus PDF | 23 items returned; focused grading repair recovered from 3.6 timeout via 3.1 Lite | 42.74s |

The syllabus result is a successful route/fallback test, not an exhaustive correctness certification of every item/weight/date. Prior syllabus parser limitations documented in the September 28 replay remain outside this timeout change.

Separate live card replay: `tmp/cost-quality/candidate-2026-09-29T13-05-09-651Z-4460.json`. Actual vector-function lecture produced 15 cards passing the existing audit in 46.24s. Primary 3.5 hit its allocated 39s; 3.1 Lite recovered in 7.22s, avoiding an HTTP failure. Manual review of returned derivative/integral/arc-length/tangent examples found their displayed answers correct; this is not a broad educational-quality benchmark. No repair pass was needed. Primary timed-out call usage was unavailable, so cost is not fully known.

Successful import/card replays were identical and made zero extra generation calls. Source image is now in `test-fixtures/import-screenshots/bx286-september-2026-selected-21.png`. New reports use unique filenames and record resolved model configuration; further runs record source hashes. Old reports are not overwritten.

The later 3.7/3.8 candidate replay was blocked by provider throttling (3.8 timed out, then 3.1 Lite returned 429 RESOURCE_EXHAUSTED); it produced no valid quality sample and is not evidence that 3.8 has inferior quality or generally poor latency. Do not declare a comprehensive 3.1–3.8 winner from this small corpus. Revised timeout behavior was validated with local fault-injection/routing tests, not another billable upload replay; the previous 3.6 Flash/Lite real-source results above remain the latest actual-source measurements.

The first grid run exposed the cross-day geometry bug; a new deterministic test recreates it with uneven clock readings. The first visual-preview test assertion used the wrong API field (`type` instead of `op`); it was corrected and the complete six-case replay then passed. These failures were not counted as successful tests.

## Reproduction and checks

```sh
npm run lint
npm run ai:model-migration:test
npm run planner-vision:test
npm run planner-budget:test
npm run cost-controls:test
npm run ai:test
npm run planner-v3:test
npm run planner-schedule:test
npm run planner-preview:test
npm run chat-planner:test
npm run flashcards:test
npm run course:test
node --import tsx scripts/deploy-api.ts --dry-run
AI_COST_QUALITY_LIVE=1 FASTI_TEST_RELEASE_ROUTING=1 node --import tsx scripts/ai-cost-quality-test.ts candidate 'schedule-grid,attached-september,planner-vision,engr233'
```

The last command is billable; the earlier commands do not need live model calls. Endpoint fault-injection uses a guarded provider override (`NODE_ENV=test`, `PORT=0`, no `K_SERVICE`) rather than SDK prototype replacement. SDK instance methods bypassed the first prototype mock; that test was fixed to use explicit injection. It now tests stalled primary, malformed JSON, fast/complex routing and complete provider outage without network access.

Passed targeted suites above (including 152 schedule scenarios), TypeScript checking, server bundle compilation, and `git diff --check`. The timeout revision additionally passed `npm run lint`, `npm run ai:test`, `npm run course:test`, `npm run flashcards:test`, `npm run ai:model-migration:test`, `npm run planner-budget:test`, and `npm run cost-controls:test`. This is not a full native-device, production-load, or complete release-gate run. Tests do not establish a future latency SLA.
