import type { CourseExerciseProfile, CourseSourceType, Flashcard, FlashcardMasteryState, FlashcardType } from "./types";
import { validateCourseCategoryResponse } from "./courseCategory";

export const DEFAULT_FLASHCARD_COUNT = 15;
export const MAX_FLASHCARDS_PER_GENERATION = 20;
export const MAX_FLASHCARD_SOURCE_CHARS = 60_000;
export const FLASHCARD_MIN_SESSION_SIZE = 5;
export const FLASHCARD_MAX_REVIEW_INTERVAL_DAYS = 60;

export type FlashcardFocusKind = "all" | "topics" | "assessment";

export interface FlashcardFocus {
  kind: FlashcardFocusKind;
  label: string;
  topics?: string[];
  assessment?: "midterm" | "final";
  /** Stable key for a single class meeting; used to avoid charging twice for its set. */
  lessonKey?: string;
  lessonDate?: string;
  preview?: boolean;
  detailLevel?: "standard" | "deep";
}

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
  const updatedAtValue = Number(raw.updatedAt);
  const dueAtValue = Number(raw.dueAt);
  const intervalDaysValue = Number(raw.intervalDays);
  const masteryValue = Number(raw.mastery);
  const correctStreakValue = Number(raw.correctStreak);
  const masteryState = new Set<FlashcardMasteryState>(["new", "learning", "review", "mastered"]).has(raw.masteryState as FlashcardMasteryState)
    ? raw.masteryState as FlashcardMasteryState
    : undefined;
  const sourceId = cleanText(raw.sourceId, 120);
  const topic = cleanText(raw.topic, 160);
  const explanation = cleanText(raw.explanation, 1200);
  const rawContext = raw.generationContext && typeof raw.generationContext === "object" && !Array.isArray(raw.generationContext)
    ? raw.generationContext as Record<string, unknown>
    : null;
  const contextTimestamp = Number(rawContext?.generatedAt);
  const taxonomy = validateCourseCategoryResponse(rawContext?.taxonomy);
  const cleanList = (value: unknown, maxItems: number, maxLength: number) => Array.isArray(value)
    ? [...new Set(value.map((item) => cleanText(item, maxLength)).filter(Boolean))].slice(0, maxItems)
    : [];
  const sourceIds = cleanList(rawContext?.sourceIds, 20, 120);
  const sourceTypes = cleanList(rawContext?.sourceTypes, 10, 40)
    .filter((type): type is CourseSourceType => ["syllabus", "rubric", "schedule", "readingList", "manual"].includes(type));
  const materialLabels = cleanList(rawContext?.materialLabels, 20, 180);
  const assessedSkills = cleanList(rawContext?.assessedSkills, 40, 180);
  const assessmentLabels = cleanList(rawContext?.assessmentLabels, 20, 180);
  const lessonKey = cleanText(rawContext?.lessonKey, 180);
  const lessonDate = cleanText(rawContext?.lessonDate, 10);
  const studyTopics = cleanList(rawContext?.studyTopics, 10, 120);
  const generationContext = Number.isFinite(contextTimestamp) && contextTimestamp >= 0 ? {
    ...(taxonomy ? { taxonomy } : {}),
    ...(sourceIds.length ? { sourceIds } : {}),
    ...(sourceTypes.length ? { sourceTypes } : {}),
    ...(materialLabels.length ? { materialLabels } : {}),
    ...(assessedSkills.length ? { assessedSkills } : {}),
    ...(assessmentLabels.length ? { assessmentLabels } : {}),
    ...(lessonKey ? { lessonKey } : {}),
    ...(lessonDate ? { lessonDate } : {}),
    ...(studyTopics.length ? { studyTopics } : {}),
    generatedAt: Math.floor(contextTimestamp),
  } : undefined;

  return {
    id,
    courseId,
    ...(sourceId ? { sourceId } : {}),
    type,
    prompt,
    answer,
    ...(explanation ? { explanation } : {}),
    ...(type === "multipleChoice" ? { choices } : {}),
    ...(topic ? { topic } : {}),
    ...(generationContext ? { generationContext } : {}),
    ...(masteryState ? { masteryState } : {}),
    ...(Number.isFinite(masteryValue) && masteryValue >= 0 ? { mastery: Math.min(100, Math.floor(masteryValue)) } : {}),
    ...(Number.isFinite(intervalDaysValue) && intervalDaysValue >= 0 ? { intervalDays: Math.min(FLASHCARD_MAX_REVIEW_INTERVAL_DAYS, intervalDaysValue) } : {}),
    ...(Number.isFinite(dueAtValue) && dueAtValue >= 0 ? { dueAt: Math.floor(dueAtValue) } : {}),
    ...(Number.isFinite(correctStreakValue) && correctStreakValue >= 0 ? { correctStreak: Math.floor(correctStreakValue) } : {}),
    ...(typeof raw.lastAnswerCorrect === "boolean" ? { lastAnswerCorrect: raw.lastAnswerCorrect } : {}),
    ...(Number.isFinite(lastReviewedAtValue) && lastReviewedAtValue >= 0 ? { lastReviewedAt: Math.floor(lastReviewedAtValue) } : {}),
    timesCorrect,
    timesSeen,
    createdAt: Number.isFinite(createdAtValue) && createdAtValue >= 0 ? Math.floor(createdAtValue) : Date.now(),
    ...(Number.isFinite(updatedAtValue) && updatedAtValue >= 0 ? { updatedAt: Math.floor(updatedAtValue) } : {}),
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
  courseCode?: string;
  courseName?: string;
  subject?: string;
  subcategory?: string;
  specialization?: string;
  exerciseProfile?: CourseExerciseProfile;
  level?: string;
  sourceText?: string;
  topics?: string[];
  assessmentLabels?: string[];
  focus?: FlashcardFocus;
  count?: number;
}

