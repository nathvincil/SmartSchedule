# Fasti cost opportunity review — September 14, 2026

## Recommendation

Preserve accurate timetable/work-schedule/syllabus imports, calendar correctness, reminders, sharing delivery, and useful study planning. Prioritize deploying the intended model routing, eliminating duplicate work, and simplifying automatic AI extras. Do not remove whole product areas merely because their screen traffic is low.

A reduction exceeding 10% of the recent shared Cloud project bill is plausible. It is a target supported by conditional arithmetic, not measured savings. Production has no matching `ai_usage` logs in the September 7–14 search, so the exact billed cost of each feature cannot yet be allocated. The local telemetry implementation needs to reach production before a defensible feature-by-feature dollar claim is possible.

This review made no application, database, scheduler, or deployment changes. All live operations were reads; the queries themselves can incur small diagnostic charges.

## Baseline and attribution

Live Cloud Billing export, net of credits, in CAD:

| Window | Shared project cost | Interpretation |
|---|---:|---|
| August 15–September 13, 30 complete UTC days | $172.12 | Historical total, including higher earlier costs |
| September 7–13, 7 complete UTC days | $23.64 | Recent comparison window |
| Recent week scaled to 30 days | $101.30 | Illustrative pace, not a forecast |
| 10% of recent monthly pace | $10.13 | Target reduction |

In the recent week, Vertex AI accounted for $19.70, of which full Gemini 3.5 Flash accounted for $17.58 ($16.75 output/reasoning and $0.83 input/caching). Standard/named-database Firestore SKUs under App Engine were $1.53; Enterprise Firestore was $1.89; Artifact Registry was $0.41; Cloud Storage was $0.11. Net Cloud Run charges were essentially zero in this week. Earlier minimum-instance charges stopped September 2 and must not be counted as a new saving.

These are **project costs, not isolated Fasti production costs**. This project also contains VibeCheck services and other databases. Fasti uses the Standard `smartschedule` database; the Enterprise Firestore charges cannot all be assigned to it. Local provider tests also use the shared project. Billing labels identify provider regions but do not identify Fasti features. The monitoring metric inspected also lacked database-level attribution.

## Production differs from the local candidate

Cloud Run `smartschedule-api-00266-7ws` receives 100% of traffic. Its explicit environment values still select `gemini-3.5-flash` for planning, strong planning, extraction, and grid extraction. `EXTRACT_PASS1_HEDGE_MS` is 12000. Therefore, changing source defaults alone does not switch these production routes or disable the second extraction attempt after 12 seconds.

The current local candidate has 3.6 defaults and defaults extraction hedging to zero. Keep the independent image/grid checks and escalation on disagreements: these support the import moat. Eliminate speculative duplicate attempts where the latency tradeoff is acceptable, retain bounded failure fallback, and verify production environment values after release.

## Actual feature usage

Read all 56,951 analytics documents in the August 15–September 14 partial-day window with pagination. Excluded 4,065 known internal/test events, propagating the test registry and owner identity across linked identities. Reconciled observed identity links across install, authenticated subject, RevenueCat identifier, and email. The resulting 344 observed identities are not a count of paying customers, and unrecognized testers can remain.

| Feature interaction | Observed identities |
|---|---:|
| Calendar | 168 |
| Import | 165 |
| Assistant | 126 |
| Courses/workspace, merged | 99 |
| People/sharing | 87 |
| Money | 51 |
| Theme shop | 8 |

These counts include screen views and clicks; they do not prove substantive feature use or retention. Stronger actions include accepted imports from 68 identities, course saves from 14, published study plans from 9, and one tracked flashcard generation from one non-excluded identity.

Production HTTP requests for August 15–September 14, including internal use and failures:

| Route | Requests | Successful status responses |
|---|---:|---:|
| Automatic recommendations | 809 | 806 |
| Automatic event links | 181 | 174 |
| Course classification | 964 | 500; 464 were 429 |
| Assistant | 173 | 168 |
| Syllabus | 35 | 28 |
| Flashcards | 3 | 3 |
| Weekly diagnosis | 8 | 8 |
| Study game plan | 5 | 5 |
| Check-in AI | 4 | 4 |

HTTP counts are not provider-call counts, billed tokens, or unique users. They should not be multiplied by an invented average price. Recommendation traffic is much lower recently: only 22 requests appeared in the latest 20,000-request sample, covering September 8–14. Historical recommendations savings should not be projected unchanged into the future.

## Ranked changes

### 1. Activate the tested routing and measure successful-task cost

Explicitly migrate eligible production planning/extraction settings to 3.6, retain Lite for fast passes, and release per-call usage telemetry. Track retries, repair generations, accepted imports, and cost per completed task. Include test traffic as a separate category.

At current published regional prices, using the same token mix, 3.6 input is half the price of 3.5 and output is 58.3% cheaper through December 31. If **30% of the recent full-3.5 spend**, with the same input/output mix, is eligible for migration, the modeled saving is **$3.06/week, $13.09 per 30 days, or 12.9% of the recent shared-project total**. At 40% eligibility, it is $17.46 per 30 days or 17.2%. This is one combined migration scenario, not a saving to add again to previous model-migration estimates.

