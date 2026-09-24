import assert from "node:assert/strict";
import type { SchedEvent, SharedSchedEvent } from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { selectVisibleEvents, sharedEventStoreKey, useStore } = await import("../src/lib/store");
const { __cloudSyncInternalsForTests } = await import("../src/lib/cloudSync");
const { repairLeakedSharedEvents } = await import("../src/lib/shareSync");
const { __proposalInternalsForTests, acceptedProposalAppliesToUid } = await import("../src/lib/proposals");
const { plannerSelfActionsWithSharedPlanIdentity } = await import("../src/lib/plannerChat");
const { countPushableEvents, calendarSyncWorkSignature } = await import("../src/lib/calendarSync");

function ownEvent(overrides: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id: "own",
    title: "Mine",
    category: "work",
    date: "2026-07-10",
    start: "09:00",
    end: "10:00",
    ...overrides,
  } as SchedEvent;
}

function sharedEvent(overrides: Partial<SharedSchedEvent> = {}): SharedSchedEvent {
  return {
    ...ownEvent({ id: "shared", title: "Shared shift" }),
    shareId: "share_1",
    shareOwnerUid: "owner",
    shareOwnerName: "Owner",
    ...overrides,
  };
}

function reset() {
  storage.clear();
  useStore.getState().reset();
}

reset();
useStore.setState({ events: [ownEvent()] });
const shared = sharedEvent();
const key = sharedEventStoreKey(shared.shareId, shared.id);

useStore.getState().setSharedEvents([shared]);
assert.equal(useStore.getState().events.length, 1, "shared events do not merge into canonical events");
assert.equal(useStore.getState().sharedEvents[key]?.title, "Shared shift", "shared event lands in sharedEvents slice");
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id).sort(), ["own", "shared"], "selector combines own + shared events");

useStore.getState().toggleShareHidden("share", "share_1", true);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id), ["own"], "hidden share source is excluded");
useStore.getState().toggleShareHidden("share", "share_1", false);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id).sort(), ["own", "shared"], "unhiding share restores it");

useStore.getState().toggleShareHidden("event", key, true);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id), ["own"], "hidden shared event is excluded");
useStore.getState().toggleShareHidden("event", key, false);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id).sort(), ["own", "shared"], "unhiding event restores it");

// High-confidence fuzzy duplicates are collapsed for display without deleting
// either source. This covers the screenshot shape: one owned course row and one
// shared projection with an exact title and a 15-minute calendar drift.
reset();
const ownedTwin = ownEvent({ id: "owned-twin", title: "COEN 352 TUT", start: "10:30", end: "11:45" });
const sharedTwin = sharedEvent({ id: "shared-twin", title: "COEN 352 TUT", start: "10:15", end: "11:30" });
useStore.setState({ events: [ownedTwin] });
useStore.getState().setSharedEvents([sharedTwin]);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((event) => event.id), ["owned-twin"], "owned/shared near-twins render once");
assert.equal(useStore.getState().events.length, 1, "fuzzy display dedupe never deletes the owned source");
assert.equal(Object.keys(useStore.getState().sharedEvents).length, 1, "fuzzy display dedupe never deletes the shared source");

// Same-name reminders created independently are also collapsed at render time;
// two distinct native calendar records remain visible because their native ids
// are explicit evidence that they are separate appointments.
reset();
useStore.setState({ events: [
  ownEvent({ id: "reminder-a", title: "Fête de danaé langlois", reminder: true, start: "08:00", end: "08:00" }),
  ownEvent({ id: "reminder-b", title: "Fête de danaé langlois", reminder: true, start: "08:00", end: "08:00" }),
] });
assert.equal(selectVisibleEvents(useStore.getState()).length, 1, "same-name reminders render once");
useStore.setState({ events: [
  ownEvent({ id: "native-a", title: "COEN 352 TUT", extId: "native-a", start: "10:15", end: "11:30" }),
  ownEvent({ id: "native-b", title: "COEN 352 TUT", extId: "native-b", start: "10:30", end: "11:45" }),
] });
assert.equal(selectVisibleEvents(useStore.getState()).length, 2, "distinct native records remain separate");
useStore.setState({ events: [
  ownEvent({ id: "fuzzy-a", title: "ENGR 233 TUT", start: "08:15", end: "10:00" }),
  ownEvent({ id: "fuzzy-b", title: "ENGR 233 Tutorial", start: "08:25", end: "10:05" }),
] });
assert.equal(selectVisibleEvents(useStore.getState()).length, 1, "85%+ title matches with strong overlap render once");

// Restore the baseline pair for the share-filter assertions below.
reset();
useStore.setState({ events: [ownEvent()] });
useStore.getState().setSharedEvents([shared]);

