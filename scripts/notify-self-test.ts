import assert from "node:assert/strict";
import dayjs from "dayjs";
import type { Goals, NotifPrefs, SchedEvent } from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};

const { buildPlan, buildPredayPlan, buildStreakPlan, buildTrialPlan, buildLapsePlan, buildWeeklyRitualPlan, syncNotifications } = await import("../src/lib/notify");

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

testEventReminderOverrides();
testDailyAndMorningSchedules();
testPredayPlan();
testStreakPlan();
testTrialPlan();
testLapsePlan();
testWeeklyRitualPlan();
await testWebSyncReturnsPlanWithoutNativePlugin();

console.log("notification self-test passed");
