# Event room / classroom implementation

Status: implemented locally, not deployed or submitted. September 28, 2026.

## Intended behavior

An event has an optional `room` distinct from its `location` (address or venue).
For example, `H-820` is the room and `1455 De Maisonneuve Blvd W` is the address.
Room codes must not be used for directions, geocoding, or weather lookup.

- Event creation and editing expose a translated Room / classroom field, including clearing it.
- Event cards, event details, Today, and Up Next show the room when supplied.
- AI planner context and schemas support reading, creating, editing, and clearing rooms; change previews show the old and new values.
- Schedule/grid and syllabus extraction retain per-meeting rooms. A course lecture room is not assumed to be an exam room.
- Schedule revision review includes room changes, protects personal overrides, and does not erase a known room simply because a new import omits it.
- Sharing uses the existing location-visibility permission for rooms too.
- Device calendar exports retain the address in native location and round-trip the room through a JSON-encoded line in the existing Fasti notes footer. Explicit room clears are distinct from absent metadata.
- Room-only edits participate in sync dirty checks, revisions, and content signatures. They do not create a new event identity.
- Widget snapshots contain the room and a room-first display-only place label. iOS Home Screen, Lock Screen accessories/Live Activity, and Android widgets consume these labels.

## Verification performed

- Full `npm test` regression suite passed after fixing an optional-field compatibility issue; subsequent targeted suites covered the final room changes.
- `npm run lint` and `npm run event-room:test` passed after the final edits.
- Calendar sync, cloud sync, shared proposal, widget snapshot, native widget, course, and planner preview tests passed.
- Calendar tests exercise room creation, room-only changes, native edits, repeated sync, and explicit clears without duplication or note contamination.
- Cloud tests exercise explicit clear precedence in both merge directions.
- Manual browser fixture uses the real editor, room card, and planner preview: edited, saved, reopened, and cleared a room successfully.
- A paid live-model smoke test using synthetic text and repository schemas passed French `local`, English `room`, different rooms per meeting, unknown-room omission, and a room-only planner edit without changing time/address.
- Web production build passed into `/tmp/fasti-room-web-build` (no release assets published).
- Android `:app:compileDebugJavaWithJavac` passed.
- iOS workspace simulator build of the FastiWidgets scheme, including its host app, passed with signing disabled.

## Reproduce

```sh
npm run event-room:test
npm run lint
npm test
```

Browser fixture: `/scripts/fixtures/event-room.html` on a local Vite server.
Optional live-model check: `node --import tsx scripts/event-room-model-smoke.ts`.
The latter requires configured model credentials and incurs inference usage; it does not call production app endpoints or modify user data.

## Limits and release follow-up

- Native compilation and payload tests are not a visual test on a physical device. Home/Lock Screen placement and real iCloud propagation still need device validation.
- The live-model test was synthetic text, not a fresh photo/PDF upload through the production import endpoint.
- Existing ambiguous room codes stored as locations are not blindly migrated. Explicitly labelled room/local values can be normalized during import.
- Release requires the backend/schema changes, web bundle, and new iOS/Android binaries for the native widget rendering changes. No deployment, submission, install, or commit was performed for this task.
- Preserve unrelated work already present in the shared working tree when preparing a release.
