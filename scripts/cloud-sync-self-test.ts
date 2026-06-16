import assert from "node:assert/strict";
import type { CalMatch, Debt, SchedEvent } from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const originalWarn = console.warn.bind(console);
const originalError = console.error.bind(console);
const isFirebaseNodeHarnessWarning = (args: unknown[]) =>
  args.join(" ").includes("@firebase/auth") && args.join(" ").includes("Expected a class definition");
console.warn = (...args: unknown[]) => { if (!isFirebaseNodeHarnessWarning(args)) originalWarn(...args); };
console.error = (...args: unknown[]) => { if (!isFirebaseNodeHarnessWarning(args)) originalError(...args); };

const { useStore } = await import("../src/lib/store");
const { __cloudSyncInternalsForTests: sync, resetLocalAndCloudData } = await import("../src/lib/cloudSync");
console.warn = originalWarn;
console.error = originalError;

function event(id: string, patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id,
    title: "Shift",
    category: "work",
    date: "2026-06-20",
    start: "10:00",
    end: "12:00",
    ...patch,
  };
}

function debt(id: string, patch: Partial<Debt> = {}): Debt {
  return {
    id,
    kind: "credit_card",
    name: "Visa",
    balance: 500,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

function match(id: string, localId: string, deviceEventId: string): CalMatch {
  return {
    id,
    pairKey: `${localId}|${deviceEventId}`,
    localId,
    deviceEventId,
    deviceKey: `v2:native-${deviceEventId}:2026-06-20T10:00`,
    title: "Shift",
    mineDetail: "Jun 20, 10:00 AM",
    theirsDetail: "Jun 20, 10:00 AM",
  };
}

function resetStore(patch: Partial<ReturnType<typeof useStore.getState>> = {}) {
  storage.clear();
  sync.clearSyncMeta();
  useStore.getState().reset();
  useStore.setState({
    events: [],
    links: [],
    expenses: [],
    debts: [],
    userGoals: [],
    importJobs: [],
    courses: [],
    courseSources: [],
    courseItems: [],
    comments: [],
    history: [],
    checkIns: [],
    pendingCalMatches: [],
    dismissedMatchKeys: [],
    ...patch,
  });
}

function payload(state: Record<string, unknown>, deleted?: Record<string, unknown>) {
  return JSON.stringify({ state, deleted, version: 0 });
}

async function testDebtSyncsButEntitlementsDoNot() {
  resetStore({
    debts: [debt("debt-1")],
    tier: "pro",
    subscription: { tier: "pro", interval: "monthly", startedAt: 1, renewsAt: Date.now() + 100_000, status: "active", source: "store" },
  });

  const parsed = sync.parsePayload(sync.currentSyncPayload());
  assert.equal((parsed.state.debts as Debt[]).length, 1, "debts should be part of the cloud payload");
  assert.equal("tier" in parsed.state, false, "entitlement tier must never sync");
  assert.equal("subscription" in parsed.state, false, "subscription state must never sync");
}

async function testRemoteDeleteOfLinkedEventBecomesNativeTombstone() {
  resetStore({
    events: [event("linked", { extId: "v2:native-1:2026-06-20T10:00" })],
  });
  sync.setSyncMeta({ deviceId: "test-device", recordKeys: { events: ["id:linked"] } });

  sync.applyPayloadUnsafe(payload({ events: [], links: [] }), "remote-delete", "remote-hash");

  const local = useStore.getState().events.find((item) => item.id === "linked");
  assert.equal(local?.deviceDeletePending, true, "remote delete should leave a local tombstone for native calendar cleanup");
  assert.equal(local?.extId, "v2:native-1:2026-06-20T10:00", "native id should remain on the tombstone");

  const parsed = sync.parsePayload(sync.currentSyncPayload());
  assert.ok(parsed.deleted.events?.["id:linked"], "deleted linked event should be journaled so it cannot resurrect");
}

async function testMergeDoesNotResurrectDeletedRecords() {
  const deletedAt = Date.now();
  const remote = payload({ events: [event("gone", { title: "Remote stale" })] }, { events: { "id:gone": deletedAt } });
  const local = payload({ events: [event("gone", { title: "Local stale" })] });

  const merged = sync.parsePayload(sync.mergePayloads(local, remote));

  assert.equal((merged.state.events as SchedEvent[]).some((item) => item.id === "gone"), false, "merge should not bring back tombstoned events");
  assert.equal(merged.deleted.events?.["id:gone"], deletedAt, "merge should carry the tombstone forward");
}

async function testApplyPreservesLocalDeviceDirtyLinkage() {
  resetStore({
    events: [event("same", { extId: "v2:native-2:2026-06-20T10:00", deviceDirty: true })],
  });

  sync.applyPayloadUnsafe(payload({ events: [event("same", { title: "Remote title" })] }), "remote-edit", "remote-hash");

  const local = useStore.getState().events.find((item) => item.id === "same");
  assert.equal(local?.extId, "v2:native-2:2026-06-20T10:00", "cloud apply should keep local native link ids");
  assert.equal(local?.deviceDirty, true, "cloud apply should not clear pending native pushes");
}

async function testApplySurvivesStorageWriteFailure() {
  resetStore({
    events: [event("local")],
  });
  const originalSetItem = (globalThis as any).localStorage.setItem;
  (globalThis as any).localStorage.setItem = () => { throw new Error("storage full"); };
  try {
    sync.applyPayloadUnsafe(payload({ events: [event("remote", { title: "Remote safe" })] }), "remote-storage", "remote-hash");
    assert.equal(useStore.getState().events.some((item) => item.id === "remote"), true, "cloud apply should still update Zustand when persistence writes fail");
  } finally {
    (globalThis as any).localStorage.setItem = originalSetItem;
  }
}

async function testDanglingCalendarMatchesArePruned() {
  resetStore({
    events: [event("mine"), event("theirs", { origin: "device", extId: "v2:native-theirs:2026-06-20T10:00" }), event("other")],
    pendingCalMatches: [
      match("m1", "mine", "theirs"),
      match("m2", "other", "theirs"),
    ],
  });

  useStore.getState().resolveCalMatch("m1", "mine");

  assert.deepEqual(useStore.getState().pendingCalMatches, [], "resolving one match should drop other matches that referenced the removed event");
}

async function testResetClearsSyncDataCompletely() {
  resetStore({
    events: [event("leftover")],
    courseImports: [{ id: "course-import", courseId: "c1", courseLabel: "Math", status: "reading", createdAt: 1 }] as any,
    pendingCalMatches: [match("m1", "leftover", "ghost")],
    dismissedMatchKeys: ["leftover|ghost"],
    calendarSync: { enabled: true, auto: true, lastSync: 123 },
    notifPrefs: { enabled: true, eventReminders: true, leadMinutes: 5, dailyCheckin: true, checkinHour: 9, morningSummary: true, summaryHour: 7 },
    promo: { until: Date.now() + 100_000, priorTier: "free" },
    widgetOrder: ["money"],
    mapsSheetLocation: "123 Main",
  });

  useStore.getState().reset();
  const state = useStore.getState();

  assert.deepEqual(state.events, []);
  assert.deepEqual(state.courseImports, []);
  assert.deepEqual(state.pendingCalMatches, []);
  assert.deepEqual(state.dismissedMatchKeys, []);
  assert.equal(state.calendarSync.enabled, false);
  assert.equal(state.calendarSync.lastSync, null);
  assert.equal(state.notifPrefs.enabled, false);
  assert.equal(state.promo, null);
  assert.deepEqual(state.widgetOrder, ["health", "today", "next", "ring", "study", "ask"]);
  assert.equal(state.mapsSheetLocation, null);
}

async function testResetHelperClearsLocalStateWithoutCloud() {
  resetStore({
    events: [event("reset-helper")],
    debts: [debt("reset-debt")],
    tier: "pro",
  });

  await resetLocalAndCloudData();
  const state = useStore.getState();

  assert.deepEqual(state.events, []);
  assert.deepEqual(state.debts, []);
  assert.equal(state.tier, "free");
}

async function testResetHelperSurvivesStorageWriteFailure() {
  resetStore({
    events: [event("reset-storage")],
    debts: [debt("reset-debt-storage")],
    tier: "pro",
  });
  const originalSetItem = (globalThis as any).localStorage.setItem;
  (globalThis as any).localStorage.setItem = () => { throw new Error("storage full"); };
  try {
    await resetLocalAndCloudData();
    const state = useStore.getState();
    assert.deepEqual(state.events, []);
    assert.deepEqual(state.debts, []);
    assert.equal(state.tier, "free");
  } finally {
    (globalThis as any).localStorage.setItem = originalSetItem;
  }
}

await testDebtSyncsButEntitlementsDoNot();
await testRemoteDeleteOfLinkedEventBecomesNativeTombstone();
await testMergeDoesNotResurrectDeletedRecords();
await testApplyPreservesLocalDeviceDirtyLinkage();
await testApplySurvivesStorageWriteFailure();
await testDanglingCalendarMatchesArePruned();
await testResetClearsSyncDataCompletely();
await testResetHelperClearsLocalStateWithoutCloud();
await testResetHelperSurvivesStorageWriteFailure();

console.log("cloud sync self-test passed");
