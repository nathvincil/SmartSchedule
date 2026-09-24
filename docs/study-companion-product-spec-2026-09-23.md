# Fasti study companion: product specification

September 23, 2026. Proposed product structure for review and subsequent implementation. This document and the accompanying illustrative concept do not change the app, paid entitlements, production data, or notifications.

## 1. Product promise and success condition

**Know what to study next, find a realistic time, and practise what needs attention before your exam.**

The schedule is the foundation, the course material supplies the content, and completed practice supplies evidence for the next recommendation. The paid service is continuing coordination across those three inputs.

A complete useful cycle is: confirm an assessment → attach relevant material → attempt a short check → review feedback → approve a suitable next session → return after a delay → use the result to update the next recommendation.

The first release succeeds when a student can complete this cycle for one real assessment without having to separately manage a deck, a timer, a planner prompt, and several notification settings. Repeated app opens or generated cards alone do not establish success.

## 2. Information architecture

Keep existing top-level navigation. Use existing Today, Workspace and Calendar surfaces; do not introduce another top-level AI/study destination.

| Surface | Student question | Main content | Primary action |
| --- | --- | --- | --- |
| Today | What should I do next? | One next-study card, after Up Next by default; brief reason, duration, course and assessment | Start / Resume / Plan a time, according to state |
| Workspace → course | What am I preparing for? | Next assessment, study plan, material coverage and observed progress | Continue preparation |
| Assessment detail | What is included and what needs work? | Confirmed date/scope; topics; next sessions; source coverage | Start next session |
| Calendar | When will I study? | Approved study blocks alongside real commitments | Open linked session / Move |
| Study session | Help me work on this now | One question or task at a time; source-backed feedback | Answer / Continue |
| Session result | What did this tell me? | Concrete results, uncertain/unassessed topics, one suggested next session | Plan next review / Done |

Use a course's **Plan**, **Material**, and **Progress** views within its existing detail surface. Dates and exam scopes live on assessment records; avoid maintaining a second separate exam calendar. The same study-session ID connects the Today card, course detail, calendar event and notification.

Existing grade tracking, Pomodoro, manual decks and other workspace features remain accessible. They are supporting tools, not obligatory setup steps. Course-specific study UI appears only for users with relevant courses or explicit study intent.

## 3. First-use flow: prepare for one assessment

Entry points: after an accepted school schedule, from an existing course, or from Today when the user explicitly chooses study preparation. Show one contextual invitation: **“Prepare for your next exam.”** Respect dismissal; do not launch a chain of automatic modals or restart general onboarding.

### Step A — Confirm the assessment

- Reuse the selected course and any extracted assessment. Show exam name, date, covered topics and known weight as editable fields.
- Primary: **Use this assessment**. Secondary: **Add one manually**.
- Unknown dates/scope remain visibly unknown. Offer confirmation; never fabricate them. A manual topic review can proceed without an exam, but has no exam countdown or exam-specific completeness claim.
- Grade targets, complete grading schemes and school connections are optional. They are not prerequisites for studying.

### Step B — Add useful material

- Separate **syllabus** (dates, structure, assessment scope) from **notes/slides/practice material** (content used to teach and assess).
- Reuse already uploaded material. If insufficient, ask for one relevant file or pasted excerpt with a clear suggestion: **“Add your notes for cellular respiration.”**
- Present the extracted topic list for lightweight confirmation. Let the student correct a mapping or mark “not covered yet.”
- Explain missing coverage: **“We have material for 2 of the 4 confirmed topics.”** Show such a ratio only with a confirmed topic set; otherwise say the coverage is unconfirmed.
- Build a small first session in the background after an explicit generation action. Keep a durable progress state and allow leaving/resuming.

### Step C — Try a short check

- Offer a roughly five-minute starter with a small, bounded selection of questions suitable for the discipline. Duration is an estimate, not a compulsory timer.
- “I don't know yet” and “We haven't covered this” are useful answers, not punitive failures.
- The check identifies what to practise; it does not diagnose ability, predict grades or certify exam readiness.
- Scheduling preference setup can follow the first result. Do not block this first useful experience on permission dialogs or a long questionnaire.

