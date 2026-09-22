#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import puppeteer from "puppeteer";
import { DEFAULT_STORE_LOCALE, getStoreLocale, localizeMarketingState, localizeScenes } from "./store-locales.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const STORE_LOCALE = process.env.MARKETING_LOCALE || DEFAULT_STORE_LOCALE;
const STORE_LOCALE_CONFIG = getStoreLocale(STORE_LOCALE);
const LOCALE_ROOT = STORE_LOCALE === DEFAULT_STORE_LOCALE
  ? __dirname
  : path.join(__dirname, "localized", STORE_LOCALE);
const OUT = path.join(LOCALE_ROOT, "out");
const RAW = path.join(OUT, "screens");
const FASTI_ICON = path.join(ROOT, "public", "app-icon.png");
const IOS_UPLOAD = path.join(LOCALE_ROOT, "ios-appstore-upload");
const IOS_65_UPLOAD = path.join(LOCALE_ROOT, "ios-65-appstore-upload");
const IPAD_UPLOAD = path.join(LOCALE_ROOT, "ipad-appstore-upload");
const PLAY_UPLOAD = path.join(LOCALE_ROOT, "playstore-upload");
const HOST = "127.0.0.1";
const PORT = Number(process.env.MARKETING_PORT || 4189);
const APP_URL = `http://${HOST}:${PORT}`;
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const DAY_MS = 24 * 60 * 60 * 1000;

const SCENES = localizeScenes([
  {
    id: "import",
    openImport: true,
    after: [{ click: STORE_LOCALE_CONFIG.navigation.review }],
    eyebrow: "Snap it, then confirm",
    title: "Snap your class schedule. Sorted in seconds.",
    subtitle: "Timetables, syllabi, PDFs, and rosters become real events.",
    accent: "#18e0c8",
    importReady: true,
  },
  {
    id: "today",
    tab: ["tour-global-bottom-tab-home", "Today"],
    eyebrow: "Day command center",
    title: "Your whole week, already handled",
    subtitle: "Classes, shifts, study blocks, and reminders stay in one calm view.",
    accent: "#7c5cff",
  },
  {
    id: "grades",
    tab: ["tour-global-bottom-tab-courses", "Workspace", "Courses"],
    after: [{ click: "tour-workspace-course-course-math" }, { click: "tour-workspace-action-grades" }],
    eyebrow: "AI grade tracking",
    title: "Know your grade before the final",
    subtitle: "Weighted assignments, live GPA, and what you need on what's left.",
    accent: "#c084fc",
  },
  {
    id: "leaderboard",
    tab: ["tour-global-bottom-tab-courses", "Workspace", "Courses"],
    after: [{ click: "tour-workspace-nav-leaderboard" }],
    eyebrow: "Study, ranked",
    title: "Turn studying into a competition",
    subtitle: "Earn XP for real work and climb the leaderboard against friends.",
    accent: "#fbbf24",
  },
  {
    id: "flashcards",
    tab: ["tour-global-bottom-tab-courses", "Workspace", "Courses"],
    after: [{ click: "tour-workspace-course-course-math" }, { click: "tour-workspace-action-flashcards" }, { click: "tour-flashcards-reveal" }],
    eyebrow: "AI study deck",
    title: "Flashcards made from your own syllabus",
    subtitle: "No searching decks online — Fasti builds them from your course content.",
    accent: "#ff6b9d",
  },
  {
    id: "calendar",
    tab: ["tour-global-bottom-tab-calendar", "Calendar"],
    after: [{ click: "tour-calendar-view-week" }],
    eyebrow: "Real weekly planning",
    title: "A full week, calmly tamed",
    subtitle: "Classes, shifts, gym, and study blocks stay readable across every day.",
    accent: "#38bdf8",
  },
  {
    id: "people",
    tab: ["tour-global-bottom-tab-people", "People"],
    eyebrow: "Study with your circle",
    title: "Plan with people you choose",
    subtitle: "Share only what matters, keep plans in sync, and stay in control.",
    accent: "#38bdf8",
    people: true,
  },
  {
    id: "money",
    tab: ["tour-global-bottom-tab-courses", "Workspace", "Courses"],
    after: [{ click: "tour-workspace-nav-money" }],
    eyebrow: "Pay forecasting",
    title: "Know what your shifts pay",
    subtitle: "Track shifts, take-home pay, expenses, goals, and paydays from your schedule.",
    accent: "#4ade80",
  },
  {
    // record-app.mjs only reads `id` (for fixture selection via baseState(scene)) and
    // `?marketingScene=` in the URL; navigation itself is driven entirely by the flow's own
    // tap/scroll actions. tab/eyebrow/title/subtitle/accent below are for the screenshot
    // capture path, kept for consistency with the other entries even though this reel flow
    // doesn't read them.
    id: "workspace-semesters",
    tab: ["tour-global-bottom-tab-courses", "Workspace", "Courses"],
    eyebrow: "Every semester, kept",
    title: "Your whole degree, not just this term",
    subtitle: "Past semesters stay exactly as you left them — switch back anytime.",
    accent: "#f5a623",
  },
], STORE_LOCALE);

const APP_DEVICES = {
  iphone: { width: 430, height: 932, dpr: 3, safeTop: 54, safeBottom: 28 },
  ipad: { width: 1032, height: 1376, dpr: 2, safeTop: 24, safeBottom: 20 },
  android: { width: 412, height: 915, dpr: 2.75, safeTop: 30, safeBottom: 22 },
};

const OUTPUTS = [
  { name: "appstore-69", platform: "iphone", width: 1320, height: 2868 },
  { name: "appstore-65", platform: "iphone", width: 1242, height: 2688 },
  { name: "appstore-ipad-13", platform: "ipad", width: 2064, height: 2752 },
  { name: "play-phone", platform: "android", width: 1080, height: 1920 },
];

const CAPTURE_PLATFORMS = (process.env.MARKETING_CAPTURE_PLATFORMS || Object.keys(APP_DEVICES).join(","))
  .split(",")
  .map((value) => value.trim())
  .filter((value) => Object.hasOwn(APP_DEVICES, value));
