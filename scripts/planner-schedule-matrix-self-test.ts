import assert from "node:assert/strict";
import { deterministicCalendarChangesFromText, repairCalendarChangesFromMessage, weekdayForIso } from "../src/lib/plannerDateGuard";

const TODAY = "2026-07-06"; // Monday

type EventLike = {
  title: string;
  date: string;
  start: string;
  end: string;
  recurrence: string;
  recurrenceEnd?: string;
  tasks?: Array<{ text: string; done: boolean }>;
};

let scenarios = 0;

function eventsFor(message: string, today = TODAY): EventLike[] {
  const result = deterministicCalendarChangesFromText(message, today);
  assert.ok(result, `expected deterministic handling for: ${message}`);
  const repaired = repairCalendarChangesFromMessage(result.changes, message, today);
  return repaired.changes.map((change: any) => change.event as EventLike);
}

function assertWeekdaySeries(
  message: string,
  expectedDates: string[],
  expectedEnd: string,
  today = TODAY,
  expectedTime = { start: "08:30", end: "16:30" },
) {
  scenarios++;
  const events = eventsFor(message, today);
  assert.deepEqual(events.map((event) => event.date), expectedDates, message);
  assert.ok(events.every((event) => event.title === "Work"), `title mismatch: ${message}`);
  assert.ok(events.every((event) => event.start === expectedTime.start && event.end === expectedTime.end), `time mismatch: ${message}`);
  assert.ok(events.every((event) => event.recurrence === "weekly"), `recurrence mismatch: ${message}`);
  assert.ok(events.every((event) => event.recurrenceEnd === expectedEnd), `end mismatch: ${message}`);
  assert.ok(events.every((event) => !event.recurrenceEnd || event.date <= event.recurrenceEnd), `anchor after end: ${message}`);
  assert.ok(events.every((event) => {
    const weekday = weekdayForIso(event.date);
    return weekday != null && weekday >= 1 && weekday <= 5;
  }), `non-weekday anchor: ${message}`);
}

function assertSimpleSeries(message: string, expected: Partial<EventLike>, today = TODAY) {
  scenarios++;
  const events = eventsFor(message, today);
  assert.equal(events.length, 1, message);
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual((events[0] as any)[key], value, `${message} ${key}`);
  }
}

const weekOne = ["2026-07-06", "2026-07-07", "2026-07-08", "2026-07-09", "2026-07-10"];
const startWed = ["2026-07-15", "2026-07-16", "2026-07-17", "2026-07-20", "2026-07-21"];
const shortWeek = ["2026-07-06", "2026-07-07", "2026-07-08"];
const oneDay = ["2026-07-06"];

const openers = ["add", "schedule", "create", "put", "block", "set up"];
const recurrences = ["every weekday", "every workday", "every business day", "Monday-Friday", "Monday through Friday"];
const timeRanges = [
  "from 8:30 am to 4:30 pm",
  "from 8:30am until 4:30pm",
  "8:30 AM - 4:30 PM",
  "from 8:30 to 4:30 pm",
];
const ends = [
  ["until August 31", "2026-08-31"],
  ["through Aug 31", "2026-08-31"],
  ["thru 8/31", "2026-08-31"],
  ["ending August 31", "2026-08-31"],
  ["ends on August 31", "2026-08-31"],
  ["till August 31", "2026-08-31"],
  ["up to August 31", "2026-08-31"],
  ["until end of August", "2026-08-31"],
] as const;

for (const opener of openers) {
  for (const recurrence of recurrences) {
    for (const time of timeRanges) {
      const [endText, endIso] = ends[scenarios % ends.length];
      assertWeekdaySeries(`${opener} work ${time} ${recurrence} ${endText}`, weekOne, endIso);
      if (scenarios >= 120) break;
    }
    if (scenarios >= 120) break;
  }
  if (scenarios >= 120) break;
}

const orderVariants = [
  "add work every weekday from 8:30 am to 4:30 pm until August 31",
  "add work from 8:30 am to 4:30 pm every weekday until August 31",
  "add work until August 31 every weekday from 8:30 am to 4:30 pm",
  "add work every weekday until August 31 from 8:30 am to 4:30 pm",
  "add work from 8:30am until 4:30pm every weekday through Aug 31",
  "addwork every workday from 8:30 to 4:30 pm until August 31",
  "set up work Monday-Friday 8:30 AM - 4:30 PM until August 31",
  "block work Monday through Friday from 8:30 am to 4:30 pm through Aug 31",
  "create work weekdays every from 8:30 am to 4:30 pm until August 31",
  "schedule work business days every from 8:30 am to 4:30 pm until August 31",
  "please add work every weekday from 8:30 am to 4:30 pm until August 31",
  "can you schedule work every workday from 8:30 am to 4:30 pm through Aug 31",
  "make work Monday-Friday from 8:30 am to 4:30 pm till August 31",
  "set up my work every business day from 8:30 am to 4:30 pm up to August 31",
];
for (const message of orderVariants) assertWeekdaySeries(message, weekOne, "2026-08-31");

