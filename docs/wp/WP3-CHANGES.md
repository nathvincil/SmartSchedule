# WP3 Hub Changes

Implemented the first People Hub surface behind the remote `sharing.enabled` flag:

- Added the `people` bottom-tab key and wired the tab to stay invisible unless `/api/config` enables sharing.
- Added `src/screens/PeopleScreen.tsx` with handle/user-id search, connection requests, accepted people, outgoing pending rows, owned shares, received shares, hide/leave/revoke/send-latest actions, and a share scope sheet.
- Added share scope controls for presets, categories, imports, date range, time window, opt-in private details, edit/delete permissions, and Plus-gated auto-sync.
- The share sheet previews the exact client/server projection via `projectEventsForShare`, so users see how many events and which first few events will leave their calendar before creating a share.
- Added `src/lib/shareScope.ts` helpers for preset mapping, import/category filter conversion, deterministic summaries, category counts, and stable owner accents.
- Added `src/lib/sharingConfig.ts` to fetch and cache server flags without exposing sharing UI when the server disables it.
- Updated Firestore rules so recipients can read their `share_offers`; all share writes and audit logs remain server-only.

Verification:

- `npm run share-hub:test`
- `npm run share-projection:test`
- `npx tsc --noEmit`

Remaining gated work:

- WP4-WP7 server/model foundations are now implemented behind their own remote flags; the People Hub stays safe because those flags remain disabled until the durable client surfaces are ready.
- Remote push and shared-in device-calendar mirroring remain separate work packages.
