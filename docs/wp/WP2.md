# WP2 — Bidirectional edits: recipient → owner canonical, echo-safe

Prereqs: WP0+WP1 landed. Read `docs/sharing-plan.md` §2.3, §3 ("Shares/filters" + "Sync/consistency" edge cases), `docs/wp/WP1-CHANGES.md`. Server-heavy; small client lib work; NO UI.

## 1. `POST /api/share/mutate` (requireAppUser, rate-limited)
Body: `{shareId, eventId, op: "edit"|"delete", patch?: Partial<SchedEvent>}`.
Server validation chain (each failure → specific error code):
1. grant exists, status active → else 410 `share_revoked`.
2. caller ∈ audience.uids (or group member) → else 403 `not_recipient`.
3. permission: edit → `permissions.edit`; delete → `permissions.del` → else 403 `permission_denied` (client shows "view-only share").
4. no block between caller and owner → else behave exactly like 410 `share_revoked` (no block leak).
5. eventId currently ∈ the share's projection (query share_events doc) → else 409 `event_not_in_share`.
6. patch sanitization: ONLY fields in `SHARE_BASE_FIELDS` + granted toggle fields may be patched (import `SHARE_BASE_FIELDS`/`SHARE_TOGGLE_FIELDS` from shareProjection.ts); strip everything else. Reject empty result → 400 `empty_patch`.

Apply: Firestore transaction on the OWNER's sync doc (`apps/smartschedule/users/{ownerUid}/sync/state` — read, locate event by id, apply patch or tombstone-delete following the EXACT merge/tombstone conventions in `src/lib/cloudSync.ts` — read that file's push/merge shape carefully: events array + deletedRecords map + rev fields; mirror what a second device would write so the owner's clients accept it cleanly). Bump the owner-doc revision the same way cloudSync does. Then immediately re-project this owner (reuse WP1 reprojection internals) so all recipients converge. Record an audit entry `share_audit/{autoId}` {shareId, actorUid, ownerUid, eventId, op, at, patchKeys}. Notify: inbox counter + (WP8 later) push to owner AND other recipients.

Concurrency: transaction retries (Firestore native). If the event vanished inside the txn → 409 `event_changed` (client re-syncs that share).

## 2. Client lib (`src/lib/shareSync.ts` extension)
- `mutateSharedEvent(shareId, eventId, op, patch)` → optimistic local update of the `sharedEvents` slice + rollback on non-2xx with a toast-able error string; on 410 remove the whole share locally.
- Editing UI routing rule (used by WP3/EventDetailSheet later): shared-in events with `sharePermissions.edit` route saves through mutateSharedEvent, NEVER through applyChanges. Export a helper `isSharedEvent(e)` + `canEditShared(e)`.

## 3. Device-calendar interplay (client, `src/lib/calendarSync.ts` — MINIMAL touch)
- Shared-in events mirror to the device calendar under label `Shared · {ownerName}` (they already flow if we feed them to the existing push pipeline — DO NOT: keep them out of the owner-editable push set; instead add a read-only mirror pass: push adds/updates/removes for sharedEvents slice, marked in deviceSyncIds bookkeeping with a `share:` key prefix so the pull pass ignores/undoes external edits to them).
- Device-side edit of a view-only shared event → revert on next sync (the mirror pass rewrites it) — no crash, no duplicate.
- If this proves >150 lines of risky change, STOP and instead write `docs/wp/WP2-DEVICECAL-NOTES.md` with the precise integration plan for review — the mirror can ship in WP10.

## 4. Self-tests
- `scripts/share-mutate-self-test.ts` (npm `share-mutate:test`): the full §1 validation chain as a matrix (grant states × roles × permissions × ops → expected codes); patch sanitization (private/unknown/toggle-off fields stripped from patch; toggle-on fields allowed); owner-doc transaction result shape (in-memory: assert event edited/tombstoned exactly like a second-device write); reprojection fan-out after mutate; audit record written; block → 410-shaped.
- Extend `share-store-self-test`: optimistic apply + rollback; 410 removes share locally.

Acceptance: all share tests + social + planner-v3 + calendar-sync tests green; tsc clean; `docs/wp/WP2-CHANGES.md`. Do not commit.