export type FlashcardDiscipline = CourseExerciseProfile;

export interface FlashcardDeckAudit {
  cards: Flashcard[];
  discipline: FlashcardDiscipline;
  applicationCount: number;
  requiredApplicationCount: number;
  rejectedAdministrative: number;
  rejectedDuplicate: number;
  rejectedLowQuality: number;
  issues: string[];
}

const ADMINISTRATIVE_CARD_PATTERNS = [
  /\b(?:required|recommended)?\s*prerequisite\s+(?:course|class|module)s?\b/i,
  /\bwhat (?:are|is) (?:the )?prerequisites? (?:for|to)\b/i,
  /\b(?:register|registration|enrol(?:lment)?|drop date|withdrawal|course credits?)\b/i,
  /\b(?:instructor|professor|lecturer)(?:'s)?\s+(?:name|email|office|contact|phone)\b/i,
  /\b(?:office hours?|classroom|lecture room|room number|course website)\b/i,
  /\b(?:attendance|late work|academic integrity|plagiarism|accommodation)\s+(?:rule|policy|requirement)s?\b/i,
  /\b(?:grading|grade)\s+(?:weight|breakdown|scheme|policy|distribution)s?\b/i,
  /\b(?:(?:what percentage|how much).{0,35}\b(?:exam|midterm|quiz|assignment|project|paper|component)\b.{0,25}\b(?:worth|count)|(?:exam|midterm|quiz|assignment|project|paper|component)\b.{0,35}\b(?:worth|percent(?:age)? of (?:the )?(?:final )?grade))\b/i,
  /\b(?:when|what date).{0,60}\b(?:exam|midterm|quiz|assignment|project|paper)\b/i,
  /\b(?:required|recommended)\s+(?:textbook|calculator|software|platform)\b/i,
  /\bwhat (?:is|are) (?:the )?(?:course code|course title|course name)\b/i,
  /\baccording to (?:the )?(?:syllabus|course outline)\b/i,
  /\b(?:cours préalable|préalables?|heures? de bureau|pondération|politique de présence|manuel requis|selon le plan de cours)\b/i,
  /\b(?:prerrequisitos?|horas? de oficina|ponderación de (?:la )?nota|política de asistencia|libro requerido|según el programa)\b/i,
  /\b(?:voraussetzungen?|sprechstunde|notenverteilung|anwesenheitspflicht|pflichtlektüre|laut lehrplan)\b/i,
  /\b(?:pré-requisitos?|horário de atendimento|peso da nota|política de presença|livro obrigatório|de acordo com a ementa)\b/i,
];

const LOW_VALUE_PROMPT_PATTERNS = [
  /\bwhat (?:topics?|material|content) (?:is|are|will be) (?:covered|included)\b/i,
  /\bwhat (?:are|is) (?:the )?(?:course|class) learning objectives?\b/i,
  /\b(?:explain|describe) (?:this|the) (?:concept|topic|material)\b/i,
  /\bwhat is important (?:about|in) (?:this|the) (?:topic|chapter|course)\b/i,
];

const APPLICATION_VERBS = /\b(?:calculate|compute|solve|evaluate|derive|differentiate|integrate|determine|find|estimate|convert|predict|model|set up|simplify|balance|trace|debug|prove|show that)\b/i;
const PROBLEM_DATA = /(?:\d|=|\b(?:given|initial|rate|mass|force|velocity|acceleration|voltage|current|probability|principal|interest|years?|months?|meters?|seconds?|moles?|kelvin|celsius)\b|\\frac|\\sqrt|\b[a-z]\([a-z]\))/i;

function normalizedCardFingerprint(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\b(?:what|which|how|why|when|where|is|are|the|a|an)\b/g, "")
    .replace(/\s+/g, " ");
}

