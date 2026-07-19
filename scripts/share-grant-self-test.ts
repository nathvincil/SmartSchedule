import assert from "node:assert/strict";
import type { SchedEvent, SharingConfig } from "../src/lib/types";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applyShareCreateInMemory,
  applyShareLeaveInMemory,
  applyShareReprojectInMemory,
  applyShareRespondInMemory,
  applyShareRevokeInMemory,
  applyShareUpdateInMemory,
  applySocialConnectInMemory,
  applySocialConnectionActionInMemory,
  createShareMemoryState,
  createSocialMemoryState,
  getShareOfferPreviewInMemory,
  listSharedEventsForRecipientInMemory,
  shareInboxPendingOffersInMemory,
  socialPairId,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: false, groups: false, proposals: false, plannerChat: false, icsFeed: false },
  limits: { maxRecipientsPerShare: 3, maxEventsPerShare: 10, maxActiveSharesFree: 1 },
};

function event(overrides: Partial<SchedEvent> & Record<string, unknown> = {}): SchedEvent {
  return {
    id: "event",
    title: "Work",
    category: "work",
    date: "2026-07-10",
    start: "08:30",
    end: "16:30",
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

function createConnectedFixture() {
  const social = createSocialMemoryState();
  const shares = createShareMemoryState();
  seedProfiles(social, ["owner", "friend", "peer", "stranger"]);
  connectAccepted(social, "owner", "friend");
  connectAccepted(social, "owner", "peer");
  return { social, shares };
}

{
  const { social, shares } = createConnectedFixture();
  const initial = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, {
    audience: { uids: ["friend"] },
    filter: { categories: ["work"] },
    permissions: { edit: false, del: false },
    autoSync: true,
  }, config, { shareId: "share_idempotent" });
  assert.equal(initial.status, 200, "initial identical share succeeds");
  const retry = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, {
    audience: { uids: ["friend"] },
    filter: { categories: ["work"] },
    permissions: { edit: false, del: false },
    autoSync: true,
  }, config, { shareId: "share_idempotent_retry" });
  assert.equal(retry.status, 200, "an interrupted identical retry is idempotent");
  assert.equal(retry.body.idempotent, true, "retry explicitly reports the existing share");
  assert.equal(retry.body.shareId, "share_idempotent", "retry reuses the existing grant instead of sending a second offer");
  assert.equal(shareInboxPendingOffersInMemory(social, "friend"), 1, "an identical retry does not duplicate the recipient's inbox offer");
}

{
  const { social, shares } = createConnectedFixture();
  const self = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, { audience: { uids: ["owner"] } }, config);
  assert.equal(self.status, 400, "self-share is rejected");
  assert.equal(self.body.error, "self_share_not_allowed");

  const nonConnection = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, { audience: { uids: ["stranger"] } }, config);
  assert.equal(nonConnection.status, 403, "non-connection recipient is forbidden");
  assert.equal(nonConnection.body.error, "recipient_not_connected");

  applySocialConnectionActionInMemory(social, "friend", socialPairId("owner", "friend"), "block");
  const blocked = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, { audience: { uids: ["friend"] } }, config);
  assert.equal(blocked.status, 403, "blocked recipient is forbidden");
  assert.equal(blocked.body.error, nonConnection.body.error, "blocked is INDISTINGUISHABLE from not-connected — a distinct error string would leak the block");
}

{
  const { social, shares } = createConnectedFixture();
  const auto = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "free" }, {
    audience: { uids: ["friend"] },
    autoSync: true,
  }, config);
  assert.equal(auto.status, 200, "a delayed entitlement must not block sharing the selected event");
  assert.equal(auto.body.manualSnapshotFallback, true, "paid auto-sync gracefully downgrades to a manual snapshot until entitlement is available");
  assert.equal(shares.grants.get(auto.body.shareId)?.autoSync, false, "fallback never grants background auto-sync to a free server tier");

  const first = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "free" }, {
    audience: { uids: ["friend"] },
    autoSync: false,
  }, config, { shareId: "free_1" });
  assert.equal(first.status, 200, "free snapshot share is allowed");
  const second = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "free" }, { audience: { uids: ["peer"] } }, config, { shareId: "free_2" });
  assert.equal(second.status, 403, "second active free share is upgrade gated");
  assert.equal(second.body.error, "upgrade_required");
}