const REQUESTED_SCENE_IDS = (process.env.MARKETING_CAPTURE_SCENES || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const CAPTURE_SCENES = REQUESTED_SCENE_IDS.length
  ? SCENES.filter((scene) => REQUESTED_SCENE_IDS.includes(scene.id))
  : SCENES;
const PARTIAL_CAPTURE = REQUESTED_SCENE_IDS.length > 0;

const APPLE_UPLOAD_NAMES = [
  "01-import-schedule.png",
  "02-today-dashboard.png",
  "03-grades-gpa.png",
  "04-leaderboard.png",
  "05-flashcards.png",
  "06-week-calendar.png",
  "07-people-sharing.png",
  "08-money-forecast.png",
];

const PLAY_UPLOAD_NAMES = APPLE_UPLOAD_NAMES;

function iso(offset = 0) {
  const d = new Date(Date.now() + offset * DAY_MS);
  const local = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  return [
    local.getFullYear(),
    String(local.getMonth() + 1).padStart(2, "0"),
    String(local.getDate()).padStart(2, "0"),
  ].join("-");
}

function monthKey() {
  return iso(0).slice(0, 7);
}

function ts(offsetDays = 0) {
  return Date.now() + offsetDays * DAY_MS;
}

function ev(id, title, category, offset, start, end, extra = {}) {
  return {
    id,
    title,
    category,
    date: iso(offset),
    start,
    end,
    recurrence: "none",
    ...extra,
  };
}

function demoEvents() {
  const semesterEnd = iso(92);
  return [
    ev("evt-sun-study", "Sunday planning reset", "school", -4, "10:00", "11:30", {
      importLabel: "Study plan",
      notes: "Plan the week before classes start.",
    }),
    ev("evt-sun-shift", "Brunch shift", "work", -4, "12:00", "16:00", {
      location: "Mile End Cafe",
      importLabel: "Cafe schedule",
      workProfileId: "job-cafe",
      payRate: 18.5,
      commission: 18,
    }),
    ev("evt-sun-gym", "Gym reset", "fitness", -4, "17:00", "18:00", { location: "Campus gym" }),
    ev("evt-mon-math", "MATH 240 Lecture", "school", -3, "09:00", "10:15", {
      location: "Hall Building B-142",
      importLabel: "Fall timetable",
      courseId: "course-math",
      courseComponent: "lecture",
      recurrence: "weekly",
      recurrenceEnd: semesterEnd,
    }),
    ev("evt-mon-study", "Linear algebra problem set", "school", -3, "11:00", "12:30", {
      courseId: "course-math",
      courseItemId: "item-math-problem-set",
    }),
    ev("evt-mon-tutor", "Tutoring client", "work", -3, "16:00", "18:00", {
      location: "Library study room",
      importLabel: "Tutoring",
      workProfileId: "job-tutor",
      payRate: 30,
      commission: 10,
    }),
    ev("evt-tue-chem", "CHEM 101 Lab", "school", -2, "10:00", "12:00", {
      location: "Science Lab 2",
      importLabel: "Fall timetable",
      courseId: "course-chem",
      courseComponent: "lab",
      recurrence: "weekly",
      recurrenceEnd: semesterEnd,
    }),
    ev("evt-tue-shift", "Cafe shift", "work", -2, "14:00", "19:00", {
      location: "Mile End Cafe",
      importLabel: "Cafe schedule",
      workProfileId: "job-cafe",
      payRate: 18.5,
      commission: 22,
    }),
    ev("evt-tue-review", "Chem quiz review", "school", -2, "20:00", "21:00", {
      courseId: "course-chem",
      courseItemId: "item-chem-quiz",
    }),
    ev("evt-wed-psych", "PSYC 210 Seminar", "school", -1, "09:30", "10:45", {
      location: "Arts W-215",
      importLabel: "Fall timetable",
      courseId: "course-psych",
      courseComponent: "seminar",
    }),
    ev("evt-wed-office", "Office hours", "school", -1, "13:00", "13:45", {
      location: "Online",
      importLabel: "Fall timetable",
      courseId: "course-math",
    }),
    ev("evt-wed-shift", "Dinner shift", "work", -1, "17:00", "22:00", {
      location: "Mile End Cafe",
      importLabel: "Cafe schedule",
      workProfileId: "job-cafe",
      payRate: 18.5,
      commission: 26,
    }),
    ev("evt-rent", "Rent due", "personal", 0, "08:00", "08:00", { allDay: true, reminder: true, priority: "important" }),
    ev("evt-math-lec", "MATH 240 Lecture", "school", 0, "09:00", "10:15", {
      location: "Hall Building B-142",
      importLabel: "Fall timetable",
      courseId: "course-math",
      courseComponent: "lecture",
      courseSection: "L01",
      recurrence: "weekly",
      recurrenceEnd: semesterEnd,
      notes: "Linear algebra lecture.",
    }),
    ev("evt-chem-lab", "CHEM 101 Lab", "school", 0, "10:30", "12:00", {
      location: "Science Lab 2",
      importLabel: "Fall timetable",
      courseId: "course-chem",
      courseComponent: "lab",
      courseSection: "B",
      recurrence: "weekly",
      recurrenceEnd: semesterEnd,
      notes: "Bring lab notebook.",
    }),
    ev("evt-cafe", "Cafe shift", "work", 0, "13:00", "18:00", {
      location: "Mile End Cafe",
      importLabel: "Cafe schedule",
      workProfileId: "job-cafe",
      payRate: 18.5,
      actualPayReceived: 73,
      recurrence: "weekly",
      recurrenceEnd: iso(56),
    }),
    ev("evt-gym", "Gym reset", "fitness", 0, "19:00", "20:00", { location: "Campus gym" }),
    ev("evt-study", "Midterm review block", "school", 0, "20:30", "21:30", {
      courseId: "course-chem",
      courseItemId: "item-chem-midterm",
      notes: "Practice problems and flashcards.",
    }),
    ev("evt-psych", "PSYC 210 Seminar", "school", 1, "11:00", "12:15", {
      location: "Arts W-215",
      importLabel: "Fall timetable",
      courseId: "course-psych",
      courseComponent: "seminar",
      recurrence: "weekly",
      recurrenceEnd: semesterEnd,
    }),
    ev("evt-tutor", "Tutoring client", "work", 1, "16:00", "18:00", {
      location: "Library study room",
      importLabel: "Tutoring",
      workProfileId: "job-tutor",
      payRate: 30,
      commission: 15,
    }),
    ev("evt-project", "Group project check-in", "school", 2, "14:00", "15:00", {
      courseId: "course-math",
      courseItemId: "item-math-project",
      location: "Zoom",
    }),
    ev("evt-cafe-fri", "Cafe shift", "work", 2, "17:00", "22:00", {
      location: "Mile End Cafe",
      importLabel: "Cafe schedule",
      workProfileId: "job-cafe",
      payRate: 18.5,
      commission: 20,
    }),
    ev("evt-run", "Long run", "fitness", 3, "09:30", "10:30", { location: "Canal path" }),
    ev("evt-reading", "PSYC reading sprint", "school", 4, "15:00", "16:30", {
      courseId: "course-psych",
      courseItemId: "item-psych-reading",
    }),
    ev("evt-family", "Family dinner", "family", 4, "18:30", "20:30", { location: "Home" }),
    ev("evt-exam", "CHEM 101 Midterm", "school", 7, "10:00", "12:00", {
      location: "Science Auditorium",
      courseId: "course-chem",
      courseItemId: "item-chem-midterm",
      priority: "urgent",
    }),
    ev("evt-paper", "MATH project due", "school", 10, "17:00", "17:00", {
      reminder: true,
      courseId: "course-math",
      courseItemId: "item-math-project",
      priority: "important",
    }),
  ];
}

function demoCourses() {
  return [
    {
      id: "course-math",
      code: "MATH 240",
      name: "Linear Algebra",
      term: "Fall 2026",
      color: "#7c5cff",
      priority: "high",
      weeklyStudyHours: 6,
      instructor: "Dr. Nguyen",
      location: "Hall Building B-142",
      autoCreated: true,
      category: { subject: "Math", level: "Intermediate" },
      categorySource: "ai",
      gradeTarget: "90%",
      createdAt: ts(-8),
      updatedAt: ts(-1),
    },
    {
      id: "course-chem",
      code: "CHEM 101",
      name: "General Chemistry",
      term: "Fall 2026",
      color: "#18e0c8",
      priority: "high",
      weeklyStudyHours: 5,
      instructor: "Prof. Alvarez",
      location: "Science Lab 2",
      autoCreated: true,
      category: { subject: "Chemistry", level: "Intro" },
      categorySource: "ai",
      createdAt: ts(-8),
      updatedAt: ts(-1),
    },
    {
      id: "course-psych",
      code: "PSYC 210",
      name: "Cognitive Psychology",
      term: "Fall 2026",
      color: "#ff6b9d",
      priority: "normal",
      weeklyStudyHours: 4,
      instructor: "Dr. Patel",
      autoCreated: true,
      createdAt: ts(-7),
      updatedAt: ts(-1),
    },
    // Past semester, kept intact — this is what the "multi-semester" reel demonstrates:
    // an old term is never deleted, just switched away from.
    {
      id: "course-stats-past",
      code: "STAT 250",
      name: "Intro Statistics",
      term: "Winter 2026",
      color: "#f5a623",
      priority: "normal",
      weeklyStudyHours: 3,
      instructor: "Dr. Okafor",
      autoCreated: true,
      createdAt: ts(-210),
      updatedAt: ts(-140),
    },
  ];
}

function demoCourseSources() {
  return [
    {
      id: "src-math-syllabus",
      courseId: "course-math",
      type: "syllabus",
      title: "MATH 240 syllabus",
      fileName: "math240-syllabus.pdf",
      rawText: "MATH 240 - Linear Algebra. Topics: vector spaces, linear independence, matrix transformations, eigenvalues and eigenvectors, diagonalization, orthogonality, and inner product spaces. Weekly problem sets, a midterm on eigenvalues, and a final project on vector space applications.",
      createdAt: ts(-5),
    },
    { id: "src-chem-syllabus", courseId: "course-chem", type: "syllabus", title: "CHEM 101 syllabus", fileName: "chem101-outline.pdf", createdAt: ts(-5) },
    { id: "src-psych-reading", courseId: "course-psych", type: "readingList", title: "Reading list", fileName: "psyc210-readings.txt", createdAt: ts(-4) },
  ];
}

function demoCourseItems() {
  return [
    { id: "item-chem-midterm", courseId: "course-chem", sourceId: "src-chem-syllabus", type: "exam", title: "Midterm 1", date: iso(7), start: "10:00", end: "12:00", confidence: 0.94, status: "approved", createdEventIds: ["evt-exam"], createdAt: ts(-4) },
    { id: "item-math-project", courseId: "course-math", sourceId: "src-math-syllabus", type: "deadline", title: "Vector spaces project", date: iso(10), start: "17:00", end: "17:00", confidence: 0.89, status: "approved", createdEventIds: ["evt-paper"], weight: "50%", createdAt: ts(-4) },
    { id: "item-psych-reading", courseId: "course-psych", sourceId: "src-psych-reading", type: "reading", title: "Chapter 6 reading", date: iso(4), start: "15:00", end: "16:30", confidence: 0.82, status: "approved", createdEventIds: ["evt-reading"], createdAt: ts(-3) },
    { id: "item-math-quiz", courseId: "course-math", sourceId: "src-math-syllabus", type: "quiz", title: "Eigenvalues quiz", date: iso(14), start: "09:00", end: "09:30", confidence: 0.78, status: "needsReview", weight: "20%", score: "78%", createdAt: ts(-3) },
    { id: "item-chem-lab-report", courseId: "course-chem", sourceId: "src-chem-syllabus", type: "deadline", title: "Lab report 2", date: iso(12), start: "23:00", end: "23:00", confidence: 0.91, status: "approved", createdAt: ts(-3) },
    { id: "item-math-ps1", courseId: "course-math", sourceId: "src-math-syllabus", type: "deadline", title: "Problem set 1", date: iso(-14), start: "18:00", end: "18:00", confidence: 0.95, status: "approved", weight: "15%", score: "95%", createdAt: ts(-6) },
    { id: "item-math-problem-set", courseId: "course-math", sourceId: "src-math-syllabus", type: "deadline", title: "Problem set 3", date: iso(5), start: "18:00", end: "18:00", confidence: 0.93, status: "approved", createdEventIds: ["evt-mon-study"], weight: "15%", score: "88%", createdAt: ts(-2) },
    { id: "item-chem-quiz", courseId: "course-chem", sourceId: "src-chem-syllabus", type: "quiz", title: "Stoichiometry quiz", date: iso(6), start: "09:30", end: "10:00", confidence: 0.86, status: "approved", createdEventIds: ["evt-tue-review"], createdAt: ts(-2) },
    { id: "item-psych-paper", courseId: "course-psych", sourceId: "src-psych-reading", type: "deadline", title: "Reflection paper", date: iso(15), start: "18:00", end: "18:00", confidence: 0.74, status: "needsReview", createdAt: ts(-1) },
  ];
}

/** uid "" matches the unauthenticated marketing harness's myUid, so this row renders
 *  highlighted as "you" without needing a real signed-in Firebase user. */
function demoLeaderboardEntries() {
  return [
    { uid: "lb-1", displayName: "Priya Kapoor", handle: "priya.k", totalXp: 2140 },
    { uid: "lb-2", displayName: "Marcus Webb", handle: "marcusw", totalXp: 1985 },
    { uid: "lb-3", displayName: "Lena Fischer", handle: "lena.f", totalXp: 1820 },
    { uid: "", displayName: "Alex Chen", handle: "alexplans", totalXp: 1705 },
    { uid: "lb-5", displayName: "Diego Ramos", handle: "diegor", totalXp: 1640 },
    { uid: "lb-6", displayName: "Noor Haddad", handle: "noorh", totalXp: 1512 },
    { uid: "lb-7", displayName: "Jayden Cole", handle: "jaydenc", totalXp: 1390 },
    { uid: "lb-8", displayName: "Mei Ling", handle: "mei.ling", totalXp: 1265 },
  ];
}

function demoFlashcards() {
  return [
    { id: "fc-1", type: "flashcard", prompt: "What defines a vector space?", answer: "A set closed under vector addition and scalar multiplication that satisfies the eight vector space axioms.", topic: "Vector spaces", timesCorrect: 0, timesSeen: 0, createdAt: ts(0) },
    { id: "fc-2", type: "multipleChoice", prompt: "Which of these is a linear transformation?", answer: "T(x, y) = (2x, 3y)", choices: ["T(x, y) = (2x, 3y)", "T(x, y) = (x^2, y)", "T(x, y) = (x + 1, y)", "T(x, y) = (xy, x)"], topic: "Linear transformations", timesCorrect: 0, timesSeen: 0, createdAt: ts(0) },
    { id: "fc-3", type: "flashcard", prompt: "An eigenvector v of matrix A satisfies which equation?", answer: "Av = λv, for some scalar eigenvalue λ.", topic: "Eigenvalues", timesCorrect: 0, timesSeen: 0, createdAt: ts(0) },
    { id: "fc-4", type: "shortAnswer", prompt: "What does it mean for a matrix to be diagonalizable?", answer: "It can be written as A = PDP⁻¹, where D is diagonal and P's columns are eigenvectors of A.", topic: "Diagonalization", timesCorrect: 0, timesSeen: 0, createdAt: ts(0) },
    { id: "fc-5", type: "flashcard", prompt: "Two vectors are orthogonal when...", answer: "Their dot product equals zero.", topic: "Orthogonality", timesCorrect: 0, timesSeen: 0, createdAt: ts(0) },
  ];
}

function demoExpenses() {
  return [
    { id: "exp-rent", title: "Rent share", amount: 280, category: "housing", date: iso(-2), recurring: "monthly", flow: "expense", essential: true },
    { id: "exp-groceries", title: "Groceries", amount: 54, category: "groceries", date: iso(0), recurring: "weekly", flow: "expense", essential: true },
    { id: "exp-transit", title: "Transit top-up", amount: 28, category: "transport", date: iso(-1), recurring: "monthly", flow: "expense", essential: true },
    { id: "exp-coffee", title: "Coffee with Sam", amount: 9, category: "coffee", date: iso(1), recurring: "none", flow: "expense" },
    { id: "inc-scholarship", title: "Scholarship refund", amount: 240, category: "refund", date: iso(2), recurring: "none", flow: "income" },
    { id: "inc-tip-out", title: "Weekend tips", amount: 86, category: "tips", date: iso(1), recurring: "none", flow: "income" },
  ];
}

function readyImportJob() {
  return {
    id: "import-fall",
    label: "Fall timetable photo",
    category: "school",
    recurrence: "weekly",
    kind: "schedule",
    variation: "a",
    reminderLeadMinutes: 30,
    startDate: iso(0),
    endDate: iso(92),
    sourcePreviewRows: [
      ["MON", "MATH 240", "9:00 AM", "Hall B-142"],
      ["MON", "CHEM 101", "10:30 AM", "Science Lab 2"],
      ["TUE", "PSYC 210", "11:00 AM", "Arts W-215"],
    ],
    createdAt: ts(-1),
    status: "ready",
    dismissed: true,
    results: [
      { title: "MATH 240 Lecture", category: "school", date: iso(0), start: "09:00", end: "10:15", location: "Hall B-142", recurrence: "weekly", confidence: 0.96, _selected: true },
      { title: "CHEM 101 Lab", category: "school", date: iso(0), start: "10:30", end: "12:00", location: "Science Lab 2", recurrence: "weekly", confidence: 0.91, _selected: true },
      { title: "PSYC 210 Seminar", category: "school", date: iso(1), start: "11:00", end: "12:15", location: "Arts W-215", recurrence: "weekly", confidence: 0.88, _selected: true },
      { title: "Office hours", category: "school", date: iso(2), start: "15:30", end: "16:00", location: "Online", recurrence: "weekly", confidence: 0.79, _selected: true },
      { title: "CHEM 101 Midterm", category: "school", date: iso(7), start: "10:00", end: "12:00", location: "Science Auditorium", recurrence: "none", confidence: 0.84, _selected: true },
    ],
  };
}

function uploadingImportJob() {
  return {
    id: "import-work-roster",
    label: "Work roster PDF",
    category: "work",
    source: "file",
    recurrence: "weekly",
    startDate: iso(0),
    endDate: iso(56),
    indefinite: false,
    kind: "schedule",
    variation: "a",
    reminderLeadMinutes: 30,
    createdAt: ts(0),
    status: "uploading",
    resumable: true,
    serverJobId: "demo-background-job",
    attempts: 1,
    lastStartedAt: ts(0),
  };
}

function fixedEvent(id, title, category, date, start, end, extra = {}) {
  return {
    id,
    title,
    category,
    date,
    start,
    end,
    recurrence: "none",
    ...extra,
  };
}

function plannerUpdateChangeSet() {
  const tue = iso(1);
  const thu = iso(3);
  const beforeByDate = {
    [tue]: [
      fixedEvent("tu-eng-top", "ENGR 213 LEC", "school", tue, "09:00", "09:50"),
      fixedEvent("tu-eng", "ENGR 213 LEC", "school", tue, "10:00", "11:30"),
      fixedEvent("tu-work", "BX286", "work", tue, "14:00", "18:00", { location: "1500 McGill College" }),
    ],
    [thu]: [
      fixedEvent("th-eng-top", "ENGR 213 LEC", "school", thu, "09:00", "09:50"),
      fixedEvent("th-eng", "ENGR 213 LEC", "school", thu, "10:00", "11:30"),
      fixedEvent("th-work", "BX286", "work", thu, "14:00", "18:00", { location: "1500 McGill College" }),
    ],
  };
  const afterByDate = {
    [tue]: [
      ...beforeByDate[tue],
      fixedEvent("tu-study", "ENGR 213 study", "school", tue, "12:00", "13:30", { notes: "Added by Planner" }),
    ],
    [thu]: [
      ...beforeByDate[thu],
      fixedEvent("th-study", "ENGR 213 study", "school", thu, "12:00", "13:30", { notes: "Added by Planner" }),
    ],
  };
  return {
    id: "cs-planner-study",
    ts: ts(0),
    label: "Calendar update",
    affectedDates: [tue, thu],
    beforeByDate,
    afterByDate,
    before: [],
    addedIds: ["tu-study", "th-study"],
  };
}

function peopleHubDemoProfile() {
  return { uid: "marketing-alex", displayName: "Alex Chen", handle: "alexplans", discoverableByHandle: true };
}

const SAMIRA_PROFILE = { uid: "marketing-sam", displayName: "Samira Patel", handle: "samira.p", discoverableByHandle: true };
const SAMIRA_CHAT_ID = "marketing-alex_marketing-sam";

/** A real, believable DM thread — the payoff of the classmate-sharing concept
 *  isn't the share sheet, it's Samira actually knowing when you're both free. */
function samiraChatThread() {
  return {
    chatId: SAMIRA_CHAT_ID,
    kind: "dm",
    memberUids: ["marketing-alex", SAMIRA_PROFILE.uid],
    lastMessageAt: new Date(ts(0)).toISOString(),
    lastMessagePreview: "yes let's do right after lab",
    profiles: [SAMIRA_PROFILE],
    unread: 0,
  };
}

function samiraChatMessages() {
  const at = (minutesAgo) => new Date(ts(0) - minutesAgo * 60_000).toISOString();
  return [
    { id: "sam-msg-4", chatId: SAMIRA_CHAT_ID, senderUid: "marketing-alex", type: "text", text: "yes let's do right after lab", ts: at(1) },
    { id: "sam-msg-3", chatId: SAMIRA_CHAT_ID, senderUid: SAMIRA_PROFILE.uid, type: "text", text: "want to go over it together after Tuesday's lab?", ts: at(3) },
    { id: "sam-msg-2", chatId: SAMIRA_CHAT_ID, senderUid: SAMIRA_PROFILE.uid, type: "text", text: "oh perfect, I can see we're both free right after", ts: at(5) },
    { id: "sam-msg-1", chatId: SAMIRA_CHAT_ID, senderUid: "marketing-alex", type: "text", text: "just shared my Chem 101 plan with you for the project", ts: at(7) },
  ];
}

function peopleHubDemoData() {
  const sam = { uid: "marketing-sam", displayName: "Samira Patel", handle: "samira.p", discoverableByHandle: true };
  const noah = { uid: "marketing-noah", displayName: "Noah Williams", handle: "noahw", discoverableByHandle: true };
  const maya = { uid: "marketing-maya", displayName: "Maya Laurent", handle: "mayal", discoverableByHandle: true };
  const createdAt = new Date(ts(-6)).toISOString();
  const updatedAt = new Date(ts(-1)).toISOString();
  return {
    connections: [
      { pairId: "pair-sam", otherUid: sam.uid, status: "accepted", profile: sam },
      { pairId: "pair-noah", otherUid: noah.uid, status: "accepted", profile: noah },
      { pairId: "pair-maya", otherUid: maya.uid, status: "accepted", profile: maya },
    ],
    shares: {
      ok: true,
      owned: [
        {
          // Samira's existing share is deliberately narrow (social only, not school/work):
          // the classmate-sharing recording taps "Share event" on a real school event and
          // picks Samira, and that only reads as a genuine new share if her existing grant
          // doesn't already cover it. If this ever needs to cover school again, re-check the
          // classmate-sharing flow in record-app.mjs for the "Shared with Samira Patel" text
          // collision that motivated the split (every school event's card would match the
          // "Samira Patel" tap target, not just the one actually selected).
          shareId: "share-sam", ownerUid: "marketing-alex", audience: { type: "user", uids: [sam.uid] }, filter: { categories: ["social"] },
          permissions: { edit: true, del: false }, autoSync: true, status: "active", rev: 3, eventCount: 5, createdAt, updatedAt, recipientProfiles: [sam],
        },
        {
          shareId: "share-noah", ownerUid: "marketing-alex", audience: { type: "user", uids: [noah.uid] }, filter: { categories: ["school", "work"] },
          permissions: { edit: false, del: false }, autoSync: true, status: "active", rev: 2, eventCount: 12, createdAt, updatedAt, recipientProfiles: [noah],
        },
      ],
      received: [
        {
          shareId: "share-maya", ownerUid: maya.uid, audience: { type: "user", uids: ["marketing-alex"] }, filter: { categories: ["school"] },
          permissions: { edit: false, del: false }, autoSync: true, status: "active", rev: 1, eventCount: 8, createdAt, updatedAt, ownerProfile: maya, offerStatus: "accepted",
        },
      ],
    },
  };
}

function baseState(scene) {
  const subscription = { tier: "pro", interval: "monthly", startedAt: ts(-8), renewsAt: ts(24), status: "active", source: "debug" };
  const plannerUpdate = scene.plannerUpdate ? plannerUpdateChangeSet() : null;
  const todayCards = scene.commuteFocus
    ? ["commute", "upnext", "pay", "money"]
    : ["ring", "upnext", "commute", "money", "weekhealth", "pay", "study"];
  return localizeMarketingState({
    onboarded: true,
    onboardedAt: ts(-5),
    tourSeen: true,
    areas: ["school", "work", "fitness", "personal"],
    persona: "studentJob",
    // Opens on the current semester, matching what a real returning student sees — the
    // past-semester course (STAT 250, Winter 2026) stays reachable via the picker without
    // being on screen by default in every other flow.
    activeTerm: "Fall 2026",
    activeTermInitialized: true,
    confirmedTerms: ["Fall 2026", "Winter 2026"],
    userProfile: { name: "Alex Chen", region: STORE_LOCALE_CONFIG.region },
    goals: { sleepTarget: 7.5, maxWorkHours: 24, studyTarget: 18, wage: 18.5, commuteBuffer: 25, commuteMethod: "transit" },
    events: demoEvents().map((event) => event.id === "evt-rent" ? { ...event, allDay: false, reminder: false, end: "08:15" } : event),
    expenses: demoExpenses(),
    debts: [
      { id: "debt-card", kind: "credit_card", name: "Student Visa", balance: 640, apr: 19.9, minPayment: 35, monthlyBudget: 95, dueDay: 22, createdAt: ts(-40), updatedAt: ts(-2) },
    ],
    userGoals: [
      { id: "goal-trip", kind: "money", title: "Montreal trip fund", emoji: "$", targetAmount: 900, savedAmount: 360, deadline: iso(45), destination: "Montreal", createdAt: ts(-12) },
      { id: "goal-study", kind: "event", title: "Study 4 nights a week", emoji: "A+", startDate: iso(-10), cadence: "weekly", createdAt: ts(-10) },
    ],
    importJobs: scene.importReady
      ? [readyImportJob()]
      : scene.backgroundImport
        ? [
            uploadingImportJob(),
            {
              ...readyImportJob(),
              id: "import-fall-ready",
              label: "Fall timetable photo",
              createdAt: ts(-1),
              status: "ready",
            },
          ]
        : [],
    courses: demoCourses(),
    courseSources: demoCourseSources(),
    courseItems: demoCourseItems(),
    flashcards: scene.id === "flashcards"
      ? demoFlashcards().map((card) => ({ ...card, courseId: "course-math", sourceId: "src-math-syllabus" }))
      : [],
    courseImports: [],
    earnedBadges: [
      { id: "course:course-math:75", kind: "course_75", courseId: "course-math", earnedAt: ts(-3) },
      { id: "course:course-chem:50", kind: "course_50", courseId: "course-chem", earnedAt: ts(-2) },
      { id: "streak:7", kind: "streak_7", earnedAt: ts(-1) },
    ],
    pendingCalMatches: [],
    dismissedMatchKeys: [],
    tier: "pro",
    promo: null,
    // Store screenshots must show the advertised product surface, not a transient
    // once-per-day discovery modal. This only exists in the isolated marketing fixture.
    whatsNewEnabled: false,
    whatsNewLastShownDate: iso(0),
    language: STORE_LOCALE_CONFIG.appLanguage,
    languageAuto: false,
    themeMode: "light",
    accent: "default",
    mapsProvider: "auto",
    usage: { month: monthKey(), uploads: 2, aiAsks: 4 },
    comments: [
      { id: "comment-1", text: "Move one study block earlier if lab runs long.", author: "ai", ts: ts(-1) },
    ],
    links: [],
    history: plannerUpdate ? [plannerUpdate] : [],
    syllabi: {
      "chem 101": "Midterm 1, lab report 2, and weekly readings.",
      "math 240": "Linear systems, vector spaces, eigenvalues, and project milestones.",
    },
    checkIns: [
      { date: iso(-1), ts: ts(-1), answers: { energy: 4, stress: 2, focus: 4, note: "Good rhythm." } },
    ],
    chatMessages: scene.plannerUpdate
      ? [
          { id: "chat-planner-user", role: "user", text: "If there’s a one-hour free time between work and school, add a study session there." },
          {
            id: "chat-planner-assistant",
            role: "assistant",
            text: "I’ve added two one-hour study sessions for you: Tuesday and Thursday from 12 PM to 1:30 PM. Your schedule is already packed, so keep an eye on your overall load.",
            changeSetId: plannerUpdate.id,
          },
        ]
      : scene.id === "planner"
      ? [
          { id: "chat-1", role: "user", text: "Can you make room to study before the CHEM midterm?" },
          { id: "chat-2", role: "assistant", text: "I found two useful openings without touching your cafe shift. Use tonight after gym for formulas, then Thursday morning for practice problems." },
          { id: "chat-3", role: "user", text: "Keep Friday night free if possible." },
          { id: "chat-4", role: "assistant", text: "Done. Friday stays protected, and the heavier review moves to Thursday while your commute buffer stays intact." },
        ]
      : [],
    subscription,
    notifPrefs: { enabled: true, eventReminders: true, leadMinutes: 30, dailyCheckin: true, checkinHour: 20, morningSummary: true, summaryHour: 7, predayReminders: true, predayHour: 20 },
    calendarSync: { enabled: true, auto: true, lastSync: ts(-1) },
    investmentProfile: {
      currentWealth: 1200,
      payRegion: "canada",
      customPayCutPct: 21,
      payImportLabels: ["Cafe schedule", "Tutoring"],
      workProfiles: [
        { id: "job-cafe", name: "Cafe", color: "#18e0c8", wage: 18.5, sourceLabels: ["Cafe schedule"], active: true },
        { id: "job-tutor", name: "Tutoring", color: "#a78bfa", wage: 30, sourceLabels: ["Tutoring"], active: true },
      ],
      paySchedule: { enabled: true, frequency: "biweekly", anchorDate: iso(-5), semiDays: [15, 31], monthlyDay: 31, lagDays: 3 },
      monthlyBudget: 1800,
      investPayPct: 12,
      investCommissionPct: 50,
      annualReturnPct: 6,
      years: 5,
      updatedAt: ts(-1),
    },
    featurePrompts: { "smart-reminders-after-value": true, "aha-paywall": true },
    retention: {
      completedActionIds: ["ret:confirm-today", "ret:widgets"],
      dismissedActionIds: [],
      streakDates: [iso(0), iso(-1), iso(-2), iso(-3)],
      lastActionAt: ts(-1),
    },
    lastOpenedAt: ts(0),
    widgetOrder: ["health", "today", "next", "ring", "study", "pay", "ask"],
    todayCards: scene.id === "today" ? ["upnext"] : todayCards,
    todayCardsVersion: 2,
    // People/sharing is always seeded, not just for the "people" scene: any flow may need
    // to navigate there (e.g. classmate-sharing goes Calendar -> event -> Share -> People ->
    // chat), and a flow silently missing the People tab in its bottom bar is a hard-to-spot
    // failure (tap "People" just reports MISS with no obvious cause).
    bottomTabs: ["home", "calendar", "courses", "people", "assistant"],
    sharingConfig: {
      ok: true,
      sharing: { enabled: true, chat: true, groups: true, proposals: true, plannerChat: true, icsFeed: true },
      limits: { maxRecipientsPerShare: 12, maxEventsPerShare: 250, maxActiveSharesFree: 1 },
    },
    sharingConfigFetchedAt: ts(0),
    seenFlows: { "people-profile-setup": true },
    peopleHubData: peopleHubDemoData(),
    mapsSheetLocation: null,
    retentionLaunchActionId: null,
  }, STORE_LOCALE);
}

async function canFetch(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(600) });
    return res.ok;
  } catch {
    return false;
  }
}

