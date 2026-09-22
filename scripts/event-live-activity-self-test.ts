import assert from "node:assert/strict";
import { cleanLiveEvents, liveEventState, liveEventBoundaries, liveEventMessage, eventLiveActivityService, type LiveEvent } from "../src/server/eventLiveActivity";

const at = (time: string) => Date.parse(`2026-09-21T${time}:00-04:00`);
const event = (id: string, start: string, end: string): LiveEvent => ({
  id, title: id, date: "2026-09-21", start, end, startAt: at(start), endAt: at(end), location: "H-110",
});
const events = [event("Morning", "09:00", "10:00"), event("ENGR332 LEC", "12:35", "13:50"), event("Lab", "13:50", "15:00")];
assert.equal(liveEventState(events, at("09:59"))?.id, "Morning");
assert.equal(liveEventState(events, at("10:00"))?.id, "ENGR332 LEC");
assert.equal(liveEventState(events, at("10:00"))?.isCurrent, false);
assert.equal(liveEventState(events, at("10:00"))?.start, "12:35");
assert.equal(liveEventState(events, at("12:35"))?.isCurrent, true);
assert.equal(liveEventState(events, at("13:50"))?.id, "Lab");
assert.equal(liveEventState(events, at("15:00")), null);
assert.equal(liveEventState(events.slice(1), at("09:30"))?.id, "ENGR332 LEC", "deletion immediately removes current event");
assert.equal(liveEventState([events[0], event("Overlap", "09:30", "11:00")], at("10:00"))?.id, "Overlap");
assert.equal(liveEventState([events[0], event("Overlap", "09:30", "11:00")], at("10:00"))?.isCurrent, true);
assert.deepEqual(liveEventBoundaries(events, at("09:30"), at("17:00")), ["10:00", "12:35", "13:50", "15:00", "17:00"].map(at));
assert.equal(liveEventMessage("device", "activity", events, at("13:55"), at("17:00")).message.apns.payload.aps["content-state"].id, "Lab", "late task resolves current clock, not original boundary");
assert.equal(liveEventMessage("device", "activity", events, at("15:00"), at("17:00")).message.apns.payload.aps.event, "end");
assert.equal(liveEventMessage("device", "activity", events, at("09:45"), at("09:40")).message.apns.payload.aps.event, "end", "respect ActivityKit lifetime");
assert.equal(liveEventMessage("device", "activity", events, at("09:30"), at("17:00")).message.apns.payload.aps["stale-date"], at("10:00") / 1000);
assert.throws(() => cleanLiveEvents([{ ...events[0], endAt: NaN }]));
assert.throws(() => cleanLiveEvents(Array(33).fill(events[0])));
assert.equal(cleanLiveEvents([{ ...events[0], privateNotes: "not for widgets" }])[0].hasOwnProperty("privateNotes"), false);

// In-memory Firestore adapter exercises the actual scheduling/revision service.
const documents = new Map<string, any>();
const jobs: { id: string; revision: string; at: number }[] = [];
const sent: ReturnType<typeof liveEventMessage>[] = [];
let now = at("09:30");
let failEnqueue = false;
const fs: any = {
  collection: () => ({ doc: (id: string): any => ({ id, firestore: fs, get: async () => ({ data: () => documents.get(id) }) }) }),
  runTransaction: async (fn: any) => fn({
    get: async (ref: any) => ref.get(),
    set: (ref: any, value: any) => documents.set(ref.id, value),
    update: (ref: any, patch: any) => documents.set(ref.id, { ...documents.get(ref.id), ...patch }),
    delete: (ref: any) => documents.delete(ref.id),
  }),
};
const service = eventLiveActivityService({ store: () => fs, now: () => now,
  enqueue: async (id, revision, at) => { if (failEnqueue) throw Error("queue unavailable"); jobs.push({ id, revision, at }); },
  send: async message => { sent.push(message); },
});
const body = { activityId: "activity-a", activityToken: "ab".repeat(32), fcmToken: "fcm-device", snapshotAt: now, events };
await service.register("user-a", body);
const original = jobs[0];
const count = jobs.length;
await service.register("user-a", body);
assert.equal(jobs.length, count, "unchanged sync does not spend push/queue budget");
await service.register("user-a", { ...body, snapshotAt: now + 100 });
await service.register("user-a", { ...body, snapshotAt: now + 50, events: [events[2]] });
assert.equal(documents.get(original.id).revision, original.revision, "no-op snapshot advances the version watermark");
now = at("10:00");
await service.run(original.id, original.revision);
assert.equal(sent.at(-1)?.message.apns.payload.aps["content-state"].id, "ENGR332 LEC");
await service.register("user-a", { ...body, snapshotAt: now, events: [events[2]] });
const updated = jobs.at(-1)!;
const sends = sent.length;
await service.run(original.id, original.revision);
assert.equal(sent.length, sends, "old jobs cannot restore deleted event");
await service.register("user-a", { ...body, snapshotAt: now - 1000 });
assert.equal(documents.get(updated.id).revision, updated.revision, "older in-flight snapshot cannot undo edit");
await service.run(updated.id, updated.revision);
assert.equal(sent.at(-1)?.message.apns.payload.aps["content-state"].id, "Lab");
await service.register("user-b", { ...body, snapshotAt: now });
assert.equal(documents.size, 2, "accounts are isolated");
failEnqueue = true;
await assert.rejects(service.register("user-a", { ...body, snapshotAt: now + 1, events: [] }));
failEnqueue = false;
await service.register("user-a", { ...body, snapshotAt: now + 1, events: [] });
const cancellation = jobs.at(-1)!;
await service.run(cancellation.id, cancellation.revision);
assert.equal(sent.at(-1)?.message.apns.payload.aps.event, "end");
assert.equal(documents.size, 1, "empty queue retires sensitive registration");
await assert.rejects(service.register("user-a", { ...body, snapshotAt: 0 }));
const beforeFractional = jobs.length;
await service.register("fractional-clock", { ...body, snapshotAt: now, createdAt: now - 123.456 });
assert.ok(jobs.slice(beforeFractional).every(job => Number.isInteger(job.at)),
  "Swift's fractional-millisecond creation time must not produce invalid Cloud Tasks IDs");
assert.equal(documents.get(jobs.at(-1)!.id).scheduled, true);
assert.ok(jobs.at(-1)!.at >= documents.get(jobs.at(-1)!.id).expiresAt,
  "the expiry task must not fire before the activity expires");
console.log("Live Activity boundaries, stale jobs, edits, deletion, retry, privacy and account isolation passed");