{
  const { social, shares } = createConnectedFixture();
  const created = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, {
    audience: { uids: ["friend", "friend", "peer"] },
    filter: { categories: ["work"] },
    permissions: { edit: true, del: false },
    autoSync: false,
  }, config, { shareId: "share_state" });
  assert.equal(created.status, 200);
  assert.deepEqual(shares.grants.get("share_state")?.audience.uids, ["friend", "peer"], "recipients are deduped");
  assert.equal(shareInboxPendingOffersInMemory(social, "friend"), 1, "share offer increments inbox");

  const createdWithEvents = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, {
    audience: { uids: ["peer"] },
    filter: { categories: ["work"] },
    events: [{
      id: "ev_create",
      title: "Standup",
      category: "work",
      date: "2026-07-15",
      start: "09:00",
      end: "09:30",
      notes: "private agenda",
      tasks: [{ id: "private-task", text: "Do not disclose", done: false }],
      location: "Private office",
      attachments: [{ id: "private-file", url: "https://example.test/private" }],
    }],
  }, config, { shareId: "share_create_project" });
  assert.equal(createdWithEvents.status, 200, "create with events succeeds");
  assert.equal(createdWithEvents.body.eventCount, 1, "create returns projected count");
  assert.equal(shares.grants.get("share_create_project")?.eventCount, 1, "grant stores projected count");
  assert.equal(shares.events.size, 1, "share_events materialized on create");

  const pendingPreview = getShareOfferPreviewInMemory(shares, social, { uid: "peer" }, "share_create_project");
  assert.equal(pendingPreview.status, 200, "recipient can inspect an invitation before accepting it");
  const preview = pendingPreview.body.preview;
  assert.equal(preview.eventCount, 1, "preview reports the invitation's event count");
  assert.equal(preview.events.length, 1, "preview includes the event being offered");
  assert.deepEqual(preview.events[0], {
    id: "ev_create",
    title: "Standup",
    category: "work",
    date: "2026-07-15",
    start: "09:00",
    end: "09:30",
    allDay: false,
    reminder: false,
  }, "preview exposes only schedule metadata, never private event content");
  const outsidePreview = getShareOfferPreviewInMemory(shares, social, { uid: "stranger" }, "share_create_project");
  assert.equal(outsidePreview.status, 404, "an outsider cannot probe a share invitation");

  const accepted = applyShareRespondInMemory(shares, social, { uid: "friend" }, { shareId: "share_state", action: "accept" });
  assert.equal(accepted.status, 200, "recipient can accept");
  assert.equal(shareInboxPendingOffersInMemory(social, "friend"), 0, "accept clears pending offer");
  assert.equal(social.inbox.get("owner")?.shareUpdates, 1, "accept records an owner-facing share outcome notification");

  const forbiddenUpdate = applyShareUpdateInMemory(shares, { uid: "friend", tier: "plus" }, {
    shareId: "share_state",
    permissions: { edit: false, del: false },
  }, config);
  assert.equal(forbiddenUpdate.status, 403, "only owner can update grant");

  const update = applyShareUpdateInMemory(shares, { uid: "owner", tier: "plus" }, {
    shareId: "share_state",
    permissions: { edit: false, del: true },
  }, config);
  assert.equal(update.status, 200, "owner update succeeds");
  assert.equal(shares.grants.get("share_state")?.permissions.del, true);
  assert.equal(shares.grants.get("share_state")?.rev, 1, "update bumps rev");

  const freeAutoUpdate = applyShareUpdateInMemory(shares, { uid: "owner", tier: "free" }, {
    shareId: "share_state",
    autoSync: true,
  }, config);
  assert.equal(freeAutoUpdate.status, 403, "free owner cannot enable auto-sync");
  assert.equal(freeAutoUpdate.body.error, "upgrade_required");
}