export function isAdministrativeFlashcard(card: Pick<Flashcard, "prompt" | "answer" | "topic" | "explanation">): boolean {
  const text = `${card.topic || ""}\n${card.prompt}\n${card.answer}\n${card.explanation || ""}`;
  return ADMINISTRATIVE_CARD_PATTERNS.some((pattern) => pattern.test(text));
}

export function isLowQualityFlashcard(card: Pick<Flashcard, "type" | "prompt" | "answer" | "choices" | "explanation">): boolean {
  if (LOW_VALUE_PROMPT_PATTERNS.some((pattern) => pattern.test(card.prompt))) return true;
  if (card.type === "multipleChoice" && (card.choices?.length !== 4 || !card.explanation?.trim())) return true;
  if (isApplicationFlashcard(card)) {
    const worked = card.answer.trim();
    if (worked.length < 24 || !/(?:=|→|because|therefore|using|substitut|so\b|thus\b)/i.test(worked)) return true;
  }
  return false;
}

export function isApplicationFlashcard(card: Pick<Flashcard, "prompt" | "answer">): boolean {
  const text = `${card.prompt}\n${card.answer}`;
  return APPLICATION_VERBS.test(card.prompt) && PROBLEM_DATA.test(text);
}

const FLASHCARD_DISCIPLINES = new Set<FlashcardDiscipline>(["quantitative", "physics", "chemistry", "computing", "lifeScience", "clinical", "businessCase", "socialScience", "humanities", "language", "creative", "music", "mixed"]);

export function inferFlashcardDiscipline(input: Pick<FlashcardGenerationInput, "courseCode" | "courseName" | "subject" | "subcategory" | "specialization" | "exerciseProfile" | "topics" | "sourceText">): FlashcardDiscipline {
  if (input.exerciseProfile && FLASHCARD_DISCIPLINES.has(input.exerciseProfile)) return input.exerciseProfile;
  const explicit = String(input.subject || "").toLowerCase();
  const code = String(input.courseCode || "").trim().toLowerCase();
  const identity = [input.courseCode, input.courseName, ...(input.topics || []), input.sourceText?.slice(0, 12_000)]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();

  if (explicit === "physics" || /^(?:phys|phy)\b/.test(code) || /\b(?:physics|classical mechanics|fluid mechanics|electromagnet|thermodynamics|kinematics|rigid(?:-| )body dynamics)\b/.test(identity)) return "physics";
  if (explicit === "chemistry" || /^chem\b/.test(code) || /\b(?:chemistry|stoichiometry|organic chemistry|chemical reaction|molarity)\b/.test(identity)) return "chemistry";
  if (explicit === "computer science" || /^(?:comp|coen|soen|cs|cse)\b/.test(code) || /\b(?:computer science|programming|algorithm|data structure|software|database|operating system)\b/.test(identity)) return "computing";
  const quantitativeEvidence = /\b(?:calculus|mathematics|differential equations?|derivatives?|integrals?|linear algebra|statistics|engineering economy|time value of money|cash flow analysis|interest factor|econometrics|numerical methods?|optimization)\b/.test(identity);
  if (["math", "economics"].includes(explicit)
    || /^(?:math|econ|fin|stat)\b/.test(code)
    || quantitativeEvidence) return "quantitative";
  if (["biology", "nursing & health sciences", "psychology"].includes(explicit)
    || /^(?:biol|bio|anat|physiol|nurs|psyc)\b/.test(code)
    || /\b(?:biology|anatomy|physiology|genetics|cellular|ecology|neuroscience|pathophysiology)\b/.test(identity)) return "lifeScience";
  if (["history", "political science", "english & literature", "philosophy", "art & design", "music"].includes(explicit)
    || /^(?:hist|poli|phil|engl|lit|arth|musi)\b/.test(code)
    || /\b(?:history|historical|literature|philosophy|political science|art history)\b/.test(identity)) return "humanities";
  if (explicit === "languages" || /^(?:span|fren|fran|germ|ital|chin|japn|arab|ling)\b/.test(code) || /\b(?:language|grammar|vocabulary|conjugation|linguistics|translation)\b/.test(identity)) return "language";
  if (explicit === "engineering" || explicit === "business" || /^engr\b/.test(code)) return "mixed";
  return "mixed";
}

