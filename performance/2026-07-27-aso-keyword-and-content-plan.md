# Fasti ASO and Search Growth Plan

Date: 2026-07-27

## Decision

Fasti should pursue search growth around class schedules, timetables, importing schedules, and realistic student planning. The Gradekit result is useful evidence that Fasti converts when it reaches a relevant student-utility audience. It is not a reason to position Fasti as a grade or GPA app.

The immediate website work adds three focused entry pages:

- `/class-timetable-app`
- `/student-schedule-planner`
- `/import-class-schedule`

Each page has a distinct search intent, a real Fasti screenshot, an honest explanation of the workflow, structured metadata, internal links, and an App Store CTA.

## Evidence from Apple Ads

The latest campaign snapshot showed:

| Ad group | Impressions | Taps | Installs | Approx. tap-to-install | CPA |
| --- | ---: | ---: | ---: | ---: | ---: |
| US - Student Utility Apps | 878 | 45 | 13 | 28.9% | $2.62 |
| US - School Tool Intent | 2,091 | 37 | 5 | 13.5% | $5.29 |
| US - Student Utility Adjacent | 2,959 | 47 | 6 | 12.8% | $7.12 |
| US - Search Match Discovery | 1,445 | 16 | 1 | 6.3% | $11.81 |
| US - Grade Tracker Competitors Exact. | 26 | 0 | 0 | 0% | n/a |

The strongest signal is not “people want grades.” It is “a student utility audience can convert strongly when the product is placed in a relevant context.” The first ASO goal is to make class-schedule intent behave more like the Student Utility Apps group.

## Keyword hypothesis matrix

These are ranked by expected product fit and conversion potential, not by unverified volume. Astro/OpenASO, Apple Ads, and Search Console should add volume and competition data before store metadata is changed.

| Cluster | Candidate terms | Fit | Conversion hypothesis | Page |
| --- | --- | --- | --- | --- |
| Core schedule | class schedule, class timetable, student schedule | Very high | User already wants the primary Fasti workflow | `/class-schedule-planner` |
| Timetable app | class timetable app, timetable planner, school timetable | Very high | Strong app-seeking intent and direct feature match | `/class-timetable-app` |
| Import | import class schedule, timetable to calendar, schedule screenshot to calendar | Very high | Problem-aware user likely values Fasti's differentiator | `/import-class-schedule` |
| Student week | student schedule planner, student planner, college schedule | High | Broader demand, but still aligned with the whole-week product | `/student-schedule-planner` |
| Academic planning | study planner, assignment planner, syllabus calendar | Medium-high | Converts when the user needs planning beyond fixed classes | Existing guides |
| Generic calendar | calendar app, schedule app, planner app | Low-medium | More volume but much weaker intent and heavy competition | Do not prioritize |
| Grade/GPA | grade tracker, GPA planner, GradeKit | Low | Audience mismatch; current exact competitor test produced no demand | Exclude |

## What to test in Apple Ads

Use small exact-match tests before promoting terms into the title, subtitle, or keyword field:

```text
[class timetable], [student schedule], [school timetable], [timetable planner],
[college schedule], [schedule maker], [student planner], [study planner],
[assignment planner], [import class schedule]
```

Keep Search Match as a discovery instrument with a low cap. When a search term receives meaningful taps, move it into an exact ad group and record new downloads, not just total installs. Apple distinguishes new downloads from redownloads and tap-through downloads in its reporting definitions.

## Store metadata direction

Do not change the title until the keyword audit is complete. Two defensible title candidates are:

```text
Fasti: Class Schedule Planner
Fasti: Class Timetable Planner
```

The first is the current public positioning. The second fits Apple's 30-character name limit and may be worth testing if “timetable” shows stronger demand in the target markets.

Subtitle candidates to test against actual keyword data:

```text
Import Your Class Schedule
Student Timetable, Study & Tasks
Plan Classes, Study & Shifts
```

Never spend the keyword field on grade/GPA terms, competitor names, or words already covered by the final name and subtitle. Keep every indexed term true to a feature users see after install.

## Google search plan

Google search and App Store search are separate systems. The website pages target specific problems and should be connected to Google Search Console. The first measurement window should compare:

- impressions and clicks for each page;
- App Store outbound clicks;
- first-time downloads by date;
- import completion;
- first meaningful schedule interaction;
- paid conversion when enough volume exists.

Do not judge these pages by pageviews alone. A lower-volume page such as “import class schedule” can be more valuable than a broad “planner app” page if visitors download and import.

## Release and measurement loop

1. Let the new pages be indexed and submit the sitemap in Search Console.
2. Run exact Apple Ads tests for the highest-fit terms.
3. Capture the current App Store metadata and establish a baseline.
4. Change one metadata group at a time: title/subtitle first, keyword field second.
5. Observe for at least two weeks, while recording source and first-time downloads.
6. Keep terms that improve qualified acquisition; replace terms that only add impressions.

The success metric is not raw visibility. It is qualified discovery: a user searches for a class-schedule problem, installs Fasti, imports or creates a schedule, and continues using the planner.

## Sources

- [Apple acquisition source definitions](https://developer.apple.com/help/app-store-connect-analytics/acquisition/acquisition)
- [Apple Ads campaign structure](https://ads.apple.com/app-store/help/campaigns/0056-structure-campaigns)
- [Apple Ads reporting definitions](https://ads.apple.com/app-store/help/reporting/0023-reporting-options-and-definitions)
- [Apple Custom Product Page analytics](https://developer.apple.com/help/app-store-connect-analytics/acquisition/custom-product-pages/)
- [Apple Product Page Optimization](https://developer.apple.com/help/app-store-connect-analytics/acquisition/product-page-optimization/)
- [ASO.dev](https://aso.dev/)
- [Keyword Scout](https://keywordscout.app/)
