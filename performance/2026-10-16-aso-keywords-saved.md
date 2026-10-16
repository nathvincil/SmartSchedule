# Organic App Store keywords saved — 16 October 2026

**All six existing iOS localizations have updated keyword fields saved in App Store Connect version 1.7.24.** State: Prepare for Submission; manual release; no build attached or submitted. Live version 1.7.23 remains unchanged. Keywords will become public with the next approved app release; this is not a completed store release.

The user authorized implementation after the research. The live 1.7.23 keyword field was disabled, so an editable 1.7.24 draft was created to save the changes. No app binary, backend, screenshot, title, subtitle, price or campaign was changed.

## Selection and evidence

RespectASO v2.21.1 was checked directly. The original research covers 214 keyword-country records; an additional 18 Portuguese/Brazilian records were researched before the final save (232 total across eight storefronts). Its popularity/difficulty values are model estimates, not measured organic search volumes or promises of ranking.

- US: remove duplicate student/study; add tracker/calculator/scanner. RespectASO US estimated popularity/difficulty: schedule scanner 49/13, calendar scanner 76/29, grade tracker 75/35, GPA calculator 79/38. Preserve existing visible schedule/study coverage.
- Canada: remove repeated import and use scanner rather than scan, matching the researched phrases. RespectASO Canada calendar scanner 77/22.
- France: remove repeated étudiant/agenda; add scolaire/fiches. France agenda scolaire 74/34; fiches de révision 53/27.
- Germany: remove repeated studium/noten; add Karteikarten/Lernplan. Notenrechner remains excluded until German grading-scale behavior is verified.
- Spain: remove repeated horario/estudiantes; add agenda/escolar, tasks and exams. Spain agenda escolar 61/31.
- Portuguese: remove repeated horário/estudantes; add escolar and flashcards. Portugal horário escolar 66/21, flashcards 74/41; Brazil horário escolar 71/29, flashcards 83/46. Only the existing pt-PT localization was edited; no new pt-BR localization was created.

## Saved field limits

| Locale | Characters | UTF-8 bytes |
|---|---:|---:|
| en-US | 92 | 92 |
| en-CA | 100 | 100 |
| fr-FR | 89 | 91 |
| de-DE | 86 | 87 |
| es-ES | 92 | 93 |
| pt-PT | 79 | 81 |

Both character counts and UTF-8 bytes are at most 100; terms are deduplicated against each locale’s unchanged visible metadata. [Exact six-locale keyword plan](/Users/nathvincil/Desktop/SmartSchedule/marketing/appstore-keywords.json). [Remote read-back evidence](/Users/nathvincil/Desktop/SmartSchedule/performance/keyword-research-2026-10-16/keyword-application.json). [Portuguese follow-up evidence](/Users/nathvincil/Desktop/SmartSchedule/performance/keyword-research-2026-10-16/respectaso-portuguese-followup.csv).

## Verification and release handoff

App Store Connect API independently read back all six exact keyword fields, checked the target remained Prepare for Submission, confirmed no build attached and confirmed the live version’s keywords remained unchanged. Other inherited version metadata was compared before/after and matched. Browser verification confirmed the 1.7.24 draft and US/Canadian keyword values. The existing listing validator passed for all five local publishing manifests; each tracked manifest diff contains only its keyword field. Canada is recorded in the dedicated six-locale keyword plan and in the remote draft.

The native project/package version remains 1.7.23. No unrelated app/native/workbook changes were committed or included in a build. Before any later upload or submission, follow the repository release inventory, clean-commit and artifact/backend verification requirements. Use version 1.7.24 explicitly for its metadata; do not invoke publishing scripts with the old default version.

Start the 28-complete-day ASO measurement window after public release/indexing, not today’s draft save. Compare App Store Connect search-source acquisition by storefront and repeat RespectASO rank observations; measure downstream accepted imports and paid value separately. App Store Connect does not provide organic downloads for each individual keyword in the collected report.

[Open the saved App Store Connect draft](https://appstoreconnect.apple.com/apps/6775917727/distribution/ios/version/inflight).