function disciplinePolicy(discipline: FlashcardDiscipline, count: number): string {
  const quantitativeMinimum = Math.max(1, Math.ceil(count * 0.6));
  if (discipline === "quantitative") return `QUANTITATIVE / ENGINEERING / ECONOMICS DECK:
- At least ${quantitativeMinimum} cards must be self-contained calculation, derivation, equation-setup, or situation problems using source-backed methods.
- Construct fresh, realistic values for practice when needed. State every value, unit, assumption, and requested quantity in the prompt. New numbers are allowed; new concepts are not.
- Answers must show the essential setup and intermediate reasoning, then the final result with units. A bare number or formula name is not sufficient.
- Use the actual named skills in the source. If it names derivatives, ask students to differentiate; if it names cash-flow analysis, ask them to calculate or compare cash flows. Do not substitute unrelated generic arithmetic.`;
  if (discipline === "physics") return `PHYSICS DECK:
- At least ${quantitativeMinimum} cards must be solvable numerical or symbolic problems grounded in the listed laws and topics.
- State givens, units, direction/sign convention, and what must be found. Answers must show the governing relation, substitution, and unit-checked result.
- Include conceptual prediction and limiting-case reasoning alongside calculations; do not reduce the deck to vocabulary.`;
  if (discipline === "chemistry") return `CHEMISTRY DECK:
- At least ${Math.max(1, Math.ceil(count * 0.5))} cards must require a calculation, reaction/process prediction, structure interpretation, or experimental decision.
- For calculations, include all quantities and units and show the setup. For reactions or mechanisms, make the species and conditions explicit.
- Use definitions only when they unlock later reasoning; do not make a vocabulary-only deck.`;
  if (discipline === "computing") return `COMPUTING DECK:
- At least ${Math.max(1, Math.ceil(count * 0.55))} cards must require tracing code or pseudocode, predicting output/state, finding a bug, choosing a data structure/algorithm, or analyzing complexity.
- Include every snippet and assumption needed in the prompt. Answers must explain the decisive steps, not only name an algorithm.
- Do not ask about software-installation or course-platform logistics.`;
  if (discipline === "lifeScience") return `BIOLOGY / HEALTH SCIENCE DECK:
- Prioritize mechanisms, causal chains, structure-function relationships, experimental scenarios, data interpretation, and comparisons.
- At least half the deck must ask the learner to apply a concept to a described case, predict an outcome, order a process, or interpret evidence.
- Keep pure definition recall to a minority and connect terminology to function or consequence.`;
  if (discipline === "humanities") return `HUMANITIES / HISTORY DECK:
- Prioritize causation, chronology with significance, comparison, evidence/source interpretation, competing perspectives, and thesis-building.
- At least half the deck must ask the learner to explain why, compare evidence, connect cause and consequence, or evaluate a claim.
- Dates and names may support reasoning but must not dominate as isolated trivia.`;
  if (discipline === "language") return `LANGUAGE DECK:
- Prioritize production and comprehension in context: translation, conjugation, sentence completion, error correction, register, and short reading interpretation.
- Give enough context for one defensible answer. Keep isolated vocabulary recall to a minority.`;
  if (discipline === "clinical") return `CLINICAL / HEALTH PRACTICE DECK:
- Prioritize patient cases, clinical judgement, safety checks, contraindications, prioritization, and evidence interpretation.
- At least half the deck must present enough patient or procedural context to choose and justify an action. Never invent a diagnosis from missing data.
- Include foundational recall only when it directly supports a clinical decision.`;
  if (discipline === "businessCase") return `BUSINESS / PROFESSIONAL CASE DECK:
- Prioritize short cases, trade-off analysis, decisions, application of frameworks, and interpretation of realistic business evidence.
- At least half the deck must ask the learner to recommend or evaluate an action and justify it from the supplied concepts.
- Do not reduce frameworks to acronym trivia.`;
  if (discipline === "socialScience") return `SOCIAL SCIENCE DECK:
- Prioritize applying theories to cases, comparing explanations, interpreting evidence, research design, causation versus correlation, and evaluating claims.
- At least half the deck must require reasoning with a scenario, source, study, or competing interpretation.
- Keep isolated researcher names and dates to a minority.`;
  if (discipline === "creative") return `ART / DESIGN PRACTICE DECK:
- Prioritize visual decisions, critique, technique selection, composition, process, constraints, and comparisons between approaches.
- Use short design briefs or described works so the learner must make and justify a choice. Avoid trivia about software menus.`;
  if (discipline === "music") return `MUSIC PRACTICE DECK:
- Prioritize notation reading, harmony, ear-training reasoning, form, performance decisions, and short analysis or composition tasks.
- Include all notes, key, meter, chord symbols, or musical context needed to answer. Keep biography trivia to a minority.`;
  return `MIXED / CONCEPTUAL DECK:
- At least half the deck must test application, comparison, causal reasoning, interpretation, or a procedure rather than isolated recall.
- Match the question style to the named subject matter instead of forcing generic definition cards.`;
}