{
  const { social, shares } = createConnectedFixture();
  applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, {
    audience: { uids: ["friend"] },
    filter: { categories: ["work"] },
  }, config, { shareId: "share_repair" });
  applyShareRespondInMemory(shares, social, { uid: "friend" }, { shareId: "share_repair", action: "accept" });
  assert.equal(shares.events.size, 0, "create without events leaves zero materialized rows");

  const repair = applyShareUpdateInMemory(shares, { uid: "owner", tier: "plus" }, {
    shareId: "share_repair",
    filter: { categories: ["work"] },
    events: [event({ id: "work1" })],
  }, config);
  assert.equal(repair.status, 200, "update with unchanged filter still reprojects when events are sent");
  assert.equal(shares.grants.get("share_repair")?.eventCount, 1, "repair update stores projected count");
  const projected = shares.events.get("share_repair__work1");
  assert.ok(projected, "repair update materializes events");
  assert.deepEqual(projected?.recipientUids, ["friend"], "accepted recipient gets recipientUids on reproject");
}

{
  const { social, shares } = createConnectedFixture();
  applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, {
    audience: { uids: ["friend"] },
    filter: { categories: ["work"] },
    events: [event({ id: "work1" }), event({ id: "work2" })],
  }, config, { shareId: "share_api_delivery" });
  applyShareRespondInMemory(shares, social, { uid: "friend" }, { shareId: "share_api_delivery", action: "accept" });
  const delivered = listSharedEventsForRecipientInMemory(shares, social, "friend");
  assert.equal(delivered.length, 2, "accepted recipient receives materialized events via API path");
  assert.equal(delivered[0]?.shareOwnerUid, "owner");
  assert.equal(delivered[0]?.shareId, "share_api_delivery");
}

{
  const { social, shares } = createConnectedFixture();
  applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, {
    audience: { uids: ["friend"] },
    filter: { categories: ["work"] },
    autoSync: true,
  }, config, { shareId: "share_projection" });
  applyShareRespondInMemory(shares, social, { uid: "friend" }, { shareId: "share_projection", action: "accept" });

  const first = applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, {
    shareId: "share_projection",
    events: [
      event({ id: "work1", notes: "private", tasks: [{ id: "t1", text: "secret", done: false }] }),
      event({ id: "school1", category: "school" }),
    ],
  }, config, { nowMs: 10_000 });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.reprojected[0], { shareId: "share_projection", rev: 1, eventCount: 1, truncated: false, adds: 1, edits: 0, deletes: 0 });
  const projected = shares.events.get("share_projection__work1");
  assert.ok(projected, "projected event is materialized");
  assert.deepEqual(projected?.recipientUids, ["friend"], "recipientUids are denormalized");
  assert.equal("notes" in (projected?.event || {}), false, "private notes stripped by projection engine");
  assert.equal("tasks" in (projected?.event || {}), false, "private tasks stripped by default");

  const editAndMoveIn = applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, {
    shareId: "share_projection",
    events: [event({ id: "work1", title: "Work updated" }), event({ id: "school1", category: "work" })],
  }, config, { nowMs: 13_000 });
  assert.equal(editAndMoveIn.status, 200);
  assert.equal(editAndMoveIn.body.reprojected[0].adds, 1, "move-in adds event");
  assert.equal(editAndMoveIn.body.reprojected[0].edits, 1, "changed event edits");

  const movedOut = applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, {
    shareId: "share_projection",
    events: [event({ id: "school1", category: "school" })],
  }, config, { nowMs: 16_000 });
  assert.equal(movedOut.status, 200);
  assert.deepEqual(movedOut.body.reprojected[0].deletes, 2, "move-out deletes prior projected events");
  assert.ok(shares.tombstones.get("share_projection__work1"), "move-out writes tombstone");
  assert.ok(shares.tombstones.get("share_projection__school1"), "second moved-out event tombstoned");

  const movedBackIn = applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, {
    shareId: "share_projection",
    events: [event({ id: "work1" })],
  }, config, { nowMs: 19_000 });
  assert.equal(movedBackIn.status, 200);
  assert.ok(shares.events.get("share_projection__work1"), "move-in rematerializes event");
  assert.equal(shares.tombstones.has("share_projection__work1"), false, "move-in clears stale tombstone");
}

