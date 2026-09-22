# Calendar identity and duplicate-review verification

Scope: Apple/device-calendar ↔ Fasti duplication, repeated synchronization, and device changes. Changes are local/testing only; no store submission, production deployment, or modification of the user's real calendar was performed.

## Implemented

- New ordinary exports carry an exact Fasti event-ID footer. Shared exports use an exact share-ID/event-ID footer. Reconciliation can reconnect renamed/moved marked events when native identifiers change.
- Legacy unmarked entries use conservative title/time matching against actual recurring occurrences. Multiple candidates require review; a separate native entry still present on the device is not assumed stale. Lecture/tutorial distinctions are checked before fuzzy matching.
- Shared matches update recipient-side device linkage, not the owner's event record. Native edits cannot bypass shared-event approval.
- Cleanup requires a successful calendar read and live identity evidence. Personal notes, pending edits, tasks, and dependencies are retained for review. Failed primary/confirmation reads do not justify deleting mirrors.
- Merging one occurrence retains links for other dates. Per-occurrence native observations prevent creating one missing date from overwriting a recurring event's time on the next read. A sliding read window does not reset its original anchor.
- Review offers an immediate undo before native synchronization resumes. Choosing calendar content retains the original Fasti ID, course association, and tasks; dependencies are redirected and restored by undo. Keeping two records that previously shared a native identity gives the personal copy an independent export and preserves the explicit separation choice.
- New native observation data stays local: it is excluded from cloud payloads, shared payloads, AI-edit fields, and generic event-detail rendering.
- Review/undo labels are translated in all five supported languages. Confirmation transitions restore keyboard focus.

## Verification completed

- `npm run calendar:test`: 72 scenario functions, including the COEN 352 screenshot pattern, ENGR 233 shared occurrences, three successive simulated native-ID changes, renamed/moved appointments, 15-minute schedule differences, repeated reads, failed reads, retained personal edits, separate native events, recurring anchors, and review/undo/dependency handling.
- `npm test`: full configured regression pipeline passed. This includes cloud, sharing, calendar, recurrence, planner, notifications, and other existing application suites.
- `npm run lint`: TypeScript check passed.
- `npm run build:vite`: application/server build passed.
- `git diff --check`: passed.
- Manual browser interaction with the actual `CalendarMatchPrompt` and real store: keep Fasti, use calendar content, keep both, Done, undo, and shared-review approval restrictions. A 390 × 844 viewport was visually inspected. No backend account or native calendar was connected to the fixture.

The isolated visual fixture is `scripts/fixtures/calendar-review.html`. Run Vite on a separate unused local port and open that path. The fixture sets synthetic browser-local state; do not use a port/origin containing a real signed-in test session. It is not an application build entry point.

## Remaining release verification

Physical iPhones and the iPad were listed as unavailable during this task. Simulated native adapters do **not** prove EventKit/iCloud or Android CalendarContract behavior on hardware. A physical-device pass remains necessary before production rollout:

1. Use an isolated test account/calendar. Add a single appointment, a recurring course, and an accepted shared course.
2. Sync on device A, then device B, then A again. Repeat without edits: event counts and course times must remain unchanged; no duplicate conflicts should appear.
3. Rename/move the appointment in Apple Calendar; sync again and verify the same Fasti record changes, without an extra copy.
4. Verify the original recurring anchor, end date, excluded dates, and untouched historical occurrences after repeated syncs.
5. Test an ambiguous pair and a mirror with pending notes. Confirm there is no write before a choice, undo restores both versions, and keep-both produces two independent entries.
6. Deny/revoke calendar permission and retry after restoring permission. Existing Fasti content must not disappear on a failed read.
7. Repeat shared-owner approval and recipient/device-sync checks, then the equivalent Android scenarios.

Do not treat this report as confirmation that historical production data has already been repaired: the new reconciliation must run in a build containing these changes.
