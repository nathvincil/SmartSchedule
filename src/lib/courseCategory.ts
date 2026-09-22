import type { Course, CourseCategory, CourseClassificationEvidence, CourseExerciseProfile } from "./types";

export const COURSE_SUBJECTS = [
  "Math",
  "Computer Science",
  "Physics",
  "Chemistry",
  "Biology",
  "Engineering",
  "Economics",
  "Business",
  "Psychology",
  "Political Science",
  "History",
  "English & Literature",
  "Languages",
  "Art & Design",
  "Music",
  "Philosophy",
  "Nursing & Health Sciences",
  "Other",
] as const;

export const COURSE_LEVELS = ["Intro", "Intermediate", "Advanced", "Graduate"] as const;

export type CourseSubject = (typeof COURSE_SUBJECTS)[number];
export type CourseLevel = (typeof COURSE_LEVELS)[number];

export interface CourseTaxonomyBranch {
  name: string;
  specializations: readonly string[];
  exerciseProfile: CourseExerciseProfile;
}

/**
 * Stable, school-agnostic academic taxonomy. Every subject has a General path and
 * the catch-all subject covers interdisciplinary, vocational, and uncommon courses.
 * The leaf's exercise profile controls how practice is generated; it is not trusted
 * as free-form model output.
 */