const startVariants = [
  "add work starting July 15 every weekday from 8:30 am to 4:30 pm until August 31",
  "add work start July 15 every weekday from 8:30 am to 4:30 pm through Aug 31",
  "add work beginning July 15 every weekday from 8:30 am to 4:30 pm until August 31",
  "add work as of July 15 every weekday from 8:30 am to 4:30 pm until August 31",
  "add work every weekday starting July 15 from 8:30 am to 4:30 pm until August 31",
];
for (const message of startVariants) assertWeekdaySeries(message, startWed, "2026-08-31");

const shortEndVariants = [
  "add work every weekday from 8:30 am to 4:30 pm until July 8",
  "schedule work every workday from 8:30 am to 4:30 pm through July 8",
  "create work Monday-Friday from 8:30 am to 4:30 pm ending July 8",
];
for (const message of shortEndVariants) assertWeekdaySeries(message, shortWeek, "2026-07-08");

assertWeekdaySeries("add work every weekday from 8:30 am to 4:30 pm until July 6", oneDay, "2026-07-06");

const custom = eventsFor("schedule study every Monday Wednesday Friday from 6 to 8 pm until Aug 31");
scenarios++;
assert.deepEqual(custom.map((event) => event.date), ["2026-07-06", "2026-07-08", "2026-07-10"]);
assert.ok(custom.every((event) => event.recurrenceEnd === "2026-08-31"));

const weekends = eventsFor("schedule work every weekend day from 8:30 am to 4:30 pm until August 31");
scenarios++;
assert.deepEqual(weekends.map((event) => event.date), ["2026-07-11", "2026-07-12"]);
assert.ok(weekends.every((event) => event.recurrenceEnd === "2026-08-31"));

assertSimpleSeries("schedule gym every day from 7 to 8 am until August 31", {
  title: "Gym",
  date: "2026-07-06",
  start: "07:00",
  end: "08:00",
  recurrence: "daily",
  recurrenceEnd: "2026-08-31",
});
assertSimpleSeries("schedule gym weekly from 7 to 8 am until August 31", {
  title: "Gym",
  date: "2026-07-06",
  start: "07:00",
  end: "08:00",
  recurrence: "weekly",
  recurrenceEnd: "2026-08-31",
});
assertSimpleSeries("schedule gym every other week from 7 to 8 am for 2 months", {
  title: "Gym",
  date: "2026-07-06",
  start: "07:00",
  end: "08:00",
  recurrence: "biweekly",
  recurrenceEnd: "2026-09-05",
});
assertSimpleSeries("schedule gym every day from 7 to 8 am for 10 days", {
  title: "Gym",
  date: "2026-07-06",
  start: "07:00",
  end: "08:00",
  recurrence: "daily",
  recurrenceEnd: "2026-07-15",
});

const taskSeries = eventsFor("add work every weekday from 8:30 am to 4:30 pm until August 31 with tasks open store, close register");
scenarios++;
assert.deepEqual(taskSeries[0].tasks?.map((task) => task.text), ["open store", "close register"]);
assert.ok(taskSeries.every((event) => event.recurrenceEnd === "2026-08-31"));

const repairedBadModel = repairCalendarChangesFromMessage([
  {
    op: "add",
    event: { title: "Work", category: "work", date: "2026-08-31", start: "08:30", end: "16:30", recurrence: "weekly", recurrenceEnd: "2026-08-31" },
  },
], "add work from 8:30 am to 4:30 pm every weekday until august 31.", TODAY);
scenarios++;
assert.deepEqual(repairedBadModel.changes.map((change: any) => change.event.date), weekOne);
assert.ok(repairedBadModel.changes.every((change: any) => change.event.recurrenceEnd === "2026-08-31"));

const repairedDailyModel = repairCalendarChangesFromMessage([
  {
    op: "add",
    event: { title: "Work", category: "work", date: "2026-07-06", start: "08:30", end: "16:30", recurrence: "daily", recurrenceEnd: "2026-08-31" },
  },
], "add work every weekday from 8:30 am to 4:30 pm until august 31.", TODAY);
scenarios++;
assert.deepEqual(repairedDailyModel.changes.map((change: any) => change.event.date), weekOne);
assert.ok(repairedDailyModel.changes.every((change: any) => change.event.recurrence === "weekly"));

assert.ok(scenarios >= 150, `expected at least 150 planner scenarios, covered ${scenarios}`);
console.log(`planner schedule matrix self-test passed (${scenarios} scenarios)`);
