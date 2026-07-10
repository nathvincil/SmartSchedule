# WP5 — Reschedule proposals

Prereqs: WP0-4. Plan §1.1 (last bullet), §2.2 (`proposals`), §3 ("Proposals" edge cases). Gated by `sharingConfig.sharing.proposals`.

## Backend
`share_proposals/{pid}` {shareId, eventId, ownerUid, fromUid, participantUids (denorm: owner+recipients for rules read), current:{date,start,end}, proposed:{date,start,end}, note(≤300), status:"pending"|"accepted"|"declined"|"countered"|"void"|"expired", counterOfPid?, chainDepth (≤5), resolvedByUid?, ts, expiresAt(+14d)}. Rules: read if participant; writes false.

Endpoints (requireAppUser):
- `POST /api/share/propose` {shareId, eventId, proposed{date,start,end}, note?, counterOfPid?} — caller must be share participant (owner may counter toward recipients too); event must be in projection (or, for owner counters, in own canonical); validate ISO date + HH:mm and proposed != current; chainDepth from counterOf +1, reject >5 `chain_too_deep`; counter marks parent status "countered". Writes proposal + system chat message (type:"proposal", card:{pid}) into the dm thread (create thread if none) + inbox counter + (WP8) push.
- `POST /api/share/proposal/respond` {pid, action:"accept"|"decline"} — only the counterparty of the latest pending node. Decline → status declined, system message. Accept → transaction: verify event still exists AND still matches `current` (else status "void", 409 `event_changed` with friendly message); apply {date,start,end} to owner canonical via the WP2 mutate internals (bypass permission check — an ACCEPTED proposal is owner-authorized by definition when owner accepts, and recipient-initiated when owner is the accepter; if the ACCEPTER is the owner, apply directly; if the accepter is a recipient, the proposal came FROM the owner so apply as owner intent) → reproject → status accepted + resolvedBy + system message + notify both.
- Auto-expiry: lazy — any read/respond of a pending proposal past expiresAt flips it to "expired" first (no cron needed).

## Client
- `src/lib/proposals.ts`: create/respond wrappers, live proposals via onSnapshot (participantUids array-contains uid, status==pending), overlap detection helper `findOverlaps(sharedEvent, ownEvents)` reusing the app's existing overlap logic (find it near OverlapFixSheet usage).
- UI: (a) EventDetailSheet on a shared-in event → "Propose new time" action → ProposalSheet (date+time pickers prefilled with a suggested free slot: naive next-free-gap same day, else next day same time; note field). (b) When a NEW shared event overlaps own events (detected at merge time in shareSync) → non-blocking banner on that event card: "Overlaps your {title} — propose a new time?". (c) Proposal cards in chat (extend WP4 message renderer, type:"proposal"): current→proposed diff view, Accept/Decline/Counter buttons for the actionable side, status pill for resolved; both sides notified of outcomes via system message. (d) Pending proposals section in PersonSheet.
- i18n everything.

## Self-tests
`scripts/share-proposal-self-test.ts` (npm `share-proposal:test`): full state machine matrix (who-can-act × states), counter chains to depth cap, accept applies to canonical + reprojects (assert via in-memory maps), stale-event accept → void + 409, expiry lazy-flip, decline, permission/participant violations, chat system messages written. Client: overlap finder cases (exact overlap, touch-not-overlap edges 10:00-11:00 vs 11:00-12:00, all-day vs timed, recurring occurrence overlap on the shared date).

Acceptance: all tests green; tsc clean; flag-off invisible; `docs/wp/WP5-CHANGES.md`. Do not commit.
