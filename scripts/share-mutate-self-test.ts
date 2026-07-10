import assert from "node:assert/strict";
import type { SchedEvent, SharedSchedEvent, SharingConfig } from "../src/lib/types";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const {
  applyShareCreateInMemory,
  applyShareMutateInMemory,
  applyShareReprojectInMemory,
  applyShareRespondInMemory,
  applyShareRevokeInMemory,
  applySocialConnectInMemory,
  applySocialConnectionActionInMemory,
  createShareMemoryState,
  createSocialMemoryState,
  socialPairId,
  upsertSocialProfileInMemory,
} = await import("../server.ts");
const { __shareSyncInternalsForTests } = await import("../src/lib/shareSync");
const { sharedEventStoreKey, useStore } = await import("../src/lib/store");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: false, groups: false, proposals: false, plannerChat: false, icsFeed: false },
  limits: { maxRecipientsPerShare: 5, maxEventsPerShare: 20, maxActiveSharesFree: 1 },
};

function event(overrides: Partial<SchedEvent> & Record<string, unknown> = {}): SchedEvent {
  return {
    id: "shift",
    title: "Work shift",
    category: "work",
    date: "2026-07-10",
    start: "09:00",
    end: "17:00",
    notes: "private owner note",
    done: false,
    ...overrides,
  } as SchedEvent;
}

function seedProfiles(social: ReturnType<typeof createSocialMemoryState>, uids: string[]) {
  for (const uid of uids) upsertSocialProfileInMemory(social, uid, { displayName: uid, handle: uid });
}

function connectAccepted(social: ReturnType<typeof createSocialMemoryState>, a: string, b: string) {
  applySocialConnectInMemory(social, a, b);
  applySocialConnectInMemory(social, b, a);
}

function fixture(opts: { permissions?: { edit?: boolean; del?: boolean }; filter?: Record<string, unknown>; shareId?: string; accept?: boolean; ownerEvents?: SchedEvent[] } = {}) {
  const social = createSocialMemoryState();
  const shares = createShareMemoryState();
  seedProfiles(social, ["owner", "friend", "peer", "stranger"]);
  connectAccepted(social, "owner", "friend");
  connectAccepted(social, "owner", "peer");
  const shareId = opts.shareId || "share_mutate";
  const ownerEvents = opts.ownerEvents || [event()];
  const created = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, {
    audience: { uids: ["friend", "peer"] },
    filter: opts.filter || { categories: ["work"] },
    permissions: { edit: opts.permissions?.edit === true, del: opts.permissions?.del === true },
    autoSync: true,
  }, config, { shareId });
  assert.equal(created.status, 200);
  if (opts.accept !== false) {
    assert.equal(applyShareRespondInMemory(shares, social, { uid: "friend" }, { shareId, action: "accept" }).status, 200);
    assert.equal(applyShareRespondInMemory(shares, social, { uid: "peer" }, { shareId, action: "accept" }).status, 200);
  }
  shares.ownerEvents.set("owner", ownerEvents);
  applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, { shareId, events: ownerEvents }, config, { skipDebounce: true, nowMs: 10_000 });
  return { social, shares, shareId };
}

{
  const { social, shares, shareId } = fixture({ permissions: { edit: true } });
  const changed = applyShareMutateInMemory(shares, social, { uid: "friend" }, {
    shareId,
    eventId: "shift",
    op: "edit",
    patch: { title: "Updated shift", payRate: 999, notes: "leak", done: true },
  }, config, { now: "2026-07-10T12:00:00.000Z" });
  assert.equal(changed.status, 200, "editable recipient can mutate a projected event");
  assert.deepEqual(changed.body.patchKeys, ["title"], "private and unshared toggle fields are stripped");
  assert.equal(shares.ownerEvents.get("owner")?.[0].title, "Updated shift", "owner canonical event is updated");
  assert.equal(shares.ownerEvents.get("owner")?.[0].notes, "private owner note", "unshared notes cannot be overwritten");
  assert.equal(shares.ownerEvents.get("owner")?.[0].done, false, "completion stays private unless owner opted in");
  assert.equal(shares.events.get(`${shareId}__shift`)?.event.title, "Updated shift", "projection is immediately re-materialized");
  assert.equal(shares.audit.length, 1, "audit record is written");
  assert.equal(shares.audit[0].actorUid, "friend");
  assert.equal(social.inbox.get("owner")?.shareUpdates, 1, "owner gets a share update notification");
  assert.equal(social.inbox.get("peer")?.shareUpdates, 1, "other accepted recipients get a share update notification");
}

