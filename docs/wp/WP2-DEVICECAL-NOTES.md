# WP2 Device-Calendar Notes

The shared-in device-calendar mirror should ship after review of the existing calendar sync loop. The current WP2 server/client mutation path keeps shared events out of canonical `events`, which is correct for echo safety, but `src/lib/calendarSync.ts` only mirrors canonical local events today.

Recommended integration:

- Add a read-only mirror pass after the existing owner-event push phase that reads `useStore.getState().sharedEvents`.
- Write shared-in native events under a per-owner label such as `Shared · {shareOwnerName}`.
- Store mirror IDs with a `share:{shareId}:{eventId}` key prefix so pull/import code can identify them as read-only shared mirrors.
- On pull, ignore or revert device-side edits for view-only shared mirrors by rewriting the projected shared event on the next sync.
- For edit-permission shared mirrors, do not write into canonical `events`; route detected native edits through `mutateSharedEvent(shareId, eventId, "edit", patch)`.
- On share tombstone, revoke, leave, or block, remove all native events whose key prefix matches that share.
- Keep shared mirrors excluded from cloud sync and owner reprojection forever; they must never become owner-canonical events on the recipient account.

Required tests for WP10/final hardening:

- Shared-in mirror add/update/remove uses stable `share:` keys.
- View-only native edit is reverted without duplicate creation.
- Edit-permission native edit calls the share mutate path and rolls back on `permission_denied`, `event_changed`, or `share_revoked`.
- Owner revoke removes native mirrors.
- Recipient has the same real event in their own calendar and via a share: no destructive auto-merge; keep duplicate warning behavior only.
