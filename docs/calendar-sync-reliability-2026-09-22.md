# Calendar reliability and weather units — 2026-09-22

## Scope and release status

Implemented locally for testing. This work did not deploy, submit a store build,
or modify a real user's device calendars. Other concurrent workspace changes
must not be swept into a commit without review.

## Changes

- Durable event content revisions survive account sync; native IDs remain device-local.
  Category/time/date edits retain identity history, allowing a stale native copy
  on another device to be rebound to its original event instead of reimported.
- Cloud reconciliation favors the newer content revision, with a deterministic
  equal-revision tie-break. No-op patches do not create revisions. Edits to imported
  device events are included in account sync. Undo/redo and duplicate-review
  decisions carry new revisions rather than replaying an older cloud version.
- Native pulls distinguish absent description/location from an intentional empty
  value. Three-way text reconciliation preserves local edits; explicit clears
  reach the native bridge as empty strings, not undefined.
  Explicit native `null` also means cleared; it is not confused with an omitted
  field. This distinction was confirmed against the iOS plugin's EventKit mapping.
- A stale Fasti revision footer alone is not proof of stale native content: genuine
  external edits must remain importable. History/timestamps distinguish known
  old content from real native changes.
- Conflict dismissal uses stable pair aliases plus date/title aliases, migrates
  identifiable legacy keys, merges account-wide, and no longer evicts permanent
  choices after 300 entries. Snoozes retain expiration times across account sync.
- Today, Calendar, Launch week, event-save warnings, account conflict review and
  weekly review use the shared suppression rules. The overlap sheet offers
  **Remind me tomorrow** and **Never ask again**. Accepted-overlap weeks use the
  deterministic, suppression-aware review instead of resurfacing old AI warnings.
- Recurring writes resume after a bounded batch instead of repeatedly writing the
  first occurrences. The round-trip ledger is cached per sync and flushed once;
  native timeout timers are cleared on settlement.
- Settings → Personalize → Temperature unit selects Celsius or Fahrenheit.
  The preference persists and syncs with the account. Weather chips and details
  use the same formatter; internal forecasts and safety thresholds remain Celsius.
- Overnight native exports resolve the next day's local end time instead of
  adding 24 elapsed hours, preventing a one-hour shift across DST transitions.
- The iOS bridge converts the engine's exclusive all-day end into EventKit's last
  covered second. The real native probe showed that next-day midnight could
  otherwise normalize into an extra covered day. Android retains exclusive ends.
  Reads accept inclusive or exclusive boundaries and retain a multi-day span as
  one canonical event with `endDate`, not competing daily copies of one native ID.

## Regression coverage

Expanded calendar, cloud, native-controller and weekly-review self-tests cover:

- Repeated time/date/category/notes edits followed by stale native IDs and timestamps
  from another device (12 edit/resync cycles, no duplicate creates/deletes).
- Markerless historical matches, genuine native edits, missing vs cleared metadata,
  recurring identity changes, keep-both/ambiguous cases, shared ownership and undo.
- A 43-occurrence update completing over bounded sync runs with 43 native writes,
  without redoing completed occurrences.
- Cloud merge order, equal-revision determinism, description preservation, durable
  undo and duplicate-review choices, preference sync and snooze expiration.
- More than 350 permanent dismissals without eviction; dismissal after changed
  IDs, time/category edits and date changes for stable pairs.
- iOS/Android bridge payloads for absent/empty descriptions and timer cleanup.
- Celsius/Fahrenheit conversion and ignored overlaps excluded from weekly warnings.
- Calendar/schedule tests pass with `TZ=America/Toronto`, `TZ=Europe/Paris`, and
  `TZ=Pacific/Auckland`, including explicit spring/autumn DST overnight and all-day
  boundaries. The new overnight test failed before the fix and passed afterward.

Commands: `npm run lint`, `npm test`, and an isolated `npx vite build --outDir`
temporary-directory build. All passed after the final duplicate-review/undo fix
(exit status 0). The subsequent DST fix was verified with the three-timezone
calendar matrix, TypeScript check and another production build. Logs are in `/tmp/fasti-calendar-reliability-final-tests.log`
and `/tmp/fasti-calendar-reliability-final-build.log` on this machine.
Some self-test imports log a Firebase auth assertion in their non-browser harness;
check process exit and assertion results rather than treating that line as a
production-auth diagnosis. Vite reports the existing large-chunk warning.

