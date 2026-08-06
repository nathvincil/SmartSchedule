# 2026-07-24 Gradekit competitor plan

## Source screenshot

- `performance/images/2026-07-24/2026-07-24-apple-ads-ad-groups.png`

## Executive read

Yes: the account is telling us to focus on Gradekit-like intent.

But the exact read is narrower than "student planner competitors." The strongest paid signal is grade-tracker / school-grade anxiety intent: students who search for tools that help them see grades, assignments, GPA, due dates, and what-if outcomes. Generic calendar/planner traffic is weaker.

The next move is a small competitor-keyword test around grade and school-portal apps, not broad scaling.

## Latest account snapshot

The July 24 screenshot shows:

| Metric | Value |
| --- | ---: |
| Impressions | 8,651 |
| Taps | 148 |
| Installs | 26 |
| Avg CPT | $0.82 |
| Avg CPA | $4.67 |
| Implied spend | ~$121.42 |

Compared with the July 23 memo:

| Metric | 2026-07-23 | 2026-07-24 | Change |
| --- | ---: | ---: | ---: |
| Spend | ~$115.18 | ~$121.42 | +$6.24 |
| Impressions | 7,781 | 8,651 | +870 |
| Taps | 142 | 148 | +6 |
| Installs | 26 | 26 | +0 |
| Avg CPA | $4.43 | $4.67 | worse |

This is important: the newest spend did not add installs. Do not increase the account budget today.

## Ad group read

| Ad group | Impressions | Taps | Installs | CPA | Read |
| --- | ---: | ---: | ---: | ---: | --- |
| US - Student Utility Apps | 682 | 28 | 10 | $2.37 | Still the best group. This is the Gradekit lane. |
| US - Student Utility Keywords | 142 | 1 | 1 | $0.80 | Tiny but efficient. Keep tiny. |
| US - School Tool Intent | 1,976 | 37 | 5 | $5.29 | Related, but not efficient enough to scale. |
| US - Student Utility Adjacent | 2,925 | 45 | 6 | $6.89 | Biggest active leak. |
| US - Search Match Discovery | 1,353 | 14 | 1 | $9.91 | Bad as a budget sink. Only useful for term mining. |
| US Summer Shift Schedule | 1,492 | 23 | 3 | $6.41 | Keep paused. |
| US - Work Shift Intent | 81 | 0 | 0 | $0.00 | Keep paused. |

The pattern is stable: one exact grade-tool lane works; broad adjacent traffic does not.

## What Gradekit is really telling us

Gradekit is not just "another student app." It is a specific intent cluster:

- grade tracker
- GPA calculator
- what-if grade calculator
- school portal helper
- assignments tied to class performance
- "what do I need on the final/test?"

This matters because Fasti should not promise to replace Gradekit unless the product truly supports grade tracking. Fasti can credibly compete around school organization, course imports, assignments, exams, reminders, and "one place for your school week." But if we keep buying grade-app traffic, the product and App Store page need to answer grade-minded students immediately.

## Campaign structure to create

Create a new ad group:

`US - Grade Tracker Competitors Exact`

Settings:

- Match type: exact only.
- Daily budget: $1.50-$2.00 total.
- Max CPT: $0.65-$0.85 to start.
- Do not put these into broad match.
- Do not add them to the existing Adjacent group.

Keep this group separate so a bad competitor does not hide inside blended Gradekit performance.

## Keywords to test first

Priority 1: closest to proven Gradekit behavior.

```text
[gradepro]
[gradeway]
[gradesync]
[studybuddy]
[dicy]
[grades app]
[grade tracker]
[gpa tracker]
[gpa calculator]
[grade calculator]
```

Priority 2: planner apps with grade/homework overlap.

```text
[power planner]
[my study life]
[myhomework]
[school assistant]
[slate grade tracker]
[gradebook]
[gradee]
[gradepoint]
```

Priority 3: schedule-only apps, only after Priority 1 shows signal.

```text
[class timetable]
[schooly]
[school planner timetable]
[smart timetable]
```

Do not test all of these at meaningful budget at once. Start with Priority 1 plus `power planner`, because that is the closest bridge between grades, assignments, and schedule.

## Keywords I would not fund yet

Do not expand into institution/portal names as primary paid keywords yet:

```text
schoology
infinite campus
powerschool
canvas
studentvue
parentvue
aeries
hac
home access center
skyward
```

Reason: they may have high volume, but the user intent is usually "open my district portal," not "try a new student planner." Gradekit and GradePro can monetize that because they connect to those portals. Fasti currently wins better as a school organizer, not as a portal login replacement.

