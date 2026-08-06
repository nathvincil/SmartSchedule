import type { Flashcard, FlashcardType } from "./types";

export const DEFAULT_FLASHCARD_COUNT = 15;
export const MAX_FLASHCARDS_PER_GENERATION = 20;
export const MAX_FLASHCARD_SOURCE_CHARS = 60_000;

const FLASHCARD_TYPES = new Set<FlashcardType>(["flashcard", "multipleChoice", "shortAnswer"]);

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

function cleanNonNegativeInteger(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
}

export function normalizeFlashcardCount(value: unknown): number {
  const requested = Number(value);
  if (!Number.isFinite(requested)) return DEFAULT_FLASHCARD_COUNT;
  return Math.max(3, Math.min(MAX_FLASHCARDS_PER_GENERATION, Math.floor(requested)));
}

export function normalizeFlashcard(
  value: unknown,
  fallback?: { courseId?: string; id?: string; createdAt?: number },
): Flashcard | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const id = cleanText(raw.id, 120) || cleanText(fallback?.id, 120);
  const courseId = cleanText(raw.courseId, 120) || cleanText(fallback?.courseId, 120);
  const prompt = cleanText(raw.prompt, 600);
  const answer = cleanText(raw.answer, 1200);
  const type = cleanText(raw.type, 32) as FlashcardType;
  if (!id || !courseId || !prompt || !answer || !FLASHCARD_TYPES.has(type)) return null;

  const choices = Array.isArray(raw.choices)
    ? [...new Set(raw.choices.map((choice) => cleanText(choice, 300)).filter(Boolean))].slice(0, 6)
    : [];
  if (type === "multipleChoice") {
    if (!choices.some((choice) => choice === answer)) choices.unshift(answer);
    if (choices.length < 2) return null;
  }

  const timesSeen = cleanNonNegativeInteger(raw.timesSeen);
  const timesCorrect = Math.min(timesSeen, cleanNonNegativeInteger(raw.timesCorrect));
  const createdAtValue = Number(raw.createdAt ?? fallback?.createdAt);
  const lastReviewedAtValue = Number(raw.lastReviewedAt);
  const sourceId = cleanText(raw.sourceId, 120);
  const topic = cleanText(raw.topic, 160);

  return {
    id,
    courseId,
    ...(sourceId ? { sourceId } : {}),
    type,
    prompt,
    answer,
    ...(type === "multipleChoice" ? { choices } : {}),
    ...(topic ? { topic } : {}),
    ...(Number.isFinite(lastReviewedAtValue) && lastReviewedAtValue >= 0 ? { lastReviewedAt: Math.floor(lastReviewedAtValue) } : {}),
    timesCorrect,
    timesSeen,
    createdAt: Number.isFinite(createdAtValue) && createdAtValue >= 0 ? Math.floor(createdAtValue) : Date.now(),
  };
}

export function normalizeFlashcards(value: unknown): Flashcard[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const cards: Flashcard[] = [];
  for (const raw of value) {
    const card = normalizeFlashcard(raw);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id);
    cards.push(card);
  }
  return cards;
}

export interface FlashcardGenerationInput {
  courseId: string;
  sourceText?: string;
  topics?: string[];
  count?: number;
}

export interface FlashcardGenerationMaterial {
  kind: "sourceText" | "topics";
  sourceText?: string;
  topics: string[];
  count: number;
}

export function flashcardGenerationMaterial(input: FlashcardGenerationInput): FlashcardGenerationMaterial {
  const sourceText = typeof input.sourceText === "string"
    ? input.sourceText.trim().slice(0, MAX_FLASHCARD_SOURCE_CHARS)
    : "";
  const topics = Array.isArray(input.topics)
    ? [...new Set(input.topics.map((topic) => cleanText(topic, 160)).filter(Boolean))].slice(0, 50)
    : [];
  if (!sourceText && !topics.length) {
    throw new Error("Add a syllabus, reading, or source with topics before generating flashcards.");
  }
  return {
    kind: sourceText ? "sourceText" : "topics",
    ...(sourceText ? { sourceText } : {}),
    topics,
    count: normalizeFlashcardCount(input.count),
  };
}

export function buildFlashcardGenerationPrompt(input: FlashcardGenerationInput, today: string): string {
  const material = flashcardGenerationMaterial(input);
  const grounding = material.kind === "sourceText"
    ? `AUTHORITATIVE COURSE SOURCE:\n${material.sourceText}${material.topics.length ? `\n\nSOURCE-BACKED TOPIC HINTS:\n- ${material.topics.join("\n- ")}` : ""}`
    : `SOURCE-BACKED COURSE TOPICS:\n- ${material.topics.join("\n- ")}`;
  return `You create accurate study questions from material a student already supplied. Today is ${today}.
Generate exactly ${material.count} concise study cards grounded ONLY in the source material below.
- Return a mixed set containing all three types: flashcard, multipleChoice, and shortAnswer.
- Cover distinct useful concepts and prioritize named topics, definitions, relationships, procedures, and likely assessment knowledge.
- Never invent facts, course policies, dates, terminology, or context absent from the supplied material.
- For multipleChoice, provide 4 distinct choices when the source supports them. The answer must exactly match one choice. Do not always place it in the same position; the client will shuffle again.
- For flashcard and shortAnswer, omit choices. Keep prompts unambiguous and answers brief but sufficient.
- topic may be a concise source-backed label; omit it rather than guessing.
Return ONLY JSON matching the response schema.

${grounding}`;
}

export function flashcardReviewQueue(cards: Flashcard[]): Flashcard[] {
  return cards.slice().sort((left, right) => {
    const leftUnseen = left.timesSeen === 0;
    const rightUnseen = right.timesSeen === 0;
    if (leftUnseen !== rightUnseen) return leftUnseen ? -1 : 1;
    const leftRatio = leftUnseen ? 0 : left.timesCorrect / left.timesSeen;
    const rightRatio = rightUnseen ? 0 : right.timesCorrect / right.timesSeen;
    if (leftRatio !== rightRatio) return leftRatio - rightRatio;
    if (left.timesSeen !== right.timesSeen) return left.timesSeen - right.timesSeen;
    const leftReviewed = left.lastReviewedAt ?? 0;
    const rightReviewed = right.lastReviewedAt ?? 0;
    if (leftReviewed !== rightReviewed) return leftReviewed - rightReviewed;
    return left.createdAt - right.createdAt || left.id.localeCompare(right.id);
  });
}

export function applyFlashcardReview(card: Flashcard, correct: boolean, reviewedAt = Date.now()): Flashcard {
  return {
    ...card,
    timesSeen: card.timesSeen + 1,
    timesCorrect: card.timesCorrect + (correct ? 1 : 0),
    lastReviewedAt: Math.max(0, Math.floor(reviewedAt)),
  };
}

export function gradeMultipleChoice(card: Flashcard, choice: string): boolean {
  return card.type === "multipleChoice"
    && !!card.choices?.includes(choice)
    && choice === card.answer;
}

export function shuffleFlashcardChoices(card: Flashcard, random: () => number = Math.random): string[] {
  const choices = card.type === "multipleChoice" ? [...(card.choices || [])] : [];
  for (let index = choices.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [choices[index], choices[swap]] = [choices[swap], choices[index]];
  }
  return choices;
}
