import dayjs from "dayjs";
import type { Course, CourseItem, CourseItemType, Recurrence, SchedEvent, GradingContract, GradeComponent, GradeCap, GradeVariant } from "./types";
import type { SyllabusItem, SyllabusContext } from "./ai";
import { normalizeEventPlace } from "./eventRoom";
import { toMin } from "./date";
import { buildGuidedStudyPlanForDate } from "./academicPlan";

export const COURSE_COLORS = ["#7c3aed", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#ec4899", "#6366f1", "#14b8a6"];

const APPROVE_TYPES = new Set<CourseItemType>(["deadline", "exam", "quiz", "lecture", "lab", "officeHours"]);

/** Map an AI-extracted syllabus item to a reviewable course item. High-confidence
 * dated items are pre-approved so they can be published / planned immediately. */
const MEETING_TYPES = new Set<CourseItemType>(["lecture", "lab", "officeHours"]);
const isBlank = (v?: string) => !v || /^(null|undefined|n\/?a|none|-)$/i.test(v.trim());
const SYLLABUS_RECURRENCES = new Set<Recurrence>(["none", "daily", "weekly", "biweekly", "monthly", "yearly"]);
const COURSE_ITEM_TYPES = new Set<CourseItemType>(["deadline", "exam", "quiz", "lecture", "lab", "officeHours", "reading", "topic", "grading"]);

function cleanDateValue(value?: string): string | undefined {
  if (isBlank(value)) return undefined;
  const m = value!.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return undefined;
  return safeDate(Number(m[1]), Number(m[2]) - 1, Number(m[3]))?.date;
}

function cleanTimeValue(value?: string): string | undefined {
  if (isBlank(value)) return undefined;
  const m = value!.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return undefined;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour > 23 || minute > 59) return undefined;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function cleanRecurrenceValue(value?: string): Recurrence | undefined {
  const raw = value?.trim().toLowerCase();
  return raw && SYLLABUS_RECURRENCES.has(raw as Recurrence) ? raw as Recurrence : undefined;
}

function cleanCourseItemType(value: unknown): CourseItemType {
  const raw = String(value || "").trim();
  if (raw === "tutorial" || raw === "seminar" || raw === "class") return "lecture";
  return COURSE_ITEM_TYPES.has(raw as CourseItemType) ? raw as CourseItemType : "topic";
}

const GRADING_LINE_RE = /\b(final|midterm|exam|test|quiz(?:zes)?|assignments?|projects?|homeworks?|papers?|web\s*work|participation|grade|grading)\b/i;
const MEETING_LINE_RE = /\b(office hours?|lecture|tutorial|seminar|class meeting|lab(?:oratory)? hours?)\b/i;
const TITLE_STOP_WORDS = new Set(["the", "a", "an", "total", "grade", "grading", "weight", "worth"]);
const ASSESSMENT_IDENTITY_STOP_WORDS = new Set(["summary", "component", "exam", "test"]);
const ASSESSMENT_FAMILY_STOP_WORDS = new Set(["summary", "component", "exam", "test"]);
const ASSESSMENT_KIND_WORDS = new Set([
  "assignment", "quiz", "project", "homework", "paper", "final", "midterm",
  "participation", "attendance", "lab", "webwork",
]);
const NARRATIVE_GRADING_WORDS_RE = /\b(?:must|minimum|obtain|eligible|eligibility|incur|penalty|pass|passing|missed|example|threshold|if|your|you|students?|will|receive|achieve|higher|lower|requests?|required)\b/i;

function normalizedTitleTokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/\d+(?:\.\d+)?\s*%/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1 && !TITLE_STOP_WORDS.has(token));
}

function singularAssessmentToken(token: string): string {
  if (token === "assignments") return "assignment";
  if (token === "quizzes") return "quiz";
  if (token === "exams") return "exam";
  if (token === "tests") return "test";
  if (token === "labs") return "lab";
  if (token === "projects") return "project";
  if (token === "papers") return "paper";
  if (token === "homeworks") return "homework";
  return token;
}

