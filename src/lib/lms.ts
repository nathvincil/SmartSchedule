import type { Course, CourseItemType, GradingContract, LmsConnection, LmsConnectionStatus, LmsProvider } from "./types";
import { apiHeadersAsync } from "./ai";
import { API_BASE, fetchWithTimeout } from "./apiBase";
import { parseCourseTitle } from "./courseSync";
import { parseScorePercent, parseWeightPercent } from "./grades";

export type LmsProviderDefinition = {
  id: LmsProvider;
  name: string;
  description: string;
  placeholder: string;
  defaultBaseUrl?: string;
  authMode: "oauth" | "institution_token";
  setupNote: string;
};

export type LmsInstitutionTarget = {
  id: string;
  name: string;
  region: "canada" | "united-states";
  platform: string;
  provider: LmsProvider;
  baseUrl?: string;
  note?: string;
};

export const LMS_PROVIDERS: readonly LmsProviderDefinition[] = [
  {
    id: "canvas",
    name: "Canvas",
    description: "Courses, assignments, due dates, submissions, and grades.",
    placeholder: "https://school.instructure.com",
    authMode: "oauth",
    setupNote: "Your school must enable the Fasti Canvas connection.",
  },
  {
    id: "brightspace",
    name: "Brightspace",
    description: "Courses, activities, deadlines, submissions, and grades.",
    placeholder: "https://school.brightspace.com",
    authMode: "oauth",
    setupNote: "Your school domain and Brightspace app access are required.",
  },
  {
    id: "blackboard",
    name: "Blackboard Learn",
    description: "Courses, assessments, due dates, submissions, and grades.",
    placeholder: "https://learn.school.edu",
    authMode: "oauth",
    setupNote: "Your school must approve a Blackboard Learn REST/OAuth connection.",
  },
  {
    id: "moodle",
    name: "Moodle",
    description: "Courses, assignments, deadlines, and gradebook items.",
    placeholder: "https://moodle.school.ca",
    authMode: "institution_token",
    setupNote: "A Moodle administrator must enable web services for Fasti.",
  },
  {
    id: "studium",
    name: "StudiUM",
    description: "Universite de Montreal courses, assignments, and grades.",
    placeholder: "https://studium.umontreal.ca",
    defaultBaseUrl: "https://studium.umontreal.ca",
    authMode: "institution_token",
    setupNote: "StudiUM uses Moodle services; UdeM must enable the connection.",
  },
] as const;

