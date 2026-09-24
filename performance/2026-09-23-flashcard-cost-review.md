# Fasti flashcard cost review — September 23, 2026

## Finding

Flashcard generation is not a material current bill driver at today's observed volume: the latest complete 30-day product window contains one non-excluded successful generation. But a real isolated ENGR213 run on September 23 materially changed the cost estimate: one 15-card deck incurred **US$0.1275 in known token-estimated usage**, plus a timed-out model attempt with unknown usage. The earlier token-size-only estimate below understated reasoning tokens and repair attempts. Production volume is still too small to matter to today's bill; at scale, daily Flash calls could be a meaningful share of a $5 subscription. Reuse cached decks as the primary quality-preserving cost control. A cheaper Lite model has promising economics but is not quality-validated for this workload.

## Addendum — measured ENGR213 generation, September 23 (Toronto time)

An isolated call into the server generator used the Summer 2026 ENGR213 outline plus 23 selected pages from the course-specific ODE lecture/exercise notes (54,035 source characters). It produced 15 cards in 114.8 seconds. It made three provider attempts:

| Stage | Model | Usage | Token-estimated cost |
|---|---|---|---:|
| Initial deck | Gemini 3.5 Flash | 13,138 input; 2,446 output; 7,479 reasoning tokens | US$0.119935 |
| Repair primary | Gemini 3.5 Flash | Timed out after 60 seconds; usage unknown | Unknown; may be billable |
| Repair fallback | Gemini 3.1 Flash-Lite | 13,212 input; 2,379 output; no reasoning-token count reported | US$0.007559 |

The known total is **US$0.127494**; actual billed cost is unknown because the timed-out call may have used billable tokens. The initial audit retained 10 cards and rejected five as low quality, then retried the entire 15-card deck. I corrected two factual/wording issues in the delivered sample, which shows that the automated audit is not a complete mathematical fact check. Full output and card list: [`docs/ENGR213-flashcards-real-cost-replay-2026-09-23.md`](../docs/ENGR213-flashcards-real-cost-replay-2026-09-23.md).

This was a local isolated replay, not production use, and its final bill has not been reconciled in Cloud Billing. It used the course outline and instructor exercise/lecture notes; the folder also contains the 3,543-page required textbook, which was not sent in full.

## Fresh source ledger

| Source | Window / read | Result | Limitation |
|---|---|---|---|
| Fasti first-party Firestore analytics | August 24 00:00–September 23 00:00 Toronto (04:00 UTC); 56,043 events read; test/sandbox/simulated activity and registered test identities excluded | One `workspace_flashcards_generated` event from one observed web identity; count 15. No successful-session event. No non-excluded failure event. | Event coverage is not a census of users. A client success event establishes delivered cards, not that they were studied or retained. |
| Cloud Run HTTP logs | Same 30-day window, `/api/course/flashcards` | One `POST 200` and one `OPTIONS 204`. | HTTP rows are not provider calls. |
| Cloud Run AI usage logs | Same 30-day window | 130 provider-call records across assistant, extraction, diagnosis, course classification and planner; zero records with a flashcard operation. The records span September 15–22, while the observed flashcard POST was September 10. | The cost telemetry started after the observed flashcard request, so production per-deck tokens remain unknown. |
| Current production configuration | Ready revision `smartschedule-api-00276-ned`, 100% traffic; Vertex location `us`; no explicit `FLASHCARD_MODEL` override | Current source fallback is `gemini-3.5-flash`; production uses Vertex AI. | The deployed image was not compared byte-for-byte with this working tree. |
| Historical production review, September 14 | August 15–September 14 | One tracked generation from one non-excluded identity and three route requests, including failures/internal activity. | Overlaps this window and should not be added to it as separate usage. |
| Isolated model replay, September 11 | One vector-calculus fixture | Delivered 15 cards, 801 words / about 3,700 output characters, in 126.374 seconds. The resulting card IDs show an initial draft and a second replacement generation. | This was a local test, not a production user or production bill. Provider token usage was not retained in the saved fixture. |

Identity and event rules follow `performance/GROWTH_REVIEW_RUNBOOK.md`. Events were aggregated in memory and no raw identities or course contents were added to this report.

## What the current flow costs

The client currently requests 15 cards for each generation. The server allows up to 20 and accepts a minimum of three. A normal successful request makes one model call. The quality gate can reject the draft and request a second *complete* deck; the isolated replay exercised this path. A slow or failed model attempt can also use the fallback model. The client retries retryable failures up to three times; same-generation server caching helps coalesce successful replays for 30 minutes, but failed responses are not cached as successful results.

The current maximum source text is 60,000 characters. The ENGR213 replay used 54,035 characters and resulted in 13,138 input tokens on the initial model call. Its reasoning tokens alone cost about US$0.074 at the current US-region rate. Therefore, output length and input size alone are not enough to forecast Gemini 3.5 Flash cost. A whole-deck quality repair can make a second provider attempt and, as this replay shows, a timed-out attempt can leave cost unknown before a cheaper fallback succeeds.

