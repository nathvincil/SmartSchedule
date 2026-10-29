import assert from "node:assert/strict";
import dayjs from "dayjs";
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
const { expandEvents } = await import("../src/lib/date");
const { areRelatedCourseEvents, eventOverlapAction, eventOverlapZones, eventDisplayStacks, eventStackIdentity, overlapSuggestionKey, resolveOverlapPair } = await import("../src/lib/relatedCourseEvents");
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

// Screenshot regression: the same recurring class arrived through separate
// imports with different semester anchors, course/series IDs and native links.
// One copy was also explicitly combined with a lecture. Compare occurrences,
// retain the combined card, and never remove stored sources.
reset();
const classA = ownEvent({ id: "coen-original", title: "COEN 352 LEC", category: "school", date: "2026-09-03", start: "08:45", end: "10:00", recurrence: "weekly", recurrenceEnd: "2026-10-29", courseId: "coen-old", seriesKey: "old-lec", importLabel: "COEN 352", extId: "native-old", location: "Concordia station, Montreal" });
const classB = ownEvent({ ...classA, id: "coen-reimport", date: "2026-09-10", courseId: "coen-new", seriesKey: "new-lec", importLabel: "Fall 2026", extId: "native-new" });
const lecture = ownEvent({ ...classA, id: "lecture-detail", title: "Lecture / Computer architecture", courseId: undefined, seriesKey: "lecture-detail", extId: undefined });
const engrA = ownEvent({ ...classA, id: "engr-original", title: "ENGR 233 LEC", start: "13:15", end: "14:30", courseId: "engr-old", seriesKey: "engr-old", extId: "engr-native-old" });
const engrB = ownEvent({ ...engrA, id: "engr-reimport", date: classB.date, courseId: "engr-new", seriesKey: "engr-new", importLabel: "Fall 2026", extId: "engr-native-new" });
useStore.setState({ events: [classA, lecture, classB, engrA, engrB], eventCombinations: [{ id: "coen-combined", members: [{ eventId: classA.id }, { eventId: lecture.id }] }] });
const screenshotDate = dayjs("2026-10-29");
const visibleClasses = () => expandEvents(selectVisibleEvents(useStore.getState()), screenshotDate, screenshotDate);
const sourcesBefore = JSON.stringify(useStore.getState().events);
const classes = visibleClasses();
assert.equal(classes.length, 2, "one COEN and one ENGR card despite different import/native identities");
assert.equal(classes[0].combinedSources?.length, 2, "the explicit combined lecture card survives");
assert.equal(JSON.stringify(useStore.getState().events), sourcesBefore, "occurrence dedupe cannot mutate stored records");
assert.equal(expandEvents([classA, classB], dayjs("2026-09-03"), dayjs("2026-09-10")).length, 2, "different anchors keep the first week and collapse only overlapping weeks");
assert.equal(expandEvents([{ ...classA, exDates: ["2026-10-29"] }, classB], screenshotDate, screenshotDate)[0].id, classB.id, "an excluded occurrence cannot hide the other import");
assert.equal(expandEvents([{ ...classA, recurrenceEnd: "2026-10-22" }, classB], screenshotDate, screenshotDate)[0].id, classB.id, "an ended series cannot hide a continuing import");
for (const patch of [
  { courseSection: "B" }, { title: "COEN 352 LAB" }, { title: "COEN 353 LEC" },
  { start: "09:00" }, { room: "H-999" }, { location: "Other campus" },
  { calendarKeepSeparate: true }, { deviceDirty: true }, { cancelled: true },
]) {
  const first = { ...classA, courseSection: "A", room: "H-100" };
  assert.equal(expandEvents([first, { ...classB, ...patch }], screenshotDate, screenshotDate).length, 2, `distinct/explicitly separate classes remain visible: ${JSON.stringify(patch)}`);
}
assert.equal(expandEvents([{ ...classA, origin: "device" }, { ...classB, origin: "device" }], screenshotDate, screenshotDate).length, 2, "independent native entries require reconciliation");
assert.equal(expandEvents([{ ...classA, title: "COEN 352 LEC A" }, { ...classB, title: "COEN 352 LEC B" }], screenshotDate, screenshotDate).length, 2, "inline section identifiers also protect distinct classes");
assert.equal(expandEvents([sharedEvent({ ...classA, shareOwnerUid: "alice" }), sharedEvent({ ...classB, shareOwnerUid: "bob" })], screenshotDate, screenshotDate).length, 2, "classes belonging to different friends remain visible");

