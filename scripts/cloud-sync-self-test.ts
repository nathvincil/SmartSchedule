import assert from "node:assert/strict";
import type { CalMatch, Debt, Expense, Goal, SchedEvent } from "../src/lib/types";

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

function expense(id: string, patch: Partial<Expense> = {}): Expense {
  return {
    id,
    title: "Groceries",
    amount: 42,
    category: "groceries",
    date: "2026-06-20",
    flow: "expense",
    ...patch,
  };
}

function goal(id: string, patch: Partial<Goal> = {}): Goal {
  return {
    id,
    kind: "money",
    title: "Emergency fund",
    emoji: "$",
    createdAt: 1,
    targetAmount: 1000,
    savedAmount: 100,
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

function accountPrefs(updatedAt: number, patch: Record<string, unknown> = {}) {
  return {
    version: 1,
    updatedAt,
    persona: "general",
    userProfile: {},
    languageAuto: false,
    language: "en",
    themeMode: "dark",
    accent: "default",
    mapsProvider: "auto",
    soundEffectsEnabled: true,
    notifPrefs: {
      enabled: false,
      eventReminders: true,
      leadMinutes: 30,
      dailyCheckin: true,
      checkinHour: 20,
      morningSummary: false,
      summaryHour: 7,
      predayReminders: true,
      predayHour: 20,
      chatNotifications: true,
    },
    calendarAutoSync: true,
    widgetOrder: ["health", "today"],
    todayCards: ["ring", "goals"],
    todaySourceSelection: null,
    tourSeen: true,
    seenFlows: { welcome: true },
    pendingImportDemo: false,
    bottomTabs: ["home", "calendar", "assistant"],
    peopleDockDefaultApplied: true,
    // Default these fixtures to a POST-migration account so existing cases keep
    // exercising dock sanitization/merging rather than the one-time forced reset.
    // The reset itself is covered explicitly below.
    bottomDockForcedResetApplied: true,
    collapsedSettingsSections: ["feedback"],
    settingsSectionDefaultsApplied: true,
    ...patch,
  };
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

async function testEventMoneyAndWorkspacePayloadCoverage() {
  resetStore({
    events: [event("event-rich", {
      title: "Client shift",
      category: "work",
      color: "#ff3b30",
      priority: "urgent",
      tags: ["client", "paid"],
      reminderLeadMinutes: 30,
      payRate: 24,
      commission: 12,
      actualPayReceived: 180,
      workProfileId: "job-1",
      tasks: [
        { id: "task-1", text: "Bring form", done: false },
        { id: "task-2", text: "Send invoice", done: true },
      ],
    })],
    expenses: [expense("expense-1")],
    debts: [debt("debt-1")],
    userGoals: [goal("goal-1")],
    courses: [{ id: "course-1", code: "COEN 311", name: "Algorithms", term: "Summer", color: "#5b8cff", priority: "normal", weeklyStudyHours: 3, gradeTarget: "B+", createdAt: 1, updatedAt: 2 }],
    courseSources: [{ id: "source-1", courseId: "course-1", type: "syllabus", title: "Syllabus", rawText: "Week 1", createdAt: 1 }],
    courseItems: [{
      id: "item-1",
      courseId: "course-1",
      sourceId: "source-1",
      type: "deadline",
      title: "Assignment 1",
      date: "2026-06-21",
      weight: "25%",
      score: "82%",
      topics: ["Graphs", "Dynamic programming"],
      mastery: 42,
      estimatedMinutes: 240,
      practicePrompts: ["Trace one graph algorithm by hand."],
      milestone: "Problems 1-6",
      confidence: 0.9,
      status: "approved",
      createdEventIds: ["event-rich"],
      createdAt: 1,
    }],
    syllabi: { "coen 311": "grading scheme" },
    investmentProfile: {
      currentWealth: 250,
      investPayPct: 10,
      investCommissionPct: 25,
      annualReturnPct: 7,
      years: 5,
      workProfiles: [{ id: "job-1", name: "Cafe", color: "#34d399", wage: 24, sourceLabels: ["Client shift"], active: true }],
      paySchedule: { enabled: true, frequency: "biweekly", anchorDate: "2026-06-19", semiDays: [15, 31], monthlyDay: 31, lagDays: 0 },
      updatedAt: 9,
    },
    featurePrompts: { "money-tour": true },
  } as any);

  const parsed = sync.parsePayload(sync.currentSyncPayload());
  const syncedEvent = (parsed.state.events as SchedEvent[]).find((item) => item.id === "event-rich");

  assert.equal(syncedEvent?.tasks?.length, 2, "event checklist tasks should sync with the event");
  assert.equal(syncedEvent?.priority, "urgent", "event priority should sync");
  assert.equal(syncedEvent?.color, "#ff3b30", "event color should sync");
  assert.equal(syncedEvent?.workProfileId, "job-1", "event money/work profile link should sync");
  assert.equal((parsed.state.expenses as Expense[]).length, 1, "expenses should sync");
  assert.equal((parsed.state.userGoals as Goal[]).length, 1, "money goals should sync");
  assert.equal((parsed.state.courses as any[]).length, 1, "courses/workspace records should sync");
  assert.equal((parsed.state.courseSources as any[]).length, 1, "workspace sources should sync");
  assert.equal((parsed.state.courseItems as any[]).length, 1, "workspace items should sync");
  assert.equal((parsed.state.courses as any[])[0].gradeTarget, "B+", "course grade target should sync");
  assert.deepEqual((parsed.state.courseItems as any[])[0].topics, ["Graphs", "Dynamic programming"], "study topics should sync");
  assert.equal((parsed.state.courseItems as any[])[0].mastery, 42, "study mastery should sync");
  assert.equal((parsed.state.courseItems as any[])[0].estimatedMinutes, 240, "study effort should sync");
  assert.deepEqual((parsed.state.courseItems as any[])[0].practicePrompts, ["Trace one graph algorithm by hand."], "practice prompts should sync");
  assert.equal((parsed.state.courseItems as any[])[0].milestone, "Problems 1-6", "study milestone should sync");
  assert.equal((parsed.state.syllabi as Record<string, string>)["coen 311"], "grading scheme", "syllabus text should sync");
  assert.equal((parsed.state.investmentProfile as any).workProfiles[0].id, "job-1", "work profiles should sync inside the money profile");
  assert.equal((parsed.state.featurePrompts as Record<string, boolean>)["money-tour"], true, "feature prompt state should sync");
}

async function testDuplicateSameIdRepairKeepsAllTasks() {
  resetStore({
    events: [
      event("same", { tasks: [{ id: "task-a", text: "Bring form", done: false }] }),
      event("same", { tasks: [{ id: "task-b", text: "Send invoice", done: true }] }),
    ],
  });

  const parsed = sync.parsePayload(sync.currentSyncPayload());
  const repaired = (parsed.state.events as SchedEvent[]).find((item) => item.id === "same");
  assert.deepEqual(
    (repaired?.tasks || []).map((task) => task.text).sort(),
    ["Bring form", "Send invoice"],
    "same-id event repair should merge checklist tasks instead of dropping one side",
  );
}

async function testEventTasksSaveCleanlyThroughStore() {
  resetStore();
  const { id: _draftId, ...draft } = event("draft", {
    title: "Project block",
    tasks: [
      { id: "task-a", text: "  Bring form  ", done: false },
      { id: "task-empty", text: "   ", done: true },
      { id: "", text: "Send invoice", done: true },
    ],
  });

  const id = useStore.getState().addEvent(draft);
  let saved = useStore.getState().events.find((item) => item.id === id);
  assert.deepEqual(
    (saved?.tasks || []).map((task) => ({ text: task.text, done: task.done })),
    [
      { text: "Bring form", done: false },
      { text: "Send invoice", done: true },
    ],
    "adding an event should trim tasks and drop empty task rows",
  );

  useStore.getState().updateEvent(id, {
    tasks: [
      ...(saved?.tasks || []),
      { id: "task-b", text: "  Pack laptop ", done: false },
      { id: "task-blank-2", text: "", done: false },
    ],
  });
  saved = useStore.getState().events.find((item) => item.id === id);
  assert.deepEqual(
    (saved?.tasks || []).map((task) => task.text),
    ["Bring form", "Send invoice", "Pack laptop"],
    "updating an event should save only non-empty checklist tasks",
  );

  const parsed = sync.parsePayload(sync.currentSyncPayload());
  const synced = (parsed.state.events as SchedEvent[]).find((item) => item.id === id);
  assert.deepEqual(
    (synced?.tasks || []).map((task) => task.text),
    ["Bring form", "Send invoice", "Pack laptop"],
    "clean saved tasks should be the exact tasks sent to cloud sync",
  );
}

async function testSameEventIdCloudMergePreservesChecklistAndEventDetails() {
  const remote = payload({
    events: [event("shared", {
      title: "Remote shift",
      notes: "Bring the printed waiver.",
      location: "Room A",
      tasks: [{ id: "task-remote", text: "Bring form", done: true }],
      tags: ["client", "paid"],
      doneDates: ["2026-06-20"],
      exDates: ["2026-06-27"],
      priority: "urgent",
    })],
  });
  const local = payload({
    events: [event("shared", {
      title: "Local shift title",
      notes: "Ask about next week.",
      location: "Room B",
      color: "#ff3b30",
      tasks: [{ id: "task-local", text: "Pack laptop", done: false }],
      tags: ["personal"],
      undoneDates: ["2026-06-21"],
      workProfileId: "job-2",
    })],
  });

  const merged = sync.parsePayload(sync.mergePayloads(local, remote));
  const saved = (merged.state.events as SchedEvent[]).find((item) => item.id === "shared");

  assert.equal(saved?.title, "Local shift title", "local scalar event edits should still win");
  assert.equal(saved?.location, "Room B", "local non-empty location should still win");
  assert.equal(saved?.color, "#ff3b30", "event color should survive same-id merge");
  assert.equal(saved?.workProfileId, "job-2", "event work profile should survive same-id merge");
  assert.deepEqual(
    (saved?.tasks || []).map((task) => ({ text: task.text, done: task.done })),
    [
      { text: "Bring form", done: true },
      { text: "Pack laptop", done: false },
    ],
    "same-id cloud merge should union event checklist tasks instead of replacing the event blob",
  );
  assert.deepEqual(saved?.tags?.sort(), ["client", "paid", "personal"], "event tags should union across devices");
  assert.deepEqual(saved?.doneDates, ["2026-06-20"], "per-occurrence done dates should survive from the remote copy");
  assert.deepEqual(saved?.undoneDates, ["2026-06-21"], "per-occurrence undone dates should survive from the local copy");
  assert.deepEqual(saved?.exDates, ["2026-06-27"], "recurrence exception dates should survive same-id merge");
  assert.match(saved?.notes || "", /Bring the printed waiver/);
  assert.match(saved?.notes || "", /Ask about next week/);
}

async function testCloudApplyKeepsRemoteTasksOnLocallyLinkedEvent() {
  resetStore({
    events: [event("linked-content", {
      extId: "v2:native-linked:2026-06-20T10:00",
      deviceDirty: true,
      title: "Local linked shell",
    })],
  });

  sync.applyPayloadUnsafe(
    payload({
      events: [event("linked-content", {
        title: "Cloud content",
        tasks: [{ id: "task-cloud", text: "Synced checklist item", done: false }],
        tags: ["cloud"],
        notes: "Cloud-side note",
      })],
    }),
    "remote-with-tasks",
    "remote-hash",
  );

  const saved = useStore.getState().events.find((item) => item.id === "linked-content");
  assert.equal(saved?.extId, "v2:native-linked:2026-06-20T10:00", "cloud apply should keep the local native calendar id");
  assert.equal(saved?.deviceDirty, true, "cloud apply should keep local native dirty state");
  assert.deepEqual(
    (saved?.tasks || []).map((task) => task.text),
    ["Synced checklist item"],
    "cloud apply should keep remote event tasks while reattaching local device linkage",
  );
  assert.deepEqual(saved?.tags, ["cloud"], "cloud apply should keep event tags while reattaching local device linkage");
  assert.equal(saved?.notes, "Cloud-side note", "cloud apply should keep event notes while reattaching local device linkage");
}

async function testDistinctUserRemindersDoNotMergeAway() {
  const remote = payload({ events: [event("reminder-a", { title: "Call bank", category: "personal", reminder: true, start: "09:00", end: "09:00" })] });
  const local = payload({ events: [event("reminder-b", { title: "Call bank", category: "personal", reminder: true, start: "09:00", end: "09:00" })] });

  const merged = sync.parsePayload(sync.mergePayloads(local, remote));
  assert.deepEqual(
    (merged.state.events as SchedEvent[]).map((item) => item.id).sort(),
    ["reminder-a", "reminder-b"],
    "two user-created reminders can share title/time without one disappearing as a duplicate",
  );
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

async function testApprovedCloudEditMarksCleanLinkedEventForDeviceUpdate() {
  resetStore({
    events: [event("approved-linked", {
      title: "Before approval",
      extId: "v2:native-approved:2026-06-20T10:00",
      deviceDirty: false,
      deviceLocalRevision: 4,
      deviceSyncBaseline: "old-baseline",
      deviceObservedContent: { native: "local-only-observation" },
    })],
  });

  sync.applyPayloadUnsafe(
    payload({ events: [event("approved-linked", { title: "After approval", location: "Room 9" })] }),
    "approved-edit",
    "approved-hash",
  );

  const local = useStore.getState().events.find((item) => item.id === "approved-linked");
  assert.equal(local?.title, "After approval");
  assert.equal(local?.location, "Room 9");
  assert.equal(local?.extId, "v2:native-approved:2026-06-20T10:00", "approved edit keeps this device's native identity");
  assert.equal(local?.deviceDirty, true, "approved cloud content schedules an owner-device update");
  assert.equal(local?.deviceLocalRevision, 5, "approved cloud content advances the native write revision");
  assert.deepEqual(local?.deviceObservedContent, { native: "local-only-observation" }, "cloud edits retain this device's recurring observations");
  assert.equal(JSON.stringify(sync.currentSyncPayload()).includes("local-only-observation"), false, "native observations must not cross devices or churn cloud payloads");
  assert.ok(local?.deviceLocalEditAt, "approved cloud content receives a writer timestamp for deterministic reconciliation");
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

async function testDistinctUserTimedEventsDoNotMergeAway() {
  // Two hand-created timed events that share a title/time are distinct (e.g. two back-to-back
  // "Project Alpha" work blocks) and must BOTH survive a merge — the protection now covers timed
  // and all-day events, not only reminders.
  const remote = payload({ events: [event("timed-a", { title: "Project Alpha", category: "project", start: "09:00", end: "10:00" })] });
  const local = payload({ events: [event("timed-b", { title: "Project Alpha", category: "project", start: "09:00", end: "10:00" })] });

  const merged = sync.parsePayload(sync.mergePayloads(local, remote));
  assert.deepEqual(
    (merged.state.events as SchedEvent[]).map((item) => item.id).sort(),
    ["timed-a", "timed-b"],
    "two hand-created timed events sharing title/time must both survive (no fuzzy collapse)",
  );
}

async function testInvestmentProfileMergeUnionsJobsAndKeepsNewerFields() {
  // Money/workspace: merging two devices' investmentProfile must UNION the work profiles (so a
  // job added on either device is never dropped) and take scalar fields from the newer device —
  // replacing the old whole-object last-writer-wins that silently destroyed the other device's
  // jobs / pay schedule / budget.
  const remoteProfile = {
    currentWealth: 1000, monthlyBudget: 500, investPayPct: 10, investCommissionPct: 0,
    annualReturnPct: 6, years: 10, updatedAt: 100,
    workProfiles: [
      { id: "job-1", name: "Cafe", color: "#34d399", wage: 18, active: true },
      { id: "job-3", name: "Tutoring", color: "#f59e0b", wage: 40, active: true },
    ],
  };
  const localProfile = {
    currentWealth: 2000, monthlyBudget: 700, investPayPct: 10, investCommissionPct: 0,
    annualReturnPct: 6, years: 10, updatedAt: 200,
    workProfiles: [
      { id: "job-1", name: "Cafe", color: "#34d399", wage: 25, active: true },
      { id: "job-2", name: "Lab TA", color: "#60a5fa", wage: 30, active: true },
    ],
  };

  const merged = sync.parsePayload(sync.mergePayloads(payload({ investmentProfile: localProfile }), payload({ investmentProfile: remoteProfile })));
  const profile = merged.state.investmentProfile as any;
  assert.deepEqual(
    (profile.workProfiles as any[]).map((j) => j.id).sort(),
    ["job-1", "job-2", "job-3"],
    "merging money profiles must union work profiles from both devices, not drop one",
  );
  assert.equal((profile.workProfiles as any[]).find((j) => j.id === "job-1").wage, 25, "the newer device wins on a shared job id");
  assert.equal(profile.currentWealth, 2000, "newer money profile wins on scalar fields (current wealth)");
  assert.equal(profile.monthlyBudget, 700, "newer money profile wins on the monthly budget");
}

async function testUserGoalMergePreservesSavedProgress() {
  const remote = payload({
    userGoals: [goal("goal-1", {
      title: "Trip to Cuba",
      savedAmount: 500,
      destination: "Cuba",
      createdAt: 100,
    })],
  });
  const local = payload({
    userGoals: [goal("goal-1", {
      title: "Cuba 2026",
      savedAmount: 100,
      createdAt: 200,
    })],
  });

  const merged = sync.parsePayload(sync.mergePayloads(local, remote));
  const saved = (merged.state.userGoals as Goal[]).find((item) => item.id === "goal-1");

  assert.equal(saved?.title, "Cuba 2026", "same-id goal title edits should survive");
  assert.equal(saved?.savedAmount, 500, "same-id goal merge should not replace higher saved progress with a stale lower value");
  assert.equal(saved?.destination, "Cuba", "same-id goal merge should keep non-empty remote destination when local is blank");
  assert.equal(saved?.createdAt, 100, "same-id goal merge should keep the earliest creation time");
}

async function testFreshInstallMergeKeepsRemoteCustomGoals() {
  const remote = payload({
    goals: {
      sleepTarget: 8,
      maxWorkHours: 18,
      studyTarget: 28,
      wage: 25,
      commuteBuffer: 45,
      commuteMethod: "car",
    },
  });
  const freshLocal = payload({
    goals: {
      sleepTarget: 7.5,
      maxWorkHours: 24,
      studyTarget: 20,
      wage: 17.5,
      commuteBuffer: 30,
      commuteMethod: "transit",
    },
  });

  const merged = sync.parsePayload(sync.mergePayloads(freshLocal, remote));
  assert.deepEqual(
    merged.state.goals,
    {
      sleepTarget: 8,
      maxWorkHours: 18,
      studyTarget: 28,
      wage: 25,
      commuteBuffer: 45,
      commuteMethod: "car",
    },
    "fresh-install default goals should not overwrite customized cloud goals",
  );
}

async function testFreshInstallKeepsRemoteOnboardingCompletion() {
  const remote = payload({
    onboarded: true,
    events: [event("returning-event", { title: "Existing calendar event" })],
  });
  const freshLocal = payload({
    onboarded: false,
    events: [],
  });

  const merged = sync.parsePayload(sync.mergePayloads(freshLocal, remote));
  assert.equal(merged.state.onboarded, true, "fresh reinstall must preserve remote onboarding completion");
  assert.equal(
    (merged.state.events as SchedEvent[]).some((item) => item.id === "returning-event"),
    true,
    "fresh reinstall must preserve the returning user's events",
  );

  const staleRemote = payload({ onboarded: false });
  const completedLocal = payload({ onboarded: true });
  const localMerge = sync.parsePayload(sync.mergePayloads(completedLocal, staleRemote));
  assert.equal(localMerge.state.onboarded, true, "completed local onboarding must not regress during merge");

  const legacyRemote = payload({ events: [event("legacy-event")], onboarded: false });
  const legacyMerge = sync.parsePayload(sync.mergePayloads(freshLocal, legacyRemote));
  assert.equal(legacyMerge.state.onboarded, true, "legacy cloud data with events should skip onboarding after reinstall");
}

async function testAccountPreferencesFollowTheAccountButNativePermissionsStayLocal() {
  resetStore({
    themeMode: "dark",
    accent: "default",
    mapsProvider: "auto",
    language: "en",
    languageAuto: false,
    accountPrefsUpdatedAt: 12,
    calendarSync: { enabled: true, auto: false, lastSync: 777, nudgeCount: 2 },
    sharedEvents: {
      "share-1__event-1": {
        id: "event-1",
        title: "Dinner",
        category: "social",
        date: "2026-06-20",
        start: "18:00",
        end: "19:00",
        color: "#007aff",
        shareId: "share-1",
        shareOwnerUid: "owner-1",
        shareOwnerName: "Owner",
        sharePermissions: { edit: false, del: false },
      },
    },
  });
  const saved = sync.parsePayload(sync.currentSyncPayload());
  const prefs = saved.state.accountPrefs as any;
  assert.equal(prefs?.updatedAt, 12, "the payload carries a stable account-preferences revision");
  assert.equal((saved.state as any).tier, undefined, "subscription tier is never copied from the local store");
  assert.equal((saved.state as any).subscription, undefined, "subscription records stay RevenueCat-owned");
  assert.equal((saved.state as any).calendarSync, undefined, "native calendar linkage is never copied into cloud data");

  const remotePrefs = accountPrefs(250, {
    persona: "professional",
    userProfile: { name: "Avery", region: "CA" },
    language: "fr",
    themeMode: "light",
    accent: "sunset",
    mapsProvider: "google",
    soundEffectsEnabled: false,
    notifPrefs: { enabled: true, eventReminders: false, leadMinutes: 10, dailyCheckin: false, checkinHour: 18, morningSummary: true, summaryHour: 8, predayReminders: false, predayHour: 19, chatNotifications: false },
    calendarAutoSync: true,
    widgetOrder: ["today", "ask"],
    todayCards: ["money", "pay"],
    todaySourceSelection: ["me", "owner:owner-1"],
    bottomTabs: ["home", "calendar", "money", "people", "assistant"],
    sharedEventLocalOverrides: {
      "share-1__event-1": { color: "#ff2d55", baseColor: "#007aff" },
    },
  });
  sync.applyPayloadUnsafe(payload({ accountPrefs: remotePrefs }), "remote-preferences", "remote-preferences-hash");

  const restored = useStore.getState();
  assert.equal(restored.persona, "professional", "persona follows a returning account");
  assert.equal(restored.userProfile.name, "Avery", "profile details follow a returning account");
  assert.equal(restored.language, "fr", "manual language follows the account");
  assert.equal(restored.themeMode, "light", "appearance follows the account");
  assert.equal(restored.mapsProvider, "google", "map preference follows the account");
  assert.equal(restored.notifPrefs.eventReminders, false, "notification preference follows the account");
  assert.equal(restored.calendarSync.auto, true, "calendar auto-sync intent follows the account");
  assert.equal(restored.calendarSync.enabled, true, "native calendar permission/link state remains local");
  assert.equal(restored.calendarSync.lastSync, 777, "a remote restore never fakes a local calendar sync");
  assert.equal(restored.calendarSync.nudgeCount, 2, "device-local calendar nudge state remains untouched");
  assert.deepEqual(restored.todaySourceSelection, ["me", "owner:owner-1"], "Today filter selection follows the account");
  assert.deepEqual(restored.bottomTabs, ["home", "calendar", "people", "assistant"], "legacy cloud preferences drop Money without rejecting the remaining dock layout");
  assert.equal(restored.sharedEvents["share-1__event-1"]?.color, "#ff2d55", "recipient-only color follows the account without changing canonical share permissions");
  assert.equal(restored.sharedEvents["share-1__event-1"]?.sharePermissions?.edit, false, "recipient-only color restore cannot grant edit permission");
}

// The dock was reset to the current default layout once for everyone. A restore of an
// account written BEFORE that migration must run the same reset, otherwise signing in
// on a second device resurrects the pre-reset dock the user was meant to move off.
async function testForcedBottomDockResetAppliesOnceToPreMigrationAccounts() {
  resetStore({});
  const legacyAccount = accountPrefs(900, {
    bottomTabs: ["home", "calendar", "assistant"],
    bottomDockForcedResetApplied: false,
  });
  sync.applyPayloadUnsafe(payload({ accountPrefs: legacyAccount }), "legacy-dock", "legacy-dock-hash");

  const afterReset = useStore.getState();
  assert.deepEqual(
    afterReset.bottomTabs,
    ["home", "calendar", "courses", "people", "assistant"],
    "a pre-migration account restore is forced onto the current default dock",
  );
  assert.equal(afterReset.bottomDockForcedResetApplied, true, "the forced reset marks itself applied so it never repeats");

  // Once applied, a deliberate re-customization must survive — the reset is one-time,
  // not a permanent override that keeps stomping the user's choice.
  useStore.getState().setBottomTabs(["home", "calendar", "assistant"]);
  const customized = accountPrefs(950, {
    bottomTabs: ["home", "calendar", "assistant"],
    bottomDockForcedResetApplied: true,
  });
  sync.applyPayloadUnsafe(payload({ accountPrefs: customized }), "post-reset-dock", "post-reset-dock-hash");
  assert.deepEqual(
    useStore.getState().bottomTabs,
    ["home", "calendar", "assistant"],
    "after the one-time reset the user's own dock choice is preserved, never re-reset",
  );
}

async function testNewestAccountPreferencesWinWithoutFreshDefaultsErasingThem() {
  const remote = payload({ accountPrefs: accountPrefs(200, { themeMode: "light", userProfile: { name: "Remote profile" } }) });
  const freshDevice = payload({ accountPrefs: accountPrefs(0, { themeMode: "dark", userProfile: {} }) });
  const mergedRemote = sync.parsePayload(sync.mergePayloads(freshDevice, remote));
  assert.equal((mergedRemote.state.accountPrefs as any)?.themeMode, "light", "fresh-device defaults cannot overwrite existing account settings");
  assert.equal((mergedRemote.state.accountPrefs as any)?.userProfile?.name, "Remote profile", "existing account profile survives a fresh-device merge");

  const newerLocal = payload({ accountPrefs: accountPrefs(300, { themeMode: "dark", userProfile: { name: "Newest profile" } }) });
  const mergedLocal = sync.parsePayload(sync.mergePayloads(newerLocal, remote));
  assert.equal((mergedLocal.state.accountPrefs as any)?.themeMode, "dark", "the newer intentional preference change wins");
  assert.equal((mergedLocal.state.accountPrefs as any)?.userProfile?.name, "Newest profile", "newer profile edits win as one account preference revision");
}

async function testEquivalentPayloadsHaveTheSameSyncHash() {
  const first = payload({
    events: [{ id: "event-1", title: "Class", date: "2026-06-20", start: "10:00", end: "11:00" }],
  });
  const second = JSON.stringify({
    version: 0,
    deleted: undefined,
    state: {
      events: [{ end: "11:00", start: "10:00", date: "2026-06-20", title: "Class", id: "event-1" }],
    },
  });
  assert.equal(sync.hashPayload(first), sync.hashPayload(second), "equivalent cloud/local JSON must not create a false sync conflict");
}

async function testLocalSettingsChangesAdvanceTheAccountPreferenceRevision() {
  resetStore({ accountPrefsUpdatedAt: 40 });
  useStore.getState().setThemeMode("light");
  const afterTheme = useStore.getState().accountPrefsUpdatedAt;
  assert.ok(afterTheme > 40, "appearance changes advance the account preference revision");
  useStore.getState().setNotifPrefs({ leadMinutes: 15 });
  const afterNotifications = useStore.getState().accountPrefsUpdatedAt;
  assert.ok(afterNotifications > afterTheme, "notification changes advance the account preference revision");
  useStore.getState().setCalendarSync({ auto: !useStore.getState().calendarSync.auto });
  assert.ok(useStore.getState().accountPrefsUpdatedAt > afterNotifications, "calendar auto-sync intent changes advance the account preference revision");
}

async function testLegacySettingsMigrateWithoutFreshDeviceDefaultsOverwritingThem() {
  resetStore();
  storage.set("smartschedule-v1", JSON.stringify({
    state: {
      onboarded: true,
      onboardedAt: 123_456,
      persona: "professional",
      userProfile: { name: "Legacy Avery" },
      themeMode: "light",
      accent: "sunset",
    },
    version: 0,
  }));
  await useStore.persist.rehydrate();
  const migrated = useStore.getState();
  assert.equal(migrated.accountPrefsUpdatedAt, 123_456, "an already-onboarded legacy profile receives a stable preference revision");
  const migratedPayload = sync.parsePayload(sync.currentSyncPayload());
  assert.equal((migratedPayload.state.accountPrefs as any)?.userProfile?.name, "Legacy Avery", "legacy profile settings are published after the migration");

  resetStore({ accountPrefsUpdatedAt: 0, onboarded: false });
  const freshPayload = sync.parsePayload(sync.currentSyncPayload());
  assert.equal(freshPayload.state.accountPrefs, undefined, "a fresh device does not publish default preferences over a legacy account");
}

async function testCalendarRevisionAndDismissalsAcrossDevices() {
  const { conflictAlertKey, isConflictAlertSuppressed } = await import("../src/lib/retention");
  const { tempC } = await import("../src/lib/weather");
  const a = event("shift-a", { title: "Shift", notes: "Bring ID", location: "Office", room: "H-820" });
  const b = event("class-b", { title: "Lecture", category: "school", start: "11:00", end: "13:00" });
  resetStore({ events: [a, b] });
  useStore.getState().neverAskConflictAgain(conflictAlertKey(a, b));
  useStore.getState().setTemperatureUnit("fahrenheit");
  useStore.getState().updateEvent(a.id, { category: "personal", start: "10:30", notes: "", room: "" });
  const updated = useStore.getState().events.find((e) => e.id === a.id)!;
  const currentPayload = sync.currentSyncPayload();
  for (const [remote, local] of [[currentPayload, payload({ events: [a, b] })], [payload({ events: [a, b] }), currentPayload]]) {
    const merged = sync.parsePayload(sync.mergePayloads(remote, local));
    const winner = (merged.state.events as SchedEvent[]).find((e) => e.id === a.id)!;
    assert.equal(winner.start, "10:30", "newer event content wins regardless of merge direction");
    assert.equal(winner.category, "personal");
    assert.equal(winner.notes, "", "an intentional clear must not resurrect old notes");
    assert.equal(winner.location, "Office");
    assert.equal(winner.room || "", "", "cleared room survives stale account copies in both merge directions");
    assert.equal(winner.calendarEditedAt, updated.calendarEditedAt);
    assert.equal(winner.calendarIdentityHistory?.length, 1);
  }
  resetStore();
  sync.applyPayloadUnsafe(currentPayload, "calendar-preferences");
  const second = useStore.getState();
  assert.equal(second.temperatureUnit, "fahrenheit", "weather unit follows the account");
  assert.equal(isConflictAlertSuppressed(second.retention, { ...a, id: "ipad-a", start: "10:30", category: "personal" }, { ...b, id: "ipad-b" }), true, "dismissals survive changed IDs, times and categories");
  const retained = sync.currentSyncPayload();
  const stalePrefs = payload({ events: [a, b], accountPrefs: accountPrefs(Date.now() + 100_000, { conflictNeverAsk: [] }) });
  const merged = sync.mergePayloads(retained, stalePrefs);
  sync.applyPayloadUnsafe(merged, "stale-account-echo");
  assert.equal(isConflictAlertSuppressed(useStore.getState().retention, a, b), true, "newer preferences from a stale device cannot undo never-ask");
  assert.equal(tempC(0, "fahrenheit"), "32°F");
  assert.equal(tempC(20, "fahrenheit"), "68°F");
  assert.equal(tempC(-40, "fahrenheit"), "-40°F");
  assert.equal(tempC(20, "celsius"), "20°C");
  assert.equal(tempC(Number.NaN), "—");
  const cs = useStore.getState().applyChanges([{ type: "edit", id: a.id, patch: { start: "15:00", end: "16:00" } }], "Move shift");
  assert.ok(cs);
  const beforeUndo = sync.currentSyncPayload();
  useStore.getState().undoChangeSet(cs!.id);
  const afterUndo = sync.currentSyncPayload();
  const undoMerged = sync.parsePayload(sync.mergePayloads(beforeUndo, afterUndo));
  assert.equal((undoMerged.state.events as SchedEvent[]).find((e) => e.id === a.id)?.start, "10:30", "undo is a new authoritative revision, not a stale snapshot");
  const commonClock = 12345;
  const tieA = payload({ events: [event("tie", { calendarEditedAt: commonClock, notes: "A" })] });
  const tieB = payload({ events: [event("tie", { calendarEditedAt: commonClock, notes: "B" })] });
  assert.deepEqual(sync.parsePayload(sync.mergePayloads(tieA, tieB)).state.events, sync.parsePayload(sync.mergePayloads(tieB, tieA)).state.events, "same-millisecond edits converge deterministically");
  const keys = Array.from({ length: 350 }, (_, i) => `permanent-${i}`);
  useStore.setState({ retention: { ...useStore.getState().retention, conflictNeverAsk: keys } });
  useStore.getState().neverAskConflictAgain(conflictAlertKey(a, b));
  assert.ok(useStore.getState().retention.conflictNeverAsk?.includes(keys[0]), "new dismissals must not evict older permanent choices");
  assert.equal(isConflictAlertSuppressed(useStore.getState().retention, { ...a, date: "2026-07-01" }, { ...b, date: "2026-07-01" }), true, "moving the same pair or its recurring occurrences cannot undo never-ask");
  resetStore({ events: [a, b] });
  const until = Date.now() + 60_000;
  useStore.getState().snoozeConflictAlert(conflictAlertKey(a, b), until);
  const snoozed = sync.currentSyncPayload();
  resetStore();
  sync.applyPayloadUnsafe(snoozed, "snoozed-other-device");
  assert.equal(isConflictAlertSuppressed(useStore.getState().retention, { ...a, id: "new-id" }, b, until - 1), true);
  assert.equal(isConflictAlertSuppressed(useStore.getState().retention, a, b, until + 1), false, "snoozes expire, permanent dismissals do not");
}

await testCalendarRevisionAndDismissalsAcrossDevices();
await testDebtSyncsButEntitlementsDoNot();
await testEventMoneyAndWorkspacePayloadCoverage();
await testDuplicateSameIdRepairKeepsAllTasks();
await testEventTasksSaveCleanlyThroughStore();
await testSameEventIdCloudMergePreservesChecklistAndEventDetails();
await testCloudApplyKeepsRemoteTasksOnLocallyLinkedEvent();
await testDistinctUserRemindersDoNotMergeAway();
await testDistinctUserTimedEventsDoNotMergeAway();
await testInvestmentProfileMergeUnionsJobsAndKeepsNewerFields();
await testUserGoalMergePreservesSavedProgress();
await testFreshInstallMergeKeepsRemoteCustomGoals();
await testFreshInstallKeepsRemoteOnboardingCompletion();
await testAccountPreferencesFollowTheAccountButNativePermissionsStayLocal();
await testForcedBottomDockResetAppliesOnceToPreMigrationAccounts();
await testNewestAccountPreferencesWinWithoutFreshDefaultsErasingThem();
await testEquivalentPayloadsHaveTheSameSyncHash();
await testLocalSettingsChangesAdvanceTheAccountPreferenceRevision();
await testLegacySettingsMigrateWithoutFreshDeviceDefaultsOverwritingThem();
await testRemoteDeleteOfLinkedEventBecomesNativeTombstone();
await testMergeDoesNotResurrectDeletedRecords();
await testApplyPreservesLocalDeviceDirtyLinkage();
await testApprovedCloudEditMarksCleanLinkedEventForDeviceUpdate();
await testApplySurvivesStorageWriteFailure();
await testDanglingCalendarMatchesArePruned();
await testResetClearsSyncDataCompletely();
await testResetHelperClearsLocalStateWithoutCloud();
await testResetHelperSurvivesStorageWriteFailure();

console.log("cloud sync self-test passed");
