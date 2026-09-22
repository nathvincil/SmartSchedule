# Hub, People, chat and notification audit

Date: 2026-09-21. Scope: current local source, installed Firestore SDK serialization, and isolated in-memory reproductions. This is a diagnosis and repair plan. No production data was changed, no real messages were sent, and no fixes were deployed during this audit. These findings do not establish which local changes are in the currently installed phone build.

## Expected behavior

- Unread messages remain unread when someone merely opens Hub or the People directory.
- Reading a conversation acknowledges only the messages actually presented in that conversation. An arrival after the acknowledged message remains unread.
- Hub's People contribution, the People badge, and individual conversation counts derive from the same per-account read state. Other Hub activity can contribute separately, but visiting Hub must not erase chat unread state.
- Invitations and shared-calendar revisions have separate seen/handled state. Looking at an invitation does not accept it. Repeated updates of one source cannot permanently inflate a notification count.
- Reads survive app restarts and reconcile across devices. Slow responses cannot resurrect older state. Failed offline reads remain queued visibly and retry safely.
- While near the conversation end, new messages and keyboard resizing preserve the newest message above the composer. Reading older history does not trigger an involuntary jump to the end.
- Notifications open the relevant conversation; sending, retrying, editing and deleting messages do not duplicate messages or corrupt counts.

## Findings and fixes

### 1. Reading one of several unread chats does not remove its Firestore count — critical

Evidence: `server.ts:8870` (`applyChatRead`) and `server.ts:8522` (`clearChatUnreadFirestore`). Both delete a key from a JavaScript copy of `unreadByChat`, then write the object using `set(..., { merge: true })`.

Reproduction with the installed SDK, without committing anything: start with `{chatA:2,chatB:1}`, remove `chatA`, serialize the write. The update mask contains `uid`, `unreadByChat.chatB`, and `updatedAt`. It contains neither `unreadByChat.chatA` nor the whole `unreadByChat` field. Therefore the stored `chatA` count is untouched. An empty map has different serialization behavior, explaining why single-chat testing can miss this.

Effect: a locally cleared badge can return after reload; clearing A while B is unread may never persist correctly. Group departure cleanup uses the same problematic helper.

Fix: use an explicit nested `FieldPath` delete, or replace the whole map field inside the transaction with an appropriate update/field mask. Preserve concurrent unread entries. Add a Firestore emulator integration test with at least two unread chats; an in-memory Map test cannot catch this.

### 2. The history response does not supply the field required to acknowledge arrivals in an open chat — critical

Evidence: `ChatScreen.tsx:298` requires `res.thread.unread > 0`. `listChatMessages` (`server.ts:8975`) returns a `ChatThreadRecord` without `unread`; the in-memory endpoint does the same (`server.ts:8446`). The client's TypeScript declaration incorrectly promises a `SocialChatThread` including this field.

Reproduction: send a message and read history through the exported in-memory endpoint. `response.body.thread.unread` is `undefined`, even though the thread-list endpoint reports unread messages.

Effect: opening a chat triggers one separate read call, but later messages fetched while it stays open fail this gate. They can remain unread even after appearing in the conversation.

Fix: define an explicit history-response contract with the recipient's server read cursor and latest message sequence, and acknowledge the highest presented incoming sequence. Do not depend on an absent optional counter. Validate the actual HTTP response shape in integration tests.

### 3. A delayed read can erase a newer, unseen arrival — critical

Evidence: `markChatRead` (`src/lib/chat.ts:115`) sends only `chatId`. The server deletes the entire unread entry. Even a supplied `ts` only changes metadata; it does not bound the cleared messages.

Reproduction: fetch message A, receive B, then submit a read through A. Actual unread becomes 0; B should remain unread (1). This was reproduced with `applyChatReadInMemory`.

Additional issue: ChatScreen acknowledges at mount, before history loading has succeeded, using the device clock as an optimistic watermark (`ChatScreen.tsx:455`). A slow/failed fetch can therefore mark content read before it was displayed. Clock skew can hide later arrivals under that watermark.

Fix: use a monotonic server-assigned message sequence and a per-member `readThroughSequence`. Advance only to messages presented while the conversation is visible. Ignore older acknowledgements and retain arrivals beyond the cursor. Return authoritative unread state with the acknowledgement.

