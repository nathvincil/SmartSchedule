# Fasti Sharing, Hub & Chat — Master Implementation Plan

Status: APPROVED-DRAFT v1 · Owner: Nath · Agents: Claude (architect/review/integration) + Codex (primary implementation)
Scope: cross-platform calendar/schedule sharing (1:1 + groups), permissioned real-time bidirectional edits, reschedule proposals, People Hub, iMessage-grade chat, planner-in-chat (Pro), non-Fasti recipient flows, push notifications.

---

## 0. Ground truth this plan is built on (verified in code)

| Foundation | State today |
|---|---|
| Identity | Firebase Auth (Google + Apple), server verifies ID tokens → uid (`server.ts verifyFirebaseIdToken`) |
| Per-user cloud data | `apps/smartschedule/users/{uid}/sync/state` Firestore doc, client `onSnapshot` realtime, transactions, tombstones w/ 90d TTL, device ids, merge+repair pipeline (`src/lib/cloudSync.ts`) |
| Security rules | Owner-only subtree; everything else denied (`firestore.rules`) |
| Event provenance | Events already carry `importJobId/importLabel/importCategory`, `origin:"device"`, `seriesKey`; **planner-v3 client preserves unknown fields** → share provenance fields round-trip on already-shipped clients |
| Device-calendar sync | Two-way, `deviceDirty`/revision/tombstone machinery, per-device (never cloud-synced) |
| Server | Express on Cloud Run, Firestore admin, quota + tier enforcement, deploys in minutes |
| Push | **LOCAL notifications only** — remote push (FCM/APNs) must be added (native → app build) |
| Deep links | **No AASA/universal links yet** — must be added (native → app build) |
| ICS | none — build for Pro→non-user delivery |
| Web app | full app at getfasti.com/app + static site — hosts share-link landing |
| Overlap | overlap detection exists in-app (OverlapFixSheet) — reuse for “propose reschedule” |

**Build reality (honest):** Hub screen, chat UI, contacts permission, push plugin, universal links are client/native → this feature requires new app builds (planner-v3 “no more builds” was planner-scoped). Mitigation: every sharing/chat surface is built **server-configurable** (feature flags, server-driven cards, v3-style generic payloads) so post-launch iteration is server-side.

---

## 1. Product spec (what the user gets)

### 1.1 Sharing
- Share “my schedule” to 1 person, several people, or a group.
- **Granular scope**: filter by import (e.g. only “Work shifts” import), category, date range, time window, plus explicit include/exclude of individual events. Presets: “Everything”, “Work only”, “School only”, “Custom”.
- **Modes**: one-shot snapshot (send once) or **auto-sync** (live: future edits/additions matching the filter flow automatically).
- **Permissions per share**: view-only | can-edit | can-edit+delete. Owner can change scope/permissions or revoke at any time; revocation removes shared events from recipients (their own copies/annotations survive as local “detached” copies only if they explicitly “keep a copy”).
- **Privacy stripping (always, non-negotiable)**: `payRate`, `commission`, `actualPayReceived`, `workProfileId`, `notes` (unless “include notes” toggled), `image`, tasks (toggle), money-linked metadata never leave the owner.
- Recipient sees shared events **merged into their calendar** with owner-badge (name+avatar+color), can filter them out per-source, hide individual events, stop receiving (mute/leave share), or block the sender.
- **Bidirectional real-time**: owner edits → recipients update live. If share grants edit/delete: recipient edits → owner’s canonical event updates live → all other recipients update. Both sides get change notifications with revert.
- **Overlap → propose reschedule**: when a shared event overlaps the recipient’s own schedule (or anytime), recipient proposes a new date/time (+optional note) → owner gets an interactive card (accept / decline / counter-propose). Accept applies the change everywhere. Counter loops.

### 1.2 People Hub (new tab/screen)
- Social-style: **add** (by handle, QR later, or contact match), **requests** (accept/decline), **remove**, **block** (severs shares + chat both ways, silently), suggestions (“in your contacts, on Fasti” — via hashed contact matching, permission-gated).
- Per-person page: what I share with them (scope editor), what they share with me (mute/leave), active proposals, shortcuts: message · share now · share settings.
- Groups: create, name/avatar, invite via **token link** (invitees don’t need to be connected), member list, leave/kick (owner), group shares (one scope → all members), group chat.