Exception: if Search Terms shows a portal term spending and converting, move that exact term into its own tiny test.

## Stop rules

Use these exactly:

- Pause any competitor keyword after 3 paid taps and 0 installs.
- Pause any competitor keyword after $3 spend and 0 installs, even if taps are below 3.
- Keep a keyword only if CPA is below $4 over the first 2 installs.
- Scale a keyword only after 3 installs with CPA below $3 and at least one activation event.
- If the whole competitor group spends $10 without 3 installs, pause it.

Activation event means one of:

- imports a schedule
- creates 3 events
- creates or approves a course item
- enables reminders/calendar sync
- opens the courses/workspace screen twice
- sees paywall after doing one real school action

Downloads without activation are not growth.

## What to change today

Do this in Apple Ads:

1. Do not increase total spend. Keep the total cap around $5/day.
2. Keep exact `[gradekit]` running, but do not raise bid today. It got no new installs in the latest delta.
3. Cut `US - Student Utility Adjacent` hard. It went from about 2,386 impressions / 41 taps / 6 installs to 2,925 impressions / 45 taps / 6 installs. That is more spend with no new installs.
4. Leave `US - Search Match Discovery` capped or paused. It is still at 1 install and $9.91 CPA.
5. Create `US - Grade Tracker Competitors Exact` with the Priority 1 list above.
6. Add a custom product page/ad variation for this group before spending more than $10 on it.

## Product-page angle

For this competitor group, the App Store page should not lead with shifts or money.

Lead with:

1. Import your class schedule fast.
2. Track assignments, exams, and due dates by course.
3. See what matters today and this week.
4. Ask AI to turn your syllabus into a study plan.

Optional line, only if product supports it clearly:

- Add grade weights from your syllabus so Fasti can help prioritize the work that affects your grade most.

Do not say "better than Gradekit" or use competitor marks in ad creative or App Store copy.

## Product roadmap implication

If Gradekit-like traffic keeps winning, the highest-leverage product feature is not another calendar view. It is a lightweight grade/GPA layer inside Courses:

1. Course grade target.
2. Assignment/exam grade weight.
3. Score received.
4. Current grade estimate.
5. "What do I need on the final?"
6. AI priority: tasks with high grade weight and near deadlines rise in Today.

Fasti already has course items and `weight` in the model, so this is not a whole new app. It is a focused academic-performance layer on top of the existing Courses system.

## Decision

Focus on Gradekit-like apps, yes.

But the disciplined version is:

- grade-tracker competitors first
- exact match only
- $1.50-$2/day
- hard stop rules
- no broad competitor spray
- build a grade-aware App Store page and, if the signal holds, a small grade/GPA feature layer in Courses

This turns a lucky `[gradekit]` keyword into a real acquisition thesis.

## References

- Apple Ads says competitor keywords should be separated from discovery, generic, and brand ad groups: https://ads.apple.com/app-store/help/keywords/0014-add-and-manage-keywords
- Apple Ads recommends aggressive bids for important exact-match keywords and moderate bids for discovery: https://ads.apple.com/app-store/help/bids-and-budget/0076-considerations-for-keyword-bids
- Apple Ads campaign-structure guidance includes competitor campaigns for apps similar to yours: https://ads.apple.com/app-store/best-practices/campaign-structure
- Apple Ads ad variations can use custom product pages to align creative with keyword themes: https://ads.apple.com/app-store/help/ads/0077-create-ad-variations
- Gradekit App Store page: https://apps.apple.com/us/app/gradekit-track-grades-gpa/id947291514
- GradePro App Store page: https://apps.apple.com/us/app/gradepro-grades-gpa/id562121946
- StudyBuddy App Store page: https://apps.apple.com/us/app/studybuddy-schoology-grades/id6760126307
- GradeSync App Store page: https://apps.apple.com/us/app/gradesync-schoology-grades/id6764745958
- Dicy App Store page: https://apps.apple.com/us/app/dicy-track-your-grades/id6762456415
- GradeWay App Store page: https://apps.apple.com/us/app/gradeway-for-hac/id1523075874
- Power Planner App Store page: https://apps.apple.com/us/app/power-planner-homework-more/id1278178608
- My Study Life App Store page: https://apps.apple.com/us/app/my-study-life-school-planner/id910639339
- myHomework App Store page: https://apps.apple.com/us/app/myhomework-student-planner/id303490844
- School Assistant App Store page: https://apps.apple.com/us/app/school-assistant-planner/id1465687472