### Step D — Choose a realistic routine

- Present the next suggested slot and an editable duration. For a new user, propose **three 20-minute sessions per week across all courses**, clearly as a starting preference. Do not silently allocate that amount per course.
- Ask only for missing constraints: suitable study periods and weekly time budget. Offer a “five minutes now” route independently of calendar scheduling.
- Primary: **Add this session**. Secondary: **Choose another time**. Calendar writes require the existing explicit approval/permission path.
- Offer opt-in study reminders after the user approves a session. Notification denial does not prevent the study feature.

No free syllabus/AI entitlement bypass is implied. Use existing paid access or an available trial. A future bounded free preview is a separate commercial decision. Product prices and limits stay unchanged during an initial workflow test.

## 4. Today card and session states

The card contains one course/assessment label, one task, estimated minutes, one plain-language reason, one primary action, and at most two secondary actions. Further context lives under “Why this?” or the assessment page.

Illustrative ready card:

> BIO 101 · Midterm October 5
> **Practise cellular respiration**
> About 20 minutes · You needed help with the electron transport chain last time.
> **Start session** · Choose another time

| State | Visible message / behavior | Primary action |
| --- | --- | --- |
| No assessment | Prepare for your next exam | Choose assessment |
| Date/scope uncertain | Confirm what this exam covers | Review details |
| Missing material | Add notes for the selected topic | Add material |
| Generating | Preparing your questions; safe to leave | Return to Today |
| Failed generation | Your material is saved; questions could not be prepared | Retry |
| Ready, unscheduled | One useful session with duration and reason | Start now |
| Scheduled later | Show the chosen time; early practice remains available | View session |
| Due now | Show the specific task | Start session |
| Interrupted | Resume at the unanswered question | Resume |
| Missed | Offer a fresh suitable time or shorter session | Choose another time |
| Completed | Show result and one next recommendation | Review next step |
| Nothing due | You're done for today; next planned session shown | View plan, low emphasis |
| Exam passed/canceled | Stop exam-specific prompts and review preparation | Finish assessment |

Never infer completion from elapsed time, an open screen, or a delivered notification. Save partial progress; a short interrupted session can contain useful attempts without being a completed planned session. Do not lose that distinction in reporting.

## 5. Session design

Session opening shows **topic, why it was selected, expected duration, and source material**. One tap begins the first task. Do not ask students to configure a deck or prompt the AI every visit.

Default sequence:

1. **Try first.** Recall, explain or solve before revealing the answer. Use an unseen representative question where supported. For wholly unfamiliar content, offer a brief source-backed explanation instead of repeatedly testing it.
2. **Understand the gap.** Give a short explanation and a link to the relevant source passage. Preserve first-attempt outcome separately from later self-correction.
3. **Practise the skill.** Use an appropriate follow-up question or problem. Immediate corrected answers show practice, not durable retention.
4. **Finish clearly.** Summarize what was attempted and what remains uncertain. Offer one next review; do not automatically generate an endless session.

Modes: quick check (about five minutes), guided practice (about twenty minutes), and optional timed exam practice. Timing is optional except in an explicitly chosen mock exam. Respect accommodations and user-selected pacing.

Flashcards suit factual recall. Quantitative subjects also need worked problems; computing needs tracing/debugging; humanities need explanation, evidence and argument. Reuse the discipline-aware generation policy already in the code. A timer can support the session without becoming an extra mandatory screen.

“Show explanation,” “View source,” “Question seems wrong,” and “Not covered in class” are reachable from the current question. A reported/unreliable item is removed from prioritization and learner scoring while it awaits correction. Do not penalize students for generated-content errors.

## 6. Adaptation rules

Separate **what is due to practise** from **when a user is available**. Flashcard due times feed a bounded queue; they do not directly create notifications or calendar events.

### Evidence and topic status