### 4. Message persistence and unread increments are separate commits — high

Evidence: `applyChatSend` commits the message/thread/deduplication record first, then calls `bumpChatUnreadFirestore` (`server.ts:8633`). That helper updates recipients one at a time.

Consequences of the code ordering:

- A recipient can read the newly committed message before its unread increment, then receive a phantom unread increment afterward.
- A failure after message persistence can leave only some recipients with updated counts.
- A retry using the same client message ID exits through the deduplication path and does not complete missing increments.

Fix: assign a server sequence during message creation. For DMs/small groups, update delivery/read-derived inbox state atomically where practical. For larger fanout, use a durable outbox and idempotent per-message/per-recipient delivery markers. Retries must complete partial delivery exactly once.

### 5. Hub uses a total-count watermark instead of message identity — high

Evidence: `src/lib/store.ts:534` subtracts `hubSeenPeopleActivityCount` from the current total. `HubScreen.tsx:146` marks all current Hub notifications seen on mount, including People counts.

Reproduction: 2 unread messages, visit Hub, badge becomes 0 without reading either conversation. If one old message is read and one new message arrives before the next snapshot, the total remains 2 and the new activity still yields 0. The selector reproduced both results.

Fix: remove the count subtraction for chat unread state. Derive the People contribution from per-thread server cursors; retain stable source keys/revisions for non-chat Hub items. Opening Hub must not acknowledge unrelated conversations or unseen content inside collapsed tools.

### 6. Read suppression is volatile and can be undone by stale responses — high

Evidence: `src/lib/peopleActivity.ts:16` stores read watermarks in a module Map. `effectiveChatUnread` deletes a watermark when a response reports zero. `SharingNotifyController` also maintains a second temporary read Map. PeopleScreen's async loads have an unmount guard but no request ordering guard.

Reproduction: mark a thread read, process a zero response, then process an older response reporting 2. Effective unread returns to 2. The watermark no longer rejects the stale response. Restart also discards these in-memory protections.

Further race: ChatScreen's read callbacks use `current()`, which includes the message-fetch sequence. Another fetch can invalidate a successful read callback and leave its in-flight marker unsettled.

Fix: centralize account-scoped thread state with monotonic server revisions and a durable pending-read queue. Reject older snapshots. Tie read completion to its own operation/account/thread identity, not a later history-fetch generation. Merge acknowledgements monotonically and clear the queue only after server confirmation.

### 7. Contact/group badges miss ordinary chat refreshes — high

Evidence: PeopleScreen updates conversation activity on mount and `PEOPLE_ACTIVITY_REFRESH_EVENT` (`PeopleScreen.tsx:221`). The global inbox listener emits that event when `peopleInboxContent` changes (`SharingNotifyController.tsx:309`), but that function excludes `unreadByChat` and message delivery timestamps (`shareRefreshPolicy.ts:18`). Chat-only updates trigger the global counter refresh without triggering the People row refresh.

Effect: Hub can change while the person/group row stays stale until another social event or a remount. A read on another device has the same gap. The read event handler also removes the entire row optimistically without considering whether that row already describes a newer message.

Fix: publish one versioned inbox/thread state to all consumers, including chat delivery/read changes. Apply optimistic reads through an exact cursor and preserve activity beyond it. Avoid N+1 history requests simply to classify every unread thread; return latest message kind in the thread summary.

### 8. Phone icon, Hub and People count different things — high

Evidence: `SharingNotifyController.tsx:196` adds unread messages, one boolean for unseen pending actions, and unseen share revisions. `server.ts:13879` instead sums every pending request/offer/proposal, accumulated `shareUpdates`, and unread messages. Hub then subtracts its own seen total.

`acknowledgeShareActivity` (`server.ts:12703`) advances a grant's `seenRevByUid`, but does not reduce `social_inbox.shareUpdates`. The latter is incremented on share changes and still included in the phone badge. Acknowledging social activity updates `activitySeenAt`, which the phone badge calculation ignores.

Effect: seeing an invitation or share update can clear its in-app indication while the icon stays numbered. Repeated share changes can accumulate counts that reads do not clear. A proposal may contribute both a chat unread message and a pending-action count without a defined deduplication policy.