{
  const { social, shares, shareId } = fixture({ permissions: { edit: true }, filter: { categories: ["work"], includeNotes: true, includeCompletion: true } });
  const changed = applyShareMutateInMemory(shares, social, { uid: "friend" }, {
    shareId,
    eventId: "shift",
    op: "edit",
    patch: { notes: "shared note edit", done: true, doneDates: ["2026-07-10"], category: "school" },
  }, config);
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.body.patchKeys.sort(), ["category", "done", "doneDates", "notes"].sort(), "owner opt-ins unlock toggle fields");
  assert.equal(shares.ownerEvents.get("owner")?.[0].notes, "shared note edit");
  assert.equal(shares.ownerEvents.get("owner")?.[0].done, true);
  assert.equal(shares.events.has(`${shareId}__shift`), false, "moving out of the filter removes the shared projection");
  assert.ok(shares.tombstones.get(`${shareId}__shift`), "moving out writes recipient tombstone");
}

{
  const { social, shares, shareId } = fixture({ permissions: { edit: true, del: true }, ownerEvents: [event({ id: "delete_me" })] });
  const deleted = applyShareMutateInMemory(shares, social, { uid: "friend" }, { shareId, eventId: "delete_me", op: "delete" }, config);
  assert.equal(deleted.status, 200);
  assert.deepEqual(shares.ownerEvents.get("owner"), [], "delete removes owner canonical event");
  assert.equal("id:delete_me" in (shares.ownerDeleted.get("owner") || {}), true, "delete records cloud tombstone key");
  assert.equal(shares.events.has(`${shareId}__delete_me`), false, "delete purges projected event");
  assert.ok(shares.tombstones.get(`${shareId}__delete_me`), "delete writes shared tombstone");
}

{
  const { social, shares, shareId } = fixture({ permissions: { edit: false, del: false } });
  assert.equal(applyShareMutateInMemory(shares, social, { uid: "friend" }, { shareId, eventId: "shift", op: "edit", patch: { title: "Nope" } }, config).body.error, "permission_denied");
  assert.equal(applyShareMutateInMemory(shares, social, { uid: "friend" }, { shareId, eventId: "shift", op: "delete" }, config).body.error, "permission_denied");
  assert.equal(applyShareMutateInMemory(shares, social, { uid: "stranger" }, { shareId, eventId: "shift", op: "edit", patch: { title: "Nope" } }, config).body.error, "not_recipient");
  assert.equal(applyShareMutateInMemory(shares, social, { uid: "friend" }, { shareId, eventId: "missing", op: "edit", patch: { title: "Nope" } }, config).body.error, "permission_denied", "permission check runs before projection existence");
}

