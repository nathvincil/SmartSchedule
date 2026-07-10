# WP0 Changes

Implemented the sharing foundation package:

- Added server-owned social Firestore rules for the flat collections used by the server: profiles, connections, inbox, handles, contact index, and share config. Client writes are denied; profile reads are signed-in public; connection/inbox reads are participant/owner scoped.
- Added `requireAppUser` and authenticated, rate-limited endpoints for `/api/config`, social profile upsert/resolve, contact hash register/match, connect/respond, and connection listing.
- Added flat Firestore-backed storage with in-memory fallbacks for profiles, handles, contact index, connections, inbox counters, and share config defaults.
- Added exported pure social graph helpers for deterministic self-tests: pair IDs, profile/handle sanitization, contact matching, connection actions, list visibility, and inbox counters.
- Added shared client-facing `SocialProfile`, `SocialConnection`, and `SharingConfig` types.
- Added `src/lib/social.ts` for client-side contact normalization and SHA-256 hashing.
- Added `scripts/social-graph-self-test.ts` and `npm run social:test`.
- Added the share privacy/projection engine and wired `scripts/share-projection-matrix-self-test.ts` into `npm run share-projection:test` and the default `npm test` chain.

Verification run:

- `npm run social:test`
- `npm run share-projection:test`
- `npx tsc --noEmit -p tsconfig.json`
- `npm run analytics:test`
- `npm run billing:test`

Notes:

- `social:test` uses `node --import tsx` instead of the `tsx` CLI entrypoint because the managed sandbox intermittently rejects `tsx`'s IPC socket listener. It still runs through the project `tsx` loader and adds no dependency.
- The projection engine is allowlist-based. Future event fields are private by default; owner OS-calendar events require an explicit `includeDeviceEvents` filter; shared-in events from other Fasti users are never re-shared.