// Retroactive upgrade: load an actual pre-fix persisted payload through the
// production hydration path. No new schema marker, migration or re-import exists.
const legacySave = storage.get("smartschedule-v1")!;
reset();
storage.set("smartschedule-v1", legacySave);
await useStore.persist.rehydrate();
assert.equal(visibleClasses().length, 2, "existing saved duplicates disappear on the first launch after upgrading");
assert.equal(visibleClasses()[0].combinedSources?.length, 2, "legacy saved combinations survive hydration");
assert.equal(useStore.getState().events.length, 5, "retroactive display repair preserves all five original records");
await useStore.persist.rehydrate();
assert.equal(visibleClasses().length, 2, "relaunching cannot bring the duplicate cards back");
assert.equal(useStore.getState().events.length, 5, "repeated hydration never deletes a source");

// Existing recipient-side shares need the same repair; their owner records and
// permissions must not be rewritten to remove a duplicate from the viewer's UI.
reset();
const legacySharedA = sharedEvent({ ...classA, id: "old-shared-class", shareId: "old-calendar", shareOwnerName: "Nayla" });
const legacySharedB = sharedEvent({ ...classB, id: "reimported-shared-class", shareId: "fall-calendar", shareOwnerName: "Nayla" });
storage.set("smartschedule-v1", JSON.stringify({ version: 0, state: {
  events: [],
  sharedEvents: {
    [sharedEventStoreKey(legacySharedA.shareId, legacySharedA.id)]: legacySharedA,
    [sharedEventStoreKey(legacySharedB.shareId, legacySharedB.id)]: legacySharedB,
  },
} }));
await useStore.persist.rehydrate();
assert.equal(visibleClasses().length, 1, "already-saved shared imports render once after upgrade");
assert.equal(Object.keys(useStore.getState().sharedEvents).length, 2, "retroactive shared repair retains both source projections");
useStore.getState().setSharedEvents([legacySharedA, legacySharedB]);
assert.equal(visibleClasses().length, 1, "a subsequent shared-calendar refresh cannot restore duplicate cards");
assert.ok(Object.values(useStore.getState().sharedEvents).some((event) => event.deviceDirty), "display coalescing must not clear pending native sync work");
await useStore.persist.rehydrate();
assert.equal(visibleClasses().length, 1, "pending shared sync cannot restore duplicates on relaunch either");
assert.equal(Object.keys(useStore.getState().sharedEvents).length, 2, "both shared sources survive refresh and relaunch");