async function startVite() {
  if (await canFetch(APP_URL)) {
    console.log(`Using existing app server at ${APP_URL}`);
    return null;
  }
  console.log(`Starting Vite at ${APP_URL} for ${STORE_LOCALE}`);
  const child = spawn("npx", ["vite", "--host", HOST, "--port", String(PORT), "--strictPort"], {
    cwd: ROOT,
    env: { ...process.env, BROWSER: "none", VITE_WEB_APP_REQUIRES_CLOUD_SYNC: "false" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => process.stdout.write(chunk));
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));

  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await canFetch(APP_URL)) return child;
    await sleep(250);
  }
  child.kill("SIGTERM");
  throw new Error(`Vite did not start at ${APP_URL}`);
}

async function launchBrowser() {
  const opts = {
    headless: "new",
    args: [
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--disable-dev-shm-usage",
      "--font-render-hinting=none",
    ],
  };
  try {
    await fs.access(CHROME);
    opts.executablePath = CHROME;
  } catch {
    // Let Puppeteer fall back to its bundled browser if Chrome is not at the macOS path.
  }
  return puppeteer.launch(opts);
}

async function captureScreen(browser, scene, platform) {
  const device = APP_DEVICES[platform];
  const page = await browser.newPage();
  const state = baseState(scene);
  await page.setViewport({
    width: device.width,
    height: device.height,
    deviceScaleFactor: device.dpr,
    isMobile: true,
    hasTouch: true,
  });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await installRequestStubs(page, STORE_LOCALE);
  await page.evaluateOnNewDocument((persisted) => {
    window.localStorage.clear();
    window.localStorage.setItem("smartschedule-v1", JSON.stringify({ state: persisted, version: 0 }));
  }, state);
  await page.goto(`${APP_URL}/?marketingScene=${scene.id}&platform=${platform}`, { waitUntil: "networkidle0" });
  await page.addStyleTag({
    content: `
      :root {
        --safe-top: ${device.safeTop}px !important;
        --safe-bottom: ${device.safeBottom}px !important;
        --app-shell-max: 100vw !important;
      }
      #root { max-width: none !important; width: 100vw !important; }
      * {
        animation-duration: 0.001ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.001ms !important;
        caret-color: transparent !important;
      }
      ${scene.commuteFocus ? `
      [data-tour="tour-home-retention-card"] {
        display: none !important;
      }
      ` : ""}
      ${scene.id === "flashcards" ? `
      /* FlashcardReview's dialog header uses env(safe-area-inset-top) directly instead of
         the app's --safe-top variable. Headless Chrome has no real notch, so env() resolves
         to 0 here and the header collides with the device frame's simulated notch overlay —
         this override only affects this capture harness, not the real native app. */
      [role="dialog"] > div {
        padding-top: ${device.safeTop}px !important;
      }
      ` : ""}
    `,
  });
  await page.evaluate(() => document.fonts?.ready);
  await sleep(1800);

  if (scene.tab) await clickAnyControl(page, Array.isArray(scene.tab) ? scene.tab : [scene.tab]);
  for (const step of scene.after || []) {
    if (step.click) await clickAnyControl(page, Array.isArray(step.click) ? step.click : [step.click]);
  }
  await page.evaluate((scrollTop) => {
    document.querySelector(".app-main-scroll")?.scrollTo({ top: scrollTop, left: 0, behavior: "instant" });
  }, scene.commuteFocus ? 210 : 0);
  await sleep(600);
  // The flashcard reveal is a JS-driven (motion/react) 3D flip, not a CSS transition, so the
  // global reduced-motion/transition-duration override above doesn't shorten it — give it a
  // beat to finish or the capture lands mid-flip.
  if (scene.id === "flashcards") await sleep(500);

  const file = path.join(RAW, `${platform}-${String(SCENES.indexOf(scene) + 1).padStart(2, "0")}-${scene.id}.png`);
  await page.screenshot({ path: file, fullPage: false, omitBackground: false });
  await page.close();
  console.log(`Captured ${platform} app screen: ${path.basename(file)}`);
  return file;
}

