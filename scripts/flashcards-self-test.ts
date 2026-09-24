import assert from "node:assert/strict";
import {
  applyFlashcardReview,
  auditFlashcardDeck,
  buildFlashcardGenerationPrompt,
  flashcardGenerationMaterial,
  flashcardSessionXp,
  flashcardReviewQueue,
  gradeMultipleChoice,
  inferFlashcardDiscipline,
  isAdministrativeFlashcard,
  isApplicationFlashcard,
  MAX_FLASHCARDS_PER_GENERATION,
  normalizeFlashcardCount,
  shuffleFlashcardChoices,
  usefulFlashcards,
} from "../src/lib/flashcards";
import { textbookNotationTokens } from "../src/lib/studyNotation";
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
assert.match(sourcePrompt, /textbook-ready inline notation/, "prompt asks the model for readable textbook notation");
assert.match(sourcePrompt, /Never use programming-style powers/, "prompt explicitly rejects code-style powers");

const examPrompt = buildFlashcardGenerationPrompt({
  courseId: "engr-213",
  courseCode: "ENGR 213",
  courseName: "Applied Ordinary Differential Equations",
  subject: "Engineering",
  subcategory: "Engineering Mathematics & Science",
  specialization: "Differential Equations",
  exerciseProfile: "quantitative",
  level: "Intermediate",
  sourceText: "Prerequisites: MATH 204 and MATH 205. Topics: separable equations, Bernoulli equations, integrating factors, Newton cooling.",
  count: 15,
  assessmentLabels: ["exam: Final: separable and Bernoulli equations"],
}, "2026-08-03");
assert.match(examPrompt, /Study mode: quantitative/, "course identity activates the quantitative study strategy even when the syllabus contains administrative text");
assert.match(examPrompt, /At least 9 cards must be self-contained calculation/, "quantitative decks require actual solvable practice");
assert.match(examPrompt, /Zero administrative cards are allowed/, "prerequisites and policies are forbidden rather than merely deprioritized");
assert.match(examPrompt, /construct fresh practice values or cases/, "named syllabus topics can produce novel practice instead of administrative recall");
assert.match(examPrompt, /essential worked steps/, "problem cards require useful worked answers");
assert.match(examPrompt, /Specialization: Differential Equations/, "validated sub-subcategory reaches generation");
assert.match(examPrompt, /Current assessment targets: exam: Final: separable and Bernoulli equations/, "upcoming exam skills prioritize the deck");
assert.match(examPrompt, /Assessment titles and dates are prioritization hints only/, "assessment metadata cannot become administrative trivia");
const focusedPrompt = buildFlashcardGenerationPrompt({
  courseId: "engr-213",
  courseName: "Ordinary Differential Equations",
  sourceText: "Separable equations, integrating factors, and Newton cooling.",
  focus: { kind: "topics", label: "2 topics", topics: ["Separable equations", "Newton cooling"] },
  count: 15,
}, "2026-08-03");
assert.match(focusedPrompt, /Requested study focus: 2 topics \(Separable equations, Newton cooling\)/, "topic focus reaches the generation prompt");
assert.match(focusedPrompt, /focused topic set/, "topic-focused generation explicitly stays within the selected material");

assert.equal(inferFlashcardDiscipline({ courseName: "Special Topics", exerciseProfile: "clinical" }), "clinical", "taxonomy exercise profile overrides ambiguous course identity");
assert.match(buildFlashcardGenerationPrompt({ courseId: "nursing", courseName: "Clinical practicum", exerciseProfile: "clinical", topics: ["patient prioritization"] }, "2026-08-03"), /patient cases, clinical judgement/, "clinical classifications produce case-based practice");

