import assert from "node:assert/strict";
import type { SchedEvent, SharedSchedEvent } from "../src/lib/types";
import {
  UP_NEXT_ME_SOURCE,
  filterUpNextEvents,
  isUpNextSourceSelected,
  normalizeUpNextSelection,
  toggleUpNextSource,
  upNextSourceIds,
  upNextSources,
} from "../src/lib/upNextFilter";

const own = (id: string): SchedEvent => ({
  id,
  title: "Own event",
  category: "personal",
  date: "2026-07-22",
  start: "09:00",
  end: "10:00",
});

const shared = (id: string, ownerUid: string, ownerName?: string): SharedSchedEvent => ({
  ...own(id),
  shareId: `share-${ownerUid}`,
  shareOwnerUid: ownerUid,
  shareOwnerName: ownerName || "",
  shareOwnerHandle: ownerUid === "alex" ? "alex" : undefined,
});

const events = [own("mine"), shared("alex-1", "alex", "Alex"), shared("alex-2", "alex", "Alex"), shared("no-name", "sam")];
const sources = upNextSources(events);
const ids = upNextSourceIds(sources);

assert.deepEqual(ids, [UP_NEXT_ME_SOURCE, "owner:alex", "owner:sam"]);
assert.deepEqual(sources.map((source) => source.name), ["Alex", "Shared calendar"]);
assert.equal(normalizeUpNextSelection([UP_NEXT_ME_SOURCE, "owner:alex", "owner:sam"], ids), null);
assert.deepEqual(normalizeUpNextSelection([UP_NEXT_ME_SOURCE, "owner:gone"], ids), [UP_NEXT_ME_SOURCE]);

let selection = toggleUpNextSource(null, "owner:alex", ids);
assert.deepEqual(selection, [UP_NEXT_ME_SOURCE, "owner:sam"]);
assert.equal(isUpNextSourceSelected(selection, UP_NEXT_ME_SOURCE), true);
assert.equal(isUpNextSourceSelected(selection, "owner:alex"), false);
assert.deepEqual(filterUpNextEvents(events, selection).map((event) => event.id), ["mine", "no-name"]);

selection = toggleUpNextSource(selection, "owner:alex", ids);
assert.equal(selection, null);
assert.equal(filterUpNextEvents(events, selection).length, events.length);

console.log("up-next filter self-test passed");
