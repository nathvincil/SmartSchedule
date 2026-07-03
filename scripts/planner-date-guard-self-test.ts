import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { normalizePlannerCalendarChanges, repairCalendarChangesFromMessage, resolvePlannerDateIntent, weekdayForIso } from "../src/lib/plannerDateGuard";

const TODAY = "2026-07-02"; // Thursday

function expectDate(message: string, expected: string, today = TODAY) {
  const intent = resolvePlannerDateIntent(message, today);
  assert.equal(intent?.date, expected, message);
  const weekday = weekdayForIso(expected);
  if (intent?.weekday != null) assert.equal(weekday, intent.weekday, `${message} resolved to the wrong weekday`);
}

function expectNoIntent(message: string, today = TODAY) {
  assert.equal(resolvePlannerDateIntent(message, today), null, message);
}

expectDate("add yoga today at 8", "2026-07-02");
expectDate("add yoga tomorrow at 8", "2026-07-03");
expectDate("add yoga day after tomorrow at 8", "2026-07-04");
expectDate("add yoga on Thursday at 8", "2026-07-02");
expectDate("add yoga next Thursday at 8", "2026-07-09");
expectDate("add yoga on Friday at 8", "2026-07-03");
expectDate("add yoga on Saturday at 8", "2026-07-04");
expectDate("add yoga on Monday at 8", "2026-07-06");

expectDate("add yoga July 4th at 8", "2026-07-04");
expectDate("add yoga July the 4th at 8", "2026-07-04");
expectDate("add yoga 2026-07-04 at 8", "2026-07-04");
expectDate("add yoga 7/4 at 8", "2026-07-04");
expectDate("add yoga January 3", "2027-01-03", "2026-12-20");

expectDate("ajoute yoga samedi a 8h", "2026-07-04");
expectDate("ajoute yoga demain a 8h", "2026-07-03");
expectDate("ajoute yoga apres-demain a 8h", "2026-07-04");
expectDate("ajoute yoga le 4 juillet a 8h", "2026-07-04");

expectDate("agrega yoga el sabado a las 8", "2026-07-04");
expectDate("agrega yoga manana a las 8", "2026-07-03");
expectDate("agrega yoga pasado manana a las 8", "2026-07-04");
expectDate("agrega yoga el 4 de julio a las 8", "2026-07-04");

expectDate("adiciona yoga sabado as 8", "2026-07-04");
expectDate("adiciona yoga amanha as 8", "2026-07-03");
expectDate("adiciona yoga depois de amanha as 8", "2026-07-04");
expectDate("adiciona yoga 4 de julho as 8", "2026-07-04");

expectDate("yoga am samstag um 8", "2026-07-04");
expectDate("yoga morgen um 8", "2026-07-03");
expectDate("yoga ubermorgen um 8", "2026-07-04");
expectDate("yoga am 4. Juli um 8", "2026-07-04");

expectNoIntent("add yoga on monday wednesday and friday at 8");
expectNoIntent("add yoga on Saturday July 5 at 8");
expectNoIntent("add yoga on February 30 at 8");

const repairedAdd = repairCalendarChangesFromMessage([
  {
    type: "add" as const,
    event: {
      title: "yoga",
      category: "fitness",
      date: "2026-07-05",
      start: "08:00",
      end: "09:00",
      recurrence: "none",
    },
  },
], "add yoga on Saturday at 8", TODAY);
assert.equal(repairedAdd.repaired, true);
assert.equal(repairedAdd.changes[0].event.date, "2026-07-04");

const modelStyleAdd = normalizePlannerCalendarChanges([
  {
    op: "add" as const,
    event: {
      subject: "Yoga session",
      start: "2026-07-04T08:00:00",
      end: "2026-07-04T09:00:00",
      category: "Fitness",
      recurrence: "None",
    },
  },
]);
assert.equal(modelStyleAdd[0].event.title, "Yoga session");
assert.equal(modelStyleAdd[0].event.date, "2026-07-04");
assert.equal(modelStyleAdd[0].event.start, "08:00");
assert.equal(modelStyleAdd[0].event.end, "09:00");
assert.equal(modelStyleAdd[0].event.category, "fitness");
assert.equal(modelStyleAdd[0].event.recurrence, "none");

const repairedEdit = repairCalendarChangesFromMessage([
  { op: "edit" as const, id: "event-1", patch: { date: "2026-07-05", start: "08:00" } },
], "move it to Saturday at 8", TODAY);
assert.equal(repairedEdit.repaired, true);
assert.equal(repairedEdit.changes[0].patch.date, "2026-07-04");

const alreadyCorrect = repairCalendarChangesFromMessage([
  { type: "add" as const, event: { title: "yoga", date: "2026-07-04", start: "08:00", end: "09:00" } },
], "add yoga Saturday at 8", TODAY);
assert.equal(alreadyCorrect.repaired, false);

const conflict = repairCalendarChangesFromMessage([
  { type: "add" as const, event: { title: "yoga", date: "2026-07-05", start: "08:00", end: "09:00" } },
], "add yoga Saturday July 5 at 8", TODAY);
assert.equal(conflict.repaired, false);

const start = performance.now();
for (let i = 0; i < 1000; i++) {
  resolvePlannerDateIntent("add yoga Saturday at 8am until 9am", TODAY);
  resolvePlannerDateIntent("ajoute yoga le 4 juillet a 8h", TODAY);
  resolvePlannerDateIntent("agrega yoga pasado manana a las 8", TODAY);
}
const elapsedMs = performance.now() - start;
assert.ok(elapsedMs < 250, `date guard should stay cheap; took ${elapsedMs.toFixed(1)}ms`);

console.log("planner date-guard self-test passed");