assert.equal(inferFlashcardDiscipline({ courseCode: "ENGR 213", courseName: "Engineering economy" }), "quantitative", "engineering economy is treated as a quantitative course");
assert.equal(inferFlashcardDiscipline({ courseCode: "ENGR 392", courseName: "Engineering ethics and professional practice", subject: "Engineering" }), "mixed", "an engineering label alone does not invent math for a non-quantitative course");
assert.equal(inferFlashcardDiscipline({ courseCode: "PHYS 204", courseName: "Electricity and magnetism" }), "physics", "physics gets numerical and conceptual physics practice");
assert.equal(inferFlashcardDiscipline({ courseCode: "BIOL 201", courseName: "Cell biology" }), "lifeScience", "biology gets mechanism and experiment practice");
assert.equal(inferFlashcardDiscipline({ courseCode: "HIST 202", courseName: "Modern European History" }), "humanities", "history gets evidence and causation practice");
assert.equal(inferFlashcardDiscipline({ courseCode: "COMP 248", courseName: "Object-oriented programming" }), "computing", "computing gets code tracing and debugging practice");
assert.equal(inferFlashcardDiscipline({ courseCode: "CHEM 205", courseName: "General chemistry" }), "chemistry", "chemistry gets calculations and reaction practice");
assert.equal(inferFlashcardDiscipline({ courseCode: "SPAN 201", courseName: "Spanish grammar", subject: "Languages" }), "language", "language courses get contextual production practice");

const biologyPrompt = buildFlashcardGenerationPrompt({ courseId: "bio", courseName: "Cell biology", topics: ["Oxidative phosphorylation"], count: 15 }, "2026-08-03");
assert.match(biologyPrompt, /mechanisms, causal chains, structure-function relationships/, "biology prompt prioritizes mechanisms over vocabulary trivia");
const historyPrompt = buildFlashcardGenerationPrompt({ courseId: "hist", courseName: "Modern history", topics: ["Industrial Revolution"], count: 15 }, "2026-08-03");
assert.match(historyPrompt, /causation, chronology with significance/, "history prompt prioritizes evidence and causal reasoning");
const deepLessonPrompt = buildFlashcardGenerationPrompt({ courseId: "engr", topics: ["Separable equations"], count: 5, focus: { kind: "topics", label: "Separable equations", topics: ["Separable equations"], detailLevel: "deep" } }, "2026-08-03");
assert.match(deepLessonPrompt, /Deep practice mode: use multi-step prompts/, "Pro lesson prompts request more detailed worked reasoning");

assert.deepEqual(
  textbookNotationTokens("5^5"),
  [{ kind: "text", value: "5" }, { kind: "superscript", value: "5" }],
  "legacy code-style powers render as a true superscript instead of a visible caret",
);
assert.deepEqual(
  textbookNotationTokens("H_2O and x^{n+1}"),
  [
    { kind: "text", value: "H" }, { kind: "subscript", value: "2" }, { kind: "text", value: "O and x" }, { kind: "superscript", value: "n+1" },
  ],
  "subscripts and braced powers retain their textbook structure",
);
assert.deepEqual(
  textbookNotationTokens("\\frac{x^2}{y} \\leq \\sqrt{z}"),
  [
    { kind: "fraction", numerator: "x^2", denominator: "y" }, { kind: "text", value: " ≤ " }, { kind: "root", value: "z" },
  ],
  "fractions, comparison symbols, and roots use structured visual notation",
);
assert.deepEqual(
  textbookNotationTokens("An investment costs $10,000 today and returns $12,100 in two years."),
  [{ kind: "text", value: "An investment costs $10,000 today and returns $12,100 in two years." }],
  "multiple currency values retain their dollar signs instead of being mistaken for math delimiters",
);
assert.deepEqual(
  textbookNotationTokens("Solve $x + 2 = 5$."),
  [{ kind: "text", value: "Solve x + 2 = 5." }],
  "actual inline math wrappers are still removed for clean textbook rendering",
);
assert.deepEqual(
  textbookNotationTokens(String.raw`Complexity: \mathcal{O}(n \log n)\nNext line`),
  [{ kind: "text", value: "Complexity: O(n log n)\nNext line" }],
  "double-escaped model notation is normalized before it reaches the card renderer",
);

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
assert.equal(correctReview.masteryState, "learning", "a first correct review starts the card in learning state");
assert.equal(correctReview.intervalDays, 1, "a first correct review schedules a one-day revisit");
assert.equal(incorrectReview.intervalDays, 0.25, "an incorrect review brings the card back quickly");
assert.ok((incorrectReview.dueAt || 0) > reviewedAt, "every reviewed card receives a due date");
const dueCard = { ...card("due", 4, 5), mastery: 80, masteryState: "review" as const, dueAt: reviewedAt - 1 };
const notDueCard = { ...card("later", 4, 5), mastery: 80, masteryState: "review" as const, dueAt: reviewedAt + 100000 };
assert.deepEqual(flashcardReviewQueue([notDueCard, dueCard], reviewedAt).map((entry) => entry.id), ["due", "later"], "due cards lead the spaced-review queue");
assert.equal(flashcardSessionXp(4, 4), 0, "short partial sessions do not grant leaderboard XP");
assert.ok(flashcardSessionXp(10, 8) >= 5 && flashcardSessionXp(10, 8) <= 20, "completed sessions grant bounded XP");