export const COURSE_TAXONOMY: Record<CourseSubject, readonly CourseTaxonomyBranch[]> = {
  Math: [
    { name: "Pure Mathematics", specializations: ["Calculus & Analysis", "Algebra", "Geometry & Topology", "Number Theory", "Logic & Foundations", "General Pure Mathematics"], exerciseProfile: "quantitative" },
    { name: "Applied Mathematics", specializations: ["Differential Equations", "Numerical Methods", "Optimization", "Mathematical Modelling", "Financial Mathematics", "General Applied Mathematics"], exerciseProfile: "quantitative" },
    { name: "Probability & Statistics", specializations: ["Probability", "Statistics", "Stochastic Processes", "Biostatistics", "Data Analysis", "General Probability & Statistics"], exerciseProfile: "quantitative" },
    { name: "Discrete Mathematics", specializations: ["Combinatorics", "Graph Theory", "Discrete Structures", "Mathematical Logic", "General Discrete Mathematics"], exerciseProfile: "quantitative" },
    { name: "General Mathematics", specializations: ["General Mathematics"], exerciseProfile: "quantitative" },
  ],
  "Computer Science": [
    { name: "Programming & Software", specializations: ["Programming Fundamentals", "Object-Oriented Programming", "Software Engineering", "Web Development", "Mobile Development", "Programming Languages"], exerciseProfile: "computing" },
    { name: "Algorithms & Theory", specializations: ["Data Structures", "Algorithms", "Theory of Computation", "Discrete Computing", "General Algorithms & Theory"], exerciseProfile: "computing" },
    { name: "Computer Systems", specializations: ["Operating Systems", "Computer Architecture", "Networks", "Distributed Systems", "Embedded Systems", "Cloud Computing"], exerciseProfile: "computing" },
    { name: "Data & Artificial Intelligence", specializations: ["Databases", "Data Science", "Machine Learning", "Artificial Intelligence", "Natural Language Processing", "Computer Vision"], exerciseProfile: "computing" },
    { name: "Security & Human Computing", specializations: ["Cybersecurity", "Cryptography", "Human-Computer Interaction", "Computer Graphics", "General Security & Human Computing"], exerciseProfile: "computing" },
    { name: "General Computer Science", specializations: ["General Computer Science"], exerciseProfile: "computing" },
  ],
  Physics: [
    { name: "Classical Physics", specializations: ["Mechanics", "Waves & Oscillations", "Fluids", "Thermodynamics", "General Classical Physics"], exerciseProfile: "physics" },
    { name: "Electricity & Optics", specializations: ["Electricity & Magnetism", "Circuits", "Optics", "Electromagnetic Waves", "General Electricity & Optics"], exerciseProfile: "physics" },
    { name: "Modern Physics", specializations: ["Quantum Physics", "Relativity", "Nuclear & Particle Physics", "Condensed Matter", "Astrophysics"], exerciseProfile: "physics" },
    { name: "Experimental Physics", specializations: ["Physics Laboratory", "Measurement & Instrumentation", "Computational Physics"], exerciseProfile: "physics" },
    { name: "General Physics", specializations: ["General Physics"], exerciseProfile: "physics" },
  ],
  Chemistry: [
    { name: "Core Chemistry", specializations: ["General Chemistry", "Organic Chemistry", "Inorganic Chemistry", "Physical Chemistry", "Analytical Chemistry"], exerciseProfile: "chemistry" },
    { name: "Molecular & Applied Chemistry", specializations: ["Biochemistry", "Materials Chemistry", "Environmental Chemistry", "Medicinal Chemistry", "Polymer Chemistry"], exerciseProfile: "chemistry" },
    { name: "Experimental Chemistry", specializations: ["Chemistry Laboratory", "Instrumentation", "Chemical Safety & Methods"], exerciseProfile: "chemistry" },
    { name: "General Chemistry", specializations: ["General Chemistry"], exerciseProfile: "chemistry" },
  ],
  Biology: [
    { name: "Molecular & Cellular Biology", specializations: ["Cell Biology", "Molecular Biology", "Genetics", "Biochemistry", "Developmental Biology"], exerciseProfile: "lifeScience" },
    { name: "Organismal Biology", specializations: ["Anatomy & Physiology", "Botany", "Zoology", "Microbiology", "Immunology"], exerciseProfile: "lifeScience" },
    { name: "Ecology & Evolution", specializations: ["Ecology", "Evolution", "Conservation Biology", "Marine Biology", "Environmental Biology"], exerciseProfile: "lifeScience" },
    { name: "Applied & Experimental Biology", specializations: ["Biotechnology", "Bioinformatics", "Neuroscience", "Biology Laboratory", "Research Methods"], exerciseProfile: "lifeScience" },
    { name: "General Biology", specializations: ["General Biology"], exerciseProfile: "lifeScience" },
  ],
  Engineering: [
    { name: "Engineering Mathematics & Science", specializations: ["Engineering Economy", "Engineering Mathematics", "Differential Equations", "Statics", "Dynamics", "Thermodynamics", "General Engineering Science"], exerciseProfile: "quantitative" },
    { name: "Mechanical & Aerospace Engineering", specializations: ["Mechanical Design", "Fluid Mechanics", "Heat Transfer", "Manufacturing", "Control Systems", "Aerospace Engineering"], exerciseProfile: "physics" },
    { name: "Electrical & Computer Engineering", specializations: ["Circuits", "Electronics", "Signals & Systems", "Communications", "Power Systems", "Computer Engineering"], exerciseProfile: "physics" },
    { name: "Civil & Environmental Engineering", specializations: ["Structures", "Geotechnical Engineering", "Transportation", "Water Resources", "Construction", "Environmental Engineering"], exerciseProfile: "physics" },
    { name: "Chemical & Materials Engineering", specializations: ["Chemical Processes", "Transport Phenomena", "Reaction Engineering", "Materials Engineering", "Process Control"], exerciseProfile: "chemistry" },
    { name: "Industrial & Systems Engineering", specializations: ["Operations Research", "Quality Engineering", "Supply Chain", "Human Factors", "Systems Engineering"], exerciseProfile: "quantitative" },
    { name: "Biomedical Engineering", specializations: ["Biomechanics", "Medical Devices", "Bioinstrumentation", "Biomaterials", "General Biomedical Engineering"], exerciseProfile: "lifeScience" },
    { name: "Engineering Practice", specializations: ["Engineering Design", "Project Management", "Professional Practice", "Engineering Ethics", "Technical Communication"], exerciseProfile: "businessCase" },
    { name: "General Engineering", specializations: ["General Engineering"], exerciseProfile: "mixed" },
  ],
  Economics: [
    { name: "Economic Theory", specializations: ["Microeconomics", "Macroeconomics", "Game Theory", "Behavioral Economics", "General Economic Theory"], exerciseProfile: "quantitative" },
    { name: "Quantitative Economics", specializations: ["Econometrics", "Mathematical Economics", "Economic Forecasting", "Causal Inference"], exerciseProfile: "quantitative" },
    { name: "Applied Economics", specializations: ["International Economics", "Development Economics", "Public Economics", "Labour Economics", "Environmental Economics", "Health Economics"], exerciseProfile: "socialScience" },
    { name: "Money & Finance", specializations: ["Monetary Economics", "Financial Economics", "Banking", "General Money & Finance"], exerciseProfile: "quantitative" },
    { name: "General Economics", specializations: ["General Economics"], exerciseProfile: "socialScience" },
  ],
  Business: [
    { name: "Accounting & Finance", specializations: ["Financial Accounting", "Managerial Accounting", "Corporate Finance", "Investments", "Taxation", "Auditing"], exerciseProfile: "quantitative" },
    { name: "Management & Organizations", specializations: ["Management", "Organizational Behaviour", "Human Resources", "Leadership", "Strategy", "Entrepreneurship"], exerciseProfile: "businessCase" },
    { name: "Marketing & Markets", specializations: ["Marketing", "Consumer Behaviour", "Market Research", "Sales", "Digital Marketing"], exerciseProfile: "businessCase" },
    { name: "Operations & Analytics", specializations: ["Operations Management", "Supply Chain", "Business Analytics", "Information Systems", "Project Management"], exerciseProfile: "quantitative" },
    { name: "Business Law & Society", specializations: ["Business Law", "Business Ethics", "International Business", "General Business Law & Society"], exerciseProfile: "businessCase" },
    { name: "General Business", specializations: ["General Business"], exerciseProfile: "businessCase" },
  ],
  Psychology: [
    { name: "Foundations of Psychology", specializations: ["Introductory Psychology", "Cognitive Psychology", "Developmental Psychology", "Social Psychology", "Personality"], exerciseProfile: "socialScience" },
    { name: "Biological & Clinical Psychology", specializations: ["Biopsychology", "Neuropsychology", "Abnormal Psychology", "Clinical Psychology", "Health Psychology"], exerciseProfile: "lifeScience" },
    { name: "Psychological Research", specializations: ["Research Methods", "Psychological Statistics", "Psychometrics", "Experimental Psychology"], exerciseProfile: "quantitative" },
    { name: "Applied Psychology", specializations: ["Educational Psychology", "Industrial Psychology", "Counselling Psychology", "Forensic Psychology"], exerciseProfile: "socialScience" },
    { name: "General Psychology", specializations: ["General Psychology"], exerciseProfile: "socialScience" },
  ],
  "Political Science": [
    { name: "Political Systems", specializations: ["Comparative Politics", "Political Theory", "Public Administration", "Canadian Politics", "General Political Systems"], exerciseProfile: "socialScience" },
    { name: "International & Public Affairs", specializations: ["International Relations", "Public Policy", "Political Economy", "Security Studies", "Human Rights"], exerciseProfile: "socialScience" },
    { name: "Political Research", specializations: ["Political Research Methods", "Quantitative Politics", "Qualitative Politics"], exerciseProfile: "socialScience" },
    { name: "General Political Science", specializations: ["General Political Science"], exerciseProfile: "socialScience" },
  ],
  History: [
    { name: "Regional History", specializations: ["World History", "European History", "North American History", "Latin American History", "African History", "Asian History", "Middle Eastern History"], exerciseProfile: "humanities" },
    { name: "Thematic History", specializations: ["Social & Cultural History", "Political History", "Economic History", "History of Science", "Military History", "Public History"], exerciseProfile: "humanities" },
    { name: "Historical Practice", specializations: ["Historiography", "Primary Source Analysis", "Historical Research"], exerciseProfile: "humanities" },
    { name: "General History", specializations: ["General History"], exerciseProfile: "humanities" },
  ],
  "English & Literature": [
    { name: "Literature", specializations: ["Literary Analysis", "World Literature", "English Literature", "American Literature", "Comparative Literature", "Poetry", "Drama"], exerciseProfile: "humanities" },
    { name: "Writing & Rhetoric", specializations: ["Academic Writing", "Composition", "Rhetoric", "Creative Writing", "Technical Writing"], exerciseProfile: "humanities" },
    { name: "Language Studies", specializations: ["Linguistics", "Grammar", "Discourse Analysis", "General Language Studies"], exerciseProfile: "language" },
    { name: "General English & Literature", specializations: ["General English & Literature"], exerciseProfile: "humanities" },
  ],
  Languages: [
    { name: "Language Learning", specializations: ["Beginner Language", "Intermediate Language", "Advanced Language", "Conversation", "Grammar & Composition", "Translation"], exerciseProfile: "language" },
    { name: "Linguistics", specializations: ["Phonetics & Phonology", "Syntax", "Semantics", "Sociolinguistics", "Applied Linguistics"], exerciseProfile: "language" },
    { name: "Culture & Literature", specializations: ["Culture & Civilization", "Literature in the Target Language", "General Culture & Literature"], exerciseProfile: "humanities" },
    { name: "General Languages", specializations: ["General Languages"], exerciseProfile: "language" },
  ],
  "Art & Design": [
    { name: "Studio Art", specializations: ["Drawing", "Painting", "Sculpture", "Photography", "Printmaking", "Mixed Media"], exerciseProfile: "creative" },
    { name: "Design", specializations: ["Graphic Design", "Interaction Design", "Product Design", "Fashion Design", "Interior Design", "Architecture"], exerciseProfile: "creative" },
    { name: "Art Studies", specializations: ["Art History", "Visual Culture", "Design Theory", "Art Criticism"], exerciseProfile: "humanities" },
    { name: "General Art & Design", specializations: ["General Art & Design"], exerciseProfile: "creative" },
  ],
  Music: [
    { name: "Music Theory & Composition", specializations: ["Music Theory", "Harmony", "Ear Training", "Composition", "Orchestration"], exerciseProfile: "music" },
    { name: "Performance", specializations: ["Instrumental Performance", "Vocal Performance", "Conducting", "Ensemble", "Improvisation"], exerciseProfile: "music" },
    { name: "Music Studies", specializations: ["Music History", "Musicology", "Ethnomusicology", "Music Technology", "General Music Studies"], exerciseProfile: "humanities" },
    { name: "General Music", specializations: ["General Music"], exerciseProfile: "music" },
  ],
  Philosophy: [
    { name: "Core Philosophy", specializations: ["Ethics", "Epistemology", "Metaphysics", "Logic", "Philosophy of Mind", "Political Philosophy"], exerciseProfile: "humanities" },
    { name: "Applied & Historical Philosophy", specializations: ["Applied Ethics", "Philosophy of Science", "Ancient Philosophy", "Modern Philosophy", "Continental Philosophy"], exerciseProfile: "humanities" },
    { name: "General Philosophy", specializations: ["General Philosophy"], exerciseProfile: "humanities" },
  ],
  "Nursing & Health Sciences": [
    { name: "Clinical Nursing", specializations: ["Fundamentals of Nursing", "Medical-Surgical Nursing", "Pediatric Nursing", "Maternal Health", "Mental Health Nursing", "Community Nursing"], exerciseProfile: "clinical" },
    { name: "Biomedical Foundations", specializations: ["Anatomy & Physiology", "Pathophysiology", "Pharmacology", "Microbiology", "Nutrition"], exerciseProfile: "lifeScience" },
    { name: "Allied Health", specializations: ["Public Health", "Kinesiology", "Occupational Therapy", "Physical Therapy", "Respiratory Therapy", "Health Administration"], exerciseProfile: "clinical" },
    { name: "Clinical Practice & Research", specializations: ["Clinical Skills", "Evidence-Based Practice", "Health Research", "Epidemiology", "Patient Safety"], exerciseProfile: "clinical" },
    { name: "General Health Sciences", specializations: ["General Health Sciences"], exerciseProfile: "clinical" },
  ],
  Other: [
    { name: "Interdisciplinary Studies", specializations: ["Interdisciplinary Studies", "General Education", "First-Year Seminar", "Capstone"], exerciseProfile: "mixed" },
    { name: "Education", specializations: ["Teaching Methods", "Curriculum", "Educational Foundations", "Special Education"], exerciseProfile: "socialScience" },
    { name: "Social & Behavioral Sciences", specializations: ["Sociology", "Anthropology", "Social Work", "Gender Studies", "Urban Studies", "Behavioural Science"], exerciseProfile: "socialScience" },
    { name: "Law & Justice", specializations: ["Law", "Criminology", "Justice Studies", "Legal Research"], exerciseProfile: "humanities" },
    { name: "Communication & Media", specializations: ["Communication", "Journalism", "Media Studies", "Film Studies", "Public Relations"], exerciseProfile: "humanities" },
    { name: "Geography & Environment", specializations: ["Human Geography", "Physical Geography", "Environmental Studies", "Geographic Information Systems"], exerciseProfile: "socialScience" },
    { name: "Earth & Space Sciences", specializations: ["Geology", "Earth Science", "Meteorology", "Oceanography", "Planetary Science"], exerciseProfile: "physics" },
    { name: "Religion & Cultural Studies", specializations: ["Religious Studies", "Theology", "Cultural Studies", "Indigenous Studies"], exerciseProfile: "humanities" },
    { name: "Agriculture & Food", specializations: ["Agriculture", "Food Science", "Forestry", "Animal Science", "Horticulture"], exerciseProfile: "lifeScience" },
    { name: "Vocational & Professional", specializations: ["Skilled Trades", "Hospitality", "Aviation", "Professional Certification", "Career Development"], exerciseProfile: "mixed" },
    { name: "General & Other", specializations: ["General & Other"], exerciseProfile: "mixed" },
  ],
};

