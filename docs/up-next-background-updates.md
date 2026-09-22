# Up Next background updates

## What changed

Home/Lock Screen WidgetKit widgets now resolve events using `entry.date`, not
the clock at render time. The provider supplies deduplicated starts/ends for up
to 32 events over seven days, including an empty entry after the last event.
Epoch timestamps avoid interpreting saved event times in a new device timezone.

The Lock Screen card/Dynamic Island is an ActivityKit Live Activity, not a
WidgetKit timeline. `TimelineView` does not schedule ActivityKit state changes
while the app is suspended. A `.token` activity now registers its privacy-filtered
queue and FCM/ActivityKit tokens with the authenticated API. Cloud Tasks dispatches
ActivityKit updates at event boundaries. The handler resolves the latest state at
dispatch time; old revisions are ignored after edits/deletion. `staleDate` stops
presenting a frozen zero countdown when an update is late.

## Release requirements — not optional

1. Deploy the API containing `/api/widgets/event-activity` and its internal worker.
2. Provision a **dedicated** Cloud Tasks queue named `fasti-live-activity` in the
   API's project/region (or set `LIVE_ACTIVITY_QUEUE`). Do not use the upload queue:
   slow extraction jobs must not delay time-sensitive event updates. Configure
   bounded retries (e.g. 5 attempts / 15 minutes) and appropriate concurrency.
3. The existing Cloud Run identity must have Cloud Tasks enqueue, Firestore and
   Firebase Messaging access. Existing `SERVICE_URL` and secret-backed
   `EXTRACT_WORKER_KEY` configure authenticated internal dispatch.
4. Enable Firestore TTL on `event_live_activities.expireAt` in the API database
   (`smartschedule`, unless `FIRESTORE_DATABASE` overrides it). Tokens and the small
   event queue must remain server-only; current Firestore rules deny client access.
   Records are removed on normal completion and account deletion; TTL cleans up
   abandoned activities. Never log the tokens or event payloads.
5. Install a newly built iOS app **and its widget extension**, with the updated
   web bundle. An OTA/web-only deployment cannot change native ActivityKit code.
6. Verify on a signed-in physical iPhone with FCM/APNs registered and Live Activities
   enabled. Device token delivery and closed-app APNs delivery are not established
   by a simulator build or the pure timing tests.

No alert/sound/chat badge is included in ActivityKit pushes. The snapshot sent to
the service includes only Up Next-visible events, not other private calendar data.
An unauthenticated app can still use local WidgetKit timelines, but the background
ActivityKit update endpoint requires authentication.

## Verification

- `npm run widget-snapshot:test`: snapshot tests and server boundary/revision tests.
- `npm run widget-native:test`: executes the actual Swift event selection code.
- `npm run lint` and an iOS workspace build (not only the `.xcodeproj`).

Simulator-only manual fixture: build Debug with `FASTI_ALLOW_SIMULATOR_BUILD=1`,
install the signed simulator `.app`, then run
`node scripts/widget-simulator-boundary-fixture.mjs <simulator-uuid>`.
Keep its backup path. Launch using
`SIMCTL_CHILD_FASTI_WIDGET_QA=1 xcrun simctl launch <simulator-uuid> com.getfasti.app`
to reload the test timeline without starting the web app or writing account data.
Terminate Fasti, return to the Home Screen, and observe the printed event times.
Restore the original preferences with the fixture's `--restore <backup.json>`
option, then use the same QA launch to reload them. The QA launch branch is
compiled only for Debug simulators, never a device/release build.

Physical-device release gate: create three short test events with a gap and a
back-to-back boundary; background/lock Fasti before the first ends. Check Home
Screen, Lock Screen and all Dynamic Island presentations across both boundaries.
Upcoming events must show start/end times and location; countdown begins only
during the event; after the last event the activity is dismissed. Repeat with
edits/deletion, an overlapping event, navigation arrows, and airplane mode followed
by reconnecting. Do not send test notifications to real contacts.

Apple controls WidgetKit refresh and push delivery. Network loss, throttling, or
the ActivityKit lifetime limit can delay/stop updates; this is not a promise of
an always-running or exactly-on-the-second background process. Existing activities
without push support are replaced when the updated app next synchronizes.

References:
- https://developer.apple.com/documentation/ActivityKit
- https://firebase.google.com/docs/cloud-messaging/customize-messages/live-activity

## Verification record — September 21, 2026

- TypeScript check, widget snapshot tests, server scheduler tests and native Swift
  selection tests passed. Simulator Debug and unsigned iPhone Release builds passed.
- Manually observed two medium Home Screen widget instances on iOS 18.6 Simulator
  **with Fasti terminated**: QA CURRENT countdown → ENGR332 LEC QA with start/end
  times and QA room → countdown when ENGR332 starts → QA FINAL countdown at the
  back-to-back boundary → “No upcoming events” after the last event. No intervening
  app launches or reload requests during those observed transitions.
- Simulator fixture preferences were backed up and restored. No real calendar
  events or contact messages were created for this test.
- Not yet verified: physical-iPhone ActivityKit/APNs delivery while locked.
- Provisioned the dedicated `fasti-live-activity` queue (20 dispatches/second,
  20 concurrent dispatches, at most 5 attempts over 15 minutes). Firestore TTL on
  `smartschedule.event_live_activities.expireAt` is ACTIVE. Existing service identity has access;
  no IAM permissions were expanded.
- Production catalog verification passed. Two stale test contracts were corrected:
  retention completion now asserts the existing border/pulse, and local chat
  notification delivery asserts the chat ID used for routing. `npm run verify`
  passed, including the whole-app gate (18,428 scenarios / 406,608 assertions in
  that gate). These automated checks are not a substitute for physical-phone QA.
- Actual server current/upcoming/end payloads decode successfully using the
  production Swift `ContentState` declaration.
- Built and installed the signed app plus widget extension on the connected
  iPhone 17 Pro Max, including the newly built web bundle; launch succeeded.
- The first physical registration revealed that Swift creation timestamps may
  include fractional milliseconds. The expiry task name was invalid, leaving a
  partially scheduled registration. Boundary task timestamps now round upward to
  integer milliseconds, with a regression test for fractional native clocks.
- Corrected API `smartschedule-api-00276-ned` passed candidate health/negative-auth
  probes and now serves 100% of production traffic. Prior pre-task revision
  `smartschedule-api-00272-7x4` remains a rollback target. No store submission made.
- Physical-phone registration returned HTTP 200; its Firestore registration is
  marked scheduled and its remaining boundary/expiry tasks exist. A background
  worker request completed with HTTP 200. This proves server-side dispatch, not
  visual APNs delivery or an exactly-timed Lock Screen transition.
- iPhone Mirroring setup was authorized, but its connection is unstable. Physical
  Lock Screen/Dynamic Island delivery still requires verification.
