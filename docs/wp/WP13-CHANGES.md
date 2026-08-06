# WP13 — Friend head-to-head XP challenges

Implemented end to end in the specification's order: data model, server, client, then tests.

## 1. Data model

- Added `ChallengeStatus` and `ChallengeCard` to `src/lib/types.ts` with the full pending/active/terminal lifecycle, optional course category, fixed window, acceptance timestamps, baseline XP values, and optional winner.
- Challenges use the existing social chat proposal envelope: the persisted chat message remains `type: "proposal"`, and the card discriminator is `card.kind === "challenge"`. No parallel invitation or notification collection was introduced.
- The server persists Firestore records in `challenges`; records also carry participant IDs and internal lifecycle timestamps needed for authorization, active-count queries, lazy expiry, and cleanup.
- The `PORT=0` test path has an isolated in-memory challenge store that follows the same policy as Firestore.

## 2. Server

- Added authenticated, social-rate-limited endpoints:
  - `POST /api/challenge/propose`
  - `POST /api/challenge/respond`
  - `GET /api/challenge/:id`
- Proposal and acceptance require an accepted, unblocked connection. Blocked and unconnected pairs intentionally return the same `recipient_not_connected` policy error.
- Only 3- or 7-day windows are accepted. An optional category is normalized through the existing course-category classifier.
- Each participant is limited to three active challenges; the cap is checked both when proposing and transactionally when accepting.
- Proposals are written into the existing DM as proposal cards by reusing `applyChatSendInMemory`/`applyChatSend`. Card lifecycle changes update that embedded card rather than creating a separate invite feed.
- Pending challenges lazily expire after 14 days. Active challenges lazily complete on read at `endsAt`; only XP grants at or before that cutoff count. Exact ties omit `winnerUid`.
- Progress is calculated from authoritative cumulative `xp_grants` minus the immutable acceptance baselines. Optional category challenges filter the same grants by normalized category.
- Terminal outcomes use deterministic, deduplicated system chat messages and the existing chat push path. Proposal and acceptance pushes use the existing push infrastructure.
- Account deletion now removes challenge records from both the in-memory and Firestore paths.

### Fairness-critical transactional accept flow

The following is quoted exactly from `respondToChallengeFirestore` in `server.ts`. Both authoritative XP reads and the transition write are inside the same Firestore transaction, so a racing acceptance retry observes the already-active challenge and returns its original baseline snapshot.

```ts
  // WP13 FAIRNESS-CRITICAL ACCEPT FLOW. Keep both XP reads and the baseline
  // write in this single transaction; Firestore retries a racing second accept,
  // which then observes status=active and returns the original snapshot.
  const transitioned = await fs.runTransaction(async (tx) => {
    const challengeSnap = await tx.get(ref);
    if (!challengeSnap.exists) return { error: "challenge_not_found" as const };
    const current = challengeRecordFromRaw(challengeSnap.id, challengeSnap.data());
    if (current.toUid !== user.uid) return { error: "challenge_forbidden" as const };
    if (action === "accept" && current.status === "active") {
      return { challenge: current, idempotent: true };
    }
    if (current.status !== "pending") return { error: "challenge_not_pending" as const };
    if (Date.parse(current.pendingExpiresAt) <= Date.parse(now)) {
      const expired: ChallengeRecord = { ...current, status: "expired", resolvedAt: now };
      tx.set(ref, challengeRecordData(expired), { merge: false });
      return { challenge: expired, expired: true };
    }
    const pairRef = fs.collection("social_connections").doc(socialPairId(current.fromUid, current.toUid));
    const pairSnap = await tx.get(pairRef);
    const connection = pairSnap.exists ? socialConnectionFromRaw(pairSnap.id, pairSnap.data()) : null;
    if (!connection || connection.status !== "accepted" || isBlockedConnectionRecord(connection)) {
      const expired: ChallengeRecord = { ...current, status: "expired", resolvedAt: now };
      tx.set(ref, challengeRecordData(expired), { merge: false });
      return { challenge: expired, disconnected: true };
    }
    if (action === "decline") {
      const declined: ChallengeRecord = { ...current, status: "declined", resolvedAt: now };
      tx.set(ref, challengeRecordData(declined), { merge: false });
      return { challenge: declined };
    }
    const fromActiveQuery = fs.collection("challenges").where("participantUids", "array-contains", current.fromUid);
    const toActiveQuery = fs.collection("challenges").where("participantUids", "array-contains", current.toUid);
    const [fromChallenges, toChallenges] = await Promise.all([
      tx.get(fromActiveQuery),
      tx.get(toActiveQuery),
    ]);
    const activeCount = (docs: typeof fromChallenges.docs, uid: string) => docs.reduce((count, doc) => {
      const candidate = challengeRecordFromRaw(doc.id, doc.data());
      return count + Number(candidate.id !== current.id && candidate.status === "active" && candidate.participantUids.includes(uid));
    }, 0);
    if (activeCount(fromChallenges.docs, current.fromUid) >= CHALLENGE_ACTIVE_LIMIT
      || activeCount(toChallenges.docs, current.toUid) >= CHALLENGE_ACTIVE_LIMIT) {
      return { error: "active_challenge_limit" as const };
    }
    const fromStartXp = await challengeXpTotalInTransaction(tx, fs, current.fromUid, current.categoryKey, now);
    const toStartXp = await challengeXpTotalInTransaction(tx, fs, current.toUid, current.categoryKey, now);
    const active: ChallengeRecord = {
      ...current,
      status: "active",
      startedAt: now,
      endsAt: new Date(Date.parse(now) + current.windowDays * 24 * 60 * 60 * 1000).toISOString(),
      fromStartXp,
      toStartXp,
    };
    tx.set(ref, challengeRecordData(active), { merge: false });
    return { challenge: active };
  });
```

