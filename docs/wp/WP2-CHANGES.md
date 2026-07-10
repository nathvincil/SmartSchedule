# WP2 Changes

Implemented bidirectional shared-event mutation:

- Added `/api/share/mutate` for accepted recipients with edit/delete permissions to mutate the owner's canonical cloud-sync event.
- Enforced the WP2 validation chain: active grant, accepted recipient, no block leak (`410 share_revoked`), edit/delete permission, projected event membership, and non-empty sanitized patch.
- Sanitized recipient patches through the share projection allowlist. Toggle-gated fields (`notes`, `tasks`, `done`, `doneDates`, `undoneDates`, `location`) are mutable only when the owner shared that field family.
- Applied successful mutations to `apps/smartschedule/users/{ownerUid}/sync/state` by updating the JSON payload and bumping a server revision. Deletes also add an `id:{eventId}` tombstone to `deleted.events`.
- Immediately reprojected the mutated owner event set so all accepted recipients converge through the existing `share_events` / `share_tombstones` listener path.
- Wrote `share_audit` records for every mutation and bumped share-update inbox counters for the owner and other accepted recipients.
- Added client helpers in `src/lib/shareSync.ts`: `mutateSharedEvent`, `isSharedEvent`, `canEditShared`, and `canDeleteShared`, with optimistic local update and rollback. A revoked share removes the whole local share slice.
- Registered `share-mutate:test` and added deterministic coverage for validation order, privacy stripping, owner-doc mutation shape, reprojection, audit, notifications, tombstones, and client rollback.

Verification run:

- `npm run share-projection:test`
- `npm run share-grant:test`
- `npm run share-mutate:test`
- `npm run share-store:test`
- `npm run social:test`
- `node --import tsx scripts/planner-v3-self-test.ts`
- `npm run calendar:test`
- `npx tsc --noEmit -p tsconfig.json`

Notes:

- Device-calendar mirroring for shared-in events is intentionally documented separately in `docs/wp/WP2-DEVICECAL-NOTES.md`; touching the native calendar push/pull loop safely is larger than WP2's "minimal touch" threshold.