- **Not assessed:** no suitable attempt. Unknown is not weak.
- **Needs practice:** evidence from independent incorrect attempts or requests for help; distinguish self-report from scored evidence.
- **Improving:** successful recent practice, with its sample size and date.
- **Recalled after a delay:** independent success on a later day. This remains task-specific evidence, not an exam-grade forecast.
- Keep topics absent from supplied material visibly unassessed. A small set of easy questions cannot establish whole-course mastery.

Store first-attempt correctness, hint/reveal use, assessment method (automatic/self-rated), question/source version, topic, attempt time, and session identity. Free-response assessment needs a source-supported rubric and an uncertainty route; the first release can use self-assessment with that limitation clearly labeled. Confidence can be optional later; do not add a compulsory slider after every question.

### Choosing the next task

Apply these rules in order rather than exposing a mysterious readiness percentage:

1. Remove passed/canceled assessments, unconfirmed exam scope, invalid questions and unsupported content from exam-specific recommendations.
2. Respect prerequisite material and the user's “not covered yet” choices.
3. Prefer overdue review or a demonstrated gap relevant to the next assessment. Keep a small opportunity for unassessed material so weak-item repetition does not hide missing coverage.
4. Consider exam proximity and known assessment weight, while honoring explicit student priorities. Unknown weight contributes no invented value.
5. Fit the selected work inside the available session duration and weekly budget. Across multiple courses, avoid indefinitely starving a later exam.
6. Explain the top reason: **“Review after Tuesday's practice”**, **“You asked for help here”**, or **“This topic has not been checked yet.”**

The current card scheduler may seed review candidates, but its internal mastery heuristic must not become a public readiness score. Repeated immediate answers must not stand in for delayed recall. Preserve source/question revisions so learning history is not falsely transferred to a materially changed question.

### Planning time

- Use explicit suitable study hours, weekly and daily budgets, fixed events, user-designated busy all-day events, travel buffers and pinned commitments.
- A free interval is a suggestion, not permission to schedule. Never overwrite a class, shift or personal event.
- Plan the next seven days in detail, keeping later work as an estimate. Respect confirmed assessment times, including same-day cutoffs; a date alone does not authorize an arbitrary pre-exam slot.
- After completion, propose the next due review in a suitable interval. Existing approved sessions remain stable unless a real conflict or meaningful change requires attention.
- If calendar changes create a conflict, show old time → proposed time and ask to move the affected study block. Avoid silent full-week reshuffling.
- If there is too much work for the available time, say so and offer explicit prioritization, smaller sessions or an increased budget. Do not fill nights or promise complete preparation.
- Retrying an update must not duplicate calendar events. Moving/canceling a session also updates its reminder and link.

## 7. Notifications and return behavior

Default pilot policy: one reminder for an explicitly scheduled session, at most one proactive study notification per local day across courses, and quiet hours. These are proposed product defaults, not existing behavior. Users can choose their own reminder schedule; direct user-requested reminders remain explicit.

Every study notification must have a still-valid assessment/session destination. Deep-link into the exact saved session, not the generic Workspace home. Revalidate state before presenting it, including completed, rescheduled, removed-source, account and permission changes.

Examples:

- Scheduled: **“Your BIO 101 review is ready. About 20 minutes on cellular respiration.”**
- Revised plan, shown in app: **“Your shift overlaps Friday's review. Saturday at 10:00 fits your study hours.”**
- After several ignored reminders: offer less frequent reminders in app; do not increase urgency or notification volume.

Silence completed/paused/past assessments. Deduplicate across devices and existing calendar reminders. Notification delivery is not evidence that anyone read or studied. The actual OS permission prompt follows the user's reminder choice and a brief explanation.

## 8. Source quality, boundaries and graceful fallbacks