export const COURSE_SUBCATEGORIES = [...new Set(Object.values(COURSE_TAXONOMY).flatMap((branches) => branches.map((branch) => branch.name)))];
export const COURSE_SPECIALIZATIONS = [...new Set(Object.values(COURSE_TAXONOMY).flatMap((branches) => branches.flatMap((branch) => branch.specializations)))];
export const COURSE_CLASSIFICATION_EVIDENCE: readonly CourseClassificationEvidence[] = ["syllabus", "courseMaterials", "courseIdentity"];

const SUBJECT_SET = new Set<string>(COURSE_SUBJECTS);
const LEVEL_SET = new Set<string>(COURSE_LEVELS);

export interface CourseClassificationInput {
  code?: string;
  name?: string;
  topics?: string[];
  syllabusText?: string;
  materialTitles?: string[];
}

/**
 * A small deterministic safety net for imported course codes. AI classification is
 * enrichment, but a complete AI result must not permanently put an obvious ENGR/COEN
 * course into Biology (or a PHYS course into History) just because a stale title or
 * unrelated source was supplied. These hints are deliberately conservative and only
 * use common academic prefixes; an unrecognised course remains AI-owned.
 */
export function courseIdentitySubjectHint(input: Pick<CourseClassificationInput, "code" | "name">): CourseSubject | null {
  const identity = `${input.code || ""} ${input.name || ""}`.toUpperCase().replace(/[._-]+/g, " ");
  const matches: Array<[CourseSubject, RegExp]> = [
    ["Engineering", /\b(ENGR|ENCS|COEN|ECSE|MECH|CIVL|AERO|MIME|ELEC|MEC|CIVE|CHEE)\s*\d{2,4}\b/],
    ["Computer Science", /\b(COMP|CPSC|CSCI|SOEN|SWE|COMPSCI)\s*\d{2,4}\b/],
    ["Math", /\b(MATH|MTH|STAT|STATS)\s*\d{2,4}\b/],
    ["Physics", /\b(PHYS|PHY)\s*\d{2,4}\b/],
    ["Chemistry", /\b(CHEM|CHM)\s*\d{2,4}\b/],
    ["Biology", /\b(BIOL|BIOLG|BIO)\s*\d{2,4}\b/],
    ["Economics", /\b(ECON|ECONOM)\s*\d{2,4}\b/],
    ["Business", /\b(COMM|MGMT|MKTG|MARK|ACCT|FINA|BUSA)\s*\d{2,4}\b/],
    ["Psychology", /\b(PSYC|PSY)\s*\d{2,4}\b/],
    ["Political Science", /\b(POLS|POLI|POL)\s*\d{2,4}\b/],
    ["History", /\b(HIST)\s*\d{2,4}\b/],
    ["English & Literature", /\b(ENGL|ENGLISH|LIT)\s*\d{2,4}\b/],
    ["Languages", /\b(FREN|SPAN|GERM|ITAL|LANG)\s*\d{2,4}\b/],
  ];
  return matches.find(([, pattern]) => pattern.test(identity))?.[0] || null;
}