// High-value starting points for institution-specific outreach. These entries do
// not imply provider approval; each school still controls its own OAuth or Moodle
// web-service configuration.
export const LMS_INSTITUTION_TARGETS: readonly LmsInstitutionTarget[] = [
  { id: "udem", name: "Universite de Montreal", region: "canada", platform: "StudiUM", provider: "studium", baseUrl: "https://studium.umontreal.ca" },
  { id: "polymtl", name: "Polytechnique Montreal", region: "canada", platform: "Moodle", provider: "moodle", baseUrl: "https://moodle.polymtl.ca" },
  { id: "ets", name: "Ecole de technologie superieure", region: "canada", platform: "ENA / Moodle", provider: "moodle", baseUrl: "https://ena.etsmtl.ca" },
  { id: "concordia", name: "Concordia University", region: "canada", platform: "Moodle", provider: "moodle", baseUrl: "https://moodle.concordia.ca" },
  { id: "mcgill", name: "McGill University", region: "canada", platform: "myCourses / Brightspace", provider: "brightspace", note: "Institution-hosted Brightspace URL required." },
  { id: "waterloo", name: "University of Waterloo", region: "canada", platform: "LEARN / Brightspace", provider: "brightspace", baseUrl: "https://learn.uwaterloo.ca" },
  { id: "utoronto", name: "University of Toronto", region: "canada", platform: "Quercus / Canvas", provider: "canvas", baseUrl: "https://q.utoronto.ca" },
  { id: "uottawa", name: "University of Ottawa", region: "canada", platform: "Brightspace", provider: "brightspace", baseUrl: "https://uottawa.brightspace.com" },
  { id: "ubc", name: "University of British Columbia", region: "canada", platform: "Canvas", provider: "canvas", note: "Institution-hosted Canvas URL required." },
  { id: "ualberta", name: "University of Alberta", region: "canada", platform: "Canvas", provider: "canvas", note: "Institution-hosted Canvas URL required." },
  { id: "sfu", name: "Simon Fraser University", region: "canada", platform: "Canvas", provider: "canvas", baseUrl: "https://canvas.sfu.ca" },
  { id: "ucalgary", name: "University of Calgary", region: "canada", platform: "Brightspace", provider: "brightspace", baseUrl: "https://d2l.ucalgary.ca" },
  { id: "dalhousie", name: "Dalhousie University", region: "canada", platform: "Brightspace", provider: "brightspace", note: "Institution-hosted Brightspace URL required." },
  { id: "york", name: "York University", region: "canada", platform: "eClass / Moodle", provider: "moodle", baseUrl: "https://eclass.yorku.ca" },
  { id: "mcmaster", name: "McMaster University", region: "canada", platform: "Avenue to Learn / Brightspace", provider: "brightspace", note: "Institution-hosted Brightspace URL required." },
  { id: "queens", name: "Queen's University", region: "canada", platform: "onQ / Brightspace", provider: "brightspace", note: "Institution-hosted Brightspace URL required." },
  { id: "michigan", name: "University of Michigan", region: "united-states", platform: "Canvas", provider: "canvas", note: "Institution-hosted Canvas URL required." },
  { id: "ut-austin", name: "University of Texas at Austin", region: "united-states", platform: "Canvas", provider: "canvas", note: "Institution-hosted Canvas URL required." },
  { id: "uwashington", name: "University of Washington", region: "united-states", platform: "Canvas", provider: "canvas", note: "Institution-hosted Canvas URL required." },
  { id: "berkeley", name: "University of California, Berkeley", region: "united-states", platform: "Canvas", provider: "canvas", note: "Institution-hosted Canvas URL required." },
  { id: "ucla", name: "University of California, Los Angeles", region: "united-states", platform: "Canvas", provider: "canvas", note: "Institution-hosted Canvas URL required." },
  { id: "asu", name: "Arizona State University", region: "united-states", platform: "Canvas", provider: "canvas", note: "Institution-hosted Canvas URL required." },
  { id: "penn-state", name: "Penn State University", region: "united-states", platform: "Canvas", provider: "canvas", note: "Institution-hosted Canvas URL required." },
  { id: "ohio-state", name: "The Ohio State University", region: "united-states", platform: "CarmenCanvas", provider: "canvas", note: "Institution-hosted Canvas URL required." },
  { id: "florida", name: "University of Florida", region: "united-states", platform: "Canvas", provider: "canvas", note: "Institution-hosted Canvas URL required." },
  { id: "purdue", name: "Purdue University", region: "united-states", platform: "Brightspace", provider: "brightspace", note: "Institution-hosted Brightspace URL required." },
  { id: "nyu", name: "New York University", region: "united-states", platform: "Brightspace", provider: "brightspace", note: "Institution-hosted Brightspace URL required." },
  { id: "harvard", name: "Harvard University", region: "united-states", platform: "Canvas", provider: "canvas", baseUrl: "https://canvas.harvard.edu" },
  { id: "stanford", name: "Stanford University", region: "united-states", platform: "Canvas", provider: "canvas", baseUrl: "https://canvas.stanford.edu" },
  { id: "mit", name: "Massachusetts Institute of Technology", region: "united-states", platform: "Canvas", provider: "canvas", baseUrl: "https://canvas.mit.edu" },
  { id: "yale", name: "Yale University", region: "united-states", platform: "Canvas", provider: "canvas", baseUrl: "https://canvas.yale.edu" },
  { id: "blackboard-starter", name: "Blackboard institutions", region: "united-states", platform: "Blackboard Learn", provider: "blackboard", note: "Blackboard deployments are institution-specific; target schools individually." },
] as const;

export function lmsProviderDefinition(provider: LmsProvider): LmsProviderDefinition {
  return LMS_PROVIDERS.find((item) => item.id === provider) || LMS_PROVIDERS[0];
}

export function isLmsProvider(value: unknown): value is LmsProvider {
  return LMS_PROVIDERS.some((item) => item.id === value);
}

