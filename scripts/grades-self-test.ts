import assert from "node:assert/strict";
import type { Course, CourseItem, GradingContract } from "../src/lib/types";

const {
  parseWeightPercent,
  parseScorePercent,
  letterForPercent,
  pointsForPercent,
  letterToPercent,
  courseGrade,
  gradedItems,
  projectedFinal,
  neededForTarget,
  computeGpa,
  computeManualGpa,
  neededManual,
  normalizeGradeTargetInput,
  gpaMax,
  contractCurrentGrade,
  contractProjectedFinal,
  contractNeededForTarget,
  contractTotalWeight,
  contractScoresFromItems,
  itemForComponent,
} = await import("../src/lib/grades");

let n = 0;
function ok(label: string, cond: boolean) { n++; assert.ok(cond, label); }
function near(label: string, a: number | null, b: number, eps = 0.01) { n++; assert.ok(a != null && Math.abs(a - b) <= eps, `${label}: got ${a}, want ${b}`); }

function item(overrides: Partial<CourseItem> = {}): CourseItem {
  return {
    id: overrides.id || "i1",
    courseId: overrides.courseId || "c1",
    type: "deadline",
    title: overrides.title || "Assignment",
    confidence: 1,
    status: "approved",
    createdAt: 0,
    ...overrides,
  } as CourseItem;
}