export function auditFlashcardDeck(cards: readonly Flashcard[], input: FlashcardGenerationInput): FlashcardDeckAudit {
  const discipline = inferFlashcardDiscipline(input);
  const seen = new Set<string>();
  const accepted: Flashcard[] = [];
  let rejectedAdministrative = 0;
  let rejectedDuplicate = 0;
  let rejectedLowQuality = 0;

  for (const card of cards) {
    if (isAdministrativeFlashcard(card)) {
      rejectedAdministrative += 1;
      continue;
    }
    if (isLowQualityFlashcard(card)) {
      rejectedLowQuality += 1;
      continue;
    }
    const fingerprint = normalizedCardFingerprint(card.prompt);
    if (!fingerprint || seen.has(fingerprint)) {
      rejectedDuplicate += 1;
      continue;
    }
    seen.add(fingerprint);
    accepted.push(card);
  }

  const applicationCount = accepted.filter(isApplicationFlashcard).length;
  const requestedCount = normalizeFlashcardCount(input.count);
  // Quantitative courses should include worked practice, but many legitimate
  // lecture-heavy sources contain only a few complete problems. Requiring half
  // of every deck made otherwise useful physics/math decks fail after parsing.
  // Keep a meaningful floor while allowing the source mix to determine the
  // remaining balance.
  const requiredApplicationCount = discipline === "quantitative" || discipline === "physics"
    ? 1
    : 0;
  const minimumUsefulCards = Math.max(3, Math.ceil(requestedCount * 0.8));
  const issues: string[] = [];
  if (rejectedAdministrative) issues.push(`${rejectedAdministrative} administrative-trivia card(s)`);
  if (rejectedDuplicate) issues.push(`${rejectedDuplicate} duplicate card(s)`);
  if (rejectedLowQuality) issues.push(`${rejectedLowQuality} vague, malformed, or unsupported-answer card(s)`);
  if (accepted.length < minimumUsefulCards) issues.push(`only ${accepted.length} useful cards; need at least ${minimumUsefulCards}`);
  if (requiredApplicationCount && applicationCount < requiredApplicationCount) {
    issues.push(`only ${applicationCount} solvable application problems; need at least ${requiredApplicationCount}`);
  }
  if (accepted.length >= 3 && new Set(accepted.map((card) => card.type)).size < 3) {
    issues.push("deck must include flashcard, multipleChoice, and shortAnswer formats");
  }
  return { cards: accepted, discipline, applicationCount, requiredApplicationCount, rejectedAdministrative, rejectedDuplicate, rejectedLowQuality, issues };
}