async function installRequestStubs(page, locale = DEFAULT_STORE_LOCALE) {
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) {
      request.respond({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(apiStub(url, locale)),
      }).catch(() => {});
      return;
    }
    if (url.hostname === "api.open-meteo.com") {
      request.respond({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(weatherStub(url)),
      }).catch(() => {});
      return;
    }
    request.continue().catch(() => {});
  });
}

function apiStub(url, locale = DEFAULT_STORE_LOCALE) {
  const pathName = url.pathname;
  if (pathName === "/api/config") {
    return {
      ok: true,
      sharing: { enabled: true, chat: true, groups: true, proposals: true, plannerChat: true, icsFeed: true },
      limits: { maxRecipientsPerShare: 12, maxEventsPerShare: 250, maxActiveSharesFree: 1 },
    };
  }
  if (pathName === "/api/social/connections") return { ok: true, connections: peopleHubDemoData().connections };
  if (pathName === "/api/share/mine") return peopleHubDemoData().shares;
  if (pathName === "/api/social/profile" || pathName === "/api/social/me") return { ok: true, profile: peopleHubDemoProfile() };
  if (pathName === "/api/chat/threads") return { ok: true, threads: [samiraChatThread()] };
  if (pathName === "/api/chat/messages") return { ok: true, messages: samiraChatMessages(), hasMore: false, thread: samiraChatThread() };
  if (pathName === "/api/chat/typing") return { ok: true, typing: [] };
  if (pathName === "/api/geocode") {
    return { result: { lat: 45.5017, lon: -73.5673, label: url.searchParams.get("q") || "Montreal" } };
  }
  if (pathName === "/api/reverse-geocode") {
    return { result: { countryCode: "CA", country: "Canada", label: "Canada" } };
  }
  if (pathName === "/api/directions") {
    return { result: { normalMin: 22, liveMin: 24, delayMin: 2, distanceKm: 6.4, mode: url.searchParams.get("mode") || "transit", summary: "Best route" } };
  }
  if (pathName === "/api/diagnose") {
    return {
      headline: "Healthy week",
      summary: "Your classes, shifts, and study blocks fit with room to breathe.",
      insights: [
        { icon: "commute", text: "One tight transition needs a buffer.", severity: "medium" },
        { icon: "study", text: "Two study blocks are already protected.", severity: "low" },
        { icon: "pay", text: "Work hours stay under your weekly target.", severity: "low" },
      ],
    };
  }
  if (pathName === "/api/recommend") {
    return {
      recommendations: [
        { icon: "commute", title: "Leave earlier", body: "Add a small transit buffer before the cafe shift." },
        { icon: "study", title: "Protect review", body: "Keep tonight's chemistry review block untouched." },
        { icon: "pay", title: "Pay looks steady", body: "Your shifts cover this week's essentials." },
      ],
    };
  }
  if (pathName === "/api/links") return { links: [] };
  if (pathName === "/api/health") return { ok: true };
  if (pathName.startsWith("/api/xp/leaderboard/")) return { ok: true, entries: demoLeaderboardEntries() };
  if (pathName === "/api/course/flashcards") return localizeMarketingState({ flashcards: demoFlashcards() }, locale);
  return {};
}