Eligibility and equal token/repair behavior are assumptions. They must be checked using production attribution. Starting January 1, 2027, the published regional input rates are equal and 3.6 output is only 16.7% cheaper. At the same 30% eligibility, this scenario saves about 3.5% of the recent total after the promotion. Permanent waste reductions are needed to maintain a 10% target then.

Source: [Google model pricing](https://cloud.google.com/gemini-enterprise-agent-platform/generative-ai/pricing).

### 2. Remove automatic AI extras, retain useful local behavior

`HomeScreen` already calculates a local weekly diagnosis. Its rolling suggestions still request recommendations automatically after loading the schedule. Make these suggestions local by default; offer deeper AI coaching only when explicitly requested.

`LinkDetector` already runs local dependency heuristics, then invokes full-model AI for small event additions. Remove the automatic AI pass or put it behind an explicit deeper-analysis action. Retain manual links and local suggestions. This changes the depth of unsolicited suggestions and requires product review; it does not weaken parsing dates, times, categories, or recurrence.

These are the first feature behaviors I would retire. Exact current dollar savings are unmeasured, and the recent decline in recommendations traffic limits the remaining opportunity.

### 3. Consolidate sharing refresh and stop repeated unauthorized requests

In the latest 20,000-request production sample, `share/mine`, `social/connections`, and `social/blocked` generated 6,340 GET requests (31.7% of the sample), including 1,266 errors. Requests for chat threads added another 697, including 370 errors.

Retain immediate notification/listener delivery and refresh on changes. Fetch blocked-user details when opening that setting; coalesce shared state refresh; pause retries after an authentication failure until authentication changes. Local code contains some related improvements already, so inspect the deployed revision before counting them as new work. The shared account cache currently defaults to only one second.

This should reduce requests, battery work, and some database reads. Request reduction is not the same percentage as bill reduction; recent compute spend is already almost zero. Do not remove sharing itself: 87 observed identities interacted with it, and timely updates matter.

### 4. Retire persistent synthetic leaderboard activity

Production has 7,241 XP profiles, including **7,200 explicitly synthetic profiles**, and 327,901 XP grants, including **236,009 explicitly synthetic grants**. The daily job touches 7,200 profiles and writes roughly 11,800 grants across today and yesterday: approximately 19,000 writes per day. Successful logs confirm this behavior September 1–14.

There were only 17 leaderboard HTTP requests in the 30-day window (13 responses with 200, three with 304, one with 401). Stop generating persistent fake activity. Keep real XP/Pomodoro progress; if sample opponents remain, generate a small clearly labeled sample on demand without database history.

Write cost is small at this scale, so this is primarily a simplification and future-growth saving, not a stand-alone 10% bill reduction. The generator currently covers 18 subjects × 4 levels × 100 profiles regardless of actual demand.

### 5. Serve analytics aggregates instead of rereading the event history

There were 598 admin analytics requests in 30 days: 480 responses with 200, 112 with 304, and six unauthorized. The current server fetches up to 20,000 analytics documents with a one-minute in-process cache. A 304 does not prove the Firestore query was skipped: response construction can happen before conditional HTTP handling.

Maintain daily aggregates or a persisted dashboard snapshot, and query raw events only for deliberate drill-down. Keep all raw history and import/payment failure tracking. Do not claim 598 × 20,000 as measured reads: cache hits and smaller result sets change that number. Firestore charges for returned documents, so this is worth measuring against the database bill.

Source: [Firestore billing](https://firebase.google.com/docs/firestore/pricing).

## Features to keep

Keep imports and correctness checks, calendar/reminders/widgets, basic money calculations, real progress/XP, sharing, and study planning. Low backend usage makes game plans and flashcards weak targets for deletion even if adoption needs improvement. Theme-shop usage is low, but deleting local theme assets does not offer a meaningful AI saving and could remove purchase value.

Flashcard repair still replaces the entire deck. Eventually repair only rejected or missing cards while validating the final complete deck. However, three production calls make this a low priority for the 10% target. Also, the saved last 3.5 replay took **126.374 seconds** with fallback; the earlier claim of reliably better 3.5 latency was too strong. Fix and compare repair behavior before treating either model as a proven flashcard winner.

## Acceptance gate

Measure a comparable production period before/after, separating Fasti from other apps and internal testing. Target at least 10% lower cost at comparable successful-task volume, using billed tokens/retries plus database usage, with billing credits and export delay accounted for. Validate the existing document fixtures field by field, not only by event/card count: dates, times, course/category, recurrence, missing events, grading details, and supported flashcard answers. Sharing badges and incoming edits must remain timely.

The first release candidate should combine production routing, duplicate-request control, local-by-default optional suggestions, and reduced sharing refresh. Aggregate analytics and retiring synthetic writes provide durable follow-up savings. No precise additive saving is claimed for those unmetered components.
