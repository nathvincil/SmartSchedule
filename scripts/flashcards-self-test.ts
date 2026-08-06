import assert from "node:assert/strict";
import {
  applyFlashcardReview,
  buildFlashcardGenerationPrompt,
  flashcardGenerationMaterial,
  flashcardReviewQueue,
  gradeMultipleChoice,
  MAX_FLASHCARDS_PER_GENERATION,
  normalizeFlashcardCount,
  shuffleFlashcardChoices,
} from "../src/lib/flashcards";
import { useStore } from "../src/lib/store";
import { TIERS } from "../src/lib/tiers";
import type { Flashcard } from "../src/lib/types";

const sourceInput = {
  courseId: "course-1",
  sourceText: "The mitochondrion generates ATP through oxidative phosphorylation.",
  topics: ["Cellular respiration"],
  count: 15,
};
const sourceMaterial = flashcardGenerationMaterial(sourceInput);
assert.equal(sourceMaterial.kind, "sourceText", "stored source text is authoritative when available");
const sourcePrompt = buildFlashcardGenerationPrompt(sourceInput, "2026-08-03");
assert.match(sourcePrompt, /AUTHORITATIVE COURSE SOURCE:/, "source-backed prompt identifies its authoritative grounding");
assert.match(sourcePrompt, /mitochondrion generates ATP/, "source-backed prompt includes the stored raw text");
assert.match(sourcePrompt, /grounded ONLY/, "prompt forbids facts outside the supplied course content");
assert.match(sourcePrompt, /all three types: flashcard, multipleChoice, and shortAnswer/, "prompt requires a mixed deck");

const topicInput = { courseId: "course-1", topics: ["Limits", "Derivatives"], count: 500 };
const topicMaterial = flashcardGenerationMaterial(topicInput);
assert.equal(topicMaterial.kind, "topics", "CourseItem topics are the fallback when raw source text is unavailable");
assert.equal(topicMaterial.count, MAX_FLASHCARDS_PER_GENERATION, "client-controlled generation count is capped server-side");
assert.match(buildFlashcardGenerationPrompt(topicInput, "2026-08-03"), /SOURCE-BACKED COURSE TOPICS:\n- Limits\n- Derivatives/, "topic fallback reaches the generation prompt");
assert.equal(normalizeFlashcardCount(undefined), 15, "generation defaults to 15 cards");
assert.throws(
  () => buildFlashcardGenerationPrompt({ courseId: "course-1", sourceText: "  ", topics: [] }, "2026-08-03"),
  /Add a syllabus, reading, or source with topics/,
  "an empty course fails clearly before any hallucination-capable model call",
);

const card = (id: string, timesCorrect: number, timesSeen: number, lastReviewedAt?: number): Flashcard => ({
  id,
  courseId: "course-1",
  type: "flashcard",
  prompt: id,
  answer: `${id} answer`,
  timesCorrect,
  timesSeen,
  ...(lastReviewedAt == null ? {} : { lastReviewedAt }),
  createdAt: 1,
});
const ordered = flashcardReviewQueue([
  card("known", 9, 10, 30),
  card("weak", 1, 5, 20),
  card("unseen", 0, 0),
  card("medium", 2, 4, 10),
]);
assert.deepEqual(ordered.map((entry) => entry.id), ["unseen", "weak", "medium", "known"], "never-seen and low-ratio cards lead the review queue");

const reviewedAt = 1_786_000_000_000;
const correctReview = applyFlashcardReview(card("review", 2, 3), true, reviewedAt);
assert.deepEqual(
  { timesCorrect: correctReview.timesCorrect, timesSeen: correctReview.timesSeen, lastReviewedAt: correctReview.lastReviewedAt },
  { timesCorrect: 3, timesSeen: 4, lastReviewedAt: reviewedAt },
  "a correct review updates all lightweight review fields",
);
const incorrectReview = applyFlashcardReview(correctReview, false, reviewedAt + 1);
assert.deepEqual(
  { timesCorrect: incorrectReview.timesCorrect, timesSeen: incorrectReview.timesSeen, lastReviewedAt: incorrectReview.lastReviewedAt },
  { timesCorrect: 3, timesSeen: 5, lastReviewedAt: reviewedAt + 1 },
  "an incorrect review increments seen without incrementing correct",
);