function assessmentIdentity(value: string): string {
  const tokens = value
    .toLowerCase()
    .replace(/\d+(?:\.\d+)?\s*%/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((token) => (token.length > 1 || /^\d+$/.test(token)) && !TITLE_STOP_WORDS.has(token))
    .map(singularAssessmentToken);
  const meaningful = tokens.filter((token) => !ASSESSMENT_IDENTITY_STOP_WORDS.has(token));
  return (meaningful.length ? meaningful : tokens).join(" ");
}

function assessmentFamily(value: string): Set<string> {
  return new Set(
    normalizedTitleTokens(value)
      .map(singularAssessmentToken)
      .filter((token) => !/^\d+$/.test(token) && !ASSESSMENT_FAMILY_STOP_WORDS.has(token))
  );
}

function assessmentKinds(value: string): Set<string> {
  const compact = value.toLowerCase().replace(/\bweb\s*work\b/g, "webwork");
  return new Set(
    normalizedTitleTokens(compact)
      .map(singularAssessmentToken)
      .filter((token) => ASSESSMENT_KIND_WORDS.has(token))
  );
}

function sameAssessmentKind(a: string, b: string): boolean {
  const aKinds = assessmentKinds(a);
  const bKinds = assessmentKinds(b);
  return aKinds.size > 0 && bKinds.size > 0 && [...aKinds].some((token) => bKinds.has(token));
}

/**
 * Keep only rows that plausibly belong to a grading table. Syllabus prose often
 * contains percentages too ("must earn 50% on the final"), and treating those as
 * weights silently corrupts the total.
 *
 * When a flexible exam table provides multiple schemes, the flat item tracker uses
 * the first explicitly listed scheme (normally the unconditional/default Scheme A).
 * The aggregate exam row is then omitted so the two representations cannot double
 * count each other.
 */
function extractWeightedGradingLines(sourceText: string): string[] {
  const lines = sourceText
    .split(/\r?\n/)
    .map((line) => line
      .replace(/\s+/g, " ")
      .replace(/\b\d(?:\s+\d)+\s*%/g, (value) => value.replace(/\s+/g, ""))
      .trim())
    .filter(Boolean);
  const logicalLines = lines.slice();
  for (let index = 1; index < lines.length; index += 1) {
    if (!/^\d+(?:\.\d+)?\s*marks?\b/i.test(lines[index])) continue;
    const titleLine = lines.slice(Math.max(0, index - 4), index).reverse()
      .find((candidate) => GRADING_LINE_RE.test(candidate) && !/\d+(?:\.\d+)?\s*(?:%|marks?)\b/i.test(candidate));
    if (titleLine) {
      logicalLines.push(`${titleLine} ${lines[index]}`);
    }
  }
  const weighted = logicalLines.filter((line) => {
    const weights = line.match(/\d+(?:\.\d+)?\s*%/g) || [];
    if (weights.length !== 1 || !GRADING_LINE_RE.test(line)) return false;
    if (MEETING_LINE_RE.test(line) && !/\b(final|midterm|exam|test)\b/i.test(line)) return false;
    if (line.length > 180 || NARRATIVE_GRADING_WORDS_RE.test(line)) return false;
    // Real table rows put the weight at the end, with at most a short qualifier.
    return /\d+(?:\.\d+)?\s*%(?:\s*(?:total|worth))?(?:\s*\([^)]{0,40}\))?[.,;]?\s*$/i.test(line);
  });
  // Some engineering outlines express a 100-point course entirely as "marks".
  // Only normalize those rows when the source explicitly declares TOTAL = 100;
  // otherwise a 10-mark quiz need not mean 10% of the course.
  if (logicalLines.some((line) => /\btotal\b[^0-9]{0,20}100\s*marks?\b/i.test(line))) {
    for (const line of logicalLines) {
      if (!GRADING_LINE_RE.test(line) || /\b(?:negative|deduction|penalty)\b/i.test(line)) continue;
      if (MEETING_LINE_RE.test(line) && !/\b(final|midterm|exam|test)\b/i.test(line)) continue;
      const markMatches = [...line.matchAll(/(\d+(?:\.\d+)?)\s*marks?\b/gi)];
      if (!markMatches.length) continue;
      const parenthetical = line.match(/\(\s*(\d+(?:\.\d+)?)\s*marks?\s*\)/i);
      const chosen = parenthetical?.[1] || markMatches.at(-1)?.[1];
      if (!chosen || Number(chosen) <= 0 || Number(chosen) > 100) continue;
      const firstMarkIndex = parenthetical?.index ?? markMatches[0].index ?? -1;
      const title = line.slice(0, Math.max(0, firstMarkIndex)).replace(/[(:–—-]+$/g, "").trim();
      if (!title) continue;
      weighted.push(`${title} ${chosen}%`);
    }
  }

  const scheme = logicalLines.find((line) => /\bscheme\s*(?:a|1)\s*:/i.test(line) && (line.match(/\d+(?:\.\d+)?\s*%/g) || []).length >= 2);
  if (!scheme) return weighted;

  const schemeParts = [...scheme.matchAll(/\b(final|midterm|exam|test)\b(?:\s+exam|\s+test)?\s*=\s*(\d+(?:\.\d+)?)\s*%/gi)]
    .map((match) => `${match[1][0].toUpperCase()}${match[1].slice(1).toLowerCase()} ${match[2]}%`)
    .filter((line) => weightNumber(line) != null);
  if (schemeParts.length < 2) return weighted;

  const schemeKinds = new Set(schemeParts.flatMap((line) => [...assessmentKinds(line)]));
  return [
    ...weighted.filter((line) => {
      if (!/\bflexible\b/i.test(line)) return true;
      const kinds = assessmentKinds(line);
      return ![...schemeKinds].every((kind) => kinds.has(kind));
    }),
    ...schemeParts,
  ];
}

function weightNumber(value?: string): number | null {
  const match = String(value || "").replace(",", ".").match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  const parsed = Number(match[0]);
  // A weight is a share of the final grade → (0, 100]. A larger number is not a weight
  // (usually a date/time the extractor misfiled here, e.g. "2000-01-01T08:20:00Z").
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 100 ? parsed : null;
}

function gradingTypeForLine(line: string): CourseItemType {
  if (/\b(final|midterm|exam|test)\b/i.test(line)) return "exam";
  if (/\bquiz(?:zes)?\b/i.test(line)) return "quiz";
  if (/\b(assignment|project|homework|paper)\b/i.test(line)) return "deadline";
  return "grading";
}

function gradingTitleForLine(line: string): string {
  const prefix = line.split(/[:–—-]/, 1)[0]?.trim() || line.trim();
  const clean = prefix
    .replace(/\d+(?:\.\d+)?\s*%/g, "")
    .replace(/\b(total|worth|weight(?:ed)?)\b/gi, "")
    .replace(/[()[\].,;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean || "Grading component";
}

function stripMeetingWeightNotes(notes?: string): string | undefined {
  if (isBlank(notes)) return undefined;
  const clean = notes!
    .split(/\r?\n/)
    .filter((line) => !/\d+(?:\.\d+)?\s*%/.test(line) && !/^\s*weight\s*:/i.test(line))
    .join("\n")
    .trim();
  return clean || undefined;
}

function cleanWeightedItemTitle(title: string | undefined): string {
  return String(title || "")
    .replace(/\s+(?:weight\s+)?summary\s*$/i, "")
    .replace(/\s+total\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function mergeDuplicateAssessmentItems(items: SyllabusItem[]): SyllabusItem[] {
  const merged: SyllabusItem[] = [];
  for (const raw of items) {
    const item = {
      ...raw,
      title: isBlank(raw.weight) ? raw.title : cleanWeightedItemTitle(raw.title),
    };
    const identity = !MEETING_TYPES.has(cleanCourseItemType(item.type)) && !isBlank(item.weight)
      ? assessmentIdentity(item.title || "")
      : "";
    const duplicateIndex = identity
      ? merged.findIndex((candidate) => (
        !MEETING_TYPES.has(cleanCourseItemType(candidate.type))
        && !isBlank(candidate.weight)
        && assessmentIdentity(candidate.title || "") === identity
      ))
      : -1;
    if (duplicateIndex < 0) {
      merged.push(item);
      continue;
    }

    const previous = merged[duplicateIndex];
    const preferItem = !!item.date && !previous.date;
    const primary = preferItem ? item : previous;
    const secondary = preferItem ? previous : item;
    merged[duplicateIndex] = {
      ...secondary,
      ...primary,
      title: cleanWeightedItemTitle(primary.title || secondary.title),
      type: primary.type === "grading" && secondary.type !== "grading" ? secondary.type : primary.type,
      weight: !isBlank(primary.weight) ? primary.weight : secondary.weight,
      topics: primary.topics?.length ? primary.topics : secondary.topics,
      estimatedMinutes: primary.estimatedMinutes ?? secondary.estimatedMinutes,
      practicePrompts: primary.practicePrompts?.length ? primary.practicePrompts : secondary.practicePrompts,
      milestone: !isBlank(primary.milestone) ? primary.milestone : secondary.milestone,
      notes: !isBlank(primary.notes) ? primary.notes : secondary.notes,
      confidence: Math.max(Number(primary.confidence) || 0, Number(secondary.confidence) || 0),
    };
  }

  return merged.filter((candidate, index, all) => {
    if (candidate.date || candidate.type !== "grading") return true;
    const aggregateWeight = weightNumber(candidate.weight);
    if (aggregateWeight == null) return true;
    const aggregateFamily = assessmentFamily(candidate.title || "");
    if (!aggregateFamily.size) return true;
    const members = all.filter((item, memberIndex) => {
      if (memberIndex === index || MEETING_TYPES.has(cleanCourseItemType(item.type))) return false;
      if (!item.date && !/\d/.test(item.title || "") && cleanCourseItemType(item.type) === "grading") return false;
      if (weightNumber(item.weight) == null) return false;
      const memberFamily = assessmentFamily(item.title || "");
      return sameAssessmentKind(item.title || "", candidate.title || "")
        || (memberFamily.size > 0 && [...memberFamily].every((token) => aggregateFamily.has(token)));
    });
    if (members.length < 2) return true;
    const memberWeight = members.reduce((sum, item) => sum + (weightNumber(item.weight) || 0), 0);
    return Math.abs(memberWeight - aggregateWeight) > 0.2;
  });
}

function formatDistributedWeight(value: number): string {
  return `${Number(value.toFixed(6))}%`;
}

function distributeDeclaredAggregateItems(items: SyllabusItem[]): SyllabusItem[] {
  let distributed = items.slice();
  for (let candidateIndex = 0; candidateIndex < distributed.length; candidateIndex += 1) {
    const candidate = distributed[candidateIndex];
    const aggregateWeight = weightNumber(candidate.weight);
    if (aggregateWeight == null || candidate.date || /\d/.test(candidate.title || "")) continue;
    const candidateType = cleanCourseItemType(candidate.type);
    if (MEETING_TYPES.has(candidateType)) continue;
    const aggregateHint = candidateType === "grading"
      || /\b(weekly|total|combined|maximum|summary|breakdown|assignments?|quizzes?|web\s*work)\b/i.test(candidate.title || "");
    if (!aggregateHint) continue;
    const aggregateFamily = assessmentFamily(candidate.title || "");
    if (!aggregateFamily.size) continue;

    const memberIndices = distributed.flatMap((item, index) => {
      if (index === candidateIndex || MEETING_TYPES.has(cleanCourseItemType(item.type))) return [];
      if (!item.date && !/\d/.test(item.title || "") && cleanCourseItemType(item.type) === "grading") return [];
      const memberFamily = assessmentFamily(item.title || "");
      const belongs = sameAssessmentKind(item.title || "", candidate.title || "")
        || (memberFamily.size > 0 && [...memberFamily].every((token) => aggregateFamily.has(token)));
      if (!belongs) return [];
      return [index];
    });
    if (memberIndices.length < 2) continue;

    const memberWeights = memberIndices
      .map((index) => weightNumber(distributed[index].weight))
      .filter((value): value is number => value != null);
    const memberWeight = memberWeights.reduce((sum, value) => sum + value, 0);
    const keepExplicitWeights = memberWeights.length === memberIndices.length
      && Math.abs(memberWeight - aggregateWeight) <= 0.2;
    const scaleExplicitWeights = memberWeights.length === memberIndices.length
      && memberWeight > aggregateWeight + 0.2;
    const memberSet = new Set(memberIndices);
    distributed = distributed
      .map((item, index) => {
        if (!memberSet.has(index) || keepExplicitWeights) return item;
        const nextWeight = scaleExplicitWeights
          ? (weightNumber(item.weight) || 0) * aggregateWeight / memberWeight
          : aggregateWeight / memberIndices.length;
        return { ...item, weight: formatDistributedWeight(nextWeight) };
      })
      .filter((_, index) => index !== candidateIndex);
    candidateIndex -= 1;
  }
  return distributed;
}

/**
 * A syllabus often states one aggregate category weight ("Weekly quizzes 7%")
 * and then lists every dated occurrence. Models sometimes copy that aggregate
 * weight onto every occurrence, which turns thirteen quizzes into 91% instead
 * of 7%. Preserve the useful per-occurrence grade rows, but split the category
 * weight evenly whenever the extracted members are blank or demonstrably
 * over-count the explicit aggregate.
 */
function distributeAggregateAssessmentWeights(items: SyllabusItem[], weightedLines: string[]): SyllabusItem[] {
  let distributed = items.slice();
  for (const line of weightedLines) {
    const lineTitle = gradingTitleForLine(line);
    const lineKinds = assessmentKinds(lineTitle);
    const aggregateLine = lineKinds.size > 1
      || /\b(?:weekly|combined|maximum|max|total)\b/i.test(lineTitle)
      || (!/\d/.test(lineTitle) && /\b(?:assignments|quizzes|homeworks|papers)\b/i.test(lineTitle));
    if (!aggregateLine) continue;
    const weightMatch = line.match(/(\d+(?:\.\d+)?)\s*%/);
    const aggregateWeight = weightMatch ? Number(weightMatch[1]) : NaN;
    if (!Number.isFinite(aggregateWeight) || aggregateWeight <= 0 || aggregateWeight > 100) continue;
    const aggregateFamily = assessmentFamily(gradingTitleForLine(line));
    if (!aggregateFamily.size) continue;

    const memberIndices = distributed.flatMap((item, index) => {
      if (MEETING_TYPES.has(cleanCourseItemType(item.type))) return [];
      if (!item.date && !/\d/.test(item.title || "") && cleanCourseItemType(item.type) === "grading") return [];
      const memberFamily = assessmentFamily(item.title || "");
      const belongs = sameAssessmentKind(item.title || "", lineTitle)
        || (memberFamily.size > 0 && [...memberFamily].every((token) => aggregateFamily.has(token)));
      if (!belongs) return [];
      return [index];
    });
    if (memberIndices.length < 2) continue;

    const memberWeights = memberIndices
      .map((index) => weightNumber(distributed[index].weight))
      .filter((value): value is number => value != null);
    const memberWeight = memberWeights.reduce((sum, value) => sum + value, 0);
    const allRepeatAggregate = memberWeights.length === memberIndices.length
      && memberWeights.every((value) => Math.abs(value - aggregateWeight) <= 0.02);
    const hasAggregateLeak = memberWeights.some((value) => Math.abs(value - aggregateWeight) <= 0.02);
    const needsDistribution = memberWeights.length === 0
      || allRepeatAggregate
      || memberWeight > aggregateWeight + 0.2;
    if (!needsDistribution) continue;

    const scaleExistingWeights = memberWeights.length === memberIndices.length
      && !allRepeatAggregate
      && !hasAggregateLeak
      && memberWeight > aggregateWeight + 0.2;
    const memberSet = new Set(memberIndices);
    distributed = distributed
      .map((item, index) => {
        if (!memberSet.has(index)) return item;
        const nextWeight = scaleExistingWeights
          ? (weightNumber(item.weight) || 0) * aggregateWeight / memberWeight
          : aggregateWeight / memberIndices.length;
        return { ...item, weight: formatDistributedWeight(nextWeight) };
      })
      .filter((item, index) => {
        if (memberSet.has(index) || item.date || cleanCourseItemType(item.type) !== "grading") return true;
        const itemWeight = weightNumber(item.weight);
        if (itemWeight == null || Math.abs(itemWeight - aggregateWeight) > 0.02) return true;
        const itemFamily = assessmentFamily(item.title || "");
        return !itemFamily.size || ![...itemFamily].every((token) => aggregateFamily.has(token));
      });
  }
  return distributed;
}

/**
 * Corrects common model boundary errors before syllabus data reaches the store.
 * Grade weights belong to assessed work, never meetings. Explicit weighted lines
 * omitted by the model are recovered as reviewable grading items.
 */
export function reconcileSyllabusItems(items: SyllabusItem[], sourceText: string): SyllabusItem[] {
  let reconciled = mergeDuplicateAssessmentItems(items.map((item) => {
    const type = cleanCourseItemType(item.type);
    if (!MEETING_TYPES.has(type)) {
      return {
        ...item,
        type,
        title: isBlank(item.weight) ? item.title : cleanWeightedItemTitle(item.title),
      };
    }
    return {
      ...item,
      type,
      weight: undefined,
      notes: stripMeetingWeightNotes(item.notes),
    };
  }));
  reconciled = distributeDeclaredAggregateItems(reconciled);

  const weightedLines = extractWeightedGradingLines(sourceText);

  reconciled = distributeAggregateAssessmentWeights(reconciled, weightedLines);

  for (const line of weightedLines) {
    const weightMatch = line.match(/(\d+(?:\.\d+)?)\s*%/);
    if (!weightMatch) continue;
    const weight = `${weightMatch[1]}%`;
    const title = gradingTitleForLine(line);
    const lineTokens = new Set(normalizedTitleTokens(title));
    const lineFamily = assessmentFamily(title);
    const type = gradingTypeForLine(line);
    const existingIndex = reconciled.findIndex((item) => {
      if (MEETING_TYPES.has(cleanCourseItemType(item.type))) return false;
      const itemTokens = normalizedTitleTokens(item.title || "");
      const itemFamily = assessmentFamily(item.title || "");
      const bothConcrete = /\d/.test(item.title || "") && /\d/.test(title);
      return assessmentIdentity(item.title || "") === assessmentIdentity(title)
        || (!bothConcrete && (
          sameAssessmentKind(item.title || "", title)
          || (itemTokens.length > 0 && itemTokens.every((token) => lineTokens.has(token)))
          || (itemFamily.size > 0 && [...itemFamily].every((token) => lineFamily.has(token)))
        ));
    });

    if (existingIndex >= 0) {
      if (isBlank(reconciled[existingIndex].weight)) {
        const existingTitle = reconciled[existingIndex].title || "";
        const repairTitle = /\s+\d+\s*$/.test(existingTitle) && !/\d/.test(title);
        reconciled[existingIndex] = { ...reconciled[existingIndex], ...(repairTitle ? { title } : {}), weight };
      }
      continue;
    }

    reconciled.push({
      type,
      title,
      weight,
      notes: line,
      confidence: 0.9,
    });
  }
  // A deterministic source can introduce component rows that were absent from the
  // model result. Re-run aggregate distribution after recovery so a later cap row
  // (e.g. WebWork + Quizzes + Project = max 20%) applies to those new rows too.
  reconciled = distributeAggregateAssessmentWeights(reconciled, weightedLines);

  // Models sometimes extract the grading table but omit a matching date that appears
  // on a separate line ("Final exam August 20, 2026"). Recover those explicit dates
  // with the conservative local parser and merge them into the same assessment row.
  // This keeps the weight, score, and deadline on one reviewable item.
  const sourceDatedAssessments = extractCourseItems("__reconcile__", "__reconcile__", sourceText)
    .filter((item) => !!item.date && (item.type === "exam" || item.type === "quiz" || item.type === "deadline"));
  for (const candidate of sourceDatedAssessments) {
    const candidateRecurrence = candidate.recurrence === "none"
      || candidate.recurrence === "daily"
      || candidate.recurrence === "weekly"
      || candidate.recurrence === "biweekly"
      ? candidate.recurrence
      : undefined;
    const identity = assessmentIdentity(candidate.title);
    const existingIndex = reconciled.findIndex((item) => (
      !MEETING_TYPES.has(cleanCourseItemType(item.type))
      && (
        assessmentIdentity(item.title || "") === identity
        || (sameAssessmentKind(item.title || "", candidate.title)
          && normalizedTitleTokens(candidate.title).every((token) => normalizedTitleTokens(item.title || "").includes(token)))
      )
    ));
    if (existingIndex >= 0) {
      if (!reconciled[existingIndex].date) {
        reconciled[existingIndex] = {
          ...reconciled[existingIndex],
          date: candidate.date,
          start: reconciled[existingIndex].start || candidate.start,
          end: reconciled[existingIndex].end || candidate.end,
          recurrence: reconciled[existingIndex].recurrence || candidateRecurrence,
          confidence: Math.max(Number(reconciled[existingIndex].confidence) || 0, candidate.confidence),
        };
      }
      continue;
    }
    reconciled.push({
      type: candidate.type,
      title: candidate.title,
      date: candidate.date,
      start: candidate.start,
      end: candidate.end,
      recurrence: candidateRecurrence,
      notes: candidate.notes,
      confidence: candidate.confidence,
    });
  }

  // Collapse exact-duplicate meeting items. Some extractions emit the same weekly
  // meeting dozens of times (one run produced 50 identical "Lecture (Monday)" items);
  // assessment items are already merged above. Genuinely distinct meetings differ in
  // title/date/time (e.g. Monday vs Wednesday lecture) and are preserved.
  const seenMeeting = new Set<string>();
  return reconciled.filter((item) => {
    if (!MEETING_TYPES.has(cleanCourseItemType(item.type))) return true;
    const key = [cleanCourseItemType(item.type), String(item.title || "").trim().toLowerCase(), item.date || "", item.start || "", item.end || "", item.recurrence || ""].join("|");
    if (seenMeeting.has(key)) return false;
    seenMeeting.add(key);
    return true;
  });
}

export function syllabusItemToCourseItem(courseId: string, sourceId: string, it: SyllabusItem): Omit<CourseItem, "id" | "createdAt"> {
  const type = cleanCourseItemType(it.type);
  const date = cleanDateValue(it.date);
  const start = cleanTimeValue(it.start);
  const rawEnd = cleanTimeValue(it.end);
  const end = start && rawEnd && toMin(rawEnd) > toMin(start) ? rawEnd : undefined;
  const rawWeight = isBlank(it.weight) ? "" : it.weight!.trim();
  // Meetings never carry a weight; and only keep a weight that reads as a real
  // percentage share (0, 100] — drops garbage the model misfiled into the field
  // (dates/timestamps like "2000-01-01T08:20:00Z") before it reaches notes/grades.
  const weight = MEETING_TYPES.has(type) || weightNumber(rawWeight) == null ? "" : rawWeight;
  const rawNotes = MEETING_TYPES.has(type) ? stripMeetingWeightNotes(it.notes) : isBlank(it.notes) ? undefined : it.notes!.trim();
  const notes = [rawNotes, weight ? `Weight: ${weight}` : ""].filter(Boolean).join("\n") || undefined;
  // a meeting with a time but no explicit cadence is almost always weekly
  const parsedRecurrence = cleanRecurrenceValue(it.recurrence);
  const recurrence = parsedRecurrence && parsedRecurrence !== "none" ? parsedRecurrence : MEETING_TYPES.has(type) && start ? "weekly" : parsedRecurrence;
  const approved = it.confidence >= 0.75 && !!date && APPROVE_TYPES.has(type);
  return {
    courseId,
    sourceId,
    type,
    title: it.title,
    ...normalizeEventPlace(it),
    date,
    start,
    end,
    recurrence,
    weight: weight || undefined,
    notes,
    topics: Array.isArray(it.topics) ? it.topics.map((topic) => String(topic).trim()).filter(Boolean).slice(0, 12) : undefined,
    mastery: Number.isFinite(it.mastery) ? Math.max(0, Math.min(100, Number(it.mastery))) : undefined,
    estimatedMinutes: Number.isFinite(it.estimatedMinutes) ? Math.max(25, Math.min(900, Math.round(Number(it.estimatedMinutes)))) : undefined,
    practicePrompts: Array.isArray(it.practicePrompts) ? it.practicePrompts.map((prompt) => String(prompt).trim()).filter(Boolean).slice(0, 8) : undefined,
    milestone: isBlank(it.milestone) ? undefined : it.milestone!.trim(),
    confidence: it.confidence,
    status: approved ? "approved" : "needsReview",
  };
}

const MONTHS: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const DATED_TYPES = new Set<CourseItemType>(["deadline", "exam", "quiz", "lecture", "lab", "officeHours"]);

type DraftItem = Omit<CourseItem, "id" | "createdAt">;

export function cleanCourseCode(value: string) {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

export function courseLabel(course?: Course | null) {
  if (!course) return "Course";
  return course.code ? `${course.code} - ${course.name}` : course.name;
}

const contractNum = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const contractKey = (v: unknown): string =>
  String(v ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);

/**
 * Validate the extractor's raw grading-contract into a computable {@link GradingContract},
 * or return undefined when the course grades with ordinary additive weights (no cap, no
 * best-of scheme) — in which case the flat per-item weights are already sufficient.
 *
 * This is the reliability layer: it only keeps a contract that is actually non-standard and
 * internally valid, so a half-formed or hallucinated structure can never silently distort a
 * grade. Weights are clamped to [0,100]; a cap is kept only when it genuinely binds (below
 * its group's nominal sum); a variant is kept only when it overrides real component keys.
 */
export function normalizeGradingContract(raw: SyllabusContext["gradingContract"] | undefined | null): GradingContract | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const components: GradeComponent[] = [];
  const seen = new Set<string>();
  for (const c of Array.isArray(raw.components) ? raw.components : []) {
    const key = contractKey(c?.key || c?.label);
    const weight = contractNum(c?.weight);
    if (!key || seen.has(key) || weight == null || weight < 0 || weight > 100) continue;
    seen.add(key);
    components.push({ key, label: String(c?.label || c?.key || key).trim().slice(0, 60) || key, weight });
  }
  if (components.length < 2) return undefined;
  const validKeys = new Set(components.map((c) => c.key));
  const weightByKey = new Map(components.map((c) => [c.key, c.weight]));

  const caps: GradeCap[] = [];
  for (const cp of Array.isArray(raw.caps) ? raw.caps : []) {
    const keys = Array.from(new Set((Array.isArray(cp?.keys) ? cp.keys : []).map(contractKey).filter((k) => validKeys.has(k))));
    const cap = contractNum(cp?.cap);
    const groupSum = keys.reduce((s, k) => s + (weightByKey.get(k) || 0), 0);
    // Keep a cap only when 2+ real members combine to MORE than the cap — otherwise it never binds.
    if (keys.length >= 2 && cap != null && cap > 0 && cap < groupSum - 0.01) {
      caps.push({ keys, cap, ...(cp?.label ? { label: String(cp.label).slice(0, 60) } : {}) });
    }
  }

  const variants: GradeVariant[] = [];
  for (const v of Array.isArray(raw.variants) ? raw.variants : []) {
    const weights: Record<string, number> = {};
    for (const w of Array.isArray(v?.weights) ? v.weights : []) {
      const key = contractKey(w?.key);
      const weight = contractNum(w?.weight);
      if (validKeys.has(key) && weight != null && weight >= 0 && weight <= 100) weights[key] = weight;
    }
    if (!Object.keys(weights).length) continue;
    const elKey = contractKey(v?.eligibilityKey);
    const elMin = contractNum(v?.eligibilityMinScore);
    const eligibility = elKey && validKeys.has(elKey) && elMin != null ? { key: elKey, minScore: elMin } : undefined;
    // SAFETY: a variant that zeroes out a component the base scheme weights (e.g. "drop the
    // midterm") can only ever RAISE the grade, so applying it unconditionally would overstate
    // whenever the extractor failed to capture the gating threshold (the common failure mode).
    // Such "drop-a-component" schemes always have a threshold in the syllabus; if we don't have
    // one, discard the variant rather than auto-apply it. A gated variant, or one that only
    // reweights without zeroing anything, is safe to keep.
    const dropsAComponent = Object.entries(weights).some(([k, w]) => w === 0 && (weightByKey.get(k) ?? 0) > 0);
    if (dropsAComponent && !eligibility) continue;
    variants.push({ label: String(v?.label || `Scheme ${variants.length + 1}`).slice(0, 40), weights, ...(eligibility ? { eligibility } : {}) });
  }
  // A best-of scheme needs a choice: two listed variants, or one variant that differs from the base.
  const meaningfulVariants = variants.filter((vt) => Object.entries(vt.weights).some(([k, w]) => (weightByKey.get(k) ?? 0) !== w) || vt.eligibility);
  const useVariants = variants.length >= 2 || (variants.length === 1 && meaningfulVariants.length === 1);

  if (!caps.length && !useVariants) return undefined; // nothing non-standard → flat weights already handle it
  return {
    components,
    ...(caps.length ? { caps } : {}),
    ...(useVariants ? { variants } : {}),
    ...(raw.note ? { note: String(raw.note).slice(0, 240) } : {}),
  };
}

/**
 * Recover an explicit capped grading rule from pasted syllabus text when the model
 * times out or omits the structured contract. Only exact, weighted component titles
 * mentioned before the cap phrase are included, so prose such as "20% of the final
 * grade" cannot accidentally pull the Final Exam into the capped group.
 */
export function gradingContractFromText(
  sourceText: string,
  items: Array<Pick<SyllabusItem, "title" | "weight">>,
): GradingContract | undefined {
  const components = items.flatMap((item) => {
    const weight = Number(String(item.weight || "").replace(",", ".").match(/\d+(?:\.\d+)?/)?.[0]);
    const key = contractKey(item.title);
    return key && Number.isFinite(weight) && weight > 0 && weight <= 100
      ? [{ key, label: cleanWeightedItemTitle(item.title).slice(0, 60), weight }]
      : [];
  }).filter((component, index, all) => all.findIndex((candidate) => candidate.key === component.key) === index);
  if (components.length < 2) return undefined;

  const normalizePhrase = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const clauses = sourceText
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((clause) => clause.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  for (const clause of clauses) {
    const capMatch = clause.match(/\b(?:cap(?:ped)?(?:\s+(?:at|to))?|maximum(?:\s+of)?|at\s+most)\s*(\d+(?:[.,]\d+)?)\s*%/i);
    if (!capMatch || capMatch.index == null) continue;
    const cap = Number(capMatch[1].replace(",", "."));
    if (!Number.isFinite(cap) || cap <= 0 || cap > 100) continue;
    const subject = normalizePhrase(clause.slice(0, capMatch.index));
    const keys = components
      .filter((component) => {
        const phrase = normalizePhrase(component.label);
        if (phrase && subject.includes(phrase)) return true;
        const tokens = phrase.split(" ").filter((token) => token.length >= 4);
        return tokens.length > 0 && tokens.every((token) => subject.split(" ").includes(token));
      })
      .map((component) => component.key);
    const nominal = components.filter((component) => keys.includes(component.key)).reduce((sum, component) => sum + component.weight, 0);
    if (keys.length < 2 || cap >= nominal - 0.01) continue;
    return normalizeGradingContract({
      components,
      caps: [{ keys, cap, label: "Syllabus cap" }],
      note: clause,
    });
  }
  return undefined;
}

export function extractCourseItems(courseId: string, sourceId: string, text: string): DraftItem[] {
  const seen = new Set<string>();
  const items: DraftItem[] = [];
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length >= 4 && line.length <= 260);

  for (const rawLine of lines) {
    const type = classifyCourseLine(rawLine);
    const dateInfo = parseLineDate(rawLine);
    const timeInfo = parseLineTime(rawLine);
    const recurrence = inferRecurrence(rawLine);
    if (!type) continue;
    if (!dateInfo && type !== "grading" && type !== "topic" && !timeInfo) continue;

    const title = buildItemTitle(rawLine, type);
    const key = `${type}|${title.toLowerCase()}|${dateInfo?.date || ""}|${timeInfo?.start || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const confidence = scoreConfidence(rawLine, type, !!dateInfo, !!timeInfo);
    items.push({
      courseId,
      sourceId,
      type,
      title,
      date: dateInfo?.date,
      start: timeInfo?.start,
      end: timeInfo?.end,
      recurrence,
      notes: rawLine,
      confidence,
      status: confidence >= 0.78 && DATED_TYPES.has(type) ? "approved" : "needsReview",
    });
  }

  return items.slice(0, 80);
}

export function courseItemToEvent(course: Course, item: CourseItem): Omit<SchedEvent, "id"> | null {
  const date = cleanDateValue(item.date);
  if (!date) return null;
  const isDeadline = item.type === "deadline" || item.type === "reading";
  const itemStart = cleanTimeValue(item.start);
  const itemEnd = cleanTimeValue(item.end);
  const start = itemStart || (isDeadline ? "23:00" : "09:00");
  const end = itemEnd && toMin(itemEnd) > toMin(start) ? itemEnd : (isDeadline ? "23:59" : addMinutes(start, item.type === "exam" ? 120 : 75));
  const titlePrefix = item.type === "deadline" ? "Due" : labelForItemType(item.type);
  const itemRecurrence = cleanRecurrenceValue(item.recurrence);
  const recurrence = itemRecurrence && itemRecurrence !== "none" ? itemRecurrence : "none";
  return {
    title: `${titlePrefix}: ${course.code || course.name} - ${item.title}`.replace(/\s+-\s+$/, ""),
    category: "school",
    date,
    start,
    end,
    ...normalizeEventPlace({
      location: item.location || course.location,
      // Do not send students to the default lecture room for an unspecified exam.
      room: item.room || (item.type === "lecture" ? course.room : undefined),
    }),
    notes: [item.notes, `Course: ${courseLabel(course)}`].filter(Boolean).join("\n"),
    importLabel: course.code || course.name,
    importCategory: "school",
    courseId: course.id,
    courseItemId: item.id,
    sourceId: item.sourceId,
    recurrence,
    recurrenceEnd: recurrence !== "none" ? semesterEndFor(date) : undefined,
    reminderLeadMinutes: item.type === "exam" ? 1440 : item.type === "deadline" || item.type === "quiz" ? 720 : undefined,
  };
}

export function buildStudyPlan(course: Course, items: CourseItem[], existingEvents: SchedEvent[]): Omit<SchedEvent, "id">[] {
  return buildStudyPlanForDate(course, items, existingEvents, dayjs().format("YYYY-MM-DD"));
}

/** Deterministic study-plan builder for release tests and date-anchored callers. */
export function buildStudyPlanForDate(course: Course, items: CourseItem[], existingEvents: SchedEvent[], todayISO: string): Omit<SchedEvent, "id">[] {
  return buildGuidedStudyPlanForDate(course, items, existingEvents, todayISO);
}

export function labelForItemType(type: CourseItemType) {
  switch (type) {
    case "deadline": return "Deadline";
    case "exam": return "Exam";
    case "quiz": return "Quiz";
    case "lecture": return "Lecture";
    case "lab": return "Lab";
    case "officeHours": return "Office hours";
    case "reading": return "Reading";
    case "grading": return "Grading";
    default: return "Topic";
  }
}

function classifyCourseLine(line: string): CourseItemType | null {
  const l = line.toLowerCase();
  if (/\b(final|midterm|exam|test)\b/.test(l)) return "exam";
  if (/\bquiz(zes)?\b/.test(l)) return "quiz";
  if (/\b(lab|laboratory|studio)\b/.test(l)) return "lab";
  if (/\boffice hours?\b/.test(l)) return "officeHours";
  if (/\b(read|reading|chapter|chapters|pages?)\b/.test(l)) return "reading";
  if (/\b(due|deadline|assignment|homework|project|paper|essay|report|deliverable|submission)\b/.test(l)) return "deadline";
  if (/\b(lecture|class|seminar|tutorial)\b/.test(l)) return "lecture";
  if (/\b(grade|grading|weight|worth|percent|%)\b/.test(l)) return "grading";
  if (/^week\s+\d+\b/i.test(line)) return "topic";
  return null;
}

function parseLineDate(line: string): { date: string } | null {
  const iso = line.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) return safeDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));

  const monthFirst = new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?\\b`, "i").exec(line);
  if (monthFirst) {
    const year = monthFirst[3] ? Number(monthFirst[3]) : inferYear(MONTHS[monthFirst[1].toLowerCase().replace(".", "")], Number(monthFirst[2]));
    return safeDate(year, MONTHS[monthFirst[1].toLowerCase().replace(".", "")], Number(monthFirst[2]));
  }

  const dayFirst = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_RE})\\.?(?:,?\\s+(20\\d{2}))?\\b`, "i").exec(line);
  if (dayFirst) {
    const month = MONTHS[dayFirst[2].toLowerCase().replace(".", "")];
    const year = dayFirst[3] ? Number(dayFirst[3]) : inferYear(month, Number(dayFirst[1]));
    return safeDate(year, month, Number(dayFirst[1]));
  }

  const numeric = line.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
  if (numeric) {
    let a = Number(numeric[1]);
    let b = Number(numeric[2]);
    let year = numeric[3] ? Number(numeric[3]) : undefined;
    if (year && year < 100) year += 2000;
    const month = a > 12 ? b - 1 : a - 1;
    const day = a > 12 ? a : b;
    return safeDate(year ?? inferYear(month, day), month, day);
  }

  return null;
}

function parseLineTime(line: string): { start: string; end: string } | null {
  const range = line.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*(?:-|\u2013|\u2014|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\b/i);
  if (range) {
    const endMeridiem = normalizeMeridiem(range[6]);
    const startMeridiem = normalizeMeridiem(range[3]) || endMeridiem;
    const start = normalizeTime(Number(range[1]), Number(range[2] || 0), startMeridiem);
    const end = normalizeTime(Number(range[4]), Number(range[5] || 0), endMeridiem || startMeridiem);
    if (start && end && start !== end) return { start, end };
  }

  const single = line.match(/\b(\d{1,2})(?::(\d{2}))\s*(am|pm|a\.m\.|p\.m\.)\b/i);
  if (single) {
    const start = normalizeTime(Number(single[1]), Number(single[2] || 0), normalizeMeridiem(single[3]));
    if (start) return { start, end: addMinutes(start, 75) };
  }

  return null;
}

function inferRecurrence(line: string): Recurrence {
  const l = line.toLowerCase();
  if (/\b(every|weekly|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?)\b/.test(l)) return "weekly";
  return "none";
}

function scoreConfidence(line: string, type: CourseItemType, hasDate: boolean, hasTime: boolean) {
  let score = 0.42;
  if (hasDate) score += 0.28;
  if (hasTime) score += 0.12;
  if (type === "exam" || type === "deadline" || type === "quiz") score += 0.12;
  if (/\b(tbd|tentative|approx|maybe|optional)\b/i.test(line)) score -= 0.18;
  return Math.max(0.2, Math.min(0.96, Math.round(score * 100) / 100));
}

function buildItemTitle(line: string, type: CourseItemType) {
  const cleaned = line
    .replace(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g, "")
    .replace(new RegExp(`\\b(${MONTH_RE})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+20\\d{2})?\\b`, "ig"), "")
    .replace(new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(${MONTH_RE})\\.?(?:,?\\s+20\\d{2})?\\b`, "ig"), "")
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, "")
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?\s*(?:-|\u2013|\u2014|to)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?\b/ig, "")
    .replace(/^\s*[-*:;,.]+|[-*:;,.]+\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length >= 4) return cleaned.slice(0, 96);
  return labelForItemType(type);
}