export function courseCategoryConflictsWithIdentity(
  input: Pick<CourseClassificationInput, "code" | "name">,
  category?: CourseCategory,
): boolean {
  const hint = courseIdentitySubjectHint(input);
  return !!hint && !!category && category.subject !== hint;
}

export function courseSubcategories(subject: string): readonly CourseTaxonomyBranch[] {
  return SUBJECT_SET.has(subject) ? COURSE_TAXONOMY[subject as CourseSubject] : COURSE_TAXONOMY.Other;
}

export function courseSpecializations(subject: string, subcategory: string): readonly string[] {
  return courseSubcategories(subject).find((branch) => branch.name === subcategory)?.specializations || [];
}

export function courseExerciseProfile(subject: string, subcategory: string, specialization: string): CourseExerciseProfile | null {
  const branch = courseSubcategories(subject).find((candidate) => candidate.name === subcategory);
  return branch?.specializations.includes(specialization) ? branch.exerciseProfile : null;
}

/**
 * Returns a complete, valid path for legacy courses that only stored subject and
 * level. General branches are intentionally listed last in each subject taxonomy.
 */
export function defaultCourseTaxonomy(
  subject: string,
  level: string,
  evidenceSource: CourseClassificationEvidence = "courseIdentity",
): CourseCategory | null {
  if (!SUBJECT_SET.has(subject) || !LEVEL_SET.has(level)) return null;
  const branches = courseSubcategories(subject);
  const branch = [...branches].reverse().find((candidate) => /general|other/i.test(candidate.name)) || branches.at(-1);
  const specialization = branch?.specializations.at(-1);
  if (!branch || !specialization) return null;
  return validateCourseCategoryResponse({
    subject,
    subcategory: branch.name,
    specialization,
    level,
    evidenceSource,
  });
}

