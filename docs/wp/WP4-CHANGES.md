# WP4 Chat Changes

Implemented the gated chat model foundation:

- Added chat thread/message record types, memory stores, sanitizers, reply previews, idempotent `clientMsgId` handling, unread counters, read receipts, edit/delete windows, and reaction validation.
- Added server routes behind `sharing.chat`: `/api/chat/send`, `/api/chat/react`, `/api/chat/edit`, `/api/chat/delete`, `/api/chat/read`, and `/api/chat/threads`.
- Added DM and group-thread addressing. Blocked or non-connected DM sends return a success-shaped skip so the API does not leak social graph state.
- Added Firestore rules for future durable `chat_threads` and `chat_messages` reads by members only; writes remain server-only.
- Added `scripts/chat-model-self-test.ts` and `npm run chat:test` covering dedupe, reply previews, reactions, edit/delete scopes, unread math, read receipts, and no-leak blocked sends.

Important rollout note:

- These routes currently exercise the server model and are dark behind `sharing.chat`. Do not enable the production flag until the durable Firestore write path and client chat UI land.
