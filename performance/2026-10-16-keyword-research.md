# Fasti keyword research — 16 October 2026

**Recommendation: preserve class-schedule relevance, expand schedule-scanning and grade-calculator discovery, and strengthen existing syllabus pages.** The iOS objective is organic App Store optimization in App Store Connect: metadata relevance, localized discovery and product-page conversion. There is early acquisition evidence, but no measured organic downloads by individual keyword. Apple Ads is outside the requested action plan and is not a prerequisite. The research was read-only; the later authorized keyword implementation is recorded below.

## Implementation follow-up — organic App Store Connect ASO

The user authorized the keyword updates after this research. All six existing keyword sets were saved and independently read back in **App Store Connect 1.7.24, Prepare for Submission**, with manual release selected and no build attached. Live 1.7.23 keywords remain unchanged. The local publishing manifests were synchronized for US/French/German/Spanish; the six-locale plan also records Canada. Canada was refined from `scan` to `scanner` to match the researched calendar/schedule-scanner phrases (100 UTF-8 bytes). Portuguese was subsequently checked in Portugal and Brazil; its duplicate horário/estudantes terms were replaced with escolar/flashcards. See [the implementation record](/Users/nathvincil/Desktop/SmartSchedule/performance/2026-10-16-aso-keywords-saved.md). Android/web proposals and screenshots have not been applied. Draft-save time is not the start of the post-release measurement window.

## What was checked

Fresh authenticated reads of App Store Connect, Apple Ads, Google Play Console and Google Search Console; the installed RespectASO v2.21.1 app; current public HTML; public competitor listings; and live iOS localization metadata through GET-only App Store Connect API calls. Historical July recommendations and September business reviews were used for context, not current performance.

The [source ledger](/Users/nathvincil/Desktop/SmartSchedule/performance/keyword-research-2026-10-16/source-ledger.json) records windows, populations and limitations. The review follows the [growth runbook](/Users/nathvincil/Desktop/SmartSchedule/performance/GROWTH_REVIEW_RUNBOOK.md). Evidence and ready-to-review copy are in [the research folder](/Users/nathvincil/Desktop/SmartSchedule/performance/keyword-research-2026-10-16).

## Current performance, kept separate by platform

| Source / complete window | Measured result | Meaning for keyword decisions |
|---|---|---|
| iOS ASC, Sep 16–Oct 15, UTC | **91 first-time downloads:** Search 53, App Referrer 21, Web Referrer 11, Browse 5, Unavailable 1 | Search matters, but ASC does not identify each organic keyword. Apple Ads can be included in Search. |
| iOS territories, same window | US 16; Spain 8; France 7; Germany 7; Belgium 6; Brazil 4; India 4; Canada 2; UK 1 | Prioritize US and useful ES/FR/DE localization work. UK model scores alone do not justify making the UK the next growth focus. Territory does not establish language. |
| iOS product-page views, same window | 254 total views | These are not unique visitors. Do not divide 91 by 254 and call it Apple’s conversion rate. |
| Android Play overview, Sep 15–Oct 12 | 138 visitors, 48 unique-user install-button clicks, displayed click rate 35% | Button clicks are not confirmed installs. Reporting is approximately three days behind. |
| Android default-listing row, same selected period | 149 visitors, displayed conversion 26.8%; listing last updated Aug 31 | This is a different report population from the overview. Preserve its definition rather than forcing 149 and 138 to match. |
| Android search-term detail | Latest 28 days: all 109 visitors in **Other**; Jul 18–Oct 12: all 198 in **Other** | No named Android search-term winner is available. Treat proposed Android keywords as hypotheses. |
| Web GSC, Sep 17–Oct 14 vs Aug 20–Sep 16 | Clicks **14 vs 21**; impressions **578 vs 363**; CTR **2.42% vs 5.79%**; position **6.2 vs 16.7** | Visibility expanded while clicks fell. Query/page mix and tiny counts prevent a causal conclusion about metadata. |