export function hasCompleteCourseTaxonomy(category?: CourseCategory): boolean {
  return !!category?.subcategory && !!category.specialization && !!category.exerciseProfile
    && !!courseExerciseProfile(category.subject, category.subcategory, category.specialization);
}

export function validateCourseCategoryResponse(value: unknown): CourseCategory | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const subject = typeof candidate.subject === "string" ? candidate.subject.trim() : "";
  const level = typeof candidate.level === "string" ? candidate.level.trim() : "";
  if (!SUBJECT_SET.has(subject) || !LEVEL_SET.has(level)) return null;
  const subcategory = typeof candidate.subcategory === "string" ? candidate.subcategory.trim() : "";
  const specialization = typeof candidate.specialization === "string" ? candidate.specialization.trim() : "";
  // Legacy subject+level records remain valid for cohort parsing and migration.
  if (!subcategory && !specialization) return { subject, level };
  const exerciseProfile = courseExerciseProfile(subject, subcategory, specialization);
  if (!subcategory || !specialization || !exerciseProfile) return null;
  const evidence = typeof candidate.evidenceSource === "string" ? candidate.evidenceSource.trim() : "";
  const evidenceSource = COURSE_CLASSIFICATION_EVIDENCE.includes(evidence as CourseClassificationEvidence)
    ? evidence as CourseClassificationEvidence
    : undefined;
  return { subject, subcategory, specialization, level, exerciseProfile, ...(evidenceSource ? { evidenceSource } : {}) };
}

