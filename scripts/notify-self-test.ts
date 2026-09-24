import assert from "node:assert/strict";
import dayjs from "dayjs";
import type { Goals, NotifPrefs, SchedEvent, SocialChatMessage, SocialChatThread, SocialProfile } from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};

const {
  buildFlashcardReadyNotification,
  buildCourseMaterialsNudgeNotification,
  buildCourseMaterialsNudgePlan,
  buildChatActivityNotification,
  buildPlan,
  buildPredayPlan,
  buildStreakPlan,
  buildTrialPlan,
  buildLapsePlan,
  buildWeeklyRitualPlan,
  chatMessageSenderLabel,
  notificationPersonLabel,
  syncNotifications,
} = await import("../src/lib/notify");

const cardCopyA = buildFlashcardReadyNotification("ENGR213", 5, "en", "job-one");
const cardCopyB = buildFlashcardReadyNotification("ENGR213", 5, "en", "job-two");
assert.notEqual(`${cardCopyA.title}|${cardCopyA.body}`, `${cardCopyB.title}|${cardCopyB.body}`, "flashcard-ready messages vary across generation jobs");
assert.equal(buildFlashcardReadyNotification("ENGR213", 5, "en", "job-one").body, cardCopyA.body, "a retried notification for one job keeps stable copy");
assert.match(cardCopyA.title + cardCopyA.body, /ENGR213|5/, "flashcard-ready copy names the course or card count");
assert.ok(buildFlashcardReadyNotification("MATH", 3, "fr", "job-fr").body.length > 0, "flashcard-ready copy is localized");
assert.match(buildCourseMaterialsNudgeNotification("COEN311", "en", "course-day").body, /syllabus|notes|exercises/i, "course-material copy names useful source types");
assert.notEqual(
  `${buildCourseMaterialsNudgeNotification("COEN311", "en", "course-day-a").title}|${buildCourseMaterialsNudgeNotification("COEN311", "en", "course-day-a").body}`,
  `${buildCourseMaterialsNudgeNotification("COEN311", "en", "course-day-b").title}|${buildCourseMaterialsNudgeNotification("COEN311", "en", "course-day-b").body}`,
  "course-material notification copy varies across course-days",
);
assert.ok(buildCourseMaterialsNudgeNotification("COEN311", "fr", "course-day").body.length > 0, "course-material copy is localized");

const goals: Goals = {
  sleepTarget: 8,
  maxWorkHours: 8,
  studyTarget: 12,
  wage: 20,
  commuteBuffer: 30,
};

const prefs: NotifPrefs = {
  enabled: true,
  eventReminders: true,
  leadMinutes: 30,
  dailyCheckin: false,
  checkinHour: 20,
  morningSummary: false,
  summaryHour: 7,
  predayReminders: true,
  predayHour: 20,
};

function event(id: string, patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id,
    title: "Important event",
    category: "school",
    date: dayjs().add(1, "day").format("YYYY-MM-DD"),
    start: "09:00",
    end: "10:00",
    ...patch,
  };
}

function testEventReminderOverrides() {
  const date = dayjs().add(1, "day").format("YYYY-MM-DD");
  const plan = buildPlan(
    [
      event("default", { date, title: "Default reminder" }),
      event("muted", { date, title: "Muted import", importLabel: "Muted source" }),
      event("custom", { date, title: "Custom import", importLabel: "Custom source" }),
      event("event-override", { date, title: "Event override", importLabel: "Custom source", reminderLeadMinutes: 10 }),
    ],
    goals,
    {
      ...prefs,
      importReminderOverrides: {
        "Muted source": null,
        "Custom source": 60,
      },
    },
  );

  assert.equal(plan.some((n) => n.title === "Muted import"), false, "null import reminder override should mute that import");
  assert.equal(
    dayjs(plan.find((n) => n.title === "Default reminder")?.at).format("YYYY-MM-DD HH:mm"),
    `${date} 08:30`,
    "default event reminder should use global lead time",
  );
  assert.equal(
    dayjs(plan.find((n) => n.title === "Custom import")?.at).format("YYYY-MM-DD HH:mm"),
    `${date} 08:00`,
    "import reminder override should use the import lead time",
  );
  assert.equal(
    dayjs(plan.find((n) => n.title === "Event override")?.at).format("YYYY-MM-DD HH:mm"),
    `${date} 08:50`,
    "per-event reminder lead should win over import override",
  );
}

