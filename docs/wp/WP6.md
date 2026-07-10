# WP6 — Groups: shared schedules + group chat

Prereqs: WP0-5. Plan §1.2/§1.3 (groups), §2.2, §3. Gated by `sharingConfig.sharing.groups` + tier (groups = Plus+ to CREATE, free can JOIN; >10 members = Pro creator).

## Backend
`share_groups/{groupId}` {name(≤40), ownerUid, memberUids:[..], memberMeta:{uid:{role:"owner"|"member", joinedAt}}, createdAt}; `group_invites/{token}` {groupId, createdBy, expiresAt(+7d), maxUses(≤50), uses, revoked}. Rules: group read if member; invites server-only.

Endpoints:
- `POST /api/group/create` {name} — tier gate Plus+; creator = owner+member.
- `POST /api/group/invite` — mint token (crypto-random 24+ chars, matching existing token-gen patterns); returns `https://getfasti.com/g/{token}` (web page ships WP7; until then the app consumes the token directly via paste/QR-later).
- `POST /api/group/join` {token} — validates token (exists, !revoked, !expired, uses<maxUses); joining does NOT require connections with members (plan). Adds member (member-count tier cap on the CREATOR: >10 requires creator Pro → 403 `group_full_upgrade` shown to joiner as "group is full"), bumps uses; backfills: add uid to audience of every ACTIVE group-audience share of this group + add to recipientUids on its share_events docs (batch), add to group chat thread.
- `POST /api/group/leave` {groupId} — self-remove (owner cannot leave while members remain; owner may `disband`); purge uid from group-share audiences + recipientUids + thread members; their shared-in events vanish via tombstone fan-out.
- `POST /api/group/kick` {groupId, uid} — owner only; same purge path as leave.
- `POST /api/group/disband` — owner; revokes group shares, closes thread (read-only), keeps history.
- Group SHARES: WP1 create already accepts `audience:{groupId}` — wire the resolution (audience.uids materialized from memberUids at grant time + kept in sync on join/leave via the backfill above).
- Group CHAT: `chat_threads` kind:"group" {groupId, memberUids synced with group}; extend `/api/chat/send` {groupId | toUid}; unread per member; sender name shown (client). History visibility from join-point: on join, set memberMeta[uid].joinedAt; message QUERIES filter ts >= joinedAt client-side AND rules-enforced coarse (member read allowed; client filters — acceptable v1, note it).
- Proposals in groups: any member may propose on a group-shared event → actionable by the share OWNER only; card in group chat.

## Client
- Groups section on PeopleScreen: create (name sheet), group rows (avatar stack, unread); GroupSheet: members, invite (share sheet w/ link via existing share/clipboard util), leave/kick/disband, group shares list (reuse ShareScopeSheet with audience=group).
- Group chat = ChatScreen with sender labels + per-sender bubble hue (stable hue fn from WP3).
- Join flow: `fasti://` deep link handling can wait for WP7 — v1: “Join with code” field in Groups section (paste token/URL, extract token).
- i18n everything.

## Self-tests
`scripts/share-group-self-test.ts` (npm `share-group:test`): create/join/leave/kick/disband matrix incl. tier caps (Plus create, >10 Pro, joiner sees group_full), invite token lifecycle (expiry/uses/revoked), join backfill adds recipient to existing group shares + share_events recipientUids, leave purges + tombstones, owner-cannot-leave, group chat membership sync + join-point visibility filter fn, group proposal actionable-by-owner-only.

Acceptance: all green; tsc clean; flag-off invisible; `docs/wp/WP6-CHANGES.md`. Do not commit.