// Calendar filter drawer: per-owner hide never touches own events, and category
// restriction only ever narrows shared events (a user's own calendar is theirs
// regardless of which categories they're filtering friends down to).
useStore.getState().toggleShareOwnerHidden("owner", true);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id), ["own"], "hiding a share owner excludes their shared events");
useStore.getState().toggleShareOwnerHidden("owner", false);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id).sort(), ["own", "shared"], "unhiding the owner restores their shared events");
useStore.getState().toggleShareOwnerHidden("someone-else", true);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id).sort(), ["own", "shared"], "hiding an unrelated owner uid is a no-op");

useStore.getState().setShareCategoryFilter(["fitness"]);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id), ["own"], "category filter excludes shared events outside the selected categories");
assert.equal(useStore.getState().events[0].category, "work", "the user's own work-category event is untouched by the friends-only category filter");
useStore.getState().setShareCategoryFilter(["work"]);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id).sort(), ["own", "shared"], "matching category restores the shared event");
useStore.getState().setShareCategoryFilter([]);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id).sort(), ["own", "shared"], "clearing the category filter shows every category again");

// REGRESSION: selectVisibleEvents must be reference-stable across an UNRELATED
// store update, or every `useStore(selectVisibleEvents)` subscriber re-renders on
// every single store change anywhere in the app (this store has no shallow-equality
// wrapper). Found via a real device crash report ("Maximum update depth exceeded")
// traced to this selector feeding an unstable prop into a component whose effect
// dependency array included the raw array (not a content signature).
{
  const originalEvents = useStore.getState().events;
  const before = selectVisibleEvents(useStore.getState());
  useStore.getState().touchRetentionDay(); // touches an unrelated slice only
  const after = selectVisibleEvents(useStore.getState());
  assert.equal(before, after, "selector returns the SAME array reference when events/sharedEvents/shareView haven't changed");

  useStore.setState({ events: [...originalEvents, ownEvent({ title: "Second" })] });
  const afterRealChange = selectVisibleEvents(useStore.getState());
  assert.notEqual(after, afterRealChange, "selector returns a NEW reference once events actually change");
  assert.equal(afterRealChange.length, 3, "and the new result reflects the real change (own + new own + shared)");

  useStore.setState({ events: originalEvents }); // restore for the assertions below
}

useStore.getState().removeSharedEvents([key]);
assert.equal(Object.keys(useStore.getState().sharedEvents).length, 0, "tombstone key removes shared event");
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id), ["own"], "selector drops removed shared event");

useStore.getState().setSharedEvents([shared]);
useStore.getState().toggleShareHidden("share", "share_1", true);
const payload = JSON.parse(__cloudSyncInternalsForTests.currentSyncPayload());
assert.equal("sharedEvents" in payload.state, false, "cloud payload excludes sharedEvents");
assert.equal("shareView" in payload.state, false, "cloud payload excludes shareView");
assert.equal(__cloudSyncInternalsForTests.syncKeys.includes("sharedEvents" as never), false, "SYNC_KEYS excludes sharedEvents");
assert.equal(__cloudSyncInternalsForTests.syncKeys.includes("shareView" as never), false, "SYNC_KEYS excludes shareView");

// The same source event may be exposed by both a direct share and a group share.
// Keep both grants internally (revocation/permissions remain independent), but render once.
reset();
const direct = sharedEvent({ shareId: "direct", sharePermissions: { edit: false, del: false } });
const group = sharedEvent({ shareId: "group", sharePermissions: { edit: true, del: false } });
useStore.getState().setSharedEvents([direct, group]);
const oneSource = selectVisibleEvents(useStore.getState());
assert.equal(oneSource.length, 1, "one owner event shared through multiple grants renders once");
assert.equal((oneSource[0] as SharedSchedEvent).shareId, "group", "the most capable projection wins canonical display");
assert.equal(Object.keys(useStore.getState().sharedEvents).length, 2, "grant-specific projections remain available for lifecycle handling");

// Planner-created participant copies share one collaboration id. A user's own accepted
// copy wins over projections from every other participant, including group fan-out.
reset();
const sharedPlanId = "plan_same_meeting";
useStore.setState({ events: [ownEvent({ sharedPlanId, title: "Study group" })] });
useStore.getState().setSharedEvents([
  sharedEvent({ id: "peer-a", shareId: "share-a", shareOwnerUid: "peer-a", sharedPlanId, title: "Study group" }),
  sharedEvent({ id: "peer-b", shareId: "share-b", shareOwnerUid: "peer-b", sharedPlanId, title: "Study group" }),
]);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((event) => event.id), ["own"], "participant projections do not duplicate the local shared-plan copy");

// Legacy builds could persist a received projection in the owner's event array. Repair it
// into the shared slice, keep it out of the owner's cloud payload, and preserve its managed
// device-calendar projection.
reset();
const leaked = sharedEvent({ id: "leaked", shareId: "legacy-share" });
useStore.setState({ events: [leaked] });
assert.equal(countPushableEvents(useStore.getState().events), 1, "an accepted shared projection is eligible for managed device projection");
assert.notEqual(calendarSyncWorkSignature(useStore.getState().events), "", "an accepted projection schedules device sync work");
assert.equal(repairLeakedSharedEvents(), 1, "legacy leaked projection is detected");
assert.equal(useStore.getState().events.length, 0, "legacy projection leaves the owner's canonical event list");
assert.equal(useStore.getState().sharedEvents[sharedEventStoreKey("legacy-share", "leaked")]?.shareOwnerUid, "owner", "legacy projection is restored as shared data");
const repairedPayload = JSON.parse(__cloudSyncInternalsForTests.currentSyncPayload());
assert.deepEqual(repairedPayload.state.events, [], "repaired projection never uploads as an owned cloud event");

