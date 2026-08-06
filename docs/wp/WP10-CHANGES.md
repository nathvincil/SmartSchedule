# WP10 Changes

Implemented WP10 in section order: rotating timetables, holiday breaks, Pomodoro, the richer task model, and the widget data layer.

## 1. Rotating timetables

- Added persistent named rotation cycles with editable names, ordered day labels, anchor dates, weekend skipping, and explicit skipped dates.
- Added cycle CRUD to the existing Zustand store, including hydration normalization and safe deletion: deleting a cycle converts its referenced events to one-time events instead of making them disappear.
- Added cached cycle-day lookup and inverse range expansion. Rotation occurrences enter the existing `expandEvents` pipeline, so Day/Week/Month views, completion scope, conflict detection, notification planning, commute checks, diagnostics, and load calculations use the same occurrence shape as normal recurrence.
- Added the Class schedules & breaks Settings UI and the Event Editor's weekday/cycle-day mode, cycle picker, and day-label picker.
- Added visible cycle-day labels to Today, Calendar day headers, and the widget snapshot.
- Added all new schedule strings in en/es/fr/de/pt.

## 2. Holiday breaks

- Added persistent `Break` ranges and CRUD in the Class schedules & breaks Settings section.
- Factored recurrence exclusion through one `isOccurrenceExcluded` path shared by per-event `exDates` and global breaks.
- Weekly, monthly, yearly, stepped, and rotation occurrences are suppressed inside breaks; one-time events remain visible.
- Global breaks also pause rotation-cycle advancement, so the cycle resumes on the correct day label after a closure.
- Week-health, overload, transition, and conflict calculations ignore break dates.

## 3. Pomodoro

- Added a timestamp-based pure state machine with configurable work, short-break, long-break, and long-break-cycle settings.
- Added persisted timer state and completed-session history, including optional linked event/course identifiers.
- Added a Today entry button, focus-timer sheet, pause/resume/skip/reset controls, background-gap catch-up, and Settings controls.
- Reused the existing local-notification path for work/break completion notifications.
- Completed focus-session dates contribute to the widget streak snapshot.
- Added all new Pomodoro strings in en/es/fr/de/pt.

## 4. Task model

- Extended `EventTask` additively with optional `type`, `progress`, and one-level `subtasks`; legacy `{ id, text, done }` items retain the exact binary behavior and sanitized shape.
- Added task type selection, progress controls/bars, and one-level subtask editing to Event Editor.
- Updated event detail and schedule preview checklists to render percentages/progress bars, type badges, and subtasks while retaining checkboxes for legacy items.
- Updated sanitization, planner context/actions, and cloud merging so rich task fields are bounded, do not recurse beyond one subtask level, and are not flattened during round trips.
- Added all new task strings in en/es/fr/de/pt.

## 5. Widget data layer

- Added the pure `buildWidgetSnapshot(state)` contract with small summaries for streak, Up Next, highest-forgettability event, commute distance/leave-by, current cycle-day labels, and generation time.
- The snapshot calls the real `currentStreak`/`streakInfo`, full-shared-map `upNextSources`/`upNextSourceIds`/`filterUpNextEvents`, `forgettability`, and commute `travelMinutes`/`fastestWithin` paths.
- Added a debounced store subscriber covering all meaningful source state and foreground/periodic refreshes.
- The requested `@capacitor/preferences` package was not present in `package.json`; an install attempt could not reach the npm registry in the managed network. Per WP10's fallback instruction, the implementation uses the repository's existing `WidgetBridge` cross-process App-Group writer and the single key `fasti.widgetSnapshot.v1`; web builds mirror the artifact to local storage for inspection.

## Deferred and scope boundaries

- Pasted/CSV/OCR timetable detection of “Day A” / “Day 1” was deferred as explicitly permitted by §1. Reliable detection needs an import-review affordance that offers cycle creation; guessing in the current OCR/parser path could misclassify dates or ordinary numbered labels.
- The optional “start a focus session for this event” detail-sheet shortcut was deferred. The required Today entry point is complete, and adding a new event-detail action convention was not necessary for the timer contract.
- The actual iOS WidgetKit extension, native bridge implementation/App Group entitlement, and Android App Widget provider remain the IDE follow-up required by §5. This WP intentionally implements only the shared data contract and writer call.
- The WP10 implementation did **not** edit `ios/App/App.xcodeproj/project.pbxproj`, add an Android Gradle module, or change `.env.local`, `src/lib/tiers.ts`, `src/lib/shareProjection.ts`, or `src/lib/calendarSync.ts`. Unrelated pre-existing worktree changes in those files were preserved.

## New files

- `src/lib/rotation.ts`
- `src/components/ClassScheduleSettings.tsx`
- `scripts/rotation-self-test.ts`
- `src/lib/pomodoro.ts`
- `src/components/PomodoroTimer.tsx`
- `src/components/PomodoroSettings.tsx`
- `scripts/pomodoro-self-test.ts`
- `src/lib/widgetSnapshot.ts`
- `scripts/widget-snapshot-self-test.ts`
- `docs/wp/WP10-CHANGES.md`

## Self-tests

- New `rotation:test` / `scripts/rotation-self-test.ts`: weekend and holiday skipping, wraparound, long anchors/cache stability, inverse dates, rotation expansion, overlap participation, recurring break suppression, global-break cycle pausing, and week-health exclusion.
- New `pomodoro:test` / `scripts/pomodoro-self-test.ts`: work/break sequencing through the long break, timestamp catch-up across background gaps, and pause/resume accounting.
- New `widget-snapshot:test` / `scripts/widget-snapshot-self-test.ts`: fixture assembly via real selectors/heuristics, full shared-map Up Next, commute agreement, focus-backed streak, cycle label, payload under 2,500 bytes, and empty state.
- Extended `event-appearance:test` / `scripts/event-appearance-self-test.ts`: exact legacy task shape plus rich-task clamping, preservation, and one-level nesting enforcement.
- All three new pure-module tests are wired into `pretest`, so they run in the default `npm test` and `npm run verify` chain.

## Final verification

- `npm run i18n:test` — **PASS** (exit 0). Final line: `i18n self-test passed (1082 literal keys)`
- `npx tsc --noEmit` — **PASS** (exit 0). Final line: `(no output)`
- `npm run verify` — **PASS** (exit 0). Final line: `TOTAL: 18,432 scenarios, 406,606 assertions, 0 network calls`
