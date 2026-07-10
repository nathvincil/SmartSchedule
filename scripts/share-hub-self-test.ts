import assert from "node:assert/strict";
import { projectEventsForShare } from "../src/lib/shareProjection";
import { shareScopeFromPreset, shareScopeToFilter, summarizeShareFilter } from "../src/lib/shareScope";
import type { BottomDockTab, SchedEvent } from "../src/lib/types";

const tabs: BottomDockTab[] = ["home", "calendar", "people", "assistant"];
assert.ok(tabs.includes("people"), "people is a valid bottom dock tab");

const events: SchedEvent[] = [
  { id: "w1", title: "Work", category: "work", date: "2026-07-10", start: "09:00", end: "17:00", notes: "private", importJobId: "import-work" },
  { id: "s1", title: "Lecture", category: "school", date: "2026-07-10", start: "12:00", end: "13:00" },
  { id: "p1", title: "Dinner", category: "personal", date: "2026-07-10", start: "19:00", end: "20:00" },
];

const work = shareScopeToFilter(shareScopeFromPreset("work"));
assert.deepEqual(work.categories, ["work"], "work preset scopes work category");
assert.deepEqual(projectEventsForShare(events, work).events.map((e) => e.id), ["w1"], "work preset projects only work");

const everything = shareScopeToFilter(shareScopeFromPreset("everything"));
assert.equal(everything.categories, undefined, "everything preset leaves categories open");
assert.equal(projectEventsForShare(events, everything).events.length, 3, "everything preset projects all shareable events");

const custom = shareScopeToFilter({
  ...shareScopeFromPreset("custom"),
  categories: ["work"],
  importJobIds: ["import-work"],
  dateFrom: "2026-07-10",
  dateTo: "2026-07-10",
  timeFrom: "08:00",
  timeTo: "18:00",
  includeNotes: true,
  includeTasks: true,
  includeCompletion: true,
  includeLocation: true,
});
assert.equal(custom.includeNotes, true, "detail toggles survive scope conversion");
assert.deepEqual(custom.importJobIds, ["import-work"], "import filter survives scope conversion");
assert.equal(projectEventsForShare(events, custom).events[0].notes, "private", "enabled detail toggle reaches projection");
assert.match(summarizeShareFilter(custom), /Work/, "summary names category");

console.log("share hub self-test passed");
process.exit(0);