function safeDate(year: number, month: number, day: number): { date: string } | null {
  const d = dayjs(new Date(year, month, day));
  if (!d.isValid() || d.month() !== month || d.date() !== day) return null;
  return { date: d.format("YYYY-MM-DD") };
}

function inferYear(month: number, day: number) {
  const now = dayjs();
  const thisYear = dayjs(new Date(now.year(), month, day));
  return thisYear.isBefore(now.subtract(180, "day")) ? now.year() + 1 : now.year();
}

function semesterEndFor(dateISO: string) {
  const d = dayjs(dateISO);
  const m = d.month();
  const endMonth = m <= 3 ? 3 : m <= 7 ? 7 : 11;
  return d.month(endMonth).endOf("month").format("YYYY-MM-DD");
}

function normalizeMeridiem(value?: string) {
  if (!value) return "";
  return value.toLowerCase().replace(/\./g, "").startsWith("p") ? "pm" : "am";
}

function normalizeTime(hour: number, minute: number, meridiem: string) {
  if (hour < 0 || hour > 24 || minute < 0 || minute > 59) return null;
  let h = hour;
  if (meridiem === "pm" && h < 12) h += 12;
  if (meridiem === "am" && h === 12) h = 0;
  if (!meridiem && h <= 7) h += 12;
  if (h >= 24) return null;
  return `${String(h).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function addMinutes(time: string, minutes: number) {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor((total % 1440) / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