function weatherStub(url) {
  const date = url.searchParams.get("start_date") || iso(0);
  const hours = Array.from({ length: 24 }, (_, h) => `${date}T${String(h).padStart(2, "0")}:00`);
  return {
    daily: {
      time: [date],
      weather_code: [2],
      temperature_2m_max: [23],
      temperature_2m_min: [15],
      precipitation_sum: [0],
      precipitation_probability_max: [8],
    },
    hourly: {
      time: hours,
      temperature_2m: hours.map((_, i) => 16 + Math.round(Math.sin(i / 24 * Math.PI) * 7)),
      precipitation: hours.map(() => 0),
      precipitation_probability: hours.map(() => 8),
      weather_code: hours.map(() => 2),
    },
  };
}

async function clickControl(page, label) {
  const result = await page.evaluate((target) => {
    const norm = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
    const exact = norm(target);
    const controls = Array.from(document.querySelectorAll("button,[role='button'],a,[aria-label],[data-tour]"))
      .filter((el) => {
        const box = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
      });
    const match = controls.find((el) => norm(el.getAttribute("aria-label")) === exact)
      || controls.find((el) => norm(el.getAttribute("data-tour")) === exact)
      || controls.find((el) => norm(el.textContent) === exact)
      || controls.find((el) => norm(el.textContent).includes(exact));
    if (!match) {
      return {
        clicked: false,
        available: controls.slice(0, 28).map((el) => (
          norm(el.getAttribute("aria-label"))
          || norm(el.textContent)
          || norm(el.getAttribute("data-tour"))
          || el.tagName.toLowerCase()
        )).filter(Boolean),
      };
    }
    match.scrollIntoView({ block: "center", inline: "center" });
    match.click();
    return { clicked: true, available: [] };
  }, label);
  if (!result.clicked) {
    throw new Error(`Could not click control: ${label}. Available controls: ${result.available.join(" | ")}`);
  }
  await sleep(500);
}