export function courseClassificationPrompt(input: CourseClassificationInput): string {
  const topics = (input.topics || []).map((topic) => topic.trim()).filter(Boolean).slice(0, 30);
  const syllabusText = (input.syllabusText || "").trim().slice(0, 18_000);
  const materialTitles = (input.materialTitles || []).map((title) => title.trim()).filter(Boolean).slice(0, 20);
  const taxonomy = COURSE_SUBJECTS.map((subject) => (
    `${subject}: ${COURSE_TAXONOMY[subject].map((branch) => `${branch.name} [${branch.specializations.join("; ")}]`).join(" | ")}`
  )).join("\n");
  return `Classify one course into a stable academic taxonomy used to select useful exam practice.
Return JSON with exactly {"subject":"...","subcategory":"...","specialization":"...","level":"...","evidenceSource":"..."}.
subject MUST be exactly one of: ${COURSE_SUBJECTS.join(", ")}.
subcategory and specialization MUST form one exact parent-child path from TAXONOMY below.
level MUST be exactly one of: ${COURSE_LEVELS.join(", ")}.
evidenceSource MUST be syllabus when usable syllabus content exists, courseMaterials when other content is decisive, or courseIdentity only when content is absent.
Evidence priority is strict: syllabus instructional topics, outcomes, readings, equations, and assessed skills override a vague or misleading course title/code. Other course materials come second. Code/title are fallback evidence only.
Classify what students actually learn, not administrative syllabus content. Prerequisites, policies, instructor details, and grading logistics are not subject evidence.
Use course numbering only as a fallback level heuristic: 100-level = Intro, 200-level = Intermediate, 300+ = Advanced, 500+ or a graduate prefix = Graduate.
Never return a raw school name or raw course code as either value.

TAXONOMY:
${taxonomy}

Course code: ${(input.code || "").trim() || "not provided"}
Course name: ${(input.name || "").trim() || "not provided"}
Extracted instructional topics: ${topics.length ? topics.join("; ") : "not provided"}
Available material titles: ${materialTitles.length ? materialTitles.join("; ") : "not provided"}
${syllabusText ? `AUTHORITATIVE SYLLABUS CONTENT:\n${syllabusText}` : "AUTHORITATIVE SYLLABUS CONTENT: not provided"}`;
}

