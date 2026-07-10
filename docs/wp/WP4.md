# WP4 — Chat: backend + iMessage-grade UI

Prereqs: WP0-3. Read `docs/sharing-plan.md` §1.3, §2.2 (chats collections), §3 ("Chat" edge cases). Gated by `sharingConfig.sharing.chat`.

## Backend (server.ts + rules)
Collections (flat, server-written): `chat_threads/{chatId}` {kind:"dm", memberUids:[a,b], lastMessageAt, lastMessagePreview(≤80, sender-stripped), memberMeta:{uid:{lastReadTs}}}; `chat_messages/{autoId}` {chatId, memberUids (denorm for rules), senderUid, type:"text"|"system", text(≤4000), replyToId?, replyPreview?{senderUid,text≤120}, reactions:{uid:emoji(≤8 chars)}, editedAt?, deletedAt?, deletedForUids?, ts}. dm chatId = socialPairId. Rules: read if `request.auth.uid in resource.data.memberUids`; writes false.

Endpoints (requireAppUser; rate limit 30 msg/min/uid):
- `POST /api/chat/send` {toUid, text, replyToId?, clientMsgId} — requires ACCEPTED connection + no block (blocked → success-shaped 200 that writes NOTHING, per the no-leak rule; document this in code). Dedupe on clientMsgId (idempotency map/collection, 10min TTL). Creates thread on first message. Updates lastMessage*, bumps recipient unread in social_inbox.
- `POST /api/chat/react` {messageId, emoji|null} — sender or recipient; null clears; allowlist emoji set ["❤️","👍","👎","😂","😮","😢","🎉"] + any single grapheme ≤8 chars.
- `POST /api/chat/edit` {messageId, text} — own message, ≤15min old.
- `POST /api/chat/delete` {messageId, scope:"me"|"everyone"} — everyone: own message ≤15min (sets deletedAt, text→""); me: appends uid to deletedForUids.
- `POST /api/chat/read` {chatId, ts} — sets memberMeta lastReadTs, clears unread counter.
- `GET /api/chat/threads` — my threads + profiles + unread counts.
Block semantics: blocking freezes the thread read-only (WP0 block check in send). Connection removed → same.

## Client
- `src/lib/chat.ts`: thread list + per-open-chat live `onSnapshot` (chat_messages where chatId==X orderBy ts desc limit 50, paginate older on scroll); optimistic send queue with clientMsgId (uid+ts+rand), pending→sent state, offline retry (queue in localStorage, flush on regain — reuse patterns from analytics queue); unread from inbox doc snapshot.
- **ChatScreen** (`src/screens/ChatScreen.tsx`, pushed from PersonSheet/People tab): match app design system + `motion/react` springs.
  - Bubbles: mine right (--grad bg), theirs left (--fill); tail spacing grouping (consecutive same-sender <60s cluster); day separators; entry animation (spring translateY+scale like existing Sheet items); timestamps on tap.
  - **Reactions**: double-tap bubble → ❤️ pop animation (scale spring); long-press → reaction bar overlay (the 7 emoji, staggered spring-in) + Reply/Copy/Edit/Delete context menu (own vs theirs variants). Reaction chips render on bubble corner, tap-to-toggle.
  - **Reply**: swipe-right on a bubble (drag with rubber-band, haptic at threshold — use framer-motion drag) → composer shows quoted preview; quoted block inside sent bubble scrolls-to-original on tap.
  - Composer: auto-growing textarea, send button morph (mic-less), haptic on send; emoji via system keyboard.
  - Deleted: italic "message deleted" ghost. Edited: "edited" micro-label.
  - Unread divider line on open; mark-read on view; badge counts on People tab icon + person rows.
- Keep EVERY string in i18n.

## Self-tests
`scripts/chat-model-self-test.ts` (npm `chat:test`): send/dedupe (same clientMsgId twice → one message), reply preview build, react toggle/clear/allowlist, edit window (15min boundary), delete both scopes + visibility filtering per uid, unread counter math, blocked-send success-shape-no-write, rate-limit trip, thread ordering + pagination cursor math (pure helpers exported from server.ts). Client: extend share-hub test file pattern with a `chat-store` section: optimistic queue states, offline flush order, clustering function, i18n key coverage.

Acceptance: chat:test + all prior green; tsc clean; zero visible change with chat flag off; `docs/wp/WP4-CHANGES.md`. Do not commit.