### 1.3 Chat (1:1 + group)
- iMessage/Messenger-grade basics: bubbles + spring animations (motion lib already used app-wide), send/receive realtime, **reactions** (double-tap ❤️, long-press picker 👍❤️😂😮😢🎉), **reply** (swipe-to-reply + quoted bubble), copy, delete (for me / for everyone within 15min), paste, emoji keyboard (system), timestamps + day separators, unread badges, delivered ✓ (read receipts v1.5), haptics.
- **Structured cards in chat** (server-driven payloads, v3-style generic rendering): share offer card (accept/preview/decline), share-update card (N changes — view/revert), proposal card (accept/decline/counter), planner card (below).
- From chat: “Send my calendar” (opens scope sheet), “Share these events”, “Enable full sync with X”.
- **Planner-in-chat (Pro)**: either party (requester must be Pro; if neither is Pro → upgrade prompt) asks the planner to change BOTH calendars (“find us a time Thursday”, “move our gym session to 7”). Server plans against the union of both users’ *visible-to-each-other* events, returns per-user change-sets → both get the standard v3 confirm card, each accepts/declines their own side; both are notified of the other’s choice.

### 1.4 Non-Fasti recipients
- Share → generates `https://getfasti.com/s/{token}`: mobile-friendly read-only preview of exactly the shared scope + “Get Fasti” CTA.
- **Claim-on-install**: link carries claim token; universal link opens app if installed; after fresh install, app claims token (universal-link → app; fallback: 6-char claim code shown on the page, enterable in onboarding) → the share becomes the user’s **first import** (import label = “From {owner}”), auto-connected to the owner.
- **Pro extra**: “Deliver to their device calendar anyway” → live **ICS/webcal subscription feed** served from the share projection (auto-updating in Apple/Google Calendar, one-way), link still promotes the app. Feed token revocable/rotatable.

### 1.5 Tier gating (proposal — adjustable)
| Capability | Free | Plus | Pro |
|---|---|---|---|
| Receive shares, view, hub, 1:1 chat, accept proposals | ✅ (account required) | ✅ | ✅ |
| Create shares (snapshot) | 1 active share | ✅ | ✅ |
| Auto-sync shares, groups | — | ✅ | ✅ |
| Planner-in-chat, ICS feed to non-users, group >10 members | — | — | ✅ |

Rationale: receiving must be free (viral loop); creating rides on cloud sync (already Plus-flavored); Pro keeps its “power” identity. Server-enforced (tier from RevenueCat entitlements already server-side).

---

## 2. Architecture

### 2.1 Core pattern: server-mediated writes, rule-guarded realtime reads
All **mutations** go through REST (`/api/social/*`, `/api/share/*`, `/api/chat/*`) authenticated by Firebase ID token → server enforces authz/tier/blocks/abuse/filters (mirrors existing quota architecture). All **delivery** is client `onSnapshot` on Firestore docs that rules allow participants to READ (writes denied to clients). Defense-in-depth: even a compromised client can only read what it’s a participant of, never write shared state directly.

### 2.2 Data model (new collections under `apps/smartschedule/`)
```
users/{uid}/profile            {displayName, handle, photoRef, createdAt}          # handle unique via handles/{handle}→uid
handles/{handle}               {uid}
contactIndex/{sha256hash}      {uid}                                               # normalized email/phone hashes, opt-in
connections/{pairId}           {a, b, requestedBy, status: pending|accepted|blocked_by_a|blocked_by_b, ts}
groups/{groupId}               {name, ownerUid, members:{uid:role}, createdAt}
groupInvites/{token}           {groupId, createdBy, expiresAt, maxUses, uses}
shares/{shareId}               {ownerUid, audience:{type:user|group|link, uids?, groupId?},
                                filter:{importJobIds?, categories?, dateFrom?, dateTo?, timeFrom?, timeTo?,
                                        includeEventIds?, excludeEventIds?, includeNotes?, includeTasks?},
                                permissions:{edit:bool, del:bool}, autoSync:bool,
                                status: active|revoked, rev, createdAt, updatedAt}
shares/{shareId}/events/{eid}  projected event (privacy-stripped, filter-applied)   # the materialized projection
shares/{shareId}/tombstones/{eid} {deletedAt}
chats/{chatId}                 {kind:dm|group, members:{uid:{joinedAt, lastReadTs}}, groupId?}
chats/{chatId}/messages/{mid}  {senderUid, type:text|shareOffer|shareUpdate|proposal|planner|system,
                                text?, card?, replyToId?, reactions:{uid:emoji},
                                editedAt?, deletedAt?, deletedForUids?, ts}
proposals/{pid}                {shareId, eventId, fromUid, toUid|groupId, current:{date,start,end},
                                proposed:{date,start,end}, note, status:pending|accepted|declined|countered,
                                counterOf?, resolvedBy?, ts}
users/{uid}/inbox/state        {unreadByChat:{chatId:n}, pendingRequests:n, pendingProposals:n, rev}
users/{uid}/devices/{token}    {platform, appVersion, ts}                          # push tokens
shareLinks/{token}             {shareId, kind:invite|icsFeed, claimCode, expiresAt, claimedByUid?, revoked}
```
`pairId = sorted(uidA,uidB).join("_")`. `chatId(dm) = pairId`.

