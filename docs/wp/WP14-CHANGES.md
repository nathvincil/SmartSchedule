# WP14 — Changes

Implemented in the order specified in `WP14.md`: §1 data model, §2 generation, §3 study/review UI, §4 scope exclusions, then §5 tests and gates.

## 1. Data model

- Added the exact `FlashcardType` union and `Flashcard` interface, including optional source/topic provenance and the lightweight `lastReviewedAt`, `timesCorrect`, and `timesSeen` fields.
- Added one persisted top-level `flashcards: Flashcard[]` array to the existing Zustand store. Course screens query it with `flashcards.filter((card) => card.courseId === course.id)`; there is no separate per-course flashcard slice.
- Added bounded normalization plus the store's `addFlashcards` and `reviewFlashcard` actions. A review increments `timesSeen`, conditionally increments `timesCorrect`, and records the supplied review time.
- Deleting a course deletes its cards. Deleting a source deletes cards generated from that source. Persisted cards are normalized during store hydration.

## 2. Generation

- Read and reused the complete existing `extractSyllabus()` / `POST /api/syllabus` pipeline pattern before adding generation.
- Added `generateFlashcards(input, today)` in `src/lib/ai.ts`. It uses the same `apiHeadersAsync({ "Content-Type": "application/json" })`, authenticated `fetch`, and shared API error handling pattern as the other AI calls.
- Added `POST /api/course/flashcards`, using the existing Gemini/Vertex `generateRobust` client, extraction model/fallback model configuration, operation timeout, JSON response mode, and a strict response schema.
- Grounding prefers already-stored `CourseSource.rawText`, with source-backed `CourseItem.topics` retained as hints. When raw text is unavailable it falls back to topics. When neither exists, prompt construction throws `Add a syllabus, reading, or source with topics before generating flashcards.` before a model call, and the route returns `flashcard_source_required` instead of hallucinating.
- The prompt requires a mixed `flashcard` + `multipleChoice` + `shortAnswer` deck, source-only facts, distinct questions, exact multiple-choice answers, and bounded output. Server normalization rejects incomplete cards and ensures a multiple-choice answer is included in its choices.
- Default per-call generation count: **15**.
- Hard per-call server cap: **20** cards. Client-controlled counts are clamped to 3–20, source text is capped at 60,000 characters, and the JSON route body is capped at 80,000 bytes.
- Validation or model failures refund the reserved server quota unit. A successful generation retains exactly one unit.

### Exact quota mechanism reused

No new counter, quota document, collection, or tier table was added.

- Client tier gate: `TIERS[tier].limits.aiAsksPerMonth`.
- Client usage counter: the existing `useStore().freshUsage().aiAsks` value.
- Successful-call charge: the existing `bumpAiAsks()` action, called once only after a successful flashcard response.
- Server guard: the existing exported `serverQuotaGuard`, applied through the existing `app.use(AI_ROUTE_PATHS, aiRateLimit, jsonPayloadGuard, serverQuotaGuard)` chain. `/api/course/flashcards` was added to `AI_ROUTE_PATHS`.
- Server counter: the existing `planner` bucket used by `/api/assistant`, stored by the existing `consumeFirestoreQuota` transaction in the existing `ai_usage` document (with the existing in-memory fallback in server-policy tests). The flashcard route adds no bucket or field.
- `/api/syllabus` and `/api/course/flashcards` therefore use the same central rate/payload/quota middleware application. The current server already classifies syllabus extraction in its `uploads` bucket; flashcard generation maps to the existing `planner` bucket so it consumes the same AI-ask capacity as the assistant, while the client also consumes the product's existing `aiAsksPerMonth` allowance.
- The real quota self-test invokes `serverQuotaGuard` for the same trusted subject: `/api/assistant` changes the existing Free planner remaining value to 29, then `/api/course/flashcards` changes that same value to 28. It separately invokes `bumpAiAsks()` and asserts the existing client `usage.aiAsks` value becomes 1.

## 3. Study/review UI

- Added a `Flashcards` action beside the existing course-detail actions. With no cards it opens a generation prompt; with cards it opens a review session. The action reports the current card count, and completed sessions expose `Generate more`.
- Added a full-screen `motion/react` study flow with progress, spring card transitions, a 3D answer flip, actual left/right drag gestures after reveal, button grading, completion feedback, and a restart action.
- Flashcard and short-answer cards reveal the answer and accept self-reported `Missed it` / `Got it` grading. A left swipe records incorrect and a right swipe records correct.
- Multiple-choice answers are shuffled client-side for each presented card, selected by tap, and auto-graded by exact comparison with `answer`. Correct and incorrect choices receive immediate visual feedback.
- Review sessions snapshot a weak-first queue: never-seen cards first, then ascending `timesCorrect / timesSeen`, then lower exposure and older review time for deterministic ties. Review updates do not reshuffle the active session mid-card.
- Generation chooses the longest available saved raw-text source for the course, includes the course's unique non-dismissed item topics, associates generated cards with the chosen source when applicable, persists the cards, and records one existing AI ask only after success.

## 4. Explicitly out of scope

- No SM-2, spaced-repetition interval, due-date scheduler, or other SRS implementation was added. V1 remains a simple weak-topics-first sort; a real SRS remains a clean follow-up.
- No multiplayer, quiz battle, XP race, or WP13 crossover was added.
- No Quizlet or Anki import, parser, file picker, or conversion path was added.

## 5. Tests

### New self-test

- `scripts/flashcards-self-test.ts`
  - proves raw source text is selected when present;
  - proves `CourseItem.topics` are the fallback;
  - proves empty grounding throws the clear add-source error before generation;
  - proves the 15-card default and 20-card hard cap;
  - proves the prompt requires source-only mixed output;
  - proves never-seen/weak cards sort before known cards;
  - proves correct and incorrect reviews update `timesCorrect`, `timesSeen`, and `lastReviewedAt` correctly;
  - proves multiple-choice auto-grading and client choice shuffling;
  - exercises the existing `usage.aiAsks` / `bumpAiAsks()` client counter; and
  - invokes the actual existing `serverQuotaGuard` to prove the new route decrements the same server planner counter as `/api/assistant`.

`npm run flashcards:test` was added to `package.json` and to the main `npm test` chain, so it runs inside `npm run verify`.

## New files

- `docs/wp/WP14-CHANGES.md`
- `scripts/flashcards-self-test.ts`
- `src/components/FlashcardReview.tsx`
- `src/lib/flashcards.ts`

## Final gates

The exact required sequence `npm run i18n:test && npx tsc --noEmit && npm run verify` is green.

- `npm run i18n:test`: **PASS** — final pass line: `i18n self-test passed (1102 literal keys)`
- `npx tsc --noEmit`: **PASS** — final result: `exit 0` (TypeScript emitted no diagnostics or separate pass line)
- `npm run verify`: **PASS** — final pass line: `whole-app release gate passed (seed=whole-app-release-v1, date=2026-07-13)`; final output line: `TOTAL: 18,432 scenarios, 406,606 assertions, 0 network calls`