export function normalizeLmsBaseUrl(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";
  const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return "";
    parsed.hash = "";
    parsed.search = "";
    parsed.pathname = parsed.pathname.replace(/\/+$/, "");
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

export function normalizeLmsConnection(raw: unknown): LmsConnection | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const provider = isLmsProvider(value.provider) ? value.provider : null;
  const baseUrl = normalizeLmsBaseUrl(value.baseUrl);
  const id = typeof value.id === "string" ? value.id.trim().slice(0, 120) : "";
  if (!provider || !baseUrl || !id) return null;
  const status: LmsConnectionStatus = value.status === "connected" || value.status === "error" ? value.status : "needs_setup";
  const now = Date.now();
  const timestamp = (candidate: unknown, fallback: number) => typeof candidate === "number" && Number.isFinite(candidate) ? Math.max(0, Math.floor(candidate)) : fallback;
  const label = typeof value.label === "string" && value.label.trim() ? value.label.trim().slice(0, 80) : lmsProviderDefinition(provider).name;
  const importedCourseIds = Array.isArray(value.importedCourseIds)
    ? Array.from(new Set(value.importedCourseIds.filter((item): item is string => typeof item === "string" && !!item.trim()).map((item) => item.trim().slice(0, 160)))).slice(0, 500)
    : [];
  return {
    id,
    provider,
    baseUrl,
    label,
    status,
    createdAt: timestamp(value.createdAt, now),
    updatedAt: timestamp(value.updatedAt, now),
    ...(typeof value.lastSyncedAt === "number" ? { lastSyncedAt: timestamp(value.lastSyncedAt, 0) } : {}),
    ...(typeof value.lastError === "string" && value.lastError.trim() ? { lastError: value.lastError.trim().slice(0, 240) } : {}),
    importedCourseIds,
  };
}

export function normalizeLmsConnections(raw: unknown): LmsConnection[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, LmsConnection>();
  for (const item of raw) {
    const connection = normalizeLmsConnection(item);
    if (connection) byId.set(connection.id, connection);
  }
  return Array.from(byId.values()).slice(0, 12);
}

export type LmsConnectionResponse = {
  ok: boolean;
  connection?: LmsConnection;
  connections?: LmsConnection[];
  provider?: LmsProvider;
  code?: string;
  message?: string;
  configured?: boolean;
  setupNote?: string;
};

export type LmsProviderStatus = LmsProviderDefinition & {
  configured: boolean;
};

export type LmsSyncResponse = LmsConnectionResponse & {
  courses?: unknown[];
  assignments?: unknown[];
  grades?: unknown[];
};

export type LmsNormalizedItem = {
  externalId: string;
  title: string;
  type: CourseItemType;
  date?: string;
  start?: string;
  end?: string;
  weight?: string;
  score?: string;
  notes?: string;
};

export type LmsNormalizedCourse = {
  externalId: string;
  code: string;
  name: string;
  term: string;
  instructor?: string;
  location?: string;
  room?: string;
  credits?: number;
  gradingContract?: GradingContract;
  items: LmsNormalizedItem[];
};

export type LmsNormalizedSync = {
  connectionId: string;
  provider: LmsProvider;
  syncedAt: number;
  courses: LmsNormalizedCourse[];
};

export type LmsMergeCandidate = {
  courseId: string;
  courseName: string;
  courseCode: string;
  score: number;
  reasons: string[];
};

export type LmsMergePlan = {
  incoming: LmsNormalizedCourse;
  candidates: LmsMergeCandidate[];
  suggestedCourseId?: string;
  confidence: "exact" | "likely" | "ambiguous" | "new";
};

function recordValue(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}

function textValue(raw: unknown, max = 240): string {
  return typeof raw === "string" ? raw.trim().replace(/\s+/g, " ").slice(0, max) : raw == null ? "" : String(raw).trim().replace(/\s+/g, " ").slice(0, max);
}

function firstText(raw: Record<string, unknown>, keys: string[], max = 240): string {
  for (const key of keys) {
    const value = textValue(raw[key], max);
    if (value) return value;
  }
  return "";
}

function numberValue(raw: unknown): number | null {
  const value = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw.replace(",", ".")) : NaN;
  return Number.isFinite(value) ? value : null;
}

function firstValue(raw: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) if (raw[key] !== undefined && raw[key] !== null && raw[key] !== "") return raw[key];
  return undefined;
}

