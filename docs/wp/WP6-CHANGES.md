# WP6 Group Changes

Implemented the gated group model foundation:

- Added group and invite record types, memory stores, Plus+ create gating, invite tokens, join/leave/kick/disband flows, and group-share backfill/purge behavior.
- Added server routes behind `sharing.groups`: `/api/group/create`, `/api/group/invite`, `/api/group/invite/preview/:token`, `/api/group/join`, `/api/group/leave`, `/api/group/kick`, and `/api/group/disband`.
- Group shares now auto-accept current group members and do not create misleading pending offers.
- Joining a group backfills active group shares and materialized projections; leaving or being kicked removes the recipient and writes tombstones.
- Added Firestore rules for future durable `share_groups` reads by members only; invites remain server-only.
- Added `scripts/share-group-self-test.ts` and `npm run share-group:test` covering tier gates, invite preview privacy, join, group share projection, kick purge, tombstone write, owner leave, and disband.

Important rollout note:

- Group routes are implemented as a gated model foundation. Keep `sharing.groups` disabled in production until durable persistence and the group UI are completed.
