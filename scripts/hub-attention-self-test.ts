import assert from "node:assert/strict";
import { hubAttentionCount, hubUnseenPeopleActivityCount, hubUnseenSourceCount, reconcileHubPeopleReadWatermark } from "../src/lib/store";

const base = {
  peopleActivityCount: 2,
  importJobs: [{ id: "import-1", createdAt: 1, status: "ready", accepted: false, dismissed: false }, { id: "import-2", createdAt: 2, status: "ready", accepted: true, dismissed: false }],
  courseImports: [{ id: "course-1", createdAt: 1, status: "done", dismissed: false }, { id: "course-2", createdAt: 2, status: "error", dismissed: true }],
  flashcardGenerationJobs: [{ id: "cards-1", createdAt: 1, status: "done", dismissed: false }],
  pendingCalMatches: [{ id: "match-1", pairKey: "local-1|device-1" }],
  retentionLaunchActionId: "review",
};

assert.equal(hubAttentionCount(base as any), 7, "Hub count includes every actionable surface");
assert.equal(hubAttentionCount({ ...base, peopleActivityCount: 0, importJobs: [], courseImports: [], flashcardGenerationJobs: [], pendingCalMatches: [], retentionLaunchActionId: null } as any), 0, "Hub count clears when every surface is resolved");
assert.equal(hubAttentionCount({ ...base, importJobs: [{ id: "import-1", createdAt: 1, status: "ready", accepted: false, dismissed: true }] } as any), 6, "dismissed imports do not keep the Hub badge alive");
assert.equal(hubAttentionCount({ ...base, peopleActivityCount: 0, importJobs: [{ id: "import-3", createdAt: 3, status: "uploading", accepted: false, dismissed: false }], courseImports: [{ id: "course-3", createdAt: 3, status: "reading", dismissed: false }], flashcardGenerationJobs: [{ id: "cards-3", createdAt: 3, status: "generating", dismissed: false }], pendingCalMatches: [], retentionLaunchActionId: null } as any), 0, "background work is not counted as a notification");
assert.equal(hubAttentionCount({ ...base, hubSeenNotificationKeys: ["import:import-1:ready:1", "course:course-1:done:1", "flashcards:cards-1:done:1", "calendar:local-1|device-1", "retention:review"], hubSeenPeopleActivityCount: 2 } as any), 2, "visiting Hub does not mark unread conversations as read");
assert.equal(hubAttentionCount({ ...base, hubSeenNotificationKeys: ["import:import-1:ready:1", "course:course-1:done:1", "flashcards:cards-1:done:1", "calendar:local-1|device-1", "retention:review"], hubSeenPeopleActivityCount: 2, peopleActivityCount: 3 } as any), 3, "new people activity remains visible above the previous unread count");
assert.equal(hubUnseenSourceCount(base as any, ["import:"]), 1, "import badge uses the same unread source set");
assert.equal(hubUnseenSourceCount(base as any, ["course:", "flashcards:"]), 2, "study badge includes settled course and flashcard results");
assert.equal(hubUnseenSourceCount(base as any, ["", "course:"]), 5, "overlapping prefixes count each source once");
assert.equal(hubUnseenSourceCount(base as any, ["missing:"]), 0, "zero counts can be cached");
assert.equal(hubUnseenSourceCount({ ...base, hubSeenNotificationKeys: ["course:course-1:done:1"] } as any, ["course:", "flashcards:"]), 1, "seen-key changes invalidate cached categories");
assert.equal(hubUnseenSourceCount({ ...base, pendingCalMatches: [] } as any, ["calendar:"]), 0, "resolved calendar matches invalidate the cache");
assert.equal(hubUnseenSourceCount({ ...base, courseImports: [] } as any, ["course:"]), 0, "course results invalidate the cache");
assert.equal(hubUnseenSourceCount(base as any, ["course:", "flashcards:"]), 2, "interleaved input states do not leak cached results");
assert.equal(hubUnseenPeopleActivityCount({ peopleActivityCount: 5, hubSeenPeopleActivityCount: 3 } as any), 5, "People badge follows unread chat activity rather than Hub visit state");
assert.equal(hubUnseenPeopleActivityCount({ peopleActivityCount: 1, hubSeenPeopleActivityCount: 3 } as any), 1, "People badge preserves activity during a temporary reset");
assert.equal(reconcileHubPeopleReadWatermark(2, 0), 2, "cold-start zero does not erase a persisted People read watermark");
assert.equal(reconcileHubPeopleReadWatermark(2, 0, true), 0, "an authoritative zero clears the People read watermark");
assert.equal(reconcileHubPeopleReadWatermark(2, 3, true), 2, "new People activity remains visible above the read watermark");

console.log("hub attention self-test passed");