Activation, paid conversion, MRR, renewals and keyword-level retained value were **not freshly measured in this keyword review**. Store downloads, web clicks and model scores are not substitutes for those metrics. No keyword-to-payer join is established by the collected exports. A successful saved timetable can be valuable without daily app opens; paid calendar sync can deliver background value. Keep accepted imports, sync success and mature paid renewal alongside acquisition when validating these changes.

The Sep/Oct comparison spans back-to-school seasonality and new releases. It cannot isolate a keyword change. There is no matched category benchmark supporting an “above average” or “below average” keyword verdict here.

## What is actually live

**iOS:** App Store Connect reports **1.7.23, build 84, READY_FOR_SALE**. Its version record was created Oct 11; that timestamp is not proof of the public release time. **Android:** the production channel shows **1.7.23 (82), active, 100% rollout**, with Oct 11 16:38 displayed in the console. Current acquisition windows mix earlier builds with this release; no version-exposure analysis was performed. Listing reads establish advertised features, not a fresh end-to-end native feature test.

| Listing | Live title / subtitle | Live hidden keywords or short description | Finding |
|---|---|---|---|
| iOS en-US | `Fasti: Class Schedule` / `Student Planner & Study AI` | `timetable,syllabus,GPA,grades,flashcards,pomodoro,student,study,shifts,calendar` — 79 characters | `student` and `study` repeat the subtitle; 21 characters are unused. |
| iOS en-CA | `Fasti: Class Schedule Planner` / `Import Your Class Timetable` | `student,study,course,college,university,semester,weekly,calendar,syllabus,lecture,labs,import` — 93 characters | Different, older import-led metadata; `import` repeats the subtitle. Do not assume the US manifest describes Canada. |
| Android en-US | `Fasti: Class Schedule Planner` | `Snap your syllabus, track grades and GPA, and rank up against friends.` — 70 characters | Relevant grades/GPA coverage already exists. The tail sells the leaderboard instead of the more distinctive import/workspace outcome. |

Other live iOS localizations also repeat visible words: French `étudiant`/`agenda`, German `studium`/`noten`, Spanish `horario`/`estudiantes`, and Portuguese `estudantes`/`horário`. Exact saved metadata is in [ios-live-metadata.json](/Users/nathvincil/Desktop/SmartSchedule/performance/keyword-research-2026-10-16/ios-live-metadata.json). Removing duplicate coverage is a clearer first step than abandoning all existing keywords.

The July suggestion to discard grade/GPA terms permanently is no longer appropriate: current listings promote weighted grades, GPA and AI flashcards, and the repository contains their implementation. Relevance has changed. Do not advertise school-portal integration, automatic school-grade retrieval, free unlimited syllabus import, or free two-way calendar sync. The tier policy gates course grade tracking and calendar sync; standalone GPA/what-if calculators are described as free in source. Verify native behavior before submitting any new promise.