At current low production volume, the best cost description is still “one 15-card success, production tokens uninstrumented.” Do not divide the shared Vertex invoice by this feature's user count. The isolated replay is a useful per-workload anchor, but one run does not establish a stable average.

## Daily free-preview scenarios

The earlier scenario based only on 4,000–8,000 input and 500–900 visible output tokens omitted reasoning and retries; do not use those totals for planning. The ENGR213 replay gives these scale comparisons instead:

| Scenario | Known token-cost anchor | Monthly implication |
|---|---:|---:|
| One full ENGR213-like deck per course, four courses | ~$0.51 for four initial+fallback totals, before four unknown timed-out repair attempts | About 10% of a **US$5 gross** price if all four are generated in one month; closer to $0.13/month if generated once and reused across a four-month term, before unknown attempts |
| One small free recap per day using Flash-Lite | A full 15-card fallback on the same 54k-character input cost ~$0.00756; a shorter recap could be less, but has not been measured | 22 full-sized Lite calls at that input size would be ~$0.17/month. Treat as a conservative anchor, not a tiny-recap quote. |
| One daily recap using the current full Flash behavior | The initial 15-card pass cost ~$0.12, including 7,479 reasoning tokens | 22 calls with similar input/reasoning would be ~$2.64/month per student before repair attempts—too high for an unbounded free daily feature. A shorter, constrained prompt may cost much less but must be measured. |

These comparisons assume a US$5 gross monthly price and do not include platform/payment fees, refunds, tax, infrastructure or acquisition. If the intended price is C$5, compare after converting net proceeds to USD. They are sensitivity checks, not forecasts: only one production success is observed, while one isolated replay triggered an unusually expensive reasoning pass. The same-input Lite sample below is promising for cost, but manual review found quality defects, so it is not established as equivalent. A one-call-per-class design repeats input and prompt overhead; one end-of-day batch across courses is the safer free design.

## Cost-efficient product structure

Keep the daily preview useful but bounded:

1. After class, use the timetable to ask for a quick topic cue only for a course whose syllabus does not clearly show what is covered that day. Let the student answer with a few topics or a short line, and allow skip.
2. At the end of the day, make **one compact request across today’s courses**, with two short questions per course by default and a firm per-day cap. Ask for three when the student has entered enough material. Deduplicate by account, local study date, course set and material revision so reopening the app or retrying a network call does not buy another generation.
3. When source coverage is clear, prefer selecting and scheduling questions from an existing cached course deck. This can make the daily preview and better Plus/Pro placement almost free at inference time. Syllabus schedules often name a topic without teaching its content, so never imply it proves what the lecturer actually covered.
4. For Plus/Pro, generate the fuller deck once per meaningful syllabus/notes revision, then schedule the relevant cards just after a class and spread longer practice over later study blocks. Placement is calendar logic and should not trigger another model call. Generate replacements only for uncovered topics or after the student explicitly asks for more.
5. Use a lower-cost model for the short preview only if grounding and answer quality pass. Reserve the stronger model for full decks, complex worked problems and repairs. Change repair from replacing all 15 cards to generating only missing/rejected cards where quality tests support it.

If the syllabus cannot identify that day's topic, ask the learner what they saw. If they skip or provide no useful topic, show a recall prompt (“What are the three things you remember?”) or wait; do not invent class-specific cards. Student topic cues can guide a small generation, but the resulting questions should stay within those cues and identify themselves as practice, not a verified lecture summary.

## Recommendation

Proceed with a free daily taste only after constraining it to one compact, multi-course request and quality-testing the short-recap prompt. Do not promote Flash-Lite as quality-equivalent based on price alone. Cache a full Plus/Pro deck per course-material revision, then schedule it after class without another provider call. Four courses may cost about $0.51 known-token estimate for an initial set of decks like this one, but if generated once per term that spend is amortized over the term; daily full-Flash generation could consume over half of a $5 gross subscription at this measured workload. Reduce repairs to missing cards and measure a real short recap before setting per-tier economics.

Before launch, add usage records for successful and failed provider attempts with course/day aggregation, model, input/output/reasoning tokens, repair/fallback count, cache outcome and tier—without recording syllabus text or topic answers. Compare measured daily cost per active student and successful question completion after a small rollout. Keep Cloud Billing as the invoice source of truth.

## Pricing source

Google Cloud [Vertex AI generative AI pricing](https://cloud.google.com/vertex-ai/generative-ai/pricing) lists token prices by model and region. Gemini 3.5 Flash and Gemini 3.1 Flash-Lite US non-global rates are used above. Google may change rates; refresh the table before setting quota or subscription economics.