function course(overrides: Partial<Course> = {}): Course {
  return {
    id: overrides.id || "c1",
    code: "CS 101",
    name: "Intro",
    term: "Fall",
    color: "#fff",
    priority: "normal" as Course["priority"],
    weeklyStudyHours: 3,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as Course;
}

// ── parsing ──────────────────────────────────────────────────────────────────
near("weight %", parseWeightPercent("20%"), 20);
near("weight bare", parseWeightPercent("15"), 15);
near("weight number", parseWeightPercent(30), 30);
ok("weight blank → null", parseWeightPercent("") === null);
ok("weight zero → null", parseWeightPercent("0%") === null);
near("weight 100 stays valid", parseWeightPercent("100%"), 100);
ok("weight >100 → null", parseWeightPercent("150%") === null);
ok("weight number >100 → null", parseWeightPercent(2000) === null);
// A weight can never exceed 100%. The extractor sometimes misfiles a date/time into
// the weight field; it must be rejected, not parsed as a giant weight that corrupts totals.
ok("weight from misfiled timestamp → null", parseWeightPercent("2000-01-01T08:20:00Z") === null);
ok("weight from misfiled date → null", parseWeightPercent("2026-05-27") === null);

near("score %", parseScorePercent("85%"), 85);
near("score fraction", parseScorePercent("17/20"), 85);
near("score fraction spaces", parseScorePercent("8 / 10"), 80);
near("score letter A-", parseScorePercent("A-"), 91);
near("score bonus >100", parseScorePercent("105%"), 105);
ok("score garbage → null", parseScorePercent("n/a") === null);
ok("score blank → null", parseScorePercent("") === null);
ok("fraction div0 → null", parseScorePercent("5/0") === null);
ok("unchanged letter target stays semantic", normalizeGradeTargetInput("B+", "88") === "B+");
ok("changed letter target becomes numeric", normalizeGradeTargetInput("B+", "89") === "89%");
ok("cleared target becomes undefined", normalizeGradeTargetInput("B+", "") === undefined);

// ── scale ──────────────────────────────────────────────────────────────────
ok("94 → A", letterForPercent(94) === "A");
ok("91 → A-", letterForPercent(91) === "A-");
ok("59 → F", letterForPercent(59) === "F");
near("A points", pointsForPercent(95), 4.0);
near("A- points", pointsForPercent(91), 3.7);
near("F points", pointsForPercent(40), 0);
near("honors weighted A → 5.0", pointsForPercent(95, { weighted: true, honors: true }), 5.0);
near("honors but unweighted A → 4.0", pointsForPercent(95, { weighted: false, honors: true }), 4.0);
near("honors F stays 0", pointsForPercent(30, { weighted: true, honors: true }), 0);
ok("letterToPercent B+", letterToPercent("b+") === 88);
ok("letterToPercent invalid", letterToPercent("Z") === null);

// ── course grade (weighted) ──────────────────────────────────────────────────
{
  const items = [
    item({ id: "a", weight: "20%", score: "90%" }),   // 18.0 earned of 20
    item({ id: "b", weight: "30%", score: "80%" }),   // 24.0 earned of 30
    item({ id: "c", weight: "50%" }),                  // final, ungraded
  ];
  const g = courseGrade(items);
  ok("weighted basis", g.basis === "weighted");
  ok("gradedCount 2", g.gradedCount === 2);
  near("gradedWeight 50", g.gradedWeight, 50);
  near("totalWeight 100", g.totalWeight, 100);
  // (18+24)/50 = 84
  near("current standing 84%", g.percent, 84);
  ok("gradedItems count", gradedItems(items).length === 2);

  // projected final if remaining 50% earns 84 (default assume = current)
  near("projected final = current when assume=current", projectedFinal(items), 84);
  // if the final earns 100: (18+24+50)/100 = 92
  near("projected final w/ 100 on rest", projectedFinal(items, 100), 92);

  // need 90 overall: (0.9*100 - 42)/50*100 = 96
  const need = neededForTarget(items, 90);
  near("needed for A-", need!.needed, 96);
  ok("A- achievable", need!.achievable === true && need!.remainingWeight === 50);

  // need 95 overall: (95-42)/50*100 = 106 → impossible
  ok("A+ target unachievable", neededForTarget(items, 95)!.achievable === false);
}

// ── course grade (unweighted average) ────────────────────────────────────────
{
  const items = [item({ id: "a", score: "90" }), item({ id: "b", score: "80" }), item({ id: "c" })];
  const g = courseGrade(items);
  ok("average basis", g.basis === "average");
  near("average 85", g.percent, 85);
}

// ── no grades yet ────────────────────────────────────────────────────────────
{
  const g = courseGrade([item({ id: "a", weight: "50%" }), item({ id: "b", weight: "50%" })]);
  ok("none basis", g.basis === "none" && g.percent === null);
  ok("neededForTarget with weights but no scores", neededForTarget([item({ weight: "100%" })], 90)!.needed === 90);
  ok("projected null when no weight", projectedFinal([item({ score: "90%" })]) === null);
}

// ── already secured ──────────────────────────────────────────────────────────
{
  const items = [item({ id: "a", weight: "90%", score: "100%" }), item({ id: "b", weight: "10%" })];
  const need = neededForTarget(items, 85); // earned 90 of 100 already → secured
  ok("target already secured", need!.alreadySecured === true);
}

// ── GPA (from courses+items) ─────────────────────────────────────────────────
{
  const c1 = course({ id: "c1", credits: 3 });                 // 95 → A → 4.0
  const c2 = course({ id: "c2", credits: 4, honors: true });   // 83 → B → 3.0 (weighted → 4.0)
  const c3 = course({ id: "c3", credits: 3 });                 // no grades → excluded
  const byCourse = (id: string): CourseItem[] => ({
    c1: [item({ courseId: "c1", weight: "100%", score: "95%" })],
    c2: [item({ courseId: "c2", weight: "100%", score: "83%" })],
    c3: [item({ courseId: "c3", weight: "50%" })],
  } as Record<string, CourseItem[]>)[id] || [];

  const un = computeGpa([c1, c2, c3], byCourse, { weighted: false });
  // (4.0*3 + 3.0*4) / 7 = 24/7 = 3.4286
  near("unweighted GPA", un.gpa, 3.43);
  near("counted credits", un.totalCredits, 7);
  ok("c3 excluded", un.rows.find((r) => r.course.id === "c3")!.included === false);

  const w = computeGpa([c1, c2, c3], byCourse, { weighted: true });
  // (4.0*3 + 4.0*4)/7 = 28/7 = 4.0
  near("weighted GPA (honors bump)", w.gpa, 4.0);
}

// ── credits default to 1 ─────────────────────────────────────────────────────
{
  const c1 = course({ id: "c1" });
  const c2 = course({ id: "c2" });
  const byCourse = (id: string): CourseItem[] => ({
    c1: [item({ courseId: "c1", score: "100%" })],   // 4.0
    c2: [item({ courseId: "c2", score: "70%" })],    // C- → 1.7
  } as Record<string, CourseItem[]>)[id] || [];
  const g = computeGpa([c1, c2], byCourse);
  near("default-credit GPA = mean", g.gpa, (4.0 + 1.7) / 2);
  near("default credits = 2", g.totalCredits, 2);
}

// ── manual GPA calculator ────────────────────────────────────────────────────
{
  const r = computeManualGpa([
    { letter: "A", credits: 3 },
    { percent: 85, credits: 3 },
    { letter: "B-", credits: 4 },
  ]);
  // 4.0*3 + 3.0*3 + 2.7*4 = 12 + 9 + 10.8 = 31.8 / 10 = 3.18
  near("manual GPA", r.gpa, 3.18);
  ok("manual empty → null", computeManualGpa([{ credits: 3 }]).gpa === null);
}

// ── manual what-if ───────────────────────────────────────────────────────────
{
  // current 88 on 60% graded, 40% final left, want 90 → x = (90 - 88*0.6)/0.4 = 93
  const r = neededManual(88, 40, 90);
  near("manual needed", r!.needed, 93);
  ok("manual achievable", r!.achievable === true);
  // want 95 → (95 - 52.8)/0.4 = 105.5 → impossible
  ok("manual unachievable", neededManual(88, 40, 95)!.achievable === false);
  // already secured: 100 on 90% graded, want 85
  ok("manual secured", neededManual(100, 10, 85)!.alreadySecured === true);
  // no remaining weight
  ok("manual no remaining", neededManual(80, 0, 75)!.achievable === true);
}

// ── 4.3 scale ────────────────────────────────────────────────────────────────
{
  near("gpaMax 4.0", gpaMax("4.0"), 4.0);
  near("gpaMax 4.3", gpaMax("4.3"), 4.3);
  ok("97 → A+", letterForPercent(97) === "A+");
  ok("95 → A (not A+)", letterForPercent(95) === "A");
  // A+ points: 4.0 on default scale, 4.3 on 4.3 scale
  near("A+ on 4.0 scale", pointsForPercent(98), 4.0);
  near("A+ on 4.3 scale", pointsForPercent(98, { scale: "4.3" }), 4.3);
  near("A on 4.3 scale stays 4.0", pointsForPercent(94, { scale: "4.3" }), 4.0);
  // weighted honors A+ on 4.3 → 5.3
  near("honors A+ weighted 4.3", pointsForPercent(98, { scale: "4.3", weighted: true, honors: true }), 5.3);

  // GPA with a 98% course on the 4.3 scale
  const c1 = course({ id: "c1", credits: 3 });
  const c2 = course({ id: "c2", credits: 3 });
  const byCourse = (id: string): CourseItem[] => ({
    c1: [item({ courseId: "c1", score: "98%" })],  // A+ → 4.3 on 4.3 scale
    c2: [item({ courseId: "c2", score: "85%" })],  // B → 3.0
  } as Record<string, CourseItem[]>)[id] || [];
  near("GPA on 4.3 scale", computeGpa([c1, c2], byCourse, { scale: "4.3" }).gpa, (4.3 + 3.0) / 2);
  near("GPA on 4.0 scale caps A+ at 4.0", computeGpa([c1, c2], byCourse, { scale: "4.0" }).gpa, (4.0 + 3.0) / 2);
  // manual A+ on 4.3
  near("manual GPA 4.3 A+", computeManualGpa([{ letter: "A+", credits: 3 }], { scale: "4.3" }).gpa, 4.3);
}

// ── Grading contracts: capped group (ENGR 213) + best-of variants (PHYS 204) ──
{
  // ENGR 213: Midterm 20 + Final 60 + {Project 6, Quizzes 9, WebWork 10} where the three
  // starred components combine to AT MOST 20% → listed 105% total effectively caps at 100%.
  const engr213: GradingContract = {
    components: [
      { key: "midterm", label: "Midterm", weight: 20 },
      { key: "final", label: "Final", weight: 60 },
      { key: "project", label: "Project", weight: 6 },
      { key: "quizzes", label: "Quizzes", weight: 9 },
      { key: "webwork", label: "WebWork", weight: 10 },
    ],
    caps: [{ keys: ["project", "quizzes", "webwork"], cap: 20, label: "Project+Quizzes+WebWork" }],
  };
  near("ENGR213 total weight caps 105→100", contractTotalWeight(engr213), 100);
  // Perfect scores → 100, NOT 105.
  near("ENGR213 all 100 → 100 (capped)", contractCurrentGrade(engr213, { midterm: 100, final: 100, project: 100, quizzes: 100, webwork: 100 }).percent, 100);
  // 80 on exams, aced the capped group → 16 + 48 + min(25,20)=20 = 84.
  near("ENGR213 80/80 + full group → 84", contractCurrentGrade(engr213, { midterm: 80, final: 80, project: 100, quizzes: 100, webwork: 100 }).percent, 84);
  // Buffer: ace project+quizzes, bomb webwork → group earns 15 (<20) so you lose 5 → 95.
  near("ENGR213 buffer: webwork 0 → 95", contractCurrentGrade(engr213, { midterm: 100, final: 100, project: 100, quizzes: 100, webwork: 0 }).percent, 95);
  // Buffer protects a weak component: webwork 50% still fills the group to 20 → 100.
  near("ENGR213 buffer absorbs a weak webwork → 100", contractCurrentGrade(engr213, { midterm: 100, final: 100, project: 100, quizzes: 100, webwork: 50 }).percent, 100);
  // Current standing on graded work only (just the midterm graded 80).
  near("ENGR213 current standing = graded only", contractCurrentGrade(engr213, { midterm: 80, final: null, project: null, quizzes: null, webwork: null }).percent, 80);

  // PHYS 204: Quizzes 7 + Assignments 12 + flexible exams. Scheme A {M31,F50} vs Scheme B
  // {M0,F81}; B available only when the Midterm is ≥ 35%. Take the most advantageous.
  const phys204: GradingContract = {
    components: [
      { key: "quizzes", label: "Quizzes", weight: 7 },
      { key: "assignments", label: "Assignments", weight: 12 },
      { key: "midterm", label: "Midterm", weight: 31 },
      { key: "final", label: "Final", weight: 50 },
    ],
    variants: [
      { label: "Scheme A", weights: { midterm: 31, final: 50 } },
      { label: "Scheme B", weights: { midterm: 0, final: 81 }, eligibility: { key: "midterm", minScore: 35 } },
    ],
  };
  near("PHYS204 total weight = 100", contractTotalWeight(phys204), 100);
  // Weak midterm, strong final, eligible (40≥35) → Scheme B drops the midterm → 91.9.
  const g1 = contractCurrentGrade(phys204, { quizzes: 100, assignments: 100, midterm: 40, final: 90 });
  near("PHYS204 picks Scheme B when final >> midterm", g1.percent, 91.9);
  ok("PHYS204 reports the winning scheme (B)", g1.variantLabel === "Scheme B");
  // Midterm below 35 → NOT eligible for B → stuck on Scheme A → 73.3.
  const g2 = contractCurrentGrade(phys204, { quizzes: 100, assignments: 100, midterm: 30, final: 90 });
  near("PHYS204 ineligible (midterm<35) → Scheme A", g2.percent, 73.3);
  ok("PHYS204 does not report Scheme B when ineligible", g2.variantLabel !== "Scheme B");
  // Strong midterm, weak final → keeping the midterm (Scheme A) is better → 66.9.
  const g3 = contractCurrentGrade(phys204, { quizzes: 100, assignments: 100, midterm: 90, final: 40 });
  near("PHYS204 keeps midterm when it helps", g3.percent, 66.9);
  // Needed-for-target honors best-of: with final ungraded, need ~75.3% on the final for 80 overall.
  const need = contractNeededForTarget(phys204, { quizzes: 100, assignments: 100, midterm: 40, final: null }, 80);
  ok("PHYS204 needed-for-target is achievable", !!need && need.achievable);
  near("PHYS204 needed-on-final ≈ 75.3", need!.needed, 75.3, 0.5);

  // Item bridging: entered scores on CourseItems flow into the contract by label match.
  const items: CourseItem[] = [
    item({ id: "m", title: "Midterm Exam", type: "exam", score: "40%" }),
    item({ id: "f", title: "Final Exam", type: "exam" }),
    item({ id: "q", title: "Weekly Quizzes", type: "quiz", score: "100%" }),
    item({ id: "a", title: "Weekly Assignments", type: "deadline", score: "100%" }),
  ];
  ok("itemForComponent matches Final Exam ↔ final", itemForComponent(items, { key: "final", label: "Final" })?.id === "f");
  const scores = contractScoresFromItems(phys204, items);
  near("bridged midterm score", scores.midterm as number, 40);
  ok("bridged final is ungraded", scores.final == null);
  near("bridged → same projected as manual", contractProjectedFinal(phys204, scores, 90)!, contractProjectedFinal(phys204, { quizzes: 100, assignments: 100, midterm: 40, final: 90 }, 90)!);

  const twoMidterms: GradingContract = {
    components: [
      { key: "midterm_1", label: "Midterm 1", weight: 50 },
      { key: "midterm_2", label: "Midterm 2", weight: 50 },
    ],
  };
  const distinctMidtermScores = contractScoresFromItems(twoMidterms, [
    item({ id: "m1", title: "Midterm 1", type: "exam", score: "80%" }),
    item({ id: "m2", title: "Midterm 2", type: "exam", score: "60%" }),
  ]);
  near("numbered component 1 maps to Midterm 1", distinctMidtermScores.midterm_1 as number, 80);
  near("numbered component 2 maps to Midterm 2", distinctMidtermScores.midterm_2 as number, 60);
  near("distinct midterms produce the real average", contractCurrentGrade(twoMidterms, distinctMidtermScores).percent, 70);
}

console.log(`✓ grades self-test passed (${n} assertions)`);