Apple says title, subtitle, keywords and category contribute to relevance; hidden keywords should not repeat visible words or competing app names. The search guidance describes a 100-character limit; the App Store Connect reference specifies 100 bytes, so implementation checks both character count and UTF-8 bytes. Promotional text does not affect search ranking. These rules support the cleanup, but do not guarantee a rank lift. [Apple’s search guidance](https://developer.apple.com/app-store/search/).

## RespectASO: useful alternatives, with honest limits

The installed app was used to refresh tracked ranks and research schedule, syllabus, grades, study and localized alternatives. The final export contains **76 distinct phrases and 214 keyword-country records across US, Canada, UK, France, Germany and Spain**; not every phrase was queried in every country. Its active popularity source is the **RespectASO estimate**; Apple Ads popularity is blank. Scores use competitor/search-result signals, not measured searches. Its projected downloads are model output and are deliberately excluded from forecasts here. Search-result ranks are tool observations through the iTunes Search API, not a census of personalized App Store searches. Blank rank means unavailable/not found in this tool’s result set.

The saved [keyword matrix](/Users/nathvincil/Desktop/SmartSchedule/performance/keyword-research-2026-10-16/respectaso-keywords.csv) and [top-ten competitor evidence](/Users/nathvincil/Desktop/SmartSchedule/performance/keyword-research-2026-10-16/respectaso-top-10-competitors.csv) retain country and capture date. Interpret these as **iOS storefront research only**, not Android or Google SEO demand.

| US phrase | Estimated popularity / difficulty / opportunity | Fasti observed rank | Recommended role |
|---|---|---:|---|
| class schedule | 83 / 46 / 61 | 69 | Preserve core visible coverage. |
| class schedule planner | 50 / 52 / 37 | 26 | Preserve planner coverage; later title placement experiment only. |
| weekly class schedule | 24 / 23 / 26 | 15 | Existing narrower relevance worth protecting. |
| student schedule planner | 21 / 39 / 20 | 18 | Existing narrow relevance; avoid replacing all schedule terms with AI. |
| syllabus planner | 55 / 23 / 51 | 52 | High product fit; useful import-to-workspace experiment. |
| schedule scanner | 49 / 13 / 49 | — | Strong functional fit, smaller specialist competitors; first discovery test. |
| calendar scanner | 76 / 29 / 63 | — | Worth testing through scanner/calendar coverage; distinguish calendar-event extraction from document scanning. |
| screenshot to calendar | 48 / 17 / 48 | — | Clear task wording for screenshots and web copy; avoid filler-heavy hidden phrases. |
| grade tracker | 75 / 35 / 59 | — | Product-relevant hypothesis; organic keyword conversion unmeasured. Show the manual workflow accurately. |
| gpa calculator | 79 / 38 / 61 | — | Accurate feature intent, independent of portal integration. |
| grade calculator | 80 / 40 / 61 | — | Test alongside GPA, without claiming teacher grading or school-grade sync. |
| ai study planner | 78 / 31 / 64 | — | Secondary experiment, more broad competition and potentially different expectations. |
| ai flashcards | 91 / 55 / 61 | — | Secondary coverage; high model popularity is not a reason to pivot the entire listing. |
| syllabus scanner | 36 / 29 / 36 | — | Relevant but less clean competitor results, including generic document scanners. |
| weighted grade calculator | 24 / 23 / 26 | — | Useful explanatory copy; too little estimated demand to lead the title. |
| schedule to calendar | 15 / 47 / 13 | — | Product fit alone does not make every phrase an attractive target. |

The competitor check supports the scanning angle without proving demand: `schedule scanner` surfaces ScheduleScanner, SnapShift and Photo2Calendar; `calendar scanner` includes small specialist apps alongside broad calendars. Photo2Calendar’s live description explicitly describes images/PDF/text into reviewed calendar events. `syllabus planner` surfaces specialists such as Quad and PocketAce alongside myHomework. Conversely, `ai study planner` includes large notes/tutor products. These result sets explain why narrow functional wording may fit Fasti better than a broad AI label. [Photo2Calendar listing](https://apps.apple.com/us/app/photo2calendar-scan-schedule/id6748814009), [Quad listing](https://apps.apple.com/us/app/quad-ai-syllabus-planner/id6781746833).

Canada’s model scores also support `calendar scanner` (77/22/66), `grade tracker` (62/29/54) and `gpa calculator` (70/35/56). UK `class timetable` is 79/38/61, but only one recent UK download was observed. These are secondary localization hypotheses, not evidence to shift acquisition spend into those markets.

### Localized terms: preserve native intent

The localized batch tested sixteen phrases in France, Germany and Spain; only the language-matched storefront rows should guide each localization. Cross-language scores in the export are incidental research output, not recommendations to put German keywords in the French field.

| Storefront | Phrase | Estimated popularity / difficulty / opportunity | Decision |
|---|---|---|---|
| Spain | `agenda escolar` | 61 / 31 / 52 | Stronger next localized test; combine agenda/escolar coverage with the existing schedule title. |
| Spain | `horario de clases` | 65 / 42 / 50 | Preserve the existing title; tool rank 38. |
| Spain | `tarjetas de estudio` | 43 / 31 / 41 | Supported secondary flashcard phrase; tool rank 90. |
| Spain | `calculadora de notas` | 17 / 14 / 19 | Relevant but low estimated demand; do not lead the title with it. |
| Spain | `planificador de estudios` | 6 / 12 / 8 | Low estimated demand despite observed rank 21; rank alone is not acquisition. |
| France | `emploi du temps` | 73 / 54 / 46 | Preserve the title; tool rank 155, broad competition. |
| France | `planning étudiant` | 20 / 16 / 22 | Narrow supporting test, not a demonstrated high-volume phrase. |
| France | `agenda scolaire` | 74 / 34 / 59 | Stronger natural-language alternative; add `scolaire` alongside the subtitle’s existing `agenda`. |
| France | `fiches de révision` | 53 / 27 / 49 | Stronger flashcard/revision hypothesis than the initial singular `fiche révision` (17/39/16). Add `fiches` alongside existing revision coverage. |
| France | `emploi du temps étudiant` | 16 / 23 / 17 | Tool rank 66; preserve existing visible coverage rather than spending hidden-field space repeating it. |
| Germany | `stundenplan` | 92 / 63 / 54 | Preserve title relevance; more competitive than the specialist scanning phrases. |
| Germany | `karteikarten` | 89 / 59 / 55 | Secondary flashcard discovery; a more natural category term than relying solely on `lernkarten`. |
| Germany | `notenrechner` | 67 / 32 / 55 | **Conditional only:** verify German grading conventions before use. The inspected engine primarily exposes percent-to-letter and 4.0/4.3 GPA logic; a conventional German 1–6 calculator is not established. |
| Germany | `lernplan` | 40 / 44 / 35 | Relevant study-plan support, without claiming school-grade integrations. |

Do not translate US GPA messaging mechanically into every market. Keep authentic local terminology and feature semantics ahead of a tool score. The French phrase refinement and exact localized keyword drafts are saved with the rest of the evidence.

## Exact first-wave listing drafts

These were proposed in [metadata-drafts.json](/Users/nathvincil/Desktop/SmartSchedule/performance/keyword-research-2026-10-16/metadata-drafts.json), with character counts validated. Their current implementation state is recorded in that file and in the implementation follow-up above; Android copy and the later visible-field experiment remain drafts.

**iOS US:** keep the current title and subtitle. Replace only the hidden field first, preserving schedule/study coverage and existing Pomodoro/shifts while adding three more precise functional tokens:

```text
timetable,syllabus,gpa,grades,flashcards,pomodoro,shifts,calendar,tracker,calculator,scanner
```

**92/100 characters.** This removes duplicate `student`/`study`, adds `tracker`, `calculator`, `scanner`, and makes GPA lower case without changing its meaning. Keyword combinations and rank effects remain hypotheses. A later visible-field experiment could use `Fasti: Class Schedule Planner` and `Syllabus, Grades & Flashcards` (29 characters each); that requires a newly deduplicated hidden field and a separate baseline. Do not change all fields simultaneously.

**iOS Canada:** keep the current title/subtitle initially; hidden-field draft:

```text
student,study,syllabus,grades,gpa,tracker,calculator,flashcards,homework,assignment,scanner,calendar
```

**100/100 characters.** This replaces broad college/course/semester vocabulary with the advertised study-workspace features, and removes repeated `import`. With only two Canadian downloads, treat the effect as uncertain and give US/ES/FR/DE work precedence.

**Localized iOS first-wave fields:** keep each currently live title/subtitle; change only the hidden field. These are review drafts, with no claim that US grading conventions cover local systems.

| Locale | Draft hidden field | Characters |
|---|---|---:|
| fr-FR | `horaire,notes,gpa,révisions,cartes mémoire,pomodoro,cours,travail,fiches,scolaire,scanner` | 89 |
| de-DE | `gpa,karteikarten,pomodoro,lehrplan,prüfung,schichten,organisation,uni,lernplan,scanner` | 86 |
| es-ES | `notas,gpa,tarjetas,estudio,pomodoro,temario,turnos,calendario,agenda,escolar,tareas,exámenes` | 92 |

The German draft deliberately excludes `notenrechner` until the calculator’s German grading assumptions are verified. Existing low-priority words are preserved where possible for this first controlled cleanup; this is not a recommendation to spend on every token. A subsequent Portuguese follow-up researched 18 Portugal/Brazil keyword-country records and saved the pt-PT field; its exact final value is in the six-locale keyword plan and implementation record.

**Android:** retain `Fasti: Class Schedule Planner` (**29/30**). Test the short description separately:

```text
Scan timetables and syllabi. Track grades, GPA, homework and study plans.
```

**73/80 characters.** This is a product-positioning test, not an Android keyword-volume finding. Keep the full description and screenshots fixed during this test where practical. A separate later opening paragraph is included in the JSON. Android has no App Store-style hidden keyword field. Google recommends concise, current purpose/value copy rather than unnecessary keyword insertion; its short-description limit is 80 characters. [Google’s listing guidance](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en).

Only Android’s default en-US live copy was verified for this proposal. The localized iOS fields above are not presented as validated Google Play localizations.

## Web: improve pages already earning impressions

All six inspected marketing pages returned HTTP 200, self-referencing canonicals and index/follow directives. Robots and sitemap were accessible. The GSC overview shows 17 indexed and 22 not indexed; exclusion reasons were not audited, so **22 is not a count of broken SEO pages**. Private/app URLs intentionally use noindex. Sitemap lastmod values alone do not establish that content is stale.

| Existing page | Latest 28 days / previous 28 days | Keyword job and proposed change |
|---|---|---|
| `/syllabus-to-calendar` | 1 click / 43 impressions vs 2 / 44 | Priority 1: syllabus-to-calendar, syllabus importer, syllabus deadlines. Keep the useful URL; make the H1 explicit and add a worked, anonymized review workflow. |
| `/import-class-schedule` | 1 / 14 vs 1 / 12 | Priority 1: timetable screenshot/PDF import. Demonstrate input → preview → accepted events; explain supported inputs and limits. |
| `/class-timetable-app` | 0 / 44 vs 1 / 17 | Priority 2: class timetable app, recurring/alternating class schedules. Clarify the first screen and device support. |
| `/how-to-plan-your-semester` | 1 / 51 vs 0 / 1 | Priority 2: semester planning guide that links naturally to syllabus import. Preserve the guide intent. |
| `/shared-student-calendar` | 2 / 28 vs 1 / 26 | Keep supporting: chosen-sharing and group coordination intent; do not discard the page because it is outside the AI theme. |
| `/study-planner` | 1 / 15 vs 0 / 8 | Supporting: realistic study-time planning around classes and shifts. |
| `/student-planner` | 0 / 25 vs 0 / 22 | Broad discovery page; do not make it the sole SEO bet. Position worsened 11.41→21.52, based on a small query mix. |

Current named non-brand observations include `ai syllabus calendar` (3 impressions, position 21), `syllabus into calendar` (1, position 5), `how to turn syllabus into calendar` (1, position 6), and `syllabus importer` (1, position 7). These are **early relevance clues**, not meaningful volume estimates. Only **one of all 14 clicks** is visible in named-query rows, so the export cannot establish total brand share or non-brand share. `fasli calendar` and `fasticom` may be unrelated intent; do not optimize Fasti around lookalike terms merely because they appear.

Draft page map:

| Page | Proposed title | Proposed H1 |
|---|---|---|
| `/syllabus-to-calendar` | `Syllabus to Calendar: Import PDFs & Deadlines | Fasti` | `Turn your syllabus into a class and deadline calendar.` |
| `/import-class-schedule` | `Import a Class Schedule from a Screenshot or PDF | Fasti` | `Import your class timetable from a screenshot or PDF.` |
| `/class-timetable-app` | Keep `Class Timetable App for Students | Fasti` | `A class timetable app for recurring and alternating weeks.` |
| `/how-to-plan-your-semester` | Keep the guide’s current title until its query mix is reviewed | Add a concrete syllabus-to-semester-calendar worked example rather than a new duplicate page. |

The syllabus page’s current title is already relevant; its current H1, “Turn course documents into dates you can review and use,” is less explicit. A copy test is reasonable, not a diagnosis that this headline caused low CTR. Google can generate title links from several page signals and may rewrite supplied text. Use descriptive titles/H1s and substantive workflows. Google ignores the keywords meta tag; adding a web keyword list is not the task. [Google title-link guidance](https://developers.google.com/search/docs/appearance/title-link), [supported meta tags](https://developers.google.com/search/docs/crawling-indexing/special-tags).

The first three page drafts and content requirements are also saved in [web-copy-drafts.json](/Users/nathvincil/Desktop/SmartSchedule/performance/keyword-research-2026-10-16/web-copy-drafts.json), with their exact source-file paths. No HTML or production metadata was edited.

Use Google Calendar / Apple Calendar phrases only in accurate workflow sections, with tested device-specific steps and the Plus/Pro sync requirement clearly stated. Do not promise free direct integration or one-click export without verifying that exact flow. A public final-grade/GPA calculator page could be a later useful product surface, but only with a working calculator, clear grading assumptions and a verified app path. Do not publish a thin keyword page first.

Direct web competition is already specific: [SyllabusSpy](https://syllabusspy.com/) sells syllabus dates into a calendar; [Text2ICS](https://www.text-2-ics.com/pdf/syllabus-to-calendar) shows recurring lectures and one-off deadlines; [GradePilot](https://www.gradepilot.app/) combines syllabus import, assignments and grade calculations. These are competitors’ own product claims, not independently tested quality. Fasti’s content should demonstrate its reviewable import and continuing course workspace, rather than claiming these features are exclusive. For Android, the live [Eskwela Google Play listing](https://play.google.com/store/apps/details?id=com.ivanph.eskwela&hl=en_CA) also uses the schedule-scanning proposition. That establishes a real category example, not Fasti’s Android search demand or a transferable conversion rate.

There are several near-synonymous schedule pages. Give them distinct jobs and internal links. Query-to-page overlap has not been analyzed enough to call this proven cannibalization; do not mass-delete or redirect them from aggregate page counts.

## Measurement and order of work

1. **App Store Connect metadata batch:** US hidden-keyword cleanup plus the localized duplicates/selected functional terms; submit only through the normal release/metadata process after verifying feature accuracy. Record exact fields, country, version, effective date and screenshot set.
2. **App Store screenshots:** prepare a separate conversion experiment showing the imported timetable, review step and course workspace. Keep metadata fixed during that experiment where practical; the current screenshots were not visually audited in this review.
3. **Independent Android test:** short description first, using Play’s supported listing-experiment workflow if available. Otherwise label a matched-period comparison observational. Separate listing visitors/acquisitions from install-button clicks and device first opens.
4. **First web batch:** improve the existing syllabus/import pages with explicit task headings, a real reviewed example, gates and troubleshooting. Record recrawl/indexing dates; do not request indexing or deploy as part of this research.
5. **Follow-up:** refresh source data after 28 complete post-change days, with rank snapshots on days 0/7/14/28. Compare by platform and country, with matched weekday/cohort ages and seasonal context. Change one major positioning variable at a time.

The [experiment tracker](/Users/nathvincil/Desktop/SmartSchedule/performance/keyword-research-2026-10-16/experiment-tracker.csv) stores baselines, hypotheses, primary metrics, guardrails and current proposal states. Until a validated keyword-to-activation join exists, report store acquisition and downstream product outcomes separately. Record import started/ready/accepted, manual grade/calculator engagement where instrumented, sync intent/success and mature renewals without exposing raw identities. Website CTA events measure website intent, not attributed installs. Exclude registered testers/internal/sandbox data in any later product query.

At this scale, a rise from one to two downloads is not validation. After one review window, keep a candidate only provisionally if relevant search exposure and downloads move together without misleading expectations or worse activation; require another window or a proper experiment before calling a winner. RespectASO’s estimates prioritize hypotheses; judge organic ASO with App Store Connect search-source results and repeated storefront rank observations.

## Data-quality and operational notes

- Organic App Store Connect ASO has no Apple Ads billing dependency. Paid campaign work is excluded from this plan.
- ASC analytics API returned 403; the authenticated browser supplied live metrics instead. No analytics-generation requests were created.
- Play’s named queries are unavailable even over 90 days; RespectASO does not fill that Android attribution gap.
- GSC named queries omit most clicks; preserve the complete click total and the visible-query coverage caveat together.
- Google Play shows edge-to-edge compatibility/deprecated-API and R8 recommendations for 82. These are release-quality follow-ups, not proof of a current crash; stability data was unavailable in that view.
- Existing dirty app/native/performance work was preserved. No app build or test suite was needed for research-only files; draft limits, duplicate coverage, export parsing and source totals were checked.

## Appendix: historical paid evidence, outside the organic ASO action plan

Retained only for source provenance. This is paid acquisition evidence, not proof of organic ASO performance or an instruction to run ads. Fresh exports contain historical delivery. **Keyword file:** Jul 20–Oct 11, UTC, CAD. **Search-term file:** Jul 19–Oct 10, America/Toronto, CAD. Their windows differ; the keyword report also does not include Search Match in the same way. Do not merge their totals.

| Configured keyword / match | Spend CAD | Taps | New downloads | Read |
|---|---:|---:|---:|---|
| `gradekit` EXACT, Student Utility Apps group | 31.01 | 51 | 16 | Strongest observed configured-keyword install signal; CPA 1.94, not customer acquisition cost. |
| `gradekit` BROAD, School Tool Intent | 1.77 | 5 | 2 | Small sample; broad match also reaches portal searches. |
| `student portal` BROAD | 6.59 | 9 | 2 | Generic portal intent may expect integrations Fasti does not offer. |
| `academic calendar` BROAD | 4.53 | 4 | 0 | Query report identifies `google calendar`: poor differentiation at current sample. |
| `studocu` BROAD | 4.73 | 3 | 0 | Includes `studentvue`; tighten intent rather than treating every student-tool query as relevant. |
| `study planner` BROAD, combined two groups | 3.46 | 2 | 0 | Insufficient evidence to reject the generic organic term. |
| `class schedule` BROAD | 0.62 | 1 | 1 | One download cannot establish a reliable winner; actual low-volume query hidden. |
| `college schedule` BROAD | 0.92 | 1 | 1 | Same small-sample limitation. |
| Official keyword TOTAL | **70.55** | **92** | **24** | 4,584 impressions; zero redownloads. Individual rounded spend rows sum to 70.54. |

The search-term export’s official total is **CAD 73.78 / 96 taps / 24 new downloads / 5,008 impressions**. Named `gradekit` and `grade kit` rows account for **17 new downloads from 49 taps and CAD 28.95**. `LOW_VOLUME` rows pool suppressed queries; a broad configured keyword is not proof that the user typed that exact phrase.

**Interpretation:** grade interest is real enough to test; profitable retained demand is unproven. Gradekit’s listing emphasizes school-system connections, including Aeries/HAC/PowerSchool. Fasti should sell manual/weighted grade planning and syllabus-to-workspace value clearly, rather than implying portal compatibility. [Gradekit’s public listing](https://apps.apple.com/us/app/gradekit-track-grades-gpa/id947291514).
