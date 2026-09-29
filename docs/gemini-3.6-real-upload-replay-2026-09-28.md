# Gemini 3.6 real-upload replay — 2026-09-28

## Scope

Ran the real Fasti upload handlers locally with Vertex model calls and actual source files. The requests used isolated test identity/tier data, `PORT=0`, and did not write events, courses, or flashcards to a user account. The test uploaded file buffers directly to the same route handlers; this validates server import/planner behavior, not the native iOS/Android picker or on-device rendering.

Samples covered the attached September 2026 BX286 calendar, the repository's July 2026 BX286 month calendar, two real university timetable screenshots, course outlines from `UNI_SEMESTER2`, `UNI_SEMESTER3`, and `UNI_SEMESTER4`, plus an ENGR 233 vector-calculus lecture PDF. The attached photo itself and private course documents were not copied into the repository. The opt-in replay harness accepts the attached schedule through `FASTI_TEST_SCHEDULE_IMAGE` and skips unavailable old temporary uploads.

Candidate model settings were explicitly supplied for every tested role. The focused 3.6 pass used 3.6 Flash for planning, strong extraction, grid extraction, and flashcards, with 3.1 Flash-Lite as the fallback. A separate realistic image-import pass used 3.5 Flash-Lite for the fast/hedge roles and 3.6 Flash for the strong/grid roles. Matched Planner Vision calls used the same image and question with 3.6 versus 3.5 Flash.

## Results

| Real sample / path | Result | Runtime and known token-cost estimate |
|---|---|---:|
| Attached September work-calendar image → `/api/extract` | 19 dated BX286 shifts; dates and start/end times matched the visible month-calendar entries on review | 19.8 s; $0.0211 |
| July 2026 BX286 month-calendar image → `/api/extract` | 20 dated shifts; visible date/time list matched on review | 21.5 s; $0.0228 |
| Class-week grid screenshot → `/api/extract` | 14 visible blocks returned. One first attempt timed out; retry completed. | 55.6 s total; $0.0260 known, plus timeout usage unknown |
| Dense class/lab grid → `/api/extract`, every image role forced to 3.6 | Failed after repeated timeouts in this artificial all-3.6 setup | 56.1 s; usage unknown for timed-out calls |
| Same dense class/lab grid, realistic fast/strong model split | 15 blocks returned successfully by 3.5 Flash-Lite fast path | 5.5 s; $0.0061 |
| COEN 244 Winter 2026 outline → `/api/syllabus` | 8 items returned. Week-relative assignments and undated exams remain incomplete; two exam titles were truncated. Not safe for unattended calendar creation. | 38.0 s; $0.0379 |
| ENGR 213 Summer 2026 outline → `/api/syllabus` | 9 items, including the June 2 midterm and weekly meeting/office-hour times. The unspecified final/project timing stayed undated. | 20.3 s; $0.0194 |
| ENGR 233 Fall 2026 outline → `/api/syllabus` | Lecture and office-hour times returned correctly. A generic, date-less final-exam item was also emitted from the grading table and needs review. | 13.2 s; $0.0166 |
| ENGR 233 vector-functions lecture PDF → `/api/course/flashcards` | 15 cards returned after the built-in quality audit rejected 3 initial cards and requested a repair. The full call took 86.7 s. This is one deck, not a broad accuracy proof. | $0.0787 across initial + repair; timeout not observed |

The September-image Planner Vision answer was correct with both models. On the same input/question, 3.6 returned the correct count and exact Sep. 23/Sep. 25 hours in 5.16 s at an estimated $0.00722; 3.5 returned the same facts in 3.76 s at $0.01211. That is about 40% lower model-call cost for 3.6 in this single comparison, but 3.6 was slower. Including the shared image-grounding extraction step, the measured path was 9.42 s / $0.01139 with 3.6 versus 9.18 s / $0.01748 with 3.5 (about 35% lower estimated cost).

A separate 3.6 Planner Vision request returned a correctly formed preview to add `BX286`, 2026-09-23, 14:00–21:15. The handler returned a proposal only; nothing was applied to a calendar.

## Interpretation

The real calendar-month imports and the tested read-only/edit-preview Planner tasks worked well with 3.6. The matched Planner sample favored 3.6 on cost but not latency; one sample per model is too small to establish a reliability or speed advantage.

Do not force every image-import stage to 3.6. Dense timetable extraction was unreliable when both fast and hedge slots were artificially set to the same 3.6 model; the intended mixed path handled the dense grid quickly with 3.5 Flash-Lite. Keep distinct fast and fallback models, and use 3.6 for strong/complex Planner work while collecting more matched samples. Keep syllabus output reviewable: relative-week deadlines and generic exam references need better date anchoring and filtering before they can be treated as confirmed events. Keep flashcards on the existing guarded path until several matched decks pass a subject-matter review.

Known telemetry token-cost estimates across this replay session total approximately **US$0.28**. Five timed-out model calls reported usage unknown, so the actual provider charge may be higher. These estimates are not a reconciled Google Cloud invoice.

## Local checks

Passed: `npm run lint`, `npm run ai:model-migration:test`, `npm run planner-vision:test`, `npm run course:test`, and `git diff --check`.