/** Used by the client review surface as a retroactive safety net for old decks. */
export function usefulFlashcards(cards: readonly Flashcard[]): Flashcard[] {
  const seen = new Set<string>();
  return cards.filter((card) => {
    if (isAdministrativeFlashcard(card)) return false;
    if (LOW_VALUE_PROMPT_PATTERNS.some((pattern) => pattern.test(card.prompt))) return false;
    const fingerprint = normalizedCardFingerprint(card.prompt);
    if (!fingerprint || seen.has(fingerprint)) return false;
    seen.add(fingerprint);
    return true;
  });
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
  const discipline = inferFlashcardDiscipline(input);
  const grounding = material.kind === "sourceText"
    ? `AUTHORITATIVE COURSE SOURCE:\n${material.sourceText}${material.topics.length ? `\n\nSOURCE-BACKED TOPIC HINTS:\n- ${material.topics.join("\n- ")}` : ""}`
    : `SOURCE-BACKED COURSE TOPICS:\n- ${material.topics.join("\n- ")}`;
  return `You create accurate, exam-useful practice for one real course. Today is ${today}.
COURSE IDENTITY:
- Code: ${cleanText(input.courseCode, 80) || "not provided"}
- Name: ${cleanText(input.courseName, 160) || "not provided"}
- Subject: ${cleanText(input.subject, 80) || "infer from the course identity and instructional topics"}
- Subcategory: ${cleanText(input.subcategory, 120) || "not provided"}
- Specialization: ${cleanText(input.specialization, 120) || "not provided"}
- Level: ${cleanText(input.level, 80) || "not provided"}
- Study mode: ${discipline}
${input.focus?.kind && input.focus.kind !== "all" ? `- Requested study focus: ${cleanText(input.focus.label, 120)}${input.focus.topics?.length ? ` (${input.focus.topics.map((topic) => cleanText(topic, 120)).filter(Boolean).join(", ")})` : ""}` : "- Requested study focus: all saved course material"}
${input.assessmentLabels?.length ? `- Current assessment targets: ${input.assessmentLabels.map((label) => cleanText(label, 180)).filter(Boolean).slice(0, 12).join("; ")}` : "- Current assessment targets: not provided"}

Generate exactly ${material.count} concise study cards grounded ONLY in the source material below.
- Return a mixed set containing all three types: flashcard, multipleChoice, and shortAnswer.
- Treat a syllabus as a MAP of what the student must learn, not as content to memorize. Build questions from instructional topics, learning outcomes, equations, methods, readings, and assessed skills.
- NEVER ask about prerequisites, registration, the course code/title, instructor/contact details, office hours, rooms, dates, deadlines, grading weights/policies, attendance, accommodations, required materials, or other course logistics. Zero administrative cards are allowed.
- Never ask "According to the syllabus..." A useful card must practice knowledge that transfers to an exam, assignment, lab, or real application.
- Assessment titles and dates are prioritization hints only. Practice the skills likely assessed; never ask the learner to recall an exam name, date, weight, or deadline.
${input.focus?.kind === "assessment" ? `- This deck is for ${cleanText(input.focus.label, 120)}. Prioritize source-backed skills, examples, and methods associated with that assessment, while excluding unrelated course units.` : input.focus?.kind === "topics" ? "- This deck is a focused topic set. Stay inside the requested topics and the source-backed methods needed to practice them." : ""}
- When only a topic or learning outcome is supplied, you may use established knowledge intrinsic to that named topic and construct fresh practice values or cases. Do not introduce a different topic, law, method, historical claim, or biological mechanism.
- Make every prompt self-contained and answerable without seeing the source. Avoid vague prompts such as "Explain this concept" or "What is important about this topic?"
- Cover distinct useful concepts. Prefer retrieval plus application: solve, set up, predict, compare, interpret, debug, justify, or connect cause and effect.
- For multipleChoice, provide exactly 4 distinct plausible choices. The answer must exactly match one choice. Also provide a concise explanation of why that answer is correct and address the most likely misconception. Distractors must represent realistic mistakes, not jokes or obviously unrelated text. Do not always place the answer in the same position; the client will shuffle again.
- For flashcard and shortAnswer, omit choices. Keep prompts unambiguous and answers concise but sufficient. For a problem, include the essential worked steps in the answer.
- Teach like a strong textbook: use complete questions, preserve units, define notation before relying on it, and state mathematical answers clearly.
- For math or science notation, use textbook-ready inline notation: \`5^{5}\`, \`x_{n}\`, \`\\frac{a}{b}\`, \`\\sqrt{x}\`, and \`\\leq\`. Never use programming-style powers such as \`5^5\`, \`sqrt(x)\`, \`*\` for multiplication, or slash fractions when the textbook notation is clearer.
${disciplinePolicy(discipline, material.count)}
${input.focus?.detailLevel === "deep" ? "- Deep practice mode: use multi-step prompts where the source supports them. Answers should show the reasoning path, assumptions, and one useful implication or common mistake; retain enough explanation for a student to learn from a missed answer." : ""}
- topic may be a concise source-backed label; omit it rather than guessing.
Return ONLY JSON matching the response schema.

${grounding}`;
}