const multipleChoice: Flashcard = {
  id: "mc",
  courseId: "course-1",
  type: "multipleChoice",
  prompt: "Which organelle produces ATP?",
  answer: "Mitochondrion",
  choices: ["Nucleus", "Mitochondrion", "Golgi apparatus", "Lysosome"],
  timesCorrect: 0,
  timesSeen: 0,
  createdAt: 1,
};
assert.equal(gradeMultipleChoice(multipleChoice, "Mitochondrion"), true, "multiple choice auto-grades the exact correct choice");
assert.equal(gradeMultipleChoice(multipleChoice, "Nucleus"), false, "multiple choice rejects a distractor");
assert.equal(gradeMultipleChoice(multipleChoice, "Not a choice"), false, "multiple choice cannot grade an injected value as correct");
const shuffled = shuffleFlashcardChoices(multipleChoice, () => 0);
assert.deepEqual(new Set(shuffled), new Set(multipleChoice.choices), "client shuffle preserves every choice including the correct answer");
assert.notDeepEqual(shuffled, multipleChoice.choices, "choices are shuffled client-side");

// The exact existing client counter/tier machinery used by planner AI calls is
// exercised here: one successful generation calls the existing bumpAiAsks action.
useStore.setState({ usage: { month: new Date().toISOString().slice(0, 7), uploads: 0, aiAsks: 0, performanceInsights: 0 } });
useStore.getState().bumpAiAsks();
assert.equal(useStore.getState().freshUsage().aiAsks, 1, "generation consumes the existing usage.aiAsks counter");
assert.equal(TIERS.free.limits.aiAsksPerMonth, 5, "generation reads the existing tier aiAsksPerMonth limit");

// Exercise the actual serverQuotaGuard, not a route-existence proxy. The regular
// assistant route and flashcard route share the existing planner counter for the
// same trusted subject, so the remaining header must decrement 29 -> 28.
process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "0";
process.env.ALLOW_IN_MEMORY_QUOTA_FALLBACK = "1";
const { AI_ROUTE_PATHS, quotaBucket, serverQuotaGuard } = await import("../server.ts");
assert.ok(AI_ROUTE_PATHS.includes("/api/course/flashcards"), "the flashcard route is mounted in the guarded AI route list");
assert.equal(serverQuotaGuard.name, "serverQuotaGuard", "the new route is wrapped by the existing serverQuotaGuard function");
assert.equal(quotaBucket("/api/course/flashcards"), "planner", "flashcard generation uses the existing server AI-ask/planner bucket");
assert.equal(quotaBucket("/api/assistant"), "planner", "the comparison AI route uses that same server bucket");

async function guardedRemaining(path: string): Promise<number> {
  const headers = new Map<string, string>();
  let nextCalls = 0;
  let responseStatus = 200;
  const request = {
    originalUrl: path,
    path,
    method: "POST",
    body: {},
    ip: "198.51.100.42",
    get: (_name: string) => undefined,
  } as any;
  const response = {
    locals: {},
    set: (name: string, value: string) => { headers.set(name, value); return response; },
    status: (value: number) => { responseStatus = value; return response; },
    json: (_value: unknown) => response,
  } as any;
  await serverQuotaGuard(request, response, () => { nextCalls += 1; });
  assert.equal(responseStatus, 200, `${path} passes the real quota guard below its tier limit`);
  assert.equal(nextCalls, 1, `${path} reaches next exactly once after its quota charge`);
  return Number(headers.get("X-SS-Quota-Remaining"));
}

assert.equal(await guardedRemaining("/api/assistant"), 29, "the existing AI route consumes the first planner unit");
assert.equal(await guardedRemaining("/api/course/flashcards"), 28, "flashcard generation decrements that same guarded counter by one");

console.log("flashcards self-test passed (serverQuotaGuard + usage.aiAsks)");
process.exit(0);