// The midterm/lecture screenshot is a relationship, not a duplicate or a request
// to trim exam time. The user-controlled merge retains both owner/source records.
reset();
const midterm = ownEvent({ id: "engr-midterm", title: "Engr 233 midterm", category: "school", date: "2026-10-29", start: "13:00", end: "14:00", notes: "Chapters 1–4", tasks: [{ id: "bring-id", text: "Bring student ID", done: false }] });
const linkedLecture = sharedEvent({ ...engrB, id: "nayla-engr-lecture", shareOwnerName: "Nayla", date: midterm.date });
assert.equal(areRelatedCourseEvents(midterm, linkedLecture), true, "same-course exam and shared lecture offer Merge");
assert.equal(areRelatedCourseEvents(linkedLecture, midterm), true, "relationship detection is symmetric");
assert.equal(areRelatedCourseEvents(midterm, { ...linkedLecture, title: "COEN 352 LEC" }), false, "different courses retain the conflict treatment");
assert.equal(areRelatedCourseEvents(midterm, { ...linkedLecture, start: "14:00", end: "15:00" }), false, "adjacent same-course events need no merge prompt");
assert.equal(areRelatedCourseEvents(midterm, { ...linkedLecture, date: "2026-10-30" }), false, "different days are not overlapping related events");
assert.equal(areRelatedCourseEvents(midterm, { ...linkedLecture, cancelled: true }), false, "cancelled events cannot trigger Merge");
assert.equal(areRelatedCourseEvents({ ...midterm, courseSection: "A" }, { ...linkedLecture, courseSection: "B" }), false, "different course sections are not linked automatically");
assert.equal(areRelatedCourseEvents({ ...midterm, title: "Midterm", courseId: "course-233" }, { ...linkedLecture, courseId: "course-233" }), true, "explicit course links work without a code in the title");
const linkedRows = [midterm, linkedLecture];
const longEvent = ownEvent({ ...midterm, id: "long-block", title: "Study block", category: "personal", start: "12:00", end: "16:00" });
const laterEvent = ownEvent({ ...midterm, id: "late-block", title: "Work call", category: "work", start: "15:00", end: "15:30" });
assert.deepEqual(eventDisplayStacks([longEvent, midterm, laterEvent]).map((stack) => stack.events.length), [3], "a long overlapping source keeps the entire connected stack together");
assert.deepEqual(eventDisplayStacks(linkedRows).map((stack) => stack.events.length), [2], "related neighboring cards form one shared surface");
assert.equal(eventOverlapZones(linkedRows).size, 1, "one integrated zone per related pair, not duplicated card buttons");
assert.equal(eventOverlapZones(linkedRows).get(1)?.[0].action.kind, "related", "Merge zone sits between the related cards");
assert.equal(eventOverlapAction(midterm, linkedRows)?.kind, "related", "first overlapping card has Merge too");
assert.equal(eventOverlapAction(linkedLecture, linkedRows)?.peer.id, midterm.id, "shared second card can open the same Merge sheet");
const unrelated = ownEvent({ ...midterm, id: "overlapping-shift", title: "Work shift", category: "work" });
assert.equal(eventOverlapAction(midterm, [midterm, linkedLecture, unrelated])?.kind, "conflict", "a real scheduling clash has priority over a related-course suggestion");
assert.equal(eventOverlapAction(unrelated, [midterm, linkedLecture, unrelated])?.kind, "conflict", "both ends of an owned conflict expose Fix");
const distant = ownEvent({ ...midterm, id: "not-overlapping", start: "08:00", end: "09:00" });
assert.deepEqual(eventDisplayStacks([midterm, distant, linkedLecture]).map((stack) => stack.events.length), [1, 1, 1], "visual stacks never swallow unrelated intervening events");
assert.deepEqual(eventDisplayStacks([midterm, unrelated]).map((stack) => stack.events.length), [2], "true overlaps also form one composed surface with a Fix joint");
assert.deepEqual(eventDisplayStacks([midterm, { ...linkedLecture, start: "14:00", end: "15:00" }]).map((stack) => stack.events.length), [1, 1], "adjacent appointments stay separate");
assert.equal(eventOverlapZones([midterm, distant, linkedLecture]).get(2)?.[0].action.kind, "related", "non-adjacent relationships keep an explicit zone before the later source");
assert.equal(eventOverlapZones([midterm, unrelated]).get(1)?.[0].action.kind, "conflict", "unrelated overlap offers one Fix zone");
assert.equal(eventOverlapAction(midterm, [distant, midterm, linkedLecture])?.peer.id, linkedLecture.id, "actions find non-adjacent overlapping peers without relying on a previous card");
assert.equal(eventOverlapAction(midterm, [midterm, { ...linkedLecture, cancelled: true }]), null, "cancelled peers have no action");
assert.equal(eventOverlapAction(midterm, [midterm, { ...linkedLecture, start: "14:00", end: "15:00" }]), null, "touching boundaries are not overlaps");
useStore.getState().neverAskConflictAgain((await import("../src/lib/retention")).conflictDismissalKeys(midterm, linkedLecture)[0]);
assert.equal(eventOverlapAction(midterm, linkedRows)?.kind, "related", "dismissed proactive reminders cannot remove the manual Merge action");
useStore.setState({ events: [midterm] });
useStore.getState().setSharedEvents([linkedLecture]);
assert.equal(visibleClasses().length, 2, "related exam and lecture stay distinct until the user chooses Merge");
const originalMidterm = JSON.stringify(useStore.getState().events[0]);
const originalShared = JSON.stringify(useStore.getState().sharedEvents);
useStore.getState().combineEvents([midterm, linkedLecture]);
const mergedClasses = visibleClasses();
assert.equal(eventStackIdentity(mergedClasses), eventStackIdentity([midterm, linkedLecture]), "merge animation retains the same container identity when its primary record changes");
assert.equal(mergedClasses.length, 1, "Merge produces one related-event card");
assert.equal(mergedClasses[0].combinedSources?.length, 2, "merged card incorporates both source events");
assert.equal(mergedClasses[0].start, "13:00");
assert.equal(mergedClasses[0].end, "14:30", "merged card shows the full union of original times");
assert.equal(useStore.getState().events[0].start, "13:00", "Merge never shortens the midterm");
assert.equal(useStore.getState().events[0].end, "14:00");
assert.equal(useStore.getState().events[0].notes, "Chapters 1–4");
assert.deepEqual(useStore.getState().events[0].tasks, midterm.tasks);
assert.equal(JSON.stringify(useStore.getState().sharedEvents), originalShared, "Merge cannot edit the friend's event or native sync state");
await useStore.persist.rehydrate();
assert.equal(visibleClasses().length, 1, "the user's related-event merge survives a restart");
useStore.getState().separateEvents(useStore.getState().eventCombinations.map((group) => group.id));
assert.equal(visibleClasses().length, 2, "related-event merge remains reversible");
assert.equal(JSON.parse(originalMidterm).end, useStore.getState().events[0].end, "separating preserves original exam time");