## Manual UI verification

The unsigned-in local fixture is `scripts/fixtures/calendar-reliability.html`.
Use a separate localhost port/browser profile; it seeds disposable local events
and a cached forecast, so do not run it in a production-origin session.

- Opened the actual overlap sheet and clicked Never ask again: the warning became
  suppressed and stayed suppressed after reload.
- Switched the actual Settings control from Celsius to Fahrenheit: both compact
  weather displays showed 68°F for 20°C, and the setting persisted after reload.
- Earlier manual pass also checked the weather detail range (50°F–68°F) and
  switching back to Celsius (20°C).

## Native simulator integration — 2026-09-23

`npm run calendar:eventkit:test` compiles a test-only Swift EventKit endpoint and
creates two NEW disposable iOS 18.6 simulators. It runs Fasti's production calendar
engine, production bridge read/write normalization, and production account payload
merge/apply against actual EventKit databases. Only the Capacitor transport is
replaced with sandbox-file requests; cloud delivery is simulated, not live iCloud
or Firebase. Native calendar moves reproduce iOS's calendar-per-color behavior.

The native assertion run passed:

- Different real native IDs on A/B relink to one Fasti identity.
- Stale B calendar after an A edit converges without duplicate records or review.
- Dismissed overlaps and temperature preference survive the account delivery.
- A repeat sync performs no unnecessary native writes.
- Real native metadata edits propagate back to Fasti and the other device.
- Explicit clears in both directions survive native nil/empty normalization.
- Single-day and three-day all-day ranges retain their intended boundaries.
- Weekly events retain one app series and the expected native occurrences.

The run exposed additional real bugs (native-null clears and all-day boundaries),
which now have deterministic regression tests. The harness itself was corrected
to follow the production plugin's EventKit property-assignment order and simulator
timezone. A fresh-simulator install sometimes races OS setup; the runner retries
up to three times. The original simulator and physical phone were not modified.
Created test simulators are shut down and deleted after the run; they contain only
disposable synthetic events. Build/result artifacts remain in the logged temporary
directory. The test command is opt-in and requires Xcode plus iOS 18.6 runtime.

Evidence: `/tmp/fasti-eventkit-integration.log` and the `result.json`/`native-rows.json`
paths printed by that run. The full ordinary suite and isolated production build
also passed after the native fixes.
Final native command completed with exit status 0. Its artifact directory is
`/var/folders/jm/3x2x_fg51nj7m5165s0d2lsc0000gn/T/fasti-eventkit-integration-7EuMzB`.
Both created simulators were removed; the pre-existing simulator was left running.

## Remaining provider-level release checks

The real EventKit integration above does not establish live iCloud/Google network
propagation or a complete Capacitor WebView/permission-dialog flow.
Device inventory during the final check found one available paired iPhone and a
booted iOS simulator, but no available iPad or connected Android device. No app
was installed over the user's phone and no personal calendar was used for tests.
Before release, update both test devices and perform this smoke test with a
disposable calendar and the same test account:

1. Sync one timed event with notes/location. Change category and hours on device A.
2. While device B's native calendar is stale, sync B. Expect one canonical Fasti
   event, latest content, no false duplicate review, and eventual native convergence.
3. Change notes/location directly in Apple/Google Calendar; then explicitly clear
   each. Verify both directions without losing unrelated metadata.
4. Dismiss a real overlap permanently; edit its category/time, sync, restart and
   switch devices. Expect no overlap nag on any of the covered surfaces.
5. Snooze a separate overlap and verify expiration; retain two intentionally
   separate same-name events and confirm neither is collapsed.
6. Repeat with a recurring series and a single-occurrence exception, including
   a timezone/DST boundary and offline recovery.
7. Choose Fahrenheit on A and verify chips/details on B after account sync.

## Boundaries

- Identity history is bounded to the latest 32 distinct shapes. Unknown ambiguous
  events are not destructively guessed to be the same event.
- Old dismissal records already evicted by previous versions cannot be recovered.
- Old clients lack the new revision/suppression behavior; update both devices for
  the complete fix. Client clock skew and provider propagation still merit the
  physical-device checks above.
- Ignoring an overlap suppresses warnings, not the underlying events or actual
  workload. This is not a guarantee that arbitrary calendars can never conflict.
