# WP0 — Sharing foundations (server + rules)

You are implementing Work Package 0 of the Fasti sharing feature. Master plan: `docs/sharing-plan.md` (read it first — especially §2 Architecture, §3 Edge cases, §4 Tests). This WP is **server + rules + shared types + self-tests only**. NO client UI.

## Repo conventions (mandatory)
- Server is ONE file: `server.ts` (Express on Cloud Run, Firestore via `@google-cloud/firestore` Admin — see existing helpers `quotaStore()`, `verifyFirebaseIdToken`, `trustedRequestContext`, `rateLimit`, collection helpers like `serverEntitlementCollection()`). Follow those exact patterns: memory-map fallbacks when Firestore is absent (`ALLOW_UNAUTHENTICATED_API=1` test mode), `cleanPortalText`-style sanitizers, `isoNow()`, `hashId()`.
- Types shared with the client go in `src/lib/types.ts` (append, never modify existing types).
- Self-tests: `scripts/<name>-self-test.ts`, run with tsx, `process.env.PORT="0"; process.env.ALLOW_UNAUTHENTICATED_API="1";` then `await import("../server.ts")` and test EXPORTED pure functions + in-memory paths (see `scripts/analytics-self-test.ts` and `scripts/planner-v3-self-test.ts` for the style). Register npm script in package.json (pattern: `"social:test": "tsx scripts/social-graph-self-test.ts"`). Deterministic — no network, no real Firestore.
- `npx tsc --noEmit -p tsconfig.json` must stay clean. NO new npm dependencies. Never touch billing/entitlement/planner code paths.
- All new Firestore collections live under `apps/smartschedule/` namespace (admin SDK: the existing code uses top-level collection names like `analytics_events` — for sharing use prefixed names: `social_profiles`, `social_handles`, `social_contact_index`, `social_connections`, `social_inbox`, `share_config` — flat collections, NOT subcollections, matching the existing flat-collection style).

## Deliverables

### 1. Firestore rules delta (`firestore.rules`)
Add read rules per plan §2.6 for: `social_connections/{pairId}` (read if `request.auth.uid == resource.data.a || == resource.data.b`), `social_inbox/{uid}` (owner read). ALL new collections: `allow write: if false` (server-only writes via Admin SDK, which bypasses rules). `social_profiles/{uid}`: public fields readable by any signed-in user (displayName, handle, photoRef only — enforce by storing ONLY public fields there). `social_contact_index`, `social_handles`: no client access.

### 2. Server auth middleware for app users
`async function requireAppUser(req, res, next)` — extracts Bearer token, `verifyFirebaseIdToken`, attaches `{uid, email, tier}` to `res.locals.appUser`; 401 on failure. Tier comes from the verified token flow + existing entitlement lookup (`trustedRequestContext` already resolves tier — reuse it and require `source === "firebase"`).

### 3. Endpoints (all `requireAppUser`, all rate-limited)
- `GET /api/config` — public app config: `{ok, sharing:{enabled:false, chat:false, groups:false, proposals:false, plannerChat:false, icsFeed:false}, limits:{maxRecipientsPerShare:50, maxEventsPerShare:2000, maxActiveSharesFree:1}}`. Values from a `share_config/global` Firestore doc with these defaults when absent (env-independent kill switch). Cache 60s in memory.
- `POST /api/social/profile` — upsert own profile `{displayName(≤60), handle?(3-20, [a-z0-9_], unique via social_handles transaction; releasing old handle), photoRef?(≤200)}`. Returns profile.
- `GET /api/social/profile/:handleOrUid` — resolve public profile.
- `POST /api/social/contacts/match` — body `{hashes: string[≤500 sha256 hex]}` → upsert caller’s OWN hashes? NO — two ops: `register` (body `{myHashes}` → write `social_contact_index/{hash}→{uid}` for caller’s own email/phone) and `match` (body `{queryHashes}` → return `[{hash, uid, profile}]` for hashes that resolve to users who have registered). Single endpoint with `{register?, query?}`. Privacy: never echo unmatched hashes’ owners; cap 500/query.
- `POST /api/social/connect` — `{toUid | toHandle}` → create/update `social_connections/{pairId}` (pairId = sorted uids joined `_`): pending (requestedBy=caller). Idempotent; if reverse-pending exists → auto-accept. Self-connect → 400. Blocked (either direction) → 403 **with the same response shape as success-pending** (no block leak — plan §3).
- `POST /api/social/respond` — `{pairId, action: accept|decline|block|unblock|remove}` with the state machine from plan §3 (block severs, unblock ≠ restore, decline deletes pending).
- `GET /api/social/connections` — caller’s connections with profiles + status (never expose that the other party blocked them: a `blocked_by_other` connection is simply ABSENT from the caller’s list).
- Update `social_inbox/{uid}` counters (`pendingRequests`) transactionally on connect/respond.

### 4. Types (`src/lib/types.ts` — append)
`SocialProfile`, `SocialConnection` (client-facing: `{pairId, otherUid, status:"pending_in"|"pending_out"|"accepted", profile}`), `SharingConfig` (the /api/config shape).

### 5. Self-tests
- `scripts/social-graph-self-test.ts` (npm: `social:test`): pairId determinism; connect→pending; reverse-connect auto-accept; decline; block hides + 403-shaped-as-pending; unblock ≠ restore; remove; self-connect 400; handle uniqueness + release; contact hash register/match + cap; profile sanitization (oversize fields clipped); inbox counters. Use the in-memory fallback maps (no Firestore) — export the pure state-machine functions from server.ts (e.g. `export function applyConnectionAction(...)`) so tests hit real logic.
- Extend nothing else; existing tests must stay green.

## Acceptance
`npm run social:test` green; `npx tsc --noEmit` clean; `npm run analytics:test && npm run billing:test` still green; rules file parses (`firebase deploy --only firestore:rules --dry-run` NOT required — just keep syntax valid); write `docs/wp/WP0-CHANGES.md` summarizing what you built + any deviations.