reset();
const linkedLeak = sharedEvent({ id: "linked-leak", shareId: "legacy-linked", extId: "v2:native-shared:2026-07-10T09:00" });
useStore.setState({ events: [linkedLeak] });
assert.equal(repairLeakedSharedEvents(), 1, "linked legacy projection is detected");
assert.equal(useStore.getState().events.length, 0, "linked legacy projection no longer masquerades as an owned event");
assert.equal(useStore.getState().sharedEvents[sharedEventStoreKey("legacy-linked", "linked-leak")]?.extId, linkedLeak.extId, "repair adopts the existing native link instead of deleting and recreating it");
assert.equal(selectVisibleEvents(useStore.getState()).length, 1, "only the repaired shared projection remains visible");
assert.equal(repairLeakedSharedEvents(), 0, "repeated repair does not keep revising the same cleanup tombstone");

// Share refreshes are authoritative for content but native ids are local to each device.
// Keep the link through edits, and queue a deterministic native deletion when access ends.
const linkedKey = sharedEventStoreKey("legacy-linked", "linked-leak");
useStore.getState().setSharedEvents([{ ...linkedLeak, title: "Approved rename" }]);
assert.equal(useStore.getState().sharedEvents[linkedKey]?.extId, linkedLeak.extId, "approved remote edits preserve the device-local id");
assert.equal(useStore.getState().sharedEvents[linkedKey]?.deviceDirty, true, "approved remote edits schedule an in-place native update");
useStore.getState().removeSharedEvents([linkedKey]);
const sharedCleanup = useStore.getState().events.find((event) => event.deviceDeletePending);
assert.equal(useStore.getState().sharedEvents[linkedKey], undefined, "revoked share leaves the visible shared slice immediately");
assert.equal(sharedCleanup?.extId, linkedLeak.extId, "revocation cleanup retains the native id to delete");
assert.equal(sharedCleanup?.cancelled, true, "revocation cleanup cannot render as a live owned event");

// Accepted create proposals are keyed by proposal/shared-plan identity, not mutable content.
// Replaying the Firestore snapshot after the user edits the event must not add it again.
reset();
const proposalData = {
  id: "proposal-create-1",
  kind: "create",
  plannerMessageId: "planner-message-1",
  current: { date: "2026-07-15", start: "14:00", end: "15:00" },
  newEvent: { title: "Project review", category: "work" },
};
__proposalInternalsForTests.applyAcceptedProposalLocally(proposalData);
assert.equal(useStore.getState().events.length, 1, "accepted create adds one event");
const created = useStore.getState().events[0];
const senderAction = plannerSelfActionsWithSharedPlanIdentity([{
  kind: "create",
  event: { ...proposalData.newEvent, ...proposalData.current, category: "work" },
}], proposalData.plannerMessageId)[0];
assert.equal(created.sharedPlanId, senderAction.event?.sharedPlanId, "sender and recipient copies receive the same shared-plan identity");
useStore.getState().updateEvent(created.id, { title: "Project review updated" });
__proposalInternalsForTests.applyAcceptedProposalLocally(proposalData);
assert.equal(useStore.getState().events.length, 1, "accepted proposal snapshot replay stays idempotent after a local edit");
assert.equal(useStore.getState().events[0].title, "Project review updated", "snapshot replay does not overwrite the newer local edit");

// Completion is a positive work record: it must never inherit a stale
// cancellation flag, otherwise a finished shift disappears from revenue.
reset();
useStore.setState({ events: [ownEvent({ id: "completed-shift", cancelled: true, done: false })] });
useStore.getState().updateEvent("completed-shift", { done: true });
assert.equal(useStore.getState().events[0].done, true, "marking work done persists completion");
assert.equal(useStore.getState().events[0].cancelled, false, "marking work done clears stale cancellation");

assert.equal(acceptedProposalAppliesToUid({ status: "accepted", masterUid: "master", acceptedParticipantUids: ["master", "acceptor"] }, "acceptor"), true, "finalized group proposal applies to an acceptor");
assert.equal(acceptedProposalAppliesToUid({ status: "accepted", masterUid: "master", acceptedParticipantUids: ["master", "acceptor"] }, "decliner"), false, "finalized group proposal never applies to a decliner");
assert.equal(acceptedProposalAppliesToUid({ status: "pending", masterUid: "master", acceptedParticipantUids: ["master", "acceptor"] }, "acceptor"), false, "participant acceptance alone does not apply before finalization");

console.log("share store self-test passed");
process.exit(0);