- Syllabus-only: extract structure and ask for relevant content. If offering general-topic practice, explicitly label it as general and exclude it from course-coverage claims.
- Each generated question/answer retains a source anchor (page/slide/section where available) and material revision. Current generation-context labels are useful provenance but do not prove a passage-level citation.
- Unreadable scans or uncertain equations: ask for a better excerpt or use supported content. Do not quietly replace missing content with confident inventions.
- Missing date or weight: retain “unknown”; studying can continue with appropriately limited planning.
- Material replacement/deletion: invalidate dependent questions or offer review; maintain deletion semantics across cached/offline study data.
- No suitable slot: offer unscheduled short practice and explain what constraint blocked planning.
- Offline: resume previously prepared sessions where supported; queue outcomes idempotently. Do not pretend new material was processed.
- Lapsed entitlement: explain unavailable new paid work and preserve user data according to current policy. Do not unexpectedly lock previously accessible material or change historical entitlements as part of this feature.
- Past exam: offer optional reflection and transition to the next assessment. Retain reusable learning history without continuing obsolete exam prompts. Holidays/term breaks are natural pauses, not engagement failures.

## 9. Plus and Pro proposal

Keep existing prices and quotas during initial validation. Current code gates syllabus AI and study tools at Plus, with Game Plan and timed exam mode at Pro. Verify production catalog and release exposure before asserting these are available to a particular user.

| Plus: a complete daily routine | Pro: deeper coordination and assessment |
| --- | --- |
| Syllabus structure, material-based practice, spaced review queue, one-session time suggestions, session history | Advanced multi-course plan optimization, explicit replanning, timed mock exams, richer assessment feedback |

Both tiers must honor the same global time budget and avoid conflicts. Basic safety/correctness and content reliability are never Pro-only. Rich planning must respect the existing Game Plan boundary; confirm any new tier interpretation before implementation. Renewal justification is continuing useful preparation, not card-count inflation.

## 10. Existing foundations and concrete gaps

| Existing code | Reuse | Required work / caveat |
| --- | --- | --- |
| `src/screens/CourseHubScreen.tsx` | Course, material, syllabus jobs, practice entry, completion events | Unify assessment setup and first session; reduce repeated tool choices |
| `src/lib/academicPlan.ts` | Assessment prioritization, cross-course recommendation queue, event generation | Current slot planner uses fixed 08:00–22:00 bounds, a 25-minute minimum, evening preference and per-course budgeting. Replace these assumptions for short reviews and explicit shared budgets; ensure exam-time cutoffs and all-day busy handling |
| `src/lib/flashcards.ts` | Quality filtering, discipline policy, queue and review state | Separate attempts/evidence from internal mastery heuristic; bound queues; integrate relevant due practice with plans |
| `src/lib/flashcardGeneration.ts` | Background generation and source aggregation | Stable passage anchors and material-version tracking; focused generation and cache reuse |
| `src/components/FlashcardReview.tsx` | Question display, feedback, interruption handling and reports | Exact session resume, distinguish hint/self-rated/independent outcomes, useful finish state |
| `src/components/ExamModeSetup.tsx` | Explicit timed practice | Keep as optional Pro depth; never mandatory first use |
| `src/screens/HomeScreen.tsx` | Existing Today ordering and study card | One next-session surface; avoid duplicate Launch Week/study prompts for the same action |
| `src/lib/types.ts` | Courses, topics, assessments and flashcard due history | Stable linkage between assessment, source revision, topic evidence, session and calendar event; clearer notes/slides material typing if needed |
| Existing calendar and notification paths | Approved scheduling, sync and delivery | Session-linked deduplication, reschedule/cancel lifecycle, permissions and stale deep-link handling |

Minimum conceptual records: **Assessment**, **Material revision**, **Topic**, **Question revision**, **Attempt**, **Study session**, and **Study preferences**. Extend existing records when suitable. A session has one stable ID, assessment/topic scope, bounded question/task list, estimated minutes, optional approved time/calendar event, material revision references and state. An attempt has its own idempotency key. The planner consumes summarized evidence; raw notes and answers stay out of generic analytics.

Use deterministic eligibility, scheduling and reminder rules. Use AI for grounded content creation and supported explanations. Reuse prepared questions; generate only when material, scope or an explicit user request justifies it. Track cost per completed useful session, including failed attempts/retries, instead of generating a new deck on every open.

## 11. Release sequence and acceptance criteria

### Slice 1 — One assessment, complete practice cycle