{
  const { social, shares } = createConnectedFixture();
  applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, {
    audience: { uids: ["friend"] },
    autoSync: true,
  }, config, { shareId: "share_revoke" });
  applyShareRespondInMemory(shares, social, { uid: "friend" }, { shareId: "share_revoke", action: "accept" });
  applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, {
    shareId: "share_revoke",
    events: [event({ id: "a" }), event({ id: "b" })],
  }, config, { nowMs: 20_000 });

  const forbidden = applyShareRevokeInMemory(shares, social, { uid: "friend" }, { shareId: "share_revoke" });
  assert.equal(forbidden.status, 403, "recipient cannot revoke owner share");
  const revoked = applyShareRevokeInMemory(shares, social, { uid: "owner" }, { shareId: "share_revoke" });
  assert.equal(revoked.status, 200);
  assert.equal(shares.grants.get("share_revoke")?.status, "revoked");
  assert.equal([...shares.events.values()].some((doc) => doc.shareId === "share_revoke"), false, "revoke purges events");
  assert.ok(shares.tombstones.get("share_revoke__a"), "revoke tombstones event a");
  assert.ok(shares.tombstones.get("share_revoke__b"), "revoke tombstones event b");
}

{
  const { social, shares } = createConnectedFixture();
  applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, {
    audience: { uids: ["friend", "peer"] },
    autoSync: true,
  }, config, { shareId: "share_leave" });
  applyShareRespondInMemory(shares, social, { uid: "friend" }, { shareId: "share_leave", action: "accept" });
  applyShareRespondInMemory(shares, social, { uid: "peer" }, { shareId: "share_leave", action: "accept" });
  applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, {
    shareId: "share_leave",
    events: [event({ id: "shared" })],
  }, config, { nowMs: 30_000 });
  const left = applyShareLeaveInMemory(shares, social, { uid: "friend" }, { shareId: "share_leave" });
  assert.equal(left.status, 200);
  assert.deepEqual(shares.grants.get("share_leave")?.audience.uids, ["peer"], "leaver removed from audience");
  assert.deepEqual(shares.events.get("share_leave__shared")?.recipientUids, ["peer"], "leaver removed from event recipientUids");
  assert.deepEqual(shares.tombstones.get("share_leave__shared")?.recipientUids, ["friend"], "leaver gets local purge tombstone");

  const lastLeft = applyShareLeaveInMemory(shares, social, { uid: "peer" }, { shareId: "share_leave" });
  assert.equal(lastLeft.status, 200);
  assert.equal(shares.grants.get("share_leave")?.status, "revoked", "last recipient leave auto-revokes");
  assert.equal(shares.events.has("share_leave__shared"), false, "auto-revoke purges event");
}

{
  const { social, shares } = createConnectedFixture();
  applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, {
    audience: { uids: ["friend"] },
    autoSync: true,
  }, config, { shareId: "share_debounce" });
  const first = applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, {
    all: true,
    events: [event({ id: "debounced" })],
  }, config, { nowMs: 100_000 });
  assert.equal(first.status, 200);
  assert.equal(first.body.debounced, undefined);
  const second = applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, {
    all: true,
    events: [event({ id: "ignored" })],
  }, config, { nowMs: 101_000 });
  assert.equal(second.status, 200);
  assert.equal(second.body.debounced, true);
  assert.equal(shares.events.has("share_debounce__ignored"), false, "debounced call writes nothing");
}

console.log("share grant self-test passed");
process.exit(0);
