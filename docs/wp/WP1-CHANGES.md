# WP1 Changes

Implemented the shares core package:

- Added server-owned share grant, share event, tombstone, and internal offer handling in `server.ts`, backed by flat Firestore collections with in-memory helper exports for deterministic tests.
- Added authenticated, rate-limited `/api/share/*` endpoints for create, update, revoke, leave, reproject, mine, and respond.
- Reused `src/lib/shareProjection.ts` for all projection/filter/diff work; server code imports it directly and never reimplements projection semantics.
- Enforced WP1 recipient validation against accepted WP0 social connections, blocked-recipient disguise, Free-tier one-share and no-auto-sync gates, max recipient and event caps, owner-only grant updates/revokes, recipient leave, pending share-offer accept/decline, revoke purges, tombstones, and owner reproject debounce.
- Materialized projections to `share_events` with denormalized `recipientUids`; delete/move-out/revoke paths write `share_tombstones`.
- Tightened delivery so pending recipients only receive share offers. `share_events.recipientUids` is derived from accepted offers, and accepting a share attaches that recipient to existing materialized docs.
- Added `src/lib/shareSync.ts` for recipient listeners, shared event/tombstone store merges, share-offer cache refresh, share metadata caching, and owner-side debounced `/api/share/reproject` pings after cloud-sync pushes.
- Added isolated store state for `sharedEvents` and local `shareView` hide state, plus `selectVisibleEvents`, `setSharedEvents`, `removeSharedEvents`, and `toggleShareHidden`.
- Kept shared-in events out of canonical `events` and cloud sync; updated the cloud-sync exclusion comment and test internals.
- Updated Firestore rules for participant reads on `share_grants`, `share_offers`, `share_events`, and `share_tombstones`; client writes remain denied.
- Added `src/lib/shareProjection.ts` to the Dockerfile copy list and `.gcloudignore` keep-list.
- Registered `share-store:test` and extended `share-projection:test` with grant state-machine assertions.

Verification run:

- `npm run share-projection:test`
- `npm run share-store:test`
- `npm run social:test`
- `npm run planner-v3:test`
- `npx tsc --noEmit`
- `npx esbuild server.ts --bundle --platform=node --outfile=/tmp/fasti-server-share-check.js --format=esm --target=esnext --packages=external`
- `npm test`

Notes:

- `share-store:test` prints a Firebase Auth initialization warning under Node, but the test completes and exits 0.
- No commit was made.
