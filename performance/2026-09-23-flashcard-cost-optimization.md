# Flashcard cost optimization test — September 23, 2026

## Decision

The largest savings with no quality loss come from **not regenerating the same knowledge every day**. Generate and validate a course deck once for each material revision, save it as the durable source of study questions, and schedule those cards at the right times. Repeated previews, post-class nudges, and spaced reviews can reuse the exact same vetted cards, so their model-generation cost is zero. Only generate a small, targeted refill when a topic is genuinely uncovered.

Model substitution alone is not yet safe. On the same ENGR213 material and 15-card prompt, Gemini 3.1 Flash-Lite cut the known estimated cost by about 89.5%, but manual inspection found correctness and usefulness problems in the resulting deck. Gemini 3.5 Flash with low thinking cost more than the standard-thinking baseline in this one run. Do not claim either change preserves quality.

## Same-input test

The three runs used the ENGR213 outline plus selected instructor ODE notes (54,035 source characters), a 15-card target, and the existing Fasti audit-and-repair flow. Costs are token estimates using the repository's current US rate table, not reconciled provider invoices.

| Configuration | Initial + repair attempts | Known estimated spend | Wall time | Audit / manual result |
|---|---|---:|---:|---|
| Gemini 3.5 Flash, current default thinking | Initial: 13,138 input, 2,446 output, 7,479 reasoning tokens; repair primary timed out after 60 seconds; Lite fallback: 13,212 input, 2,379 output | **$0.12749 known**, plus unknown cost from timeout | 114.8 s | Initial audit kept 10/15; two content/wording corrections were also needed in final sample |
| Gemini 3.5 Flash, low thinking | Initial: 13,138 input, 3,552 output, 8,522 reasoning; full repair: 13,198 input, 3,421 output, 7,154 reasoning | **$0.26768** | 108.6 s | Audit kept 12/15, then still paid for full-deck repair; no demonstrated quality gain |
| Gemini 3.1 Flash-Lite as primary | Initial: 13,138 input, 1,803 output; full Lite repair: 13,212 input, 1,908 output | **$0.01337** | 13.7 s | Audit kept 11/15, but manual review found an incomplete general-solution answer for a linear system and a tautological, low-value card |

Compared with the first run's **known** spend, Lite was 89.5% cheaper, but that ratio omits the first run's unknown timed-out attempt. More importantly, audit acceptance did not guarantee the same mathematical quality. The low-thinking Flash run cost about 2.1× the baseline known spend and gave no persuasive quality advantage. This small sample is directional, not a stable price benchmark.

Google documents adjustable thinking levels for Gemini 3.5 Flash and lower cost/latency as a possible benefit of lower thinking. This experiment shows the setting is not a guaranteed savings knob for this prompt: more visible answer tokens and reasoning tokens outweighed any benefit in these particular calls. See [Gemini thinking documentation](https://ai.google.dev/gemini-api/docs/thinking) and [Gemini 3.5 Flash release notes](https://ai.google.dev/gemini-api/docs/whats-new-gemini-3.5).

## Concrete cost plan

1. **Persist a canonical deck per course material revision.** Key it by course, normalized source revision/hash, deck version, and generation policy. A schedule change should not invalidate note-derived cards; a notes/syllabus revision should only invalidate the affected source scope.
2. **Use the existing review queue as the engagement engine.** After a class, choose due/weak cards from the saved deck and match them to the course/topic. On later days, spaced review selects the same validated cards. Daily attendance and app opens should not initiate generation.
3. **Spend on generation only for new knowledge.** Generate a missing-topic refill on demand, in small batches; audit it before saving. If it fails, retain the existing deck and offer a short free-recall prompt instead of silently regenerating all 15 cards.
4. **Repair only rejected cards.** The measured runs show whole-deck repair can double the expensive pass. Keep accepted cards, ask for replacements only for rejected IDs/topics, then run the audit again. Cap repair attempts and let the client retry the same idempotency key.
5. **Reduce context while preserving coverage.** Preselect course-specific lecture/exercise pages tied to the syllabus unit, and strip administrative dates/policies from card-generation context. Do not just truncate the source. Record selected pages/topics so an omitted unit can trigger a targeted refill.
6. **Keep Flash-Lite behind a quality gate.** Test it on a representative suite spanning definitions, derivations, worked problems, and edge cases. Compare card-level factuality, coverage, answer completeness, and audit acceptance against Flash; use it only for categories where it passes. The current one-course test fails that bar for unconditional replacement.
7. **Measure actual usage.** Log model, input/output/reasoning token counts, retry/repair count, cache hit, and anonymized course-material revision. Reconcile a sample against provider billing. Keep source text and student answers out of telemetry.

## Unit economics from this workload

At the current measured anchor, four ENGR213-like first-time course decks cost roughly **$0.51 known** for the four courses before any unknown timeout cost. Generated once across a four-month term, that is roughly **$0.13 per subscriber per month** in known token-estimated generation cost. The estimate excludes actual invoice adjustment, fees, and infrastructure. The current 15-card Flash-Lite deck's two-pass result was $0.01337, but should not be budgeted as a quality-equivalent alternative yet.

The economic test for the feature is therefore not whether the app can afford four decks once. It is whether the product avoids repeating near-full generation for every daily visit and every repair. A durable deck plus scheduling converts a potentially recurring LLM expense into an occasional material-update expense while making the user's accumulated study history more valuable over time.

## Scope and artifacts

These were isolated local model calls against ENGR213 material, not production writes or production user data. Baseline report and observed production usage are in [`2026-09-23-flashcard-cost-review.md`](2026-09-23-flashcard-cost-review.md); the generated deck and the source files used are documented in [`ENGR213-flashcards-real-cost-replay-2026-09-23.md`](../docs/ENGR213-flashcards-real-cost-replay-2026-09-23.md). No app code or production configuration was changed by this test.
