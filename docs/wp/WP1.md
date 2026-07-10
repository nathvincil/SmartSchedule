# WP1 — Shares core: CRUD, projection materialization, recipient delivery

Prereqs: WP0 landed (social graph, `requireAppUser`, `/api/config`, rules pattern). Master plan: `docs/sharing-plan.md` §2.2–2.3, §3. Read `docs/wp/WP0-CHANGES.md` for what exists.

**The projection engine is ALREADY BUILT and tested — do not reimplement it.**
`src/lib/shareProjection.ts` exports `ShareFilter`, `projectEventsForShare` (allowlist privacy strip + filter + recurrence clamping), `diffProjection`, `matchesShareFilter`. Server imports it (add to the Dockerfile COPY list + .gcloudignore keep-list: `src/lib/shareProjection.ts`). Its test: `scripts/share-projection-matrix-self-test.ts` (register npm script `share-projection:test` while you're in package.json).

## Firestore collections (flat, server-written, per WP0 style)
- `share_grants/{shareId}` — {ownerUid, audience:{type:"user"|"group", uids:string[], groupId?}, filter:ShareFilter, permissions:{edit:boolean, del:boolean}, autoSync:boolean, status:"active"|"revoked", rev:number, eventCount:number, createdAt, updatedAt, revokedAt?}
- `share_events/{shareId}__{eventId}` — flat doc id `${shareId}__${eventId}`: {shareId, ownerUid, event:ProjectedEvent, updatedAt, rev} (flat collection keeps rules simple: read if participant of shareId — denormalize `recipientUids` array on each doc for the rule check)
- `share_tombstones/{shareId}__{eventId}` — {shareId, eventId, recipientUids, deletedAt}

Rules delta: `share_grants`: read if `request.auth.uid == resource.data.ownerUid || request.auth.uid in resource.data.audience.uids`; `share_events`/`share_tombstones`: read if `request.auth.uid in resource.data.recipientUids || == resource.data.ownerUid`; all writes false.

## Endpoints (all `requireAppUser`, rate-limited, tier-gated per plan §1.5)
1. `POST /api/share/create` — {audience:{uids:[..]| groupId}, filter, permissions, autoSync}. Validate: recipients are ACCEPTED connections (reuse WP0 pairId lookup), not blocked, ≤ limits.maxRecipientsPerShare; free tier: ≤1 active share, no autoSync (403 upsell shape `{error:"upgrade_required", tier:"plus"}`). Creates grant (status active, rev 0, empty projection) + a `shareOffer` inbox notification per recipient (WP0 inbox counters). Returns {shareId}.
2. `POST /api/share/update` — owner only: patch filter/permissions/autoSync; bump rev; if filter changed → reproject (below).
3. `POST /api/share/revoke` — owner only: status=revoked; delete all share_events docs for shareId; write tombstones for every previously-projected eventId; notify recipients.
4. `POST /api/share/leave` — recipient mutes/leaves: remove uid from audience.uids (grant may stay for others); if last recipient → auto-revoke.
5. `POST /api/share/reproject` — body {shareId?|all:true, events: SchedEvent[]} — THE sync entry point. Owner's client sends its CURRENT canonical events (cap 5000, strip to needed fields client-side later; server also accepts and re-strips). For each active autoSync grant of this owner (or the one shareId): `projectEventsForShare(events, grant.filter, {maxEvents: limits.maxEventsPerShare})` → `diffProjection(prevProjection, next)` → batched writes: upsert adds+edits (with recipientUids denorm), tombstone deletes, bump grant.rev + eventCount. Debounce guard: ignore if called <2s since last for same owner (in-memory map). Snapshot grants (autoSync=false) only reproject when body has explicit {shareId} (the "Send update" button).
6. `GET /api/share/mine` — grants I own + grants I receive (join profiles), with rev/eventCount for client sync bookkeeping.
7. `POST /api/share/respond` — recipient accepts/declines a pending shareOffer (accept → uid stays in audience & client starts listening; decline → same as leave).

Prev-projection read for diffing: query `share_events` where shareId == X (collection scan by prefix on doc id or a shareId field index — use the field + `.where("shareId","==",x)`).

## Client lib (NO UI in this WP — `src/lib/shareSync.ts`)
- `startShareListeners(uid)` — for each received grant (from /api/share/mine, cached): `onSnapshot` on `share_events` where `recipientUids array-contains uid` (single listener for ALL shares — efficient) + same for tombstones → merge into store:
  - `mergeSharedEvents(docs)`: events land in a NEW store slice `sharedEvents: Record<string, SchedEvent & {shareId, shareOwnerUid, shareOwnerName}>` — NOT mixed into `s.events` (keeps cloud-sync/reprojection echo-safety trivially: own sync never includes them). Calendar screens read a selector `visibleEvents = events + sharedEvents(not hidden)`. Add the slice + selector + `hiddenShareIds`/`hiddenSharedEventIds` view-state (device-local, NOT cloud-synced — add to the cloudSync exclusion comment).
  - tombstones remove from the slice.
- Owner side: after cloud-sync push completes (hook exists in `cloudSync.ts` push path — call a debounced `pingReproject()` that POSTs /api/share/reproject with current events) — ONLY when the user has ≥1 active autoSync grant (cache from /api/share/mine).
- Store additions in `src/lib/store.ts`: keep minimal & isolated (new keys, no changes to existing reducers). `sharedEvents`, `shareView:{hiddenShareIds:string[], hiddenEventIds:string[]}`, actions `setSharedEvents/removeSharedEvents/toggleShareHidden`.

## Self-tests
- `scripts/share-grant-self-test.ts` (npm `share-grant:test`): create/update/revoke/leave/respond state machine via exported pure helpers (export them from server.ts like WP0 did); tier gating matrix (free 1-share cap, autoSync deny); recipient validation (non-connection 403, blocked 403 disguised per WP0 pattern); reproject diff correctness against an in-memory share_events map (add/edit/move-out→tombstone/move-in); revoke purges + tombstones; debounce guard.
- Store merge test: extend nothing existing — new `scripts/share-store-self-test.ts` (npm `share-store:test`) with the localStorage shim pattern from `scripts/planner-v3-self-test.ts`: mergeSharedEvents in/out, hidden view state, selector excludes hidden, cloud-sync SYNC_KEYS does NOT include sharedEvents/shareView (assert!).

## Acceptance
All three share tests + WP0 social:test + planner-v3 + analytics tests green; tsc clean; Dockerfile/.gcloudignore updated for shareProjection.ts; `docs/wp/WP1-CHANGES.md` written. Do not commit.