/** Applies automatic classification only while the category remains AI-owned/unset. */
export function applyAutomaticCourseCategory(course: Course, category: CourseCategory): Course {
  if (course.categorySource === "manual") return course;
  const validated = validateCourseCategoryResponse(category);
  if (!validated) return course;
  return { ...course, category: validated, categorySource: "ai" };
}

export function courseCategoryKey(category?: CourseCategory): string | null {
  const validated = validateCourseCategoryResponse(category);
  return validated ? `${validated.subject}|${validated.level}` : null;
}

/**
 * Return the cohort category that should be used for leaderboard membership.
 * Imported classifications can outlive a changed classifier response, so a
 * recognisable course identity (for example ENGR 301 or PHY 205) must outrank
 * a stale subject label. This keeps the leaderboard aligned with the course
 * the student actually has instead of creating an unrelated Biology cohort.
 */
export function leaderboardCategoryForCourse(course: Course): CourseCategory | null {
  const current = validateCourseCategoryResponse(course.category);
  // Identity hints may repair a contradictory saved classification, but they do
  // not replace the normal classification flow for a brand-new/unclassified
  // course. Until classification completes, it must stay out of cohorts.
  if (!current) return null;
  const identitySubject = courseIdentitySubjectHint({ code: course.code, name: course.name });
  if (!identitySubject) return current;
  if (current?.subject === identitySubject) return current;

  const number = String(course.code || course.name || "").match(/\b(\d{3,4})\b/)?.[1];
  const level = current?.level || (
    number
      ? Number(number) >= 500 ? "Graduate" : Number(number) >= 300 ? "Advanced" : Number(number) >= 200 ? "Intermediate" : "Intro"
      : "Intermediate"
  );
  return defaultCourseTaxonomy(identitySubject, level) || current;
}

/**
 * Single source of truth for every XP write and leaderboard read. Keeping this
 * beside the category resolver prevents one screen from writing XP to a stale
 * persisted category while another screen displays the identity-correct cohort.
 */
export function leaderboardCategoryKeyForCourse(course?: Course): string | null {
  return course ? courseCategoryKey(leaderboardCategoryForCourse(course) || undefined) : null;
}

export function parseCourseCategoryKey(value: unknown): CourseCategory | null {
  const [subject, level, extra] = String(value || "").split("|");
  if (extra !== undefined) return null;
  return validateCourseCategoryResponse({ subject, level });
}

/** Unclassified courses deliberately have no cohort key and cannot enter a leaderboard. */
export function courseBelongsToCohort(course: Course, categoryKey: string): boolean {
  const ownKey = leaderboardCategoryKeyForCourse(course);
  return ownKey !== null && ownKey === categoryKey;
}