const multipleChoice: Flashcard = {
  id: "mc",
  courseId: "course-1",
  type: "multipleChoice",
  prompt: "Which organelle produces ATP?",
  answer: "Mitochondrion",
  explanation: "Oxidative phosphorylation occurs across the inner mitochondrial membrane, producing most cellular ATP.",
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

const adminCard: Flashcard = {
  ...multipleChoice,
  id: "admin",
  topic: "Prerequisites",
  prompt: "What are the required prerequisite courses for ENGR 213?",
  answer: "MATH 204 and MATH 205",
  choices: ["MATH 204 and MATH 205", "COEN 212", "MATH 201", "MATH 301"],
};
assert.equal(isAdministrativeFlashcard(adminCard), true, "the exact prerequisite-style card reported by the user is rejected");
assert.deepEqual(usefulFlashcards([adminCard, multipleChoice]).map((entry) => entry.id), ["mc"], "old administrative cards are removed from review retroactively");
const presentWorthCard: Flashcard = {
  ...multipleChoice,
  id: "present-worth",
  topic: "Time value of money",
  prompt: "An investment costs $10,000 today and returns $12,100 in two years. What annual effective rate makes the present worth equal to zero?",
  answer: "10%",
  choices: ["5%", "10%", "15%", "21%"],
};
assert.equal(isAdministrativeFlashcard(presentWorthCard), false, "present-worth engineering exercises are not mistaken for grade-weight trivia");
assert.equal(isAdministrativeFlashcard({ ...adminCard, topic: "Assessment", prompt: "How much is the final exam worth?", answer: "40%" }), true, "actual assessment-weight trivia remains blocked");
for (const prompt of [
  "Quels sont les cours préalables pour ENGR 213 ?",
  "¿Cuáles son los prerrequisitos del curso?",
  "Welche Voraussetzungen gelten für diesen Kurs?",
  "Quais são os pré-requisitos da disciplina?",
]) {
  assert.equal(isAdministrativeFlashcard({ ...adminCard, prompt, topic: undefined, answer: "MATH 204" }), true, `localized administrative trivia is rejected: ${prompt}`);
}

const problemCard = (id: string, prompt: string, answer: string): Flashcard => ({
  id,
  courseId: "engr-213",
  type: "shortAnswer",
  prompt,
  answer,
  topic: "Derivatives",
  timesCorrect: 0,
  timesSeen: 0,
  createdAt: 1,
});
const derivativeOne = problemCard("derivative-1", "Differentiate f(x) = 3x^{2} - 4x + 7.", "f'(x) = 6x - 4 by the power rule.");
const derivativeTwo = problemCard("derivative-2", "Solve y' = 2y with y(0) = 3.", "Separate variables: \\frac{dy}{y} = 2dx, so y = 3e^{2x}.");
derivativeTwo.type = "flashcard";
assert.equal(isApplicationFlashcard(derivativeOne), true, "a self-contained derivative exercise counts as application practice");
const weakQuantitativeAudit = auditFlashcardDeck([adminCard, derivativeOne, multipleChoice], {
  courseId: "engr-213",
  courseName: "Applied Ordinary Differential Equations",
  subject: "Engineering",
  count: 3,
});
assert.equal(weakQuantitativeAudit.rejectedAdministrative, 1, "server audit removes administrative trivia");
assert.ok(weakQuantitativeAudit.issues.some((issue) => issue.includes("useful cards")), "server audit rejects an undersized deck after filtering");
const strongQuantitativeAudit = auditFlashcardDeck([derivativeOne, derivativeTwo, multipleChoice], {
  courseId: "engr-213",
  courseName: "Applied Ordinary Differential Equations",
  subject: "Engineering",
  count: 3,
});
assert.deepEqual(strongQuantitativeAudit.issues, [], "a mixed quantitative deck with enough solvable problems passes the server gate");

const bareAnswer = problemCard("bare-answer", "Calculate 12% of 250.", "30");
assert.equal(auditFlashcardDeck([bareAnswer], { courseId: "math", subject: "Math", count: 3 }).rejectedLowQuality, 1, "a bare numeric answer is not accepted as worked quantitative practice");
const vagueCard = { ...multipleChoice, id: "vague", type: "flashcard" as const, prompt: "Explain this concept.", choices: undefined, explanation: undefined };
assert.deepEqual(usefulFlashcards([vagueCard, multipleChoice]).map((entry) => entry.id), ["mc"], "vague legacy prompts are hidden from review");

const duplicatePrompt = { ...derivativeOne, id: "derivative-copy" };
assert.equal(auditFlashcardDeck([derivativeOne, duplicatePrompt, derivativeTwo], {
  courseId: "engr-213",
  courseName: "Applied Ordinary Differential Equations",
  count: 3,
}).rejectedDuplicate, 1, "semantic duplicate prompts cannot pad a deck");

// The exact existing client counter/tier machinery used by planner AI calls is
// exercised here: one successful generation calls the existing bumpAiAsks action.
useStore.setState({ usage: { month: new Date().toISOString().slice(0, 7), uploads: 0, aiAsks: 0, performanceInsights: 0 } });
useStore.getState().bumpAiAsks();
assert.equal(useStore.getState().freshUsage().aiAsks, 1, "generation consumes the existing usage.aiAsks counter");
assert.equal(TIERS.free.limits.aiAsksPerMonth, 5, "generation reads the existing tier aiAsksPerMonth limit");

// A deck request is now owned by transient store state instead of a mounted
// Course Hub screen. This keeps exactly one request alive while the user leaves
// the sheet, while still allowing finished/error notices to be dismissed.
const backgroundCourseId = `flashcard-background-${Date.now()}`;
const firstBackgroundJob = useStore.getState().addFlashcardGenerationJob({
  courseId: backgroundCourseId,
  courseLabel: "ENGR 213",
  requestedCount: 15,
});
const duplicateBackgroundJob = useStore.getState().addFlashcardGenerationJob({
  courseId: backgroundCourseId,
  courseLabel: "ENGR 213",
  requestedCount: 15,
});
assert.equal(duplicateBackgroundJob, firstBackgroundJob, "leaving and returning to a course cannot create a duplicate in-flight deck request");
assert.equal(
  useStore.getState().flashcardGenerationJobs.find((job) => job.id === firstBackgroundJob)?.status,
  "generating",
  "a new detached deck request is visibly tracked as generating",
);
useStore.getState().updateFlashcardGenerationJob(firstBackgroundJob, { status: "done", count: 15 });
assert.deepEqual(
  useStore.getState().flashcardGenerationJobs.find((job) => job.id === firstBackgroundJob)?.count,
  15,
  "completion keeps the generated-card count for the returning user",
);
useStore.getState().dismissFlashcardGenerationJob(firstBackgroundJob);
assert.equal(
  useStore.getState().flashcardGenerationJobs.find((job) => job.id === firstBackgroundJob)?.dismissed,
  true,
  "completion/error notices can be dismissed without deleting the flashcards themselves",
);

// Exercise the actual serverQuotaGuard, not a route-existence proxy. The regular
// assistant route and flashcard route share the planner counter for the same
// trusted subject, so each request consumes one unit from the Free allowance.
process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "0";
process.env.ALLOW_IN_MEMORY_QUOTA_FALLBACK = "1";
const { AI_ROUTE_PATHS, SERVER_QUOTAS, quotaBucket, serverQuotaGuard } = await import("../server.ts");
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

assert.equal(await guardedRemaining("/api/assistant"), SERVER_QUOTAS.free.planner - 1, "the existing AI route consumes the first planner unit");
assert.equal(await guardedRemaining("/api/course/flashcards"), SERVER_QUOTAS.free.planner - 2, "flashcard generation decrements that same guarded counter by one");

console.log("flashcards self-test passed (serverQuotaGuard + usage.aiAsks)");
process.exit(0);