### 2.3 Projection engine (the crux)
- Owner’s canonical events live where they live today (own sync doc).
- On owner sync-push (client already pings server patterns) → client calls `POST /api/share/reproject` (debounced ~2s) → server loads owner state (admin), applies each active share’s filter + **privacy strip**, diffs vs `shares/{id}/events`, writes adds/edits/tombstones in a batch, bumps `rev`.
- Snapshot (non-autoSync) shares: projection frozen at send; owner can “Send update” to re-project once.
- Recipient client subscribes `onSnapshot(shares/{id}/events)` for each accepted share → merges into local store as events tagged `shareId`, `shareOwnerUid`, `shareOwnerName` (v3 unknown-field passthrough already keeps these safe in store + cloud sync). Local-only view state (hidden, color override) lives outside the shared record.
- **Recipient edit (permissioned)**: `POST /api/share/mutate {shareId, eventId, patch|delete}` → server verifies permission + block + event∈projection → applies to OWNER’s canonical sync doc via transaction (respecting its revision protocol) → owner client gets onSnapshot → next reprojection fans out to everyone. Server writes a `shareUpdate` system message + push.
- **Echo-safety**: shared-in events are NEVER pushed back through recipient’s reprojection (they’re not the recipient’s canonical events — excluded by `shareId` presence). Device-calendar: shared-in events mirror to recipient’s device calendar under a per-owner label; device-side edits to view-only shares are reverted with a toast (reuse existing device-echo machinery); edit-permission shares route device edits through `/api/share/mutate`.

### 2.4 Realtime + notifications
- Foreground: onSnapshot everywhere (messages, share events, proposals, inbox).
- Background: **FCM** (@capacitor/push-notifications; APNs via FCM for iOS). Server sends on: message, share offer, share update batch, proposal lifecycle, connection request. Payload = deep-link route. Token registry per device; prune on 404s.
- Badges/unread: `users/{uid}/inbox/state` maintained server-side.

### 2.5 Planner-in-chat (Pro)
`POST /api/chat/planner {chatId, message}` → server builds DUAL context: requester’s events + counterpart’s events *as visible through active shares between them* (never more) → existing v3 planner with a two-calendar output contract `{changesByUid:{uidA:[...], uidB:[...]}}` → server writes a `planner` card message with per-user pending change-sets → each user’s client renders the standard confirm card for THEIR changes only (v3 holdChanges) → accept applies via their own store; decline notifies. Card state transitions mirrored in the message doc.

### 2.6 Firestore rules (delta)
```
match /apps/smartschedule/{db=**} {
  shares/{shareId}: read if isOwner(res.ownerUid) || isRecipient()   # recipient = uid in audience.uids or group member
  shares/{shareId}/events, /tombstones: same read; write: false      # server-only writes
  chats/{chatId} + /messages: read if uid in members; write: false
  proposals/{pid}: read if from/to participant; write: false
  connections/{pairId}: read if uid in {a,b}; write: false
  groups/{gid}: read if member; groupInvites: read via server only
  users/{uid}/inbox, /devices: owner-only read; write: false (server writes)
  contactIndex, handles, shareLinks: no client access (server-only)
}
```
Group-membership reads use rule lookups (`get()`), capped; hot paths keep membership denormalized on the doc.

### 2.7 Feature flags / server-owned rollout
`GET /api/config` (new, cached): `{sharing:{enabled, chat, groups, proposals, plannerChat, icsFeed}, limits:{...}}` → client renders Hub tab only when enabled → staged rollout + kill-switch without builds.