// A reminder's "start time" is normalized to 00:00 for any all-day item, so showing
// it verbatim ("in 30 minutes · 12:00 AM") would misrepresent both a plain all-day
// header item and a multi-day span. A span should instead name its length; a plain
// all-day item should just drop the fake time rather than show a wrong one.
function testAllDayAndMultiDayReminderCopy() {
  // Keep the reminder comfortably in the future even when the suite runs late
  // at night; a next-day 00:00 reminder is already elapsed after 23:30.
  const date = dayjs().add(2, "day").format("YYYY-MM-DD");
  const endDate = dayjs().add(6, "day").format("YYYY-MM-DD");
  const plan = buildPlan(
    [
      event("timed", { date, title: "Timed class", start: "09:00", end: "10:00" }),
      event("allday", { date, title: "Public holiday", allDay: true, start: "00:00", end: "23:59" }),
      event("trip", { date, title: "Trip to Miami", allDay: true, start: "00:00", end: "23:59", endDate }),
      event("trip-with-location", { date, title: "Conference", allDay: true, start: "00:00", end: "23:59", endDate, location: "Austin" }),
    ],
    goals,
    prefs,
  );

  const timed = plan.find((n) => n.title === "Timed class");
  assert.ok(timed?.body.includes("9 AM"), "a normal timed event still shows its real clock time");

  const allday = plan.find((n) => n.title === "Public holiday");
  assert.equal(allday?.body.includes("12 AM"), false, "a plain all-day item never shows the normalized 00:00 as if it were a real time");
  assert.match(allday!.body, /^in /i, "a plain all-day item with nothing else to say still gets a clean 'in N minutes' body");

  const trip = plan.find((n) => n.title === "Trip to Miami");
  assert.equal(trip?.body.includes("12 AM"), false, "a multi-day span never shows the normalized 00:00 as if it were a real time");
  assert.match(trip!.body, /5-day trip/, "a multi-day span names its length instead of a fake clock time");

  const tripWithLocation = plan.find((n) => n.title === "Conference");
  assert.match(tripWithLocation!.body, /5-day trip/, "a multi-day span still names its length alongside other details");
  assert.match(tripWithLocation!.body, /Austin/, "other details (location) still appear next to the span length");
}

function testDailyAndMorningSchedules() {
  const tomorrow = dayjs().add(1, "day").format("YYYY-MM-DD");
  const plan = buildPlan(
    [event("summary", { date: tomorrow, title: "Morning class" })],
    goals,
    { ...prefs, dailyCheckin: true, checkinHour: 21, morningSummary: true, summaryHour: 7 },
  );

  assert.ok(plan.some((n) => n.title === "Today's plan" && dayjs(n.at).format("YYYY-MM-DD HH:mm") === `${tomorrow} 07:00`), "morning summary should schedule for days with events");
  assert.ok(plan.some((n) => n.title === "How did today go?"), "daily check-in should be included when enabled");
}