function externalId(raw: Record<string, unknown>, fallback: string): string {
  return firstText(raw, ["externalId", "ExternalId", "id", "Id", "courseId", "CourseId", "assignmentId", "AssignmentId", "assessmentId", "AssessmentId", "gradeId", "GradeId", "GradeObjectIdentifier"], 160) || fallback;
}

function normalizeDate(raw: unknown): string | undefined {
  const value = textValue(raw, 80);
  if (!value) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const numeric = numberValue(raw);
  const date = numeric != null ? new Date(numeric < 10_000_000_000 ? numeric * 1000 : numeric) : new Date(value);
  if (!Number.isFinite(date.getTime())) return undefined;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizeTime(raw: unknown): string | undefined {
  const value = textValue(raw, 40);
  if (!value) return undefined;
  const match = value.match(/(?:T|\s)?(\d{1,2}):(\d{2})/);
  if (!match) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour < 24 && minute >= 0 && minute < 60 ? `${String(hour).padStart(2, "0")}:${match[2]}` : undefined;
}

function normalizeScore(raw: Record<string, unknown>): string | undefined {
  const scoreObject = recordValue(firstValue(raw, ["score", "Score", "result", "Result", "mark", "Mark", "GradeValue", "gradeValue"]));
  const source = Object.keys(scoreObject).length ? scoreObject : raw;
  const numerator = numberValue(firstValue(source, ["PointsNumerator", "pointsNumerator", "points_numerator"]));
  const denominator = numberValue(firstValue(source, ["PointsDenominator", "pointsDenominator", "points_denominator"]));
  if (numerator != null && denominator != null && denominator > 0) return `${numerator}/${denominator}`;

  const earned = numberValue(firstValue(scoreObject, ["earned", "Earned", "score", "Score", "value", "Value"]));
  const possible = numberValue(firstValue(source, ["possible", "Possible", "max", "Max", "outOf", "out_of", "PointsDenominator", "pointsDenominator"]) ?? firstValue(raw, ["maxScore", "MaxScore", "pointsPossible", "PointsPossible", "MaxPoints", "maxPoints"]));
  if (earned != null && possible != null && possible > 0) return `${earned}/${possible}`;
  const rawScore = numberValue(firstValue(raw, ["score", "Score", "result", "Result", "mark", "Mark"]));
  if (rawScore != null && possible != null && possible > 0) return `${rawScore}/${possible}`;

  // Brightspace's DisplayedGrade is the user-facing grade (for example "95%");
  // bare PointsNumerator is a points score and must never be guessed to be percent.
  const displayed = firstValue(source, ["DisplayedGrade", "displayedGrade", "displayed_grade"]);
  const score = displayed ?? (earned != null ? earned : firstValue(raw, ["score", "Score", "result", "Result", "mark", "Mark"]));
  if (score == null || textValue(score, 40) === "") return undefined;
  const normalized = textValue(score, 40);
  if (/%|\//.test(normalized)) return parseScorePercent(normalized) == null ? undefined : normalized;
  // Numeric LMS grades without a denominator or explicit percent marker are points,
  // not a reliable percentage. Preserve a letter/text grade only when it is parseable.
  if (numberValue(score) != null) return undefined;
  return parseScorePercent(normalized) == null ? undefined : normalized;
}

function normalizeWeight(raw: unknown): string | undefined {
  const value = parseWeightPercent(typeof raw === "number" || typeof raw === "string" ? raw : null);
  return value == null ? undefined : `${Number.isInteger(value) ? value : value.toFixed(2).replace(/0+$/, "")}%`;
}

function normalizeItemType(raw: Record<string, unknown>, gradeOnly = false): CourseItemType {
  const source = `${firstText(raw, ["kind", "Kind", "itemType", "ItemType", "type", "Type", "category", "Category", "assessmentType", "AssessmentType", "title", "Title", "name", "Name", "GradeObjectName"], 100)}`.toLowerCase();
  if (gradeOnly && !/(assignment|homework|project|paper|essay|exam|midterm|final|quiz|test|lab|lecture)/.test(source)) return "grading";
  if (/(mid[- ]?term|final|exam|test|parcial|examen)/.test(source)) return "exam";
  if (/(quiz|questionnaire)/.test(source)) return "quiz";
  if (/(lab|laboratory|laboratoire|tp)/.test(source)) return "lab";
  if (/(lecture|class|cours)/.test(source)) return "lecture";
  if (/(office|availability|help session)/.test(source)) return "officeHours";
  if (/(reading|chapter|book)/.test(source)) return "reading";
  if (/(assignment|homework|project|paper|essay|submission|task|deadline)/.test(source)) return "deadline";
  if (firstValue(raw, ["dueAt", "DueAt", "dueDate", "DueDate", "deadline", "Deadline"]) != null) return "deadline";
  return gradeOnly ? "grading" : "topic";
}

function normalizeLmsItem(raw: unknown, fallbackId: string, gradeOnly = false): LmsNormalizedItem | null {
  const value = recordValue(raw);
  const title = firstText(value, ["title", "Title", "name", "Name", "assignmentName", "AssignmentName", "assessmentName", "AssessmentName", "GradeObjectName", "label", "Label", "description", "Description"], 140);
  if (!title) return null;
  const due = firstValue(value, ["dueAt", "DueAt", "dueDate", "DueDate", "deadline", "Deadline", "date", "Date"]);
  const starts = firstValue(value, ["startAt", "StartAt", "start", "Start", "startsAt", "StartsAt"]);
  const ends = firstValue(value, ["endAt", "EndAt", "end", "End", "endsAt", "EndsAt"]);
  const date = normalizeDate(due) || normalizeDate(starts);
  const start = normalizeTime(starts);
  const end = normalizeTime(ends);
  const type = normalizeItemType(value, gradeOnly);
  return {
    externalId: externalId(value, fallbackId),
    title,
    type,
    ...(date ? { date } : {}),
    ...(start ? { start } : {}),
    ...(end && (!start || end > start) ? { end } : {}),
    ...(normalizeWeight(firstValue(value, ["weight", "Weight", "percentage", "Percentage", "gradeWeight", "GradeWeight"])) ? { weight: normalizeWeight(firstValue(value, ["weight", "Weight", "percentage", "Percentage", "gradeWeight", "GradeWeight"])) } : {}),
    ...(normalizeScore(value) ? { score: normalizeScore(value) } : {}),
    ...(firstText(value, ["notes", "Notes", "comment", "Comment", "feedback", "Feedback"], 1200) ? { notes: firstText(value, ["notes", "Notes", "comment", "Comment", "feedback", "Feedback"], 1200) } : {}),
  };
}

function normalizeContract(raw: unknown): GradingContract | undefined {
  const value = recordValue(raw);
  const source = Array.isArray(value.components) ? value.components : Array.isArray(value.assessments) ? value.assessments : [];
  const components = source.map((entry) => {
    const item = recordValue(entry);
    const label = firstText(item, ["label", "name", "title", "key"], 60);
    const weight = numberValue(item.weight ?? item.percentage ?? item.percent);
    return label && weight != null && weight > 0 && weight <= 100
      ? { key: label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, ""), label, weight }
      : null;
  }).filter((item): item is { key: string; label: string; weight: number } => !!item);
  const unique = Array.from(new Map(components.map((item) => [item.key, item])).values());
  return unique.length >= 2 ? { components: unique } : undefined;
}

function normalizeCourseCode(raw: string): string {
  const parsed = parseCourseTitle(raw);
  return parsed.code || "";
}

function normalizeLmsCourse(raw: unknown, fallbackId: string): LmsNormalizedCourse | null {
  const value = recordValue(raw);
  const rawName = firstText(value, ["name", "Name", "courseName", "CourseName", "title", "Title", "courseTitle", "CourseTitle", "label", "Label"], 140);
  if (!rawName) return null;
  const parsed = parseCourseTitle(rawName);
  const explicitCode = firstText(value, ["code", "Code", "courseCode", "CourseCode", "shortName", "ShortName", "courseNumber", "CourseNumber"], 60);
  const code = explicitCode ? normalizeCourseCode(explicitCode) : parsed.code || "";
  const nested = ["items", "Items", "assignments", "Assignments", "assessments", "Assessments", "exams", "Exams", "events", "Events", "gradebook", "Gradebook", "gradeValues", "GradeValues"].flatMap((key) => Array.isArray(value[key]) ? value[key] : []);
  const items = nested.map((item, index) => normalizeLmsItem(item, `${fallbackId}:item:${index}`)).filter((item): item is LmsNormalizedItem => !!item);
  const grades = Array.isArray(value.grades) ? value.grades : Array.isArray(value.Grades) ? value.Grades : Array.isArray(value.gradebookItems) ? value.gradebookItems : Array.isArray(value.GradebookItems) ? value.GradebookItems : [];
  grades.forEach((item, index) => {
    const normalized = normalizeLmsItem(item, `${fallbackId}:grade:${index}`, true);
    if (normalized) items.push(normalized);
  });
  const dedupedItems = Array.from(new Map(items.map((item) => [`${item.externalId}|${item.type}|${item.title.toLowerCase()}|${item.date || ""}`, item])).values());
  const term = firstText(value, ["term", "Term", "semester", "Semester", "period", "Period", "academicTerm", "AcademicTerm"], 64);
  const instructor = firstText(value, ["instructor", "teacher", "professor", "lecturer"], 120);
  const location = firstText(value, ["location", "building"], 180);
  const room = firstText(value, ["room", "classroom", "local"], 120);
  const credits = numberValue(firstValue(value, ["credits", "Credits", "creditHours", "CreditHours", "units", "Units"]));
  return {
    externalId: externalId(value, fallbackId),
    code: code || parsed.code || "",
    name: parsed.name || rawName,
    term,
    ...(instructor ? { instructor } : {}),
    ...(location ? { location } : {}),
    ...(room ? { room } : {}),
    ...(credits != null && credits > 0 ? { credits: Math.min(20, credits) } : {}),
    ...(normalizeContract(value.gradingContract ?? value.grading ?? value.gradeContract) ? { gradingContract: normalizeContract(value.gradingContract ?? value.grading ?? value.gradeContract) } : {}),
    items: dedupedItems,
  };
}

export function normalizeLmsSyncPayload(raw: unknown, connection: Pick<LmsConnection, "id" | "provider">): LmsNormalizedSync {
  const value = recordValue(raw);
  const courseRows = Array.isArray(value.courses) ? value.courses : Array.isArray(value.Courses) ? value.Courses : [];
  const courses = courseRows.map((course, index) => normalizeLmsCourse(course, `course:${index}`)).filter((course): course is LmsNormalizedCourse => !!course);
  const byExternalId = new Map(courses.map((course) => [course.externalId, course]));
  const byCode = new Map(courses.filter((course) => course.code).map((course) => [course.code.replace(/[^a-z0-9]/gi, "").toLowerCase(), course]));
  for (const group of ["assignments", "grades"]) {
    const titleCaseGroup = group[0].toUpperCase() + group.slice(1);
    const lowerRows = value[group];
    const titleRows = value[titleCaseGroup];
    const rows: unknown[] = Array.isArray(lowerRows) ? lowerRows : Array.isArray(titleRows) ? titleRows : [];
    rows.forEach((row, index) => {
      const item = recordValue(row);
      const courseRef = firstText(item, ["courseExternalId", "CourseExternalId", "courseId", "CourseId", "course_id", "courseCode", "CourseCode"], 160);
      const target = byExternalId.get(courseRef) || byCode.get(courseRef.replace(/[^a-z0-9]/gi, "").toLowerCase());
      const normalized = normalizeLmsItem(row, `${group}:${index}`, group === "grades");
      if (target && normalized && !target.items.some((existing) => existing.externalId === normalized.externalId)) target.items.push(normalized);
    });
  }
  return { connectionId: connection.id, provider: connection.provider, syncedAt: Date.now(), courses };
}

/** Local-only fixture for exercising the real normalization and merge flow without a school
 * account. The settings screen exposes this only in Vite development builds. */
export function buildLmsDemoSyncPayload(): Record<string, unknown> {
  return {
    courses: [
      {
        id: "demo-math-204",
        name: "MATH 204 - Calculus II",
        term: "Fall 2026",
        instructor: "Dr. Demo",
        assignments: [
          { id: "demo-assignment-1", name: "Problem Set 1", dueDate: "2026-09-10", pointsPossible: 20, score: { earned: 18, possible: 20 } },
          { id: "demo-assignment-2", name: "Integration worksheet", dueAt: "2026-09-17", weight: "10%" },
        ],
        assessments: [
          { id: "demo-midterm-1", name: "Mid-term Exam", dueAt: "2026-10-20T13:00:00-04:00", weight: 25 },
        ],
      },
      {
        id: "demo-phys-101",
        code: "PHYS 101",
        name: "Physics I",
        term: "Fall 2026",
        grades: [{ id: "demo-grade-1", name: "Lab average", score: "92%", weight: "15%" }],
        exams: [{ id: "demo-final-1", name: "Final Exam", date: "2026-12-08", weight: 40 }],
      },
    ],
  };
}

function identityText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function identityCode(value: string): string {
  return identityText(value).replace(/ /g, "");
}

export function buildLmsMergePlan(
  incoming: LmsNormalizedCourse[],
  localCourses: Course[],
  connection?: Pick<LmsConnection, "id" | "provider">,
): LmsMergePlan[] {
  return incoming.map((course) => {
    const incomingCode = identityCode(course.code);
    const incomingName = identityText(course.name);
    const incomingTokens = new Set(incomingName.split(" ").filter((token) => token.length > 1));
    const candidates = localCourses.map((local) => {
      const reasons: string[] = [];
      let score = 0;
      const localCode = identityCode(local.code);
      const localName = identityText(local.name);
      if (connection && local.lmsRefs?.some((ref) => ref.provider === connection.provider && ref.connectionId === connection.id && ref.externalId === course.externalId)) {
        score = 1;
        reasons.push("already linked");
      } else if (incomingCode && localCode && incomingCode === localCode) {
        score = 0.92;
        reasons.push("same course code");
      } else if (incomingName && localName && incomingName === localName) {
        score = 0.88;
        reasons.push("same course name");
      } else {
        const localTokens = new Set(localName.split(" ").filter((token) => token.length > 1));
        const union = new Set([...incomingTokens, ...localTokens]);
        const overlap = [...incomingTokens].filter((token) => localTokens.has(token)).length;
        score = union.size ? (overlap / union.size) * 0.78 : 0;
        if (overlap >= 2) reasons.push("similar course name");
      }
      if (course.term && local.term && identityText(course.term) === identityText(local.term)) {
        score += 0.06;
        reasons.push("same term");
      }
      if (local.autoCreated !== true) {
        score += 0.025;
        reasons.push("manual course preferred");
      }
      return { courseId: local.id, courseName: local.name, courseCode: local.code, score: Math.min(1, score), reasons };
    }).filter((candidate) => candidate.score >= 0.55).sort((a, b) => b.score - a.score).slice(0, 3);
    const top = candidates[0];
    const second = candidates[1];
    const confidence = !top
      ? "new"
      : top.score >= 0.9 && (!second || top.score - second.score >= 0.12)
        ? "exact"
        : top.score >= 0.72 && (!second || top.score - second.score >= 0.1)
          ? "likely"
          : "ambiguous";
    return {
      incoming: course,
      candidates,
      ...(confidence === "exact" || confidence === "likely" ? { suggestedCourseId: top?.courseId } : {}),
      confidence,
    };
  });
}

async function lmsRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetchWithTimeout(`${API_BASE}${path}`, {
    ...init,
    headers: await apiHeadersAsync({ "Content-Type": "application/json" }),
    cache: "no-store",
  }, 20_000);
  const data = await response.json().catch(() => null) as (T & { message?: string; error?: string }) | null;
  if (!response.ok) throw new Error(data?.message || data?.error || "school_connection_failed");
  return (data || {}) as T;
}

export async function fetchLmsProviders(): Promise<LmsProviderStatus[]> {
  const result = await lmsRequest<{ providers?: LmsProviderStatus[] }>("/api/lms/providers");
  return Array.isArray(result.providers) ? result.providers : [];
}

export async function fetchLmsConnections(): Promise<LmsConnection[]> {
  const result = await lmsRequest<LmsConnectionResponse>("/api/lms/connections");
  return normalizeLmsConnections(result.connections);
}

export async function createLmsConnection(input: { provider: LmsProvider; baseUrl: string; label?: string }): Promise<LmsConnectionResponse> {
  return lmsRequest<LmsConnectionResponse>("/api/lms/connections", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function syncLmsConnection(id: string): Promise<LmsSyncResponse> {
  return lmsRequest<LmsSyncResponse>(`/api/lms/connections/${encodeURIComponent(id)}/sync`, {
    method: "POST",
  });
}

export async function disconnectLmsConnection(id: string): Promise<void> {
  await lmsRequest<LmsConnectionResponse>(`/api/lms/connections/${encodeURIComponent(id)}`, { method: "DELETE" });
}