---

## 3. Edge cases (must all be handled + tested)

**Identity/social**: self-share attempt · duplicate connection requests both directions simultaneously · block while request pending · block severs chat AND shares both ways, hides presence, no “blocked” leak to the other side · unblock ≠ auto-reshare · account deletion cascades (shares revoked, messages tombstoned “account deleted”, projections purged) · handle squatting/rename (old handle released after 30d) · contact hash: same phone in 2 formats (E.164 normalize), permission denied → suggestions degrade gracefully.

**Shares/filters**: filter matches 0 events (valid, warn) · recurring event where only SOME occurrences fall in date window (project series w/ clamped recurrenceEnd, or per-occurrence — decide: clamp) · event moves OUT of filter after edit (→ tombstone for recipients) · event moves INTO filter (→ appears) · owner deletes underlying import (all its shared events tombstone) · occurrence-level done/undone privacy (share completion state? default: no — strip `done/doneDates`, toggleable) · timezone: all-day events across TZ · DST boundary shifts · owner on old app version (no reproject ping) → server-side lazy reprojection on recipient read staleness > N min · share to a group user later joins (backfill) / leaves (purge) · revoke mid-flight edit (mutate returns 410, client reverts optimistically-applied edit) · two recipients edit same event concurrently (server transaction on owner doc, last-write-wins + both notified with revert) · recipient edits then owner revokes before fan-out · MAX limits: events per share (cap 2000), recipients per share (cap 50), active shares (per tier).

**Chat**: offline send queue + retry + dedupe by client msg id · delete-for-everyone after recipient read · react to deleted message · reply chain to deleted message (render “message deleted”) · group member added mid-history (see history? default yes from join point — decide: from join) · 1:1 chat where connection later blocked (chat freezes read-only) · huge paste (cap 4k chars) · emoji-only render large · rate limit (msgs/min per uid) · push token rotation + multi-device · message arrives while chat open (no push) vs closed (push).

**Proposals**: counter-of-counter chains (cap depth 5, always reference original) · proposal on event that was deleted/moved meanwhile (auto-void with notice) · proposal accept races owner’s own edit (transaction; loser re-proposes) · propose on view-only share (allowed — that’s the point) · group proposal (any member proposes to owner; others see status) · expired proposals (auto-expire 14d).

**Non-Fasti**: link opened on desktop (web preview + QR to install) · token expiry (30d default) / re-issue · claim code brute force (6 chars alnum, rate-limited, 10 tries) · link claimed by an EXISTING Fasti user (attach as normal share, not import) · installed-but-not-signed-in claim (defer until sign-in) · ICS feed: privacy strip identical to app path, token rotation, revoke kills feed (410), feed size cap, VTIMEZONE correctness, Google Calendar 12h refresh reality (document expectation).

**Device-calendar**: shared-in events labeled per owner · view-only share edited on device calendar → reverted + toast · edit-permission device edit → routed to mutate · owner revokes → device events removed via existing tombstone path · duplicate suppression when BOTH users attend the same real event and also sync device calendars (dedupe by fuzzy match — warn only, v1 no auto-merge).

**Tier/abuse**: free tries auto-sync (server 403 + upsell) · Pro lapses with active planner-chat/ICS (features freeze gracefully, data intact) · spam invites (rate limits, report+block) · payload injection in cards (server-composed cards only, client renders known card schema, v3 sanitization pattern) · quota: share ops metered like planner bucket.

**Sync/consistency**: owner offline edits → reprojection on reconnect · recipient offline 30d (tombstone TTL) → full re-pull path · clock skew (server ts everywhere) · projection rev mismatch → client full-resync of that share.

---

## 4. Test plan