function testCourseMaterialsNudgePlan() {
  const now = dayjs().startOf("week").add(1, "day").hour(12).minute(0).second(0).millisecond(0);
  const date = now.add(1, "day").format("YYYY-MM-DD");
  const courses = [{ id: "course-a", code: "MATH 204", name: "Mechanics", term: "Fall 2026", color: "#fff", priority: "normal" as const, weeklyStudyHours: 3, createdAt: 1, updatedAt: 1 }];
  const classEvent = event("class-without-materials", { date, title: "MATH 204 Lecture", courseId: "course-a", category: "school", start: "14:00", end: "16:00" });
  const plan = buildCourseMaterialsNudgePlan([classEvent], courses, [], [], prefs, "en", {}, now.toDate());
  assert.equal(plan.length, 1, "a course meeting with no study material gets one upload prompt");
  assert.equal(dayjs(plan[0].at).format("YYYY-MM-DD HH:mm"), `${date} 19:00`, "the prompt lands in the evening after class");
  assert.deepEqual(plan[0].extra, { kind: "course-materials", courseId: "course-a", date }, "the notification carries its exact course route");
  assert.match(plan[0].body, /syllabus|notes|exercises/i, "the prompt tells the student what to upload");

  const laterClass = { ...classEvent, id: "late-class", end: "20:30" };
  const latePlan = buildCourseMaterialsNudgePlan([classEvent, laterClass], courses, [], [], prefs, "en", {}, now.toDate());
  assert.equal(latePlan.length, 1, "multiple meetings in one course on a day are deduplicated");
  assert.equal(dayjs(latePlan[0].at).format("YYYY-MM-DD HH:mm"), `${date} 20:45`, "the prompt waits until 15 minutes after the last class");

  const manyCourses = Array.from({ length: 10 }, (_, index) => ({ ...courses[0], id: `course-${index}`, code: `MATH ${200 + index}` }));
  const manyClasses = manyCourses.map((course, index) => event(`class-${index}`, { date, title: `${course.code} Lecture`, courseId: course.id, category: "school", start: "14:00", end: "16:00" }));
  const cappedPlan = buildCourseMaterialsNudgePlan(manyClasses, manyCourses, [], [], prefs, "en", {}, now.toDate());
  assert.equal(cappedPlan.length, 1, "ten missing-material courses still produce at most one upload nudge that week");
  const anotherDayThisWeek = dayjs(date).add(2, "day").format("YYYY-MM-DD");
  const weeklyPlan = buildCourseMaterialsNudgePlan([
    ...manyClasses,
    ...manyCourses.map((course, index) => event(`class-next-${index}`, { date: anotherDayThisWeek, title: `${course.code} Lecture`, courseId: course.id, category: "school", start: "14:00", end: "16:00" })),
  ], manyCourses, [], [], prefs, "en", {}, now.toDate());
  assert.equal(weeklyPlan.length, 1, "another class day in the same week does not add another upload nudge");
  const afterReminderTime = dayjs(date).hour(21).minute(0).second(0).millisecond(0);
  assert.equal(buildCourseMaterialsNudgePlan([classEvent], courses, [], [], prefs, "en", {}, afterReminderTime.toDate()).length, 0, "a missed evening nudge is not re-created on every app resume");

  const usableNotes = { id: "notes", courseId: "course-a", type: "manual" as const, title: "Lecture notes", rawText: "x".repeat(120), createdAt: 1, updatedAt: 1 };
  assert.equal(buildCourseMaterialsNudgePlan([classEvent], courses, [usableNotes], [], prefs, "en", {}, now.toDate()).length, 0, "existing usable course text suppresses the upload prompt");
  const timetableOnly = { ...usableNotes, id: "timetable", type: "schedule" as const };
  assert.equal(buildCourseMaterialsNudgePlan([classEvent], courses, [timetableOnly], [], prefs, "en", {}, now.toDate()).length, 1, "a timetable alone does not count as study material");
  assert.equal(buildCourseMaterialsNudgePlan([classEvent], courses, [], [{ courseId: "course-a", status: "reading" }], prefs, "en", {}, now.toDate()).length, 0, "an active syllabus import suppresses a premature prompt");
  assert.equal(buildCourseMaterialsNudgePlan([classEvent], courses, [], [], { ...prefs, enabled: false }, "en", {}, now.toDate()).length, 0, "disabled notifications suppress the upload prompt");
  assert.equal(buildCourseMaterialsNudgePlan([{ ...classEvent, courseId: undefined }], courses, [], [], prefs, "en", {}, now.toDate()).length, 1, "a school event with a unique matching course code still gets the right route");
  assert.equal(buildCourseMaterialsNudgePlan([{ ...classEvent, courseId: undefined, courseAutoLinkSuppressed: true }], courses, [], [], prefs, "en", {}, now.toDate()).length, 0, "an explicitly unlinked event never gets auto-routed");
  assert.equal(buildCourseMaterialsNudgePlan([{ ...classEvent, courseId: undefined, title: "General class" }], courses, [], [], prefs, "en", {}, now.toDate()).length, 0, "an ambiguous unlinked school event never guesses its course");
}

function testPredayPlan() {
  const examDate = dayjs().add(2, "day").format("YYYY-MM-DD");
  const preday = buildPredayPlan(
    [
      event("exam", {
        date: examDate,
        title: "Final exam",
        start: "08:30",
        end: "10:30",
        location: "Room 204",
        priority: "urgent",
      }),
    ],
    prefs,
  );

  assert.equal(preday.length, 1, "high-stakes event should receive one night-before reminder");
  assert.equal(dayjs(preday[0].at).format("YYYY-MM-DD HH:mm"), `${dayjs(examDate).subtract(1, "day").format("YYYY-MM-DD")} 20:00`);
  assert.equal(preday[0].extra?.kind, "preday");
}