function reviewStateFor(card: Flashcard): FlashcardMasteryState {
  if (card.masteryState) return card.masteryState;
  if (!card.timesSeen) return "new";
  return card.timesCorrect / Math.max(1, card.timesSeen) >= 0.85 ? "review" : "learning";
}

export function flashcardMasteryLabel(card: Flashcard): FlashcardMasteryState {
  return reviewStateFor(card);
}

export function flashcardReviewQueue(cards: Flashcard[], now = Date.now()): Flashcard[] {
  return usefulFlashcards(cards).sort((left, right) => {
    const leftDue = !left.dueAt || left.dueAt <= now;
    const rightDue = !right.dueAt || right.dueAt <= now;
    if (leftDue !== rightDue) return leftDue ? -1 : 1;
    const leftUnseen = left.timesSeen === 0;
    const rightUnseen = right.timesSeen === 0;
    if (leftUnseen !== rightUnseen) return leftUnseen ? -1 : 1;
    const leftMastery = left.mastery ?? (leftUnseen ? 0 : Math.round((left.timesCorrect / Math.max(1, left.timesSeen)) * 100));
    const rightMastery = right.mastery ?? (rightUnseen ? 0 : Math.round((right.timesCorrect / Math.max(1, right.timesSeen)) * 100));
    if (leftMastery !== rightMastery) return leftMastery - rightMastery;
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
  const previousMastery = card.mastery ?? (card.timesSeen ? Math.round((card.timesCorrect / card.timesSeen) * 100) : 0);
  const mastery = correct
    ? Math.min(100, previousMastery + (card.timesSeen === 0 ? 18 : 10))
    : Math.max(0, previousMastery - 18);
  const correctStreak = correct ? (card.correctStreak || 0) + 1 : 0;
  const previousInterval = card.intervalDays || 0;
  const intervalDays = correct
    ? Math.min(FLASHCARD_MAX_REVIEW_INTERVAL_DAYS, previousInterval > 0 ? Math.max(1, Math.round(previousInterval * (correctStreak >= 3 ? 2.2 : 1.8))) : 1)
    : 0.25;
  const dueAt = reviewedAt + intervalDays * 24 * 60 * 60 * 1000;
  const masteryState: FlashcardMasteryState = mastery >= 90 && correctStreak >= 3
    ? "mastered"
    : correct && correctStreak >= 2
      ? "review"
      : "learning";
  return {
    ...card,
    timesSeen: card.timesSeen + 1,
    timesCorrect: card.timesCorrect + (correct ? 1 : 0),
    mastery,
    masteryState,
    intervalDays,
    dueAt: Math.floor(dueAt),
    correctStreak,
    lastAnswerCorrect: correct,
    lastReviewedAt: Math.max(0, Math.floor(reviewedAt)),
    updatedAt: Math.max(0, Math.floor(reviewedAt)),
  };
}

export function flashcardSessionXp(reviewedCount: number, correctCount: number): number {
  if (reviewedCount < FLASHCARD_MIN_SESSION_SIZE) return 0;
  const accuracy = Math.max(0, Math.min(1, correctCount / Math.max(1, reviewedCount)));
  return Math.min(20, Math.max(5, Math.round(5 + reviewedCount * 0.4 + accuracy * 6)));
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