**Self-tests (tsx, follow existing pattern) — one per engine, deterministic:**
1. `share-filter-self-test` — filter matrix: import×category×date×time×include/exclude×recurrence clamping ×privacy strip (≥300 generated scenarios, matrix style like planner tests).
2. `share-projection-self-test` — diff engine: add/edit/delete/move-in/move-out/tombstone/rev bump; snapshot vs autoSync; revocation purge.
3. `share-mutate-self-test` — permission matrix (view/edit/del × owner/recipient/stranger/blocked/revoked/expired) → allow/deny + owner-doc transaction correctness + echo-safety.
4. `social-graph-self-test` — connect/accept/decline/block/unblock/delete cascades; pairId determinism; contact-hash normalize (E.164, email case).
5. `chat-model-self-test` — message lifecycle: send/reply/react/edit/delete-for-me/everyone; unread counters; rate limits; card schemas validate.
6. `proposal-self-test` — full state machine incl. counter chains, races, auto-void, expiry.
7. `share-link-self-test` — token/claim-code issue/claim/expire/rotate; existing-user vs new-install claim; ICS output (valid VCALENDAR, strip parity with app path, revocation → 410).
8. `sharing-tier-self-test` — gating matrix per §1.5.
9. **Rules tests** — `@firebase/rules-unit-testing` against emulator: every collection × {owner, recipient, group member, stranger, unauth} × {read, write} (writes always denied for clients on server-owned collections).
10. Client store tests — shared-event merge/unmerge, provenance fields survive cloud sync round-trip, hide/filter view state, device-calendar label mapping (extend `calendar-sync-self-test`).

**Integration (scripted against local server + emulator):** happy-path E2E: A shares→B accepts→A edits→B sees; B (edit perm) edits→A sees; B proposes→A counters→B accepts; revoke; block. Group variant. Non-Fasti claim variant.

**Manual device matrix (release gate):** iOS+Android × {A Pro, B Free} × {fresh install via link, existing user} × {push closed-app, foreground}, device-calendar on both, offline/airplane segments.

---

## 5. Work packages (Codex = implementer, Claude = spec/review/integrate/test-gate)

Each WP ships: code + self-test green + typecheck + short CHANGES.md note. Claude reviews every diff before it lands; server WPs deploy to Cloud Run immediately behind the config flag; client WPs accumulate behind the `sharing.enabled` flag for ONE app build at the end (plus the push/deeplink native bits in the same build).

| WP | Contents | Primary surface |
|---|---|---|
| WP0 | firestore.rules delta, `/api/config`, profiles+handles, contactIndex (+client hashing util), connections+block API, inbox doc, quota buckets | server + rules |
| WP1 | shares CRUD + filter engine + privacy strip + projection/diff engine + reproject endpoint + revocation; recipient listener + store merge + provenance fields | server + client lib |
| WP2 | share/mutate (bidirectional edits) + transactions + notifications of changes + revert; device-calendar labeling + view-only revert path | server + client lib |
| WP3 | Hub screen (tab behind flag): people, requests, suggestions, per-person page, share scope editor UI (reuses import/category pickers), block UI | client UI |
| WP4 | chat backend (send/react/reply/delete/unread/rate-limit) + chat UI (bubbles, animations, reactions, reply-swipe, cards) | server + client UI |
| WP5 | proposals engine + cards + overlap-detect entry point | server + client |
| WP6 | groups + token invites + group chat/shares fan-out | server + client |
| WP7 | share links + web preview page (web/), claim-on-install (universal links + claim code in onboarding), ICS/webcal feed (Pro) | server + web + native cfg |
| WP8 | FCM push: plugin, token registry, server sender, notification routing | native + server |
| WP9 | planner-in-chat dual-calendar (extends v3 contract server-side; client reuses confirm cards) | server (+small client) |
| WP10 | edge-case hardening sweep from §3, full test matrix green, adversarial review workflow, release-preflight additions | all |

Order: WP0→WP1→WP2 strictly serial (foundation), then WP3/WP4 parallel, WP5/WP6 parallel, WP7/WP8/WP9 parallel, WP10 gate. Estimated: WP0-2 ≈ the engine (largest risk), WP4 UI ≈ the most client code.

**Codex operating agreement**: Codex receives per-WP spec files (`docs/wp/WP{n}.md`, generated from this plan) + repo conventions (`match existing self-test style, no new deps without approval, typecheck must pass, never touch billing/entitlement paths`). Claude runs `codex exec` per WP on a worktree branch, reviews, runs tests, integrates. Nothing merges red.

---

## 6. Decisions needed from Nath (defaults chosen, flag if you disagree)
1. Tier gating per §1.5 — OK?
2. Completion state (`done`) NOT shared by default — OK?
3. Recurring events partially in window → clamp series (not per-occurrence explosion) — OK?
4. Group chat history visible only from join-point — OK?
5. Read receipts + typing indicators deferred to v1.5 — OK?
6. New Hub = 6th bottom-tab option (user-arrangeable like existing tabs) — OK?