### `server.ts` chat-route audit

There were **no changes to any existing `/api/chat/*` route handler**. Specifically, the handlers for send, react, edit, delete, planner self-actions, read, typing (POST and GET), threads, messages, and planner remain unchanged.

All challenge-related `server.ts` chat integration is called out here:

- The new `/api/challenge/*` handlers are separate challenge routes.
- Challenge proposals call the existing internal `applyChatSendInMemory`/`applyChatSend` implementation and then attach `type: "proposal"` plus `card.kind: "challenge"` to that normal DM message.
- Challenge lifecycle transitions update that same embedded proposal card.
- Terminal outcome messages call the existing `applyChatSend` and `dispatchChatPush` paths with deterministic IDs for deduplication.
- Challenge cleanup was added to the existing account-deletion implementation; it does not alter a chat route.

## 3. Client

- Added the thin `src/lib/challenges.ts` API wrapper over the three server endpoints.
- Added a Challenge action to connected friends in `PersonSheet.tsx`, with a compact setup sheet for 3/7 days and an optional course category.
- Extended `ChatScreen.tsx` at the existing `card.kind` proposal-rendering branch. Challenge cards show pending/active/terminal state, countdown, viewer-relative You/Rival progress, animated two-sided XP bars, recipient-only Accept/Decline controls, tie/winner state, and a once-per-session winner celebration.
- Active/pending cards refresh through the thin challenge API; all new user-facing text is localized in English, Spanish, French, German, and Portuguese.

## 4. Tests

### New self-test

- `scripts/challenge-self-test.ts`, exposed as `npm run challenge:test` and included in `npm test`.
- It directly exercises the exported server policy against the real XP-event fixture and verifies:
  - accepted friends create a normal proposal chat card;
  - the acceptance snapshot stores both current cumulative XP totals and starts both deltas at zero;
  - the winner is decided by post-acceptance delta, not raw lifetime XP;
  - XP after `endsAt` is excluded;
  - lazy completion and exact ties work;
  - sender acceptance is forbidden;
  - decline is terminal;
  - unconnected and blocked proposals share the same rejection policy and create no card;
  - near-simultaneous double acceptance is idempotent and preserves one baseline/timestamp snapshot.

Focused adjacent regression tests also passed for chat, share proposals, leaderboard XP, and account deletion.

## Files

### New files

- `src/lib/challenges.ts`
- `scripts/challenge-self-test.ts`
- `docs/wp/WP13-CHANGES.md`

### Modified files

- `src/lib/types.ts`
- `server.ts`
- `src/components/PersonSheet.tsx`
- `src/components/ChatScreen.tsx`
- `src/lib/i18n.ts`
- `package.json`

## Final verification

The requested command `npm run i18n:test && npx tsc --noEmit && npm run verify` completed with exit code 0 on 2026-08-03.

- `npm run i18n:test`: `i18n self-test passed (1133 literal keys)`
- `npx tsc --noEmit`: `PASS (exit 0; no diagnostics)`
- `npm run verify`: `whole-app release gate passed (seed=whole-app-release-v1, date=2026-07-13)`

Final release-gate total: `TOTAL: 18,432 scenarios, 406,606 assertions, 0 network calls`.