Fix: separate change signals, pending work, and unread counts. Define one server projection for unread social activity using message cursors and source revisions. Use the same semantics across clients and push payloads; add unrelated local Hub activity only in Hub. Recompute legacy accumulated counters from actual source state during migration.

### 9. People acknowledges activity before it is shown and only once per mount — medium/high

Evidence: `PeopleScreen.tsx:204` acknowledges activity as soon as a signed-in People screen mounts, independently of successful loading. The effect is guarded by a UID ref and does not respond to new activity arriving while People remains mounted. A failed request resets the ref but does not itself schedule a retry.

Fix: acknowledge the specific activity revision actually displayed after loading, while visible. Use the pending-read retry mechanism for transient failures. Keep unresolved invitations available without repeatedly badging already seen versions.

### 10. Keyboard and automatic scrolling remain timing-based — high for usability

Evidence: `ChatScreen.tsx:213` uses animation-frame plus 120/260 ms timeouts on focus. There is no keyboard-did-show, visual viewport, or list resize observer. `ChatScreen.tsx:509` scrolls to the end on every message-count or typing-indicator change regardless of whether the user is reading history. The fixed composer sits over a list with a constant 112px bottom allowance (`:881`), although reply/edit/planner strips change composer height.

Effect: slow keyboard animations can finish after the corrections; reading history is interrupted by arrivals/typing; composer height changes can leave overlap or excess space. The earlier focus workaround did not verify these cases.

Fix: give the message viewport and composer measured, non-overlapping layout space. Observe viewport/composer changes; preserve the visible anchor during history reading, and keep the bottom anchored during composition or when already near the end. Show a new-message jump control when reading older messages. Clean up scheduled work on unmount.

### 11. Optimistic sends can duplicate; failed sends can disappear — high

Evidence: `ChatScreen.tsx:283` merges pending local rows with server messages by `id`, but local IDs are `pending:<clientMsgId>` and server IDs are different. If a poll sees the committed message before the send response, both rows remain; the response can turn the local row into another copy of the server ID. A later poll drops failed local rows because only `pending` rows survive. ChatBubble renders pending opacity but no failed-send status or retry control.

Fix: carry the client message ID into the server response/history, reconcile by that stable identity, deduplicate after response handling, and preserve an account/thread-scoped outbox. Show sending/failed state and retry the same operation ID. Preserve failed edit text instead of clearing editing state after an error.

### 12. Older history is inaccessible; filtered pagination can stop early — high

Evidence: ChatScreen always calls `fetchChatMessages(id, {})` and never consumes `hasMore` or sends `before`. The server defaults to 50 messages. Each refresh replaces nonpending history with that page.

Reproduction: create 57 messages. The endpoint returns 50 and `hasMore: true`, which the UI never uses.

Separately, the Firestore endpoint limits to `limit + 1` documents before removing messages hidden for the viewer, then derives `hasMore` from the filtered length (`server.ts:8987`). Hidden rows can make it report no more history even when older visible rows exist. Thread listing also has an unordered 200-document cap before client-side recency sorting.

Fix: implement upward pagination with a stable cursor and scroll-anchor preservation. Merge refreshes into loaded history. Compute the next page from scanned database rows, continuing past hidden rows. Order and paginate thread queries server-side.

### 13. Edits/deletes/reactions do not reliably propagate through the realtime signal — high

Evidence: the client listens only to `social_inbox`. Edit/react/delete writes do not bump that document. The fallback history poll can back off to 120 seconds. `applyChatDelete` reads the thread and writes a full replacement later in a batch (`server.ts:8703`); a concurrent send can have its newer thread metadata overwritten. Its latest-message/reply scan is capped at 500 unordered documents.

Fix: give each conversation a monotonic content revision and notify authorized viewers of edits/reactions/deletions without adding unread-message increments indiscriminately. Update thread metadata transactionally. Use ordered latest-message queries and proper reply pagination rather than a fixed unordered sample. Specify whether a deleted unseen message remains an unread tombstone, and apply that rule consistently.

### 14. Notifications do not open the specific chat, and native reconciliation is incomplete — medium/high