async function clickAnyControl(page, labels) {
  let lastError = null;
  for (const label of labels) {
    try {
      await clickControl(page, label);
      return;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error(`Could not click any control: ${labels.join(", ")}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function wrapText(text, maxChars, maxLines = 3) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > maxChars && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  return [...lines.slice(0, maxLines - 1), `${lines.slice(maxLines - 1).join(" ").slice(0, maxChars - 1).trim()}...`];
}

function layoutFor(output) {
  const { platform, width, height } = output;
  const top = platform === "ipad" ? Math.round(height * 0.295) : platform === "iphone" ? Math.round(height * 0.215) : Math.round(height * 0.225);
  const bottom = platform === "ipad" ? Math.round(height * 0.055) : platform === "iphone" ? Math.round(height * 0.07) : Math.round(height * 0.065);
  const aspect = platform === "ipad" ? 0.75 : platform === "iphone" ? 0.49 : 0.46;
  let phoneH = platform === "ipad" ? Math.round(height * 0.64) : platform === "iphone" ? Math.round(height * 0.715) : Math.round(height * 0.72);
  let phoneW = Math.round(phoneH * aspect);
  const maxW = Math.round(width * (platform === "ipad" ? 0.82 : platform === "iphone" ? 0.82 : 0.72));
  if (phoneW > maxW) {
    phoneW = maxW;
    phoneH = Math.round(phoneW / aspect);
  }
  if (top + phoneH > height - bottom) phoneH = height - bottom - top;
  phoneW = Math.round(phoneH * aspect);
  return {
    phoneW,
    phoneH,
    phoneX: Math.round((width - phoneW) / 2),
    phoneY: top,
    top,
    bottom,
  };
}

function stageSvg(scene, output, layout) {
  const { width: w, height: h, platform } = output;
  const titleSize = platform === "ipad" ? Math.round(w * 0.045) : platform === "iphone" ? Math.round(w * 0.061) : Math.round(w * 0.052);
  const subSize = platform === "ipad" ? Math.round(w * 0.023) : platform === "iphone" ? Math.round(w * 0.028) : Math.round(w * 0.031);
  const eyeSize = platform === "ipad" ? Math.round(w * 0.014) : platform === "iphone" ? Math.round(w * 0.018) : Math.round(w * 0.017);
  const titleLines = wrapText(scene.title, platform === "ipad" ? 34 : platform === "iphone" ? 27 : 25, 2);
  const subtitleLines = wrapText(scene.subtitle, platform === "ipad" ? 58 : platform === "iphone" ? 48 : 38, 2);
  const x = w / 2;
  const titleY = platform === "ipad" ? Math.round(h * 0.105) : platform === "iphone" ? Math.round(h * 0.101) : Math.round(h * 0.097);
  const eyeY = titleY - Math.round(titleSize * 0.94);
  const subStart = titleY + titleLines.length * Math.round(titleSize * 1.08) + Math.round(subSize * 0.82);
  const brandY = h - Math.round(platform === "iphone" ? h * 0.035 : h * 0.033);
  const shadowRx = platform === "iphone" ? Math.round(layout.phoneW * 0.12) : Math.round(layout.phoneW * 0.10);
  const logoSize = platform === "ipad" ? 50 : 36;
  const logoTextSize = platform === "ipad" ? 36 : 30;
  const logoW = platform === "ipad" ? 214 : 192;
  const logoH = platform === "ipad" ? 70 : 60;
  const brandX = Math.round(x - logoW / 2);
  const brandTop = Math.round(brandY - logoH / 2);

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#ffffff"/>
          <stop offset="0.56" stop-color="#fbfbfd"/>
          <stop offset="1" stop-color="#f3f7fb"/>
        </linearGradient>
        <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="${scene.accent}"/>
          <stop offset="1" stop-color="#18e0c8"/>
        </linearGradient>
        <radialGradient id="aura" cx="50%" cy="50%" r="70%">
          <stop offset="0" stop-color="${scene.accent}" stop-opacity="0.16"/>
          <stop offset="1" stop-color="${scene.accent}" stop-opacity="0"/>
        </radialGradient>
        <filter id="phoneShadow" x="-50%" y="-20%" width="200%" height="160%">
          <feDropShadow dx="0" dy="${Math.round(h * 0.018)}" stdDeviation="${Math.round(w * 0.04)}" flood-color="#0f172a" flood-opacity="0.22"/>
        </filter>
      </defs>
      <rect width="${w}" height="${h}" fill="url(#bg)"/>
      <circle cx="${Math.round(w * 0.14)}" cy="${Math.round(h * 0.18)}" r="${Math.round(w * 0.46)}" fill="url(#aura)"/>
      <circle cx="${Math.round(w * 0.88)}" cy="${Math.round(h * 0.8)}" r="${Math.round(w * 0.34)}" fill="#18e0c8" opacity="0.10"/>
      <g opacity="0.58">
        ${Array.from({ length: 15 }, (_, i) => `<path d="M0 ${Math.round((i + 1) * h / 16)} H${w}" stroke="#e7ecf4" stroke-width="1"/>`).join("")}
        ${Array.from({ length: 8 }, (_, i) => `<path d="M${Math.round((i + 1) * w / 9)} 0 V${h}" stroke="#edf1f7" stroke-width="1"/>`).join("")}
      </g>
      <rect x="${layout.phoneX}" y="${layout.phoneY}" width="${layout.phoneW}" height="${layout.phoneH}" rx="${shadowRx}" fill="#000" opacity="0.48" filter="url(#phoneShadow)"/>
      <text x="${x}" y="${eyeY}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" font-size="${eyeSize}" font-weight="820" letter-spacing="${Math.round(eyeSize * 0.13)}" fill="${scene.accent}">${escapeXml(scene.eyebrow.toUpperCase())}</text>
      ${titleLines.map((line, i) => `<text x="${x}" y="${titleY + i * Math.round(titleSize * 1.02)}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" font-size="${titleSize}" font-weight="860" fill="#0f172a">${escapeXml(line)}</text>`).join("")}
      ${subtitleLines.map((line, i) => `<text x="${x}" y="${subStart + i * Math.round(subSize * 1.32)}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" font-size="${subSize}" font-weight="580" fill="#5f6675">${escapeXml(line)}</text>`).join("")}
      <g transform="translate(${brandX}, ${brandTop})">
        <rect width="${logoW}" height="${logoH}" rx="${Math.round(logoH / 2)}" fill="#ffffff" stroke="#e4e9f2"/>
        <text x="${Math.round(logoH * 0.27 + logoSize + 16)}" y="${Math.round(logoH / 2 + logoTextSize * 0.34)}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" font-size="${logoTextSize}" font-weight="840" fill="#0f172a">Fasti</text>
      </g>
    </svg>
  `;
}

async function roundedImage(input, width, height, radius) {
  const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${radius}" fill="#fff"/></svg>`);
  return sharp(input)
    .resize(width, height, { fit: "cover", position: "top" })
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();
}

async function deviceImage(screenPath, platform, outerW, outerH) {
  const inset = platform === "ipad" ? Math.round(outerW * 0.026) : platform === "iphone" ? Math.round(outerW * 0.045) : Math.round(outerW * 0.038);
  const screenW = outerW - inset * 2;
  const screenH = outerH - inset * 2;
  const screenRadius = platform === "ipad" ? Math.round(outerW * 0.036) : platform === "iphone" ? Math.round(outerW * 0.095) : Math.round(outerW * 0.075);
  const outerRadius = platform === "ipad" ? Math.round(outerW * 0.052) : platform === "iphone" ? Math.round(outerW * 0.13) : Math.round(outerW * 0.10);
  const screen = await roundedImage(screenPath, screenW, screenH, screenRadius);
  const base = sharp({
    create: {
      width: outerW,
      height: outerH,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  });
  const body = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${outerW}" height="${outerH}" viewBox="0 0 ${outerW} ${outerH}">
      <defs>
        <linearGradient id="metal" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#ffffff"/>
          <stop offset="0.45" stop-color="#eef2f7"/>
          <stop offset="1" stop-color="#d9e1ec"/>
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="${outerW}" height="${outerH}" rx="${outerRadius}" fill="url(#metal)"/>
      <rect x="${Math.round(outerW * 0.012)}" y="${Math.round(outerW * 0.012)}" width="${outerW - Math.round(outerW * 0.024)}" height="${outerH - Math.round(outerW * 0.024)}" rx="${outerRadius - Math.round(outerW * 0.012)}" fill="none" stroke="rgba(15,23,42,0.13)" stroke-width="${Math.max(1, Math.round(outerW * 0.006))}"/>
    </svg>
  `;
  const overlay = platform === "iphone"
    ? `
      <svg xmlns="http://www.w3.org/2000/svg" width="${outerW}" height="${outerH}" viewBox="0 0 ${outerW} ${outerH}">
        <rect x="${Math.round(outerW * 0.36)}" y="${Math.round(inset + outerW * 0.035)}" width="${Math.round(outerW * 0.28)}" height="${Math.round(outerW * 0.075)}" rx="${Math.round(outerW * 0.04)}" fill="#050507"/>
        <circle cx="${Math.round(outerW * 0.605)}" cy="${Math.round(inset + outerW * 0.072)}" r="${Math.round(outerW * 0.011)}" fill="#121827"/>
        <rect x="${inset}" y="${inset}" width="${screenW}" height="${screenH}" rx="${screenRadius}" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="${Math.max(1, Math.round(outerW * 0.005))}"/>
      </svg>
    `
    : platform === "ipad"
    ? `
      <svg xmlns="http://www.w3.org/2000/svg" width="${outerW}" height="${outerH}" viewBox="0 0 ${outerW} ${outerH}">
        <rect x="${inset}" y="${inset}" width="${screenW}" height="${screenH}" rx="${screenRadius}" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="${Math.max(1, Math.round(outerW * 0.004))}"/>
      </svg>
    `
    : `
      <svg xmlns="http://www.w3.org/2000/svg" width="${outerW}" height="${outerH}" viewBox="0 0 ${outerW} ${outerH}">
        <circle cx="${Math.round(outerW * 0.5)}" cy="${Math.round(inset + outerW * 0.045)}" r="${Math.round(outerW * 0.018)}" fill="#050507"/>
        <rect x="${inset}" y="${inset}" width="${screenW}" height="${screenH}" rx="${screenRadius}" fill="none" stroke="rgba(255,255,255,0.15)" stroke-width="${Math.max(1, Math.round(outerW * 0.005))}"/>
      </svg>
    `;
  return base
    .composite([
      { input: Buffer.from(body), top: 0, left: 0 },
      { input: screen, top: inset, left: inset },
      { input: Buffer.from(overlay), top: 0, left: 0 },
    ])
    .png()
    .toBuffer();
}

async function composeFramed(scene, screenPath, output, index) {
  const layout = layoutFor(output);
  const device = await deviceImage(screenPath, output.platform, layout.phoneW, layout.phoneH);
  const logoSize = output.platform === "ipad" ? 50 : 36;
  const logoW = output.platform === "ipad" ? 214 : 192;
  const logoH = output.platform === "ipad" ? 70 : 60;
  const logo = await roundedImage(FASTI_ICON, logoSize, logoSize, Math.round(logoSize * 0.28));
  const brandX = Math.round(output.width / 2 - logoW / 2);
  const brandY = output.height - Math.round(output.platform === "iphone" ? output.height * 0.035 : output.height * 0.033);
  const brandTop = Math.round(brandY - logoH / 2);
  const logoLeft = brandX + Math.round(logoH * 0.27);
  const logoTop = brandTop + Math.round((logoH - logoSize) / 2);
  const canvas = sharp(Buffer.from(stageSvg(scene, output, layout)));
  const file = path.join(OUT, `${output.name}-${index + 1}.png`);
  await canvas
    .composite([
      { input: device, top: layout.phoneY, left: layout.phoneX },
      { input: logo, top: logoTop, left: logoLeft },
    ])
    .flatten({ background: "#ffffff" })
    .removeAlpha()
    .png()
    .toFile(file);
  const meta = await sharp(file).metadata();
  if (meta.width !== output.width || meta.height !== output.height) {
    throw new Error(`${path.basename(file)} rendered at ${meta.width}x${meta.height}, expected ${output.width}x${output.height}`);
  }
  console.log(`Rendered ${path.basename(file)} (${output.width}x${output.height})`);
}

function redditGridSvg(panels, layouts, size) {
  const { width: w, height: h } = size;
  const font = "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  const panelMarkup = panels.map((panel, i) => {
    const layout = layouts[i];
    const titleLines = panel.titleLines || wrapText(panel.title, 14, 2);
    const subtitleLines = wrapText(panel.subtitle, 23, 4);
    const titleY = layout.y + 112;
    const subtitleY = titleY + titleLines.length * 39 + 30;
    const count = `${String(i + 1).padStart(2, "0")} / ${String(panels.length).padStart(2, "0")}`;
    return `
      <g>
        <rect x="${layout.x}" y="${layout.y}" width="${layout.cardW}" height="${layout.cardH}" rx="18" fill="#ffffff" stroke="#e4e8f0" stroke-width="2"/>
        <path d="M ${layout.x + layout.cardW * 0.48} ${layout.y + layout.cardH} C ${layout.x + layout.cardW * 0.82} ${layout.y + layout.cardH * 0.78}, ${layout.x + layout.cardW * 0.82} ${layout.y + layout.cardH * 0.44}, ${layout.x + layout.cardW} ${layout.y + layout.cardH * 0.38} L ${layout.x + layout.cardW} ${layout.y + layout.cardH} Z" fill="${panel.accent}" opacity="0.13"/>
        <path d="M ${layout.x + layout.cardW * 0.72} ${layout.y} C ${layout.x + layout.cardW * 0.93} ${layout.y + layout.cardH * 0.14}, ${layout.x + layout.cardW * 0.86} ${layout.y + layout.cardH * 0.32}, ${layout.x + layout.cardW} ${layout.y + layout.cardH * 0.42} L ${layout.x + layout.cardW} ${layout.y} Z" fill="${panel.accent}" opacity="0.08"/>
        <g transform="translate(${layout.x + 30}, ${layout.y + 28})">
          <text x="32" y="21" font-family="${font}" font-size="18" font-weight="820" fill="#121826">Fasti</text>
        </g>
        <text x="${layout.x + 30}" y="${layout.y + 78}" font-family="${font}" font-size="16" font-weight="860" letter-spacing="2" fill="${panel.accent}">${escapeXml(panel.label.toUpperCase())}</text>
        ${titleLines.map((line, lineIndex) => `<text x="${layout.x + 30}" y="${titleY + lineIndex * 39}" font-family="${font}" font-size="32" font-weight="880" fill="#121826">${escapeXml(line)}</text>`).join("")}
        ${subtitleLines.map((line, lineIndex) => `<text x="${layout.x + 31}" y="${subtitleY + lineIndex * 27}" font-family="${font}" font-size="19" font-weight="560" fill="#5d6675">${escapeXml(line)}</text>`).join("")}
        <text x="${layout.x + 30}" y="${layout.y + layout.cardH - 32}" font-family="${font}" font-size="16" font-weight="760" fill="#98a1af">${count}</text>
        <rect x="${layout.phoneX + 8}" y="${layout.phoneY + 16}" width="${layout.phoneW - 16}" height="${layout.phoneH - 22}" rx="36" fill="#101827" opacity="0.16" filter="url(#cardPhoneShadow)"/>
      </g>
    `;
  }).join("");

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <defs>
        <linearGradient id="pageBg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#ffffff"/>
          <stop offset="0.62" stop-color="#f8fafc"/>
          <stop offset="1" stop-color="#eef7f8"/>
        </linearGradient>
        <filter id="cardPhoneShadow" x="-45%" y="-20%" width="190%" height="160%">
          <feDropShadow dx="0" dy="18" stdDeviation="22" flood-color="#0f172a" flood-opacity="0.22"/>
        </filter>
      </defs>
      <rect width="${w}" height="${h}" fill="url(#pageBg)"/>
      <g opacity="0.45">
        ${Array.from({ length: 14 }, (_, i) => `<path d="M0 ${Math.round((i + 1) * h / 15)} H${w}" stroke="#e9edf3" stroke-width="1"/>`).join("")}
        ${Array.from({ length: 18 }, (_, i) => `<path d="M${Math.round((i + 1) * w / 19)} 0 V${h}" stroke="#eef2f7" stroke-width="1"/>`).join("")}
      </g>
      ${panelMarkup}
    </svg>
  `;
}

async function composeRedditGrid(iphoneScreens) {
  const panels = [
    {
      label: "Import",
      title: "Snap any schedule.",
      titleLines: ["Snap any", "schedule."],
      subtitle: "Photos, PDFs, syllabi, and rosters become calendar-ready events.",
      accent: "#18e0c8",
      screenIndex: 0,
    },
    {
      label: "Today",
      title: "Your week in one calm view.",
      titleLines: ["Your week in", "one calm view."],
      subtitle: "Classes, shifts, tasks, and commute checks stay readable.",
      accent: "#7c5cff",
      screenIndex: 1,
    },
    {
      label: "Grades",
      title: "Know your grade early.",
      titleLines: ["Know your", "grade early."],
      subtitle: "Weighted assignments, live GPA, and what's left to earn.",
      accent: "#c084fc",
      screenIndex: 2,
    },
    {
      label: "Leaderboard",
      title: "Studying, but ranked.",
      titleLines: ["Studying,", "but ranked."],
      subtitle: "Earn XP for real work and climb the leaderboard against friends.",
      accent: "#fbbf24",
      screenIndex: 3,
    },
    {
      label: "Flashcards",
      title: "AI cards from your syllabus.",
      titleLines: ["AI cards from", "your syllabus."],
      subtitle: "No searching decks online — Fasti builds them from your course.",
      accent: "#ff6b9d",
      screenIndex: 4,
    },
    {
      label: "People",
      title: "Study with your circle.",
      titleLines: ["Study with", "your circle."],
      subtitle: "Share only what matters and keep plans in sync.",
      accent: "#38bdf8",
      screenIndex: 6,
    },
  ];

  const width = 1800;
  const height = 1200;
  const margin = 36;
  const gap = 24;
  const cardW = 560;
  const cardH = 552;
  const phoneW = 204;
  const phoneH = 442;
  const layouts = panels.map((_, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = margin + col * (cardW + gap);
    const y = margin + row * (cardH + gap);
    return {
      x,
      y,
      cardW,
      cardH,
      phoneW,
      phoneH,
      phoneX: x + cardW - phoneW - 18,
      phoneY: y + 78,
    };
  });

  const composites = [];
  for (const [i, panel] of panels.entries()) {
    const screenPath = iphoneScreens[panel.screenIndex];
    if (!screenPath) throw new Error(`Missing iPhone screen for Reddit panel ${panel.label}`);
    const layout = layouts[i];
    composites.push({
      input: await roundedImage(FASTI_ICON, 26, 26, 7),
      left: layout.x + 30,
      top: layout.y + 25,
    });
    composites.push({
      input: await deviceImage(screenPath, "iphone", layout.phoneW, layout.phoneH),
      left: layout.phoneX,
      top: layout.phoneY,
    });
  }

  const file = path.join(OUT, "social-reddit-grid-1800x1200.png");
  await sharp(Buffer.from(redditGridSvg(panels, layouts, { width, height })))
    .composite(composites)
    .png()
    .toFile(file);
  const meta = await sharp(file).metadata();
  if (meta.width !== width || meta.height !== height) {
    throw new Error(`${path.basename(file)} rendered at ${meta.width}x${meta.height}, expected ${width}x${height}`);
  }
  console.log(`Rendered ${path.basename(file)} (${width}x${height})`);
}

async function captureStatic(browser, width, height, fileName, url) {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: "networkidle0" });
  await page.screenshot({ path: path.join(OUT, fileName), fullPage: false, omitBackground: false });
  await page.close();
  console.log(`Rendered ${fileName} (${width}x${height})`);
}

async function copyAppleUploadSets() {
  await fs.rm(IOS_UPLOAD, { recursive: true, force: true });
  await fs.rm(IOS_65_UPLOAD, { recursive: true, force: true });
  await fs.rm(IPAD_UPLOAD, { recursive: true, force: true });
  await fs.mkdir(IOS_UPLOAD, { recursive: true });
  await fs.mkdir(IOS_65_UPLOAD, { recursive: true });
  await fs.mkdir(IPAD_UPLOAD, { recursive: true });
  const copyOpaquePng = async (source, destination) => {
    await sharp(source).flatten({ background: "#ffffff" }).removeAlpha().png().toFile(destination);
  };
  for (const [i, name] of APPLE_UPLOAD_NAMES.entries()) {
    await copyOpaquePng(path.join(OUT, `appstore-69-${i + 1}.png`), path.join(IOS_UPLOAD, name));
    await copyOpaquePng(path.join(OUT, `appstore-65-${i + 1}.png`), path.join(IOS_65_UPLOAD, name));
    await copyOpaquePng(path.join(OUT, `appstore-ipad-13-${i + 1}.png`), path.join(IPAD_UPLOAD, name));
  }
  console.log(`Copied Apple upload sets to ${path.relative(ROOT, IOS_UPLOAD)}, ${path.relative(ROOT, IOS_65_UPLOAD)}, and ${path.relative(ROOT, IPAD_UPLOAD)}`);
}

async function copyPlayUploadSet() {
  await fs.rm(PLAY_UPLOAD, { recursive: true, force: true });
  await fs.mkdir(PLAY_UPLOAD, { recursive: true });
  const copyOpaquePng = async (source, destination) => {
    await sharp(source).flatten({ background: "#ffffff" }).png().toFile(destination);
  };
  for (const [index, name] of PLAY_UPLOAD_NAMES.entries()) {
    await copyOpaquePng(path.join(OUT, `play-phone-${index + 1}.png`), path.join(PLAY_UPLOAD, name));
  }
  await copyOpaquePng(path.join(OUT, "play-feature-1024x500.png"), path.join(PLAY_UPLOAD, "feature-graphic-1024x500.png"));
  await copyOpaquePng(path.join(ROOT, "web", "icon-512.png"), path.join(PLAY_UPLOAD, "app-icon-512.png"));
  console.log(`Copied Play upload set to ${path.relative(ROOT, PLAY_UPLOAD)}`);
}

async function main() {
  if (!CAPTURE_PLATFORMS.length) throw new Error("MARKETING_CAPTURE_PLATFORMS must include iphone, ipad, and/or android");
  const missingSceneIds = REQUESTED_SCENE_IDS.filter((id) => !SCENES.some((scene) => scene.id === id));
  if (missingSceneIds.length) throw new Error(`Unknown MARKETING_CAPTURE_SCENES value(s): ${missingSceneIds.join(", ")}`);
  console.log(`Generating localized store artwork for ${STORE_LOCALE} (${STORE_LOCALE_CONFIG.appLanguage}-${STORE_LOCALE_CONFIG.region})`);
  if (!PARTIAL_CAPTURE) await fs.rm(OUT, { recursive: true, force: true });
  await fs.mkdir(RAW, { recursive: true });
  const server = await startVite();
  const browser = await launchBrowser();
  try {
    const screens = {};
    for (const platform of CAPTURE_PLATFORMS) {
      screens[platform] = new Map();
      for (const scene of CAPTURE_SCENES) {
        screens[platform].set(scene.id, await captureScreen(browser, scene, platform));
      }
    }
    for (const scene of CAPTURE_SCENES) {
      const i = SCENES.indexOf(scene);
      for (const output of OUTPUTS.filter((candidate) => CAPTURE_PLATFORMS.includes(candidate.platform))) {
        await composeFramed(scene, screens[output.platform].get(scene.id), output, i);
      }
    }
    if (screens.iphone && screens.ipad) {
      if (!PARTIAL_CAPTURE) await composeRedditGrid([...screens.iphone.values()]);
      await copyAppleUploadSets();
    }
    if (!PARTIAL_CAPTURE) {
      const promo = `file://${path.join(__dirname, "promo.html")}?locale=${encodeURIComponent(STORE_LOCALE)}`;
      await captureStatic(browser, 1024, 500, "play-feature-1024x500.png", promo);
      await captureStatic(browser, 1200, 630, "social-wide-1200x630.png", promo);
      await captureStatic(browser, 1080, 1080, "social-square-1080x1080.png", promo);
    }
    if (screens.android) await copyPlayUploadSet();
    console.log(`All images are in ${OUT}`);
  } finally {
    await browser.close();
    if (server) server.kill("SIGTERM");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

export {
  APP_DEVICES,
  APP_URL,
  SCENES,
  baseState,
  clickAnyControl,
  installRequestStubs,
  launchBrowser,
  sleep,
  startVite,
};