// Discard is a local suggestion decision, never an event deletion or a merge.
const sourcesBeforeDiscard = JSON.stringify({ events: useStore.getState().events, sharedEvents: useStore.getState().sharedEvents });
useStore.getState().discardOverlapSuggestion(midterm, linkedLecture);
const discardedKey = overlapSuggestionKey(midterm, linkedLecture);
assert.ok(useStore.getState().retention.discardedOverlapSuggestions?.includes(discardedKey));
assert.equal(overlapSuggestionKey(linkedLecture, midterm), discardedKey, "discard is symmetric across both source orders");
assert.equal(JSON.stringify({ events: useStore.getState().events, sharedEvents: useStore.getState().sharedEvents }), sourcesBeforeDiscard, "discard cannot change either source or its permissions");
await useStore.persist.rehydrate();
assert.ok(useStore.getState().retention.discardedOverlapSuggestions?.includes(discardedKey), "discard survives restart");
assert.ok(!useStore.getState().retention.discardedOverlapSuggestions?.includes(overlapSuggestionKey(midterm, { ...linkedLecture, start: "13:30" })), "a changed schedule can surface a new suggestion");
assert.ok(!useStore.getState().retention.discardedOverlapSuggestions?.includes(overlapSuggestionKey(midterm, unrelated)), "discard does not hide another conflict");

// Calendar / Today / Launch Week all consume the same source events and decision.
const { buildFirstWeekLoop, actionableConflicts } = await import("../src/lib/retention");
const { computeWeek } = await import("../src/lib/diagnostics");
const launchGoals = { sleepTarget: 8, studyTarget: 8, maxWorkHours: 12, wage: 20, commuteBuffer: 30 };
const launchNow = dayjs("2026-10-29T08:00:00");
const launchFor = (events: SchedEvent[], progress = useStore.getState().retention) => buildFirstWeekLoop({
  events, goals: launchGoals, persona: "student", areas: [], metrics: computeWeek(events, launchGoals, launchNow),
  checkIns: [], importJobs: [], progress, now: launchNow,
});
const noDecisions = { completedActionIds: [], dismissedActionIds: [], streakDates: [] };
const linkedLaunch = launchFor([midterm, linkedLecture], noDecisions).actions.find((action) => action.intent === "fixConflict");
assert.equal(linkedLaunch?.cta, "Merge events", "Launch Week recognizes the same related shared-course pair as Calendar and Today");
const previousWeekMidterm = { ...midterm, date: "2026-10-22" };
const otherOwnerLecture = { ...linkedLecture, shareId: "another-owner-share" };
assert.equal(resolveOverlapPair([previousWeekMidterm, midterm, otherOwnerLecture, linkedLecture], linkedLaunch?.target)?.first.date, midterm.date, "Launch Week edits the requested recurrence date");
assert.equal(resolveOverlapPair([previousWeekMidterm, midterm, otherOwnerLecture, linkedLecture], linkedLaunch?.target)?.second, linkedLecture, "Launch Week selects the correct owner's source when IDs collide");
assert.equal(linkedLaunch?.target?.date, midterm.date);
assert.deepEqual(linkedLaunch?.target?.shareIds, ["", linkedLecture.shareId], "Launch Week targets exact shared ownership as well as IDs/date");
assert.equal(actionableConflicts([midterm, linkedLecture], noDecisions).length, 0, "related-source suggestions are not counted as scheduling failures");
assert.equal(launchFor([midterm, linkedLecture]).actions.some((action) => action.intent === "fixConflict"), false, "discarding on a calendar card also removes the Launch Week suggestion");
assert.equal(launchFor(mergedClasses, noDecisions).actions.some((action) => action.intent === "fixConflict"), false, "merging from either view clears the Launch Week prompt");
assert.equal(launchFor([midterm, unrelated], noDecisions).actions.find((action) => action.intent === "fixConflict")?.cta, "Fix conflict");
useStore.getState().discardOverlapSuggestion(midterm, unrelated);
assert.equal(actionableConflicts([midterm, unrelated], useStore.getState().retention).length, 0, "discarding the overlap also clears the Today health/Launch Week actionable conflict");
assert.equal(actionableConflicts([midterm, { ...unrelated, start: "15:00", end: "16:00" }], noDecisions).length, 0, "fixing source times clears the same conflict across views");
const syncedDiscard = __cloudSyncInternalsForTests.parsePayload(__cloudSyncInternalsForTests.currentSyncPayload());
assert.ok((syncedDiscard.state.accountPrefs as any)?.discardedOverlapSuggestions?.includes(discardedKey), "explicit decisions are included in synchronized account preferences");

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