async function testWebSyncReturnsPlanWithoutNativePlugin() {
  const tomorrow = dayjs().add(1, "day").format("YYYY-MM-DD");
  const plan = await syncNotifications(
    [event("web", { date: tomorrow, title: "Web-only reminder" })],
    goals,
    prefs,
    "en",
  );
  assert.equal(plan.some((n) => n.title === "Web-only reminder"), true, "web sync should still return the computed notification plan");

  const course = { id: "notify-course", code: "ENGR 213", name: "Differential Equations", term: "Fall 2026", color: "#fff", priority: "normal" as const, weeklyStudyHours: 3, createdAt: 1, updatedAt: 1 };
  const materialsPlan = await syncNotifications(
    [event("class-no-sources", { date: tomorrow, title: "ENGR 213 lecture", category: "school", courseId: course.id, start: "14:00", end: "16:00" })],
    goals,
    prefs,
    "en",
    { courses: [course], courseSources: [], courseImports: [] },
  );
  const materialsReminder = materialsPlan.find((notification) => notification.extra?.kind === "course-materials");
  assert.equal(materialsReminder?.extra?.courseId, course.id, "notification sync includes a course-specific upload reminder");

  const disabled = await syncNotifications([], goals, { ...prefs, enabled: false }, "en");
  assert.deepEqual(disabled, [], "disabled notification prefs should produce no sync plan");
}

function iso(daysFromNow: number) {
  return dayjs().add(daysFromNow, "day").format("YYYY-MM-DD");
}

function testStreakPlan() {
  // Alive 3-day streak (yesterday, -2, -3), today not yet logged → one save nudge.
  const alive = buildStreakPlan(prefs, "en", [iso(-1), iso(-2), iso(-3)]);
  assert.equal(alive.length, 1, "an alive multi-day streak should schedule a save nudge");
  assert.equal(alive[0].extra?.kind, "streak");

  // 1-day streak → nothing worth protecting.
  assert.equal(buildStreakPlan(prefs, "en", [iso(0)]).length, 0, "a 1-day streak shouldn't nudge");
  // Broken/old streak → no nudge.
  assert.equal(buildStreakPlan(prefs, "en", [iso(-5)]).length, 0, "a broken streak shouldn't nudge");
  // Disabled notifications → nothing.
  assert.equal(buildStreakPlan({ ...prefs, enabled: false }, "en", [iso(-1), iso(-2)]).length, 0);
}

function testTrialPlan() {
  const endsAt = dayjs().add(3, "day").valueOf();
  const plan = buildTrialPlan(prefs, "en", { endsAt });
  assert.equal(plan.length, 1, "an active trial should schedule one ending nudge");
  assert.equal(plan[0].extra?.kind, "trialEnding");
  assert.ok(dayjs(plan[0].at).isBefore(dayjs(endsAt)), "the nudge must fire before the trial ends");
  assert.equal(buildTrialPlan(prefs, "en", null).length, 0, "no trial → no nudge");
  assert.equal(buildTrialPlan(prefs, "en", { endsAt: dayjs().subtract(1, "day").valueOf() }).length, 0, "past trial → no nudge");
}

function testLapsePlan() {
  const plan = buildLapsePlan(prefs, "en", dayjs().valueOf());
  assert.equal(plan.length, 1, "a recent open should schedule a future win-back");
  assert.equal(plan[0].extra?.kind, "lapse");
  assert.ok(dayjs(plan[0].at).isAfter(dayjs()), "win-back is scheduled in the future");
  assert.equal(buildLapsePlan(prefs, "en", dayjs().subtract(10, "day").valueOf()).length, 0, "already lapsed past the window → no backfill");
  assert.equal(buildLapsePlan(prefs, "en", null).length, 0, "no last-open → no nudge");
}

function testWeeklyRitualPlan() {
  const plan = buildWeeklyRitualPlan(prefs, "en", true);
  assert.equal(plan.length, 1, "weekly ritual should schedule one push");
  assert.equal(plan[0].extra?.kind, "weeklyRitual");
  assert.equal(dayjs(plan[0].at).day(), 0, "ritual push should land on a Sunday");
  assert.equal(buildWeeklyRitualPlan(prefs, "en", false).length, 0, "disabled ritual → no push");
}