Confirm assessment → attach one material → short practice → source-backed feedback → visible results → prepare the next review. Include resumable processing, source corrections, exact session resumption and useful empty/error states. Reuse existing entitlement gates.

Acceptance: a student can complete and resume the flow without manually finding separate tools. No unsupported scope/readiness claims. Incorrect/generated-content reports cannot reduce a learner's standing. Repeated taps do not generate duplicate jobs or attempts.

### Slice 2 — Today and calendar connection

One next-session card, editable suitable times and shared budget, explicit calendar approval, reminder opt-in, and exact deep links. Existing approved sessions remain stable. Return after a delay produces a new observation and an updated recommendation.

Acceptance: Today, course and calendar open the same session. A moved shift creates one actionable reschedule suggestion. No overlap, duplicate event/reminder, unapproved calendar write, or notification for a completed/canceled exam. Check timezone/DST, permission denial, offline resume and two-device completion with isolated test accounts.

### Slice 3 — Multi-course and Pro depth

Coordinate competing assessments, cap the total workload, add mixed practice and supported timed mocks. Prioritize content/evidence reliability over grade prediction or a large universal readiness dashboard.

Ship an end-to-end slice before expanding subjects, adding a new chat persona, leaderboards, social mechanics, LMS promises or more plans. Those are not needed to validate this idea.

## 12. Measurement and pilot decisions

This specification makes no new live growth claims. Use the growth-review runbook for later performance review.

- Activation: eligible users who finish the first useful session, among those starting this setup; report material/setup failures separately.
- Recurrence: among activated users with a complete 14-day observation window, report a second and a third qualifying session on distinct local days, plus scheduled-session completion. Count successful task attempts, not idle timer time.
- Learning evidence: independent delayed recall/application outcomes by topic and evidence type; separate repeated identical questions, hints and self-ratings. Observational improvement is not causal proof of better grades.
- Experience: reschedules, no-slot outcomes, question reports, generation failures, unwanted-reminder feedback and opt-outs.
- Economics: generation/retry cost per completed session, paid conversion and renewal among eligible paid cohorts; separate iOS/Android/web, Plus/Pro, monthly/annual and immature windows.
- Instrument the ordered assessment/material/session joins with opaque IDs and bounded metadata. Do not log notes, source excerpts, free-text answers, sensitive titles or full notification text.
- Recruitment: begin with students who have an upcoming assessment and usable material. Observe whether they understand the next action without explanation. No outreach or experiment enrollment is performed by this specification.

Proceed when students can complete the cycle and choose to return for a useful later session. If generation succeeds but practice does not begin, investigate relevance and discovery. If first sessions succeed but later ones do not, investigate timing, task quality and workload. If practice repeats but paid renewal fails, investigate perceived value and packaging separately. Establish economically useful decision thresholds before a larger experiment; a small pilot supplies directional evidence, not statistical certainty.

## 13. Supporting evidence

- Learning foundation: [Dunlosky et al., review of learning techniques](https://www.psychologicalscience.org/publications/journals/pspi/learning-techniques.html), reviewed during the preceding discussion. Supports retrieval/distributed practice generally, not a claim about Fasti's effectiveness.
- Competitive context: [Quizlet AI study tools](https://quizlet.com/features/ai-study-tools) and [RemNote exam scheduling](https://www.remnote.com/feature/exam-scheduler), checked during the preceding discussion. Feature overlap makes the actual-calendar/material/performance connection the product hypothesis to validate.
- [Prior retention/business-model review](../performance/2026-09-23-retention-business-model-review.md) supplies dated business context; do not reuse its numbers as future live truth.

## 14. Concept-review boundary

The accompanying interactive concept demonstrates Today → two sample questions → source-backed feedback → result → approved review time → calendar, plus assessment/material context. Its course, notes, dates and questions are illustrative. It does not run real extraction, adaptive scheduling, billing, OS notifications or calendar writes. Setup screens and subsequent practice sessions remain specified here rather than implemented in the concept. The sample interaction was manually checked in a browser, including an incorrect answer, correct answer, result and scheduled review. This is concept validation, not production acceptance testing.
