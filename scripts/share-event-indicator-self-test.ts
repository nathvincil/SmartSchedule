import assert from "node:assert/strict";
import type { SchedEvent, ShareGrantSummary } from "../src/lib/types";
import { outgoingShareAudienceLabels, outgoingSharesForEvent } from "../src/lib/shareEventIndicator";

function event(id: string, patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id,
    title: "Dinner",
    category: "social",
    date: "2026-07-20",
    start: "18:00",
    end: "20:00",
    ...patch,
  };
}

function grant(id: string, patch: Partial<ShareGrantSummary> = {}): ShareGrantSummary {
  return {
    shareId: id,
    ownerUid: "owner",
    audience: { type: "user", uids: ["friend"] },
    filter: {},
    permissions: { edit: false, del: false },
    autoSync: true,
    status: "active",
    rev: 1,
    eventCount: 1,
    createdAt: "2026-07-20T12:00:00.000Z",
    updatedAt: "2026-07-20T12:00:00.000Z",
    ...patch,
  };
}

const dinner = event("dinner");
const direct = grant("direct", {
  recipientProfiles: [{ uid: "friend", displayName: "Alex", handle: "alex" }],
});
assert.equal(outgoingSharesForEvent(dinner, [direct]).length, 1);
assert.deepEqual(outgoingShareAudienceLabels(dinner, [direct], {}), ["Alex"]);

const nicknamed = { friend: "Bae" };
assert.deepEqual(outgoingShareAudienceLabels(dinner, [direct], nicknamed), ["Bae"]);
assert.deepEqual(outgoingShareAudienceLabels(dinner, [grant("group", {
  audience: { type: "group", groupId: "g1", uids: ["friend", "other"] },
  groupName: "Weekend crew",
})], nicknamed), ["Weekend crew"]);

assert.equal(outgoingSharesForEvent(dinner, [grant("revoked", { status: "revoked" })]).length, 0);
assert.equal(outgoingSharesForEvent(dinner, [grant("filtered", { filter: { categories: ["work"] } })]).length, 0);
assert.equal(outgoingSharesForEvent(event("incoming", { shareId: "share", shareOwnerUid: "other" }), [direct]).length, 0);
assert.deepEqual(outgoingShareAudienceLabels(dinner, [direct, direct], {}), ["Alex"]);
assert.deepEqual(outgoingShareAudienceLabels(dinner, [grant("unknown", { audience: { type: "user", uids: ["friend"] } })], {}), ["someone"]);
assert.equal(outgoingSharesForEvent(event("device", { origin: "device" }), [direct]).length, 0);
assert.equal(
  outgoingSharesForEvent(event("device", { origin: "device" }), [grant("device", { filter: { includeDeviceEvents: true } })]).length,
  1,
);

console.log("share event indicator self-test passed");