{
  const { social, shares, shareId } = fixture({ permissions: { edit: true } });
  assert.equal(applyShareMutateInMemory(shares, social, { uid: "friend" }, { shareId, eventId: "missing", op: "edit", patch: { title: "Nope" } }, config).body.error, "event_not_in_share");
  assert.equal(applyShareMutateInMemory(shares, social, { uid: "friend" }, { shareId, eventId: "shift", op: "edit", patch: { payRate: 999 } }, config).body.error, "empty_patch");
  applySocialConnectionActionInMemory(social, "friend", socialPairId("owner", "friend"), "block");
  const blocked = applyShareMutateInMemory(shares, social, { uid: "friend" }, { shareId, eventId: "shift", op: "edit", patch: { title: "Blocked" } }, config);
  assert.equal(blocked.status, 410);
  assert.equal(blocked.body.error, "share_revoked", "blocked pair gets revoked-shaped response");
  const revoked = applyShareRevokeInMemory(shares, social, { uid: "owner" }, { shareId });
  assert.equal(revoked.status, 200);
  const afterRevoke = applyShareMutateInMemory(shares, social, { uid: "peer" }, { shareId, eventId: "shift", op: "edit", patch: { title: "Late" } }, config);
  assert.equal(afterRevoke.status, 410);
}

{
  const { social, shares, shareId } = fixture({ permissions: { edit: true }, accept: false });
  const pending = applyShareMutateInMemory(shares, social, { uid: "friend" }, { shareId, eventId: "shift", op: "edit", patch: { title: "Pending" } }, config);
  assert.equal(pending.status, 403);
  assert.equal(pending.body.error, "not_recipient", "pending share offers cannot mutate before accept");
}

function sharedEvent(overrides: Partial<SharedSchedEvent> = {}): SharedSchedEvent {
  return {
    id: "shared",
    title: "Shared",
    category: "work",
    date: "2026-07-10",
    start: "09:00",
    end: "10:00",
    shareId: "share_local",
    shareOwnerUid: "owner",
    shareOwnerName: "Owner",
    shareOwnerHandle: "owner",
    sharePermissions: { edit: true, del: true },
    ...overrides,
  } as SharedSchedEvent;
}

storage.clear();
useStore.getState().reset();
const localA = sharedEvent({ id: "a", title: "A" });
const localB = sharedEvent({ id: "b", title: "B" });
useStore.getState().setSharedEvents([localA, localB]);
const keyA = sharedEventStoreKey("share_local", "a");
const snapshot = __shareSyncInternalsForTests.optimisticSharedMutation("share_local", "a", "edit", { title: "Optimistic" });
assert.equal(useStore.getState().sharedEvents[keyA]?.title, "Optimistic", "optimistic edit updates local shared slice");
__shareSyncInternalsForTests.rollbackSharedMutation(snapshot);
assert.equal(useStore.getState().sharedEvents[keyA]?.title, "A", "rollback restores failed optimistic edit");
const pinnedSnapshot = __shareSyncInternalsForTests.optimisticSharedMutation("share_local", "a", "edit", {
  title: "Pinned",
  shareId: "other_share",
  shareOwnerUid: "attacker",
  shareOwnerName: "Wrong owner",
  shareOwnerHandle: "wrong",
  sharePermissions: { edit: false, del: false },
} as any);
const pinned = useStore.getState().sharedEvents[keyA];
assert.equal(pinned?.shareId, "share_local", "optimistic edit cannot rewrite share id");
assert.equal(pinned?.shareOwnerUid, "owner", "optimistic edit cannot rewrite owner uid");
assert.equal(pinned?.shareOwnerName, "Owner", "optimistic edit cannot rewrite owner name");
assert.equal(pinned?.shareOwnerHandle, "owner", "optimistic edit cannot rewrite owner handle");
assert.deepEqual(pinned?.sharePermissions, { edit: true, del: true }, "optimistic edit cannot rewrite share permissions");
__shareSyncInternalsForTests.rollbackSharedMutation(pinnedSnapshot);
__shareSyncInternalsForTests.optimisticSharedMutation("share_local", "a", "delete");
assert.equal(useStore.getState().sharedEvents[keyA], undefined, "optimistic delete removes local shared event");
__shareSyncInternalsForTests.removeShareLocally("share_local");
assert.equal(Object.keys(useStore.getState().sharedEvents).length, 0, "410 handling removes the whole local share");

console.log("share mutate self-test passed");
process.exit(0);