Evidence: remote payloads include `chatId` (`server.ts:17468`), but `pushNotify.ts:99` ignores it and dispatches only `fasti-open-people`. Local notifications (`notify.ts:665`) omit chat identity entirely. NotificationController and App route only to People. No conversation-specific delivered-notification removal was found in the application code.

The server's badge-only FCM payload (`server.ts:13798`) places the count only in the APNs branch. There is no corresponding Android badge/count cleanup in that payload. Local notification deduplication is separate from remote delivery, creating a possible duplicate on resume that needs device verification. The controller rechecks neither active-chat state nor effective unread state after its awaited preview fetch before scheduling a local banner.

Fix: carry chat/message identity through all notification paths and queue the navigation target through cold-start authentication. Reconcile pending/delivered notices when that conversation is read. Share delivery IDs between local/remote handling; recheck current read/open state immediately before showing a banner. Validate Android notification cleanup and iOS foreground/resume behavior on devices.

## Verification performed

Existing suites passed: `hub-attention:test`, `people-activity:test` (27 checks), `chat:test`, and `chat-cross-platform:test`. The last suite emitted a Firebase Auth internal-assertion diagnostic but still exited successfully; it is not proof of native authentication or UI health.

Additional isolated probes confirmed:

1. Firestore's actual write mask omits the supposedly deleted unread entry when another chat remains.
2. The history response has no `thread.unread` field.
3. An old read clears a subsequent unseen arrival.
4. Equal aggregate totals hide replacement/new Hub activity.
5. A stale response resurrects unread after a zero response clears the local watermark.
6. The server exposes older history that the chat UI does not request.

The existing tests mostly validate in-memory functions and some source-text patterns. They do not exercise the Firestore read/write implementation, mounted realtime UI races, keyboard geometry, push cold starts, or persistence across real device restarts. Their success does not contradict the reported defects.

## Repair order and acceptance gates

1. Repair Firestore read persistence and the history/read contract. Introduce bounded monotonic read cursors; make delivery/count updates atomic or idempotently recoverable. Test against a Firestore emulator with two recipients and competing sends/reads.
2. Consolidate per-account unread state and pending reads. Remove aggregate count watermarks; make all views consume the same versioned snapshot. Migrate old counters without deleting conversations or falsely marking unseen messages read.
3. Connect People rows to chat-only realtime changes. Verify one message increments exactly once, reading A changes only A, and new messages beyond a read cursor remain unread even under out-of-order responses, restarts and two-device reads.
4. Repair outbox reconciliation, history pagination and content-change signaling. Test successful/failed/ambiguous sends, same-ID retries, edits/deletes during concurrent sends, and histories over 50 messages.
5. Correct composer layout and conditional scrolling; test small/large iPhones and Android with keyboard open/closed, reply/edit strips, long conversations, and incoming activity while reading history. Confirm no controls or messages are obscured.
6. Validate notification navigation and counts with foreground/background/killed apps, cold-start sign-in, muted threads, offline reads, and restored connectivity. Confirm each message produces the intended single alert and the correct remaining count.

Production readiness requires these integration and device checks. This audit did not manually exercise an iPhone or Android device and does not claim an exhaustive runtime certification.

## Repair pass completed 2026-09-21

Implemented in the current workspace:

- durable per-chat read-through timestamps, including Firestore exact nested-key deletion and preservation of messages arriving after the cursor;
- server history responses now include unread state;
- Hub visits no longer mark People conversations read;
- People activity projections refresh on chat-only inbox changes;
- optimistic sends carry a stable client message ID, reconcile with the server, stay visible when failed, and can be retried safely;
- older chat history loads at the top with scroll-anchor preservation;
- edit/delete/reaction mutations wake other open participants without incrementing unread counts;
- push/local notification taps carry the conversation ID through the lazy People-tab mount, including groups;
- native badge calculation no longer counts permanently pending actions or accumulated share-update counters after activity has been viewed;
- regression coverage was added for timestamped reads and the 75,000-scenario sharing stress suite was rerun successfully.

The remaining release gate is real-device validation of keyboard geometry, push cold starts, notification-center badge clearing, and Firestore emulator/device concurrency. The full repository suite also has an unrelated pre-existing `retention-card-animation-self-test` failure; the focused messaging, sharing, notification, build, and type checks pass.