function testChatIdentityAndNotificationPrivacy() {
  const maya: SocialProfile = { uid: "maya-uid", displayName: "Maya Chen", handle: "maya" };
  const alex: SocialProfile = { uid: "alex-uid", displayName: "Alex Rivera", handle: "alex" };
  const handleFallback: SocialProfile = { uid: "firebase_uid_01HZK8TQ9M", displayName: "firebase_uid_01HZK8TQ9M", handle: "mayac" };
  const dm: SocialChatThread = {
    chatId: "dm-chat",
    kind: "dm",
    memberUids: [alex.uid, maya.uid],
    profiles: [maya],
    unread: 1,
  };
  const group: SocialChatThread = {
    chatId: "group-chat",
    kind: "group",
    memberUids: [alex.uid, maya.uid],
    groupName: "Study Crew",
    profiles: [maya],
    unread: 1,
  };
  const message = (type: SocialChatMessage["type"], text: string, patch: Partial<SocialChatMessage> = {}): SocialChatMessage => ({
    id: `${type}-message`,
    chatId: group.chatId,
    senderUid: maya.uid,
    type,
    text,
    ts: "2026-07-13T12:00:00.000Z",
    ...patch,
  });
  const t = (key: string, vars?: Record<string, string | number>): string => {
    if (key === "people.notify.someone") return "Someone";
    if (key === "people.notify.groupTitle") return "New group message";
    if (key === "people.notify.groupFrom") return `${vars?.name || "Someone"} sent a message`;
    if (key === "people.notify.messageTitle") return String(vars?.name || "Someone");
    if (key === "people.notify.newActivity") return "New activity in Fasti";
    return key;
  };

  assert.equal(notificationPersonLabel(handleFallback, "Someone"), "@mayac", "a safe handle replaces an opaque display value");
  assert.equal(notificationPersonLabel({ uid: "sender-opaque", displayName: "opaque_uid_123456789", handle: "opaque_uid_987654321" }, "Someone"), "Someone", "opaque handle-shaped identifiers never reach notifications");
  assert.equal(notificationPersonLabel({ uid: "opaque_only_123456789" }, "Someone"), "Someone", "a missing/deleted profile never exposes its uid");
  assert.equal(chatMessageSenderLabel("dm", maya.uid, [maya], "Someone"), undefined, "1:1 messages do not get redundant sender labels");
  assert.equal(chatMessageSenderLabel("group", maya.uid, [maya], "Someone"), "Maya Chen", "group messages show the sender display name");
  assert.equal(chatMessageSenderLabel("group", alex.uid, [alex], "Someone"), "Alex Rivera", "self-authored group messages remain visibly attributed");
  assert.equal(chatMessageSenderLabel("group", "deleted_uid_123456", [maya], "Someone"), "Someone", "missing former members use a private fallback");

  assert.deepEqual(
    buildChatActivityNotification(dm, message("text", "See you at 6"), alex.uid, t),
    { title: "Maya Chen", body: "See you at 6" },
    "1:1 notification copy identifies the sender once, in the title",
  );
  assert.deepEqual(
    buildChatActivityNotification(group, message("text", "See you at 6"), alex.uid, t),
    { title: "Study Crew", body: "Maya Chen: See you at 6" },
    "group notification copy attributes a text preview to its sender",
  );
  assert.deepEqual(
    buildChatActivityNotification(group, message("system", "Maya Chen reverted the calendar change."), alex.uid, t),
    { title: "Study Crew", body: "Maya Chen reverted the calendar change." },
    "system copy does not duplicate a sender already named in the message",
  );

  const deleted = buildChatActivityNotification(group, message("text", "private deleted text", { deletedAt: "2026-07-13T12:01:00.000Z" }), alex.uid, t);
  assert.deepEqual(deleted, { title: "Study Crew", body: "Maya Chen sent a message" }, "deleted messages retain attribution without leaking deleted text");
  assert.equal(JSON.stringify(deleted).includes("private deleted text"), false);

  for (const type of ["planner", "proposal"] as const) {
    const copy = buildChatActivityNotification(group, message(type, "Proposed removing event_01HZK8TQ9MPRIVATE"), alex.uid, t);
    assert.deepEqual(copy, { title: "Study Crew", body: "Maya Chen sent a message" }, `${type} notifications identify the requester without calendar details`);
    assert.equal(JSON.stringify(copy).includes("01HZK8TQ9MPRIVATE"), false, `${type} notifications hide opaque event ids`);
  }

  const missingProfileThread = { ...group, groupName: "group_01HZK8TQ9MPRIVATE", profiles: [] };
  assert.deepEqual(
    buildChatActivityNotification(missingProfileThread, message("text", "Hello"), alex.uid, t),
    { title: "New group message", body: "Someone: Hello" },
    "missing profiles and opaque group ids stay private",
  );
  assert.equal(buildChatActivityNotification(group, message("text", "My own message", { senderUid: alex.uid }), alex.uid, t), null, "self messages never notify the sender");
}

testEventReminderOverrides();
testAllDayAndMultiDayReminderCopy();
testDailyAndMorningSchedules();
testCourseMaterialsNudgePlan();
testPredayPlan();
testStreakPlan();
testTrialPlan();
testLapsePlan();
testWeeklyRitualPlan();
testChatIdentityAndNotificationPrivacy();
await testWebSyncReturnsPlanWithoutNativePlugin();

console.log("notification self-test passed");
