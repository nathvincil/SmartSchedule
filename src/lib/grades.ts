/**
 * Grade & GPA engine — the portable math behind Fasti's grade layer.
 *
 * Everything here is pure and dependency-free so it can be unit-tested and reused by
 * the Course Hub grade view, the standalone GPA/what-if calculators, and grade-weighted
 * planning. It does NOT talk to school portals — grades are entered manually against the
 * weights Fasti already parses from a syllabus (`CourseItem.weight`).
 */
import type { Course, CourseItem, GradingContract, GradeVariant } from "./types";

// ── Parsing ────────────────────────────────────────────────────────────────
/** A grade weight ("20%", "20", 20) → its numeric percent, or null if unusable.
 *  A weight is a share of the final grade, so it must land in (0, 100]. A larger value
 *  is never a real weight — most often a date/time the extractor misfiled into the
 *  weight field (e.g. "2000-01-01T08:20:00Z" parses to 2000) — and is rejected so it
 *  cannot silently corrupt the grade total. */
export function parseWeightPercent(value: string | number | undefined | null): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) && value > 0 && value <= 100 ? value : null;
  const m = value.replace(",", ".").match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : null;
}

/** A score entered on an item → its percent. Accepts "85%", "85", "17/20", or a letter
 *  ("A-", "B+"). Returns null when it can't be read as a grade. */
export function parseScorePercent(value: string | number | undefined | null): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? clampPercent(value) : null;
  const text = value.trim();
  if (!text) return null;
  // fraction: "17/20", "8 / 10"
  const frac = text.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (frac) {
    const num = Number(frac[1]);
    const den = Number(frac[2]);
    if (den > 0) return clampPercent((num / den) * 100);
    return null;
  }
  // letter grade: "A", "A-", "B+", …
  const letter = letterToPercent(text);
  if (letter != null) return letter;
  // plain percent: "85", "85%", "85.5"
  const pct = text.match(/-?\d+(\.\d+)?/);
  if (pct) return clampPercent(Number(pct[0]));
  return null;
}

/**
 * Keep a semantic target such as "B+" when the numeric target field is opened
 * and blurred without changing its equivalent percent. Once the user enters a
 * different number, the numeric target becomes the new source of truth.
 */
export function normalizeGradeTargetInput(current: string | undefined, input: string): string | undefined {
  const clean = input.trim().replace(/%/g, "");
  if (!clean) return undefined;
  const next = parseScorePercent(clean);
  if (next == null) return current?.trim() || undefined;
  const previous = parseScorePercent(current);
  const semanticTarget = /[a-f]/i.test(current || "");
  if (semanticTarget && previous != null && Math.abs(previous - next) < 0.001) {
    return current!.trim();
  }
  return `${next}%`;
}

function clampPercent(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(150, n)); // allow >100 for extra-credit / bonus points
}

// ── GPA scale ─────────────────────────────────────────────────────────────
/** The unweighted top of the scale. "4.0" folds A+ into A=4.0 (most US schools);
 *  "4.3" gives A+ = 4.3 (many Canadian schools + some US). */
export type GpaScale = "4.0" | "4.3";
export const GPA_SCALES: GpaScale[] = ["4.0", "4.3"];
export function gpaMax(scale: GpaScale = "4.0"): number { return scale === "4.3" ? 4.3 : 4.0; }

interface GradeBand { min: number; letter: string; points: number; plus?: number }
// Standard US letter bands. `plus` is the value on a 4.3 scale where it differs.
const BANDS: GradeBand[] = [
  { min: 97, letter: "A+", points: 4.0, plus: 4.3 },
  { min: 93, letter: "A", points: 4.0 },
  { min: 90, letter: "A-", points: 3.7 },
  { min: 87, letter: "B+", points: 3.3 },
  { min: 83, letter: "B", points: 3.0 },
  { min: 80, letter: "B-", points: 2.7 },
  { min: 77, letter: "C+", points: 2.3 },
  { min: 73, letter: "C", points: 2.0 },
  { min: 70, letter: "C-", points: 1.7 },
  { min: 67, letter: "D+", points: 1.3 },
  { min: 63, letter: "D", points: 1.0 },
  { min: 60, letter: "D-", points: 0.7 },
  { min: 0, letter: "F", points: 0.0 },
];

/** Percent → letter grade ("A+", "A-", "B+", "F", …). */
export function letterForPercent(percent: number): string {
  const band = BANDS.find((b) => percent >= b.min) || BANDS[BANDS.length - 1];
  return band.letter;
}

/** Percent → GPA points on the chosen scale. `honors` adds +1.0 (weighted), floored at F. */
export function pointsForPercent(percent: number, opts: { weighted?: boolean; honors?: boolean; scale?: GpaScale } = {}): number {
  const band = BANDS.find((b) => percent >= b.min) || BANDS[BANDS.length - 1];
  const base = opts.scale === "4.3" && band.plus != null ? band.plus : band.points;
  const bonus = opts.weighted && opts.honors && base > 0 ? 1.0 : 0;
  return round2(base + bonus);
}

/** A letter grade ("A-", "b+") → a representative percent (band minimum), or null. */
export function letterToPercent(text: string): number | null {
  const norm = text.trim().toUpperCase().replace(/\s+/g, "");
  const m = norm.match(/^([A-DF])([+-])?$/);
  if (!m) return null;
  const key = `${m[1]}${m[2] || ""}`;
  const found = BANDS.find((b) => b.letter === key);
  if (found) return found.min === 93 ? 95 : found.min + 1; // sit inside the band, not on its edge
  // bare letters like "E" are invalid
  return null;
}

// ── Course grade from items ──────────────────────────────────────────────────
export type GradeBasis = "weighted" | "average" | "none";

export interface CourseGrade {
  /** Grade on graded work so far, as a percent, or null if nothing is graded yet. */
  percent: number | null;
  letter: string | null;
  basis: GradeBasis;
  gradedCount: number;
  /** Sum of weights of graded items (weighted basis only). */
  gradedWeight: number;
  /** Sum of all defined item weights (graded + not), weighted basis only. */
  totalWeight: number;
  /** For a best-of contract: which scheme is currently winning (e.g. "Scheme B"), if any. */
  variantLabel?: string;
}

/** Items that carry a usable score. */
export function gradedItems(items: CourseItem[]): CourseItem[] {
  return items.filter((it) => parseScorePercent(it.score) != null);
}

/**
 * A course's grade on the work completed so far.
 * - Weighted basis: when graded items carry weights, grade = Σ(score×weight)/Σ(weight)
 *   over the *graded* items — i.e. "where you stand on what's been graded".
 * - Average basis: when scores exist but no weights, a simple mean of the scores.
 */
export function courseGrade(items: CourseItem[]): CourseGrade {
  const scored = gradedItems(items);
  const totalWeight = items.reduce((s, it) => s + (parseWeightPercent(it.weight) || 0), 0);
  if (scored.length === 0) {
    return { percent: null, letter: null, basis: "none", gradedCount: 0, gradedWeight: 0, totalWeight };
  }
  const weighted = scored.filter((it) => parseWeightPercent(it.weight) != null);
  if (weighted.length > 0) {
    let earned = 0;
    let gradedWeight = 0;
    for (const it of weighted) {
      const w = parseWeightPercent(it.weight)!;
      const s = parseScorePercent(it.score)!;
      earned += (s / 100) * w;
      gradedWeight += w;
    }
    const percent = gradedWeight > 0 ? round2((earned / gradedWeight) * 100) : null;
    return { percent, letter: percent == null ? null : letterForPercent(percent), basis: "weighted", gradedCount: weighted.length, gradedWeight: round2(gradedWeight), totalWeight: round2(totalWeight) };
  }
  // no weights: simple average
  const avg = scored.reduce((s, it) => s + parseScorePercent(it.score)!, 0) / scored.length;
  const percent = round2(avg);
  return { percent, letter: letterForPercent(percent), basis: "average", gradedCount: scored.length, gradedWeight: 0, totalWeight };
}

/**
 * Projected FINAL grade if the remaining weighted items all earn `assumedPercent`
 * (defaults to the current average). Only meaningful on a weighted basis.
 * Returns null when there is no defined weight to project over.
 */
export function projectedFinal(items: CourseItem[], assumedPercent?: number): number | null {
  const totalWeight = items.reduce((s, it) => s + (parseWeightPercent(it.weight) || 0), 0);
  if (totalWeight <= 0) return null;
  const cur = courseGrade(items);
  let earned = 0;
  for (const it of items) {
    const w = parseWeightPercent(it.weight);
    if (w == null) continue;
    const s = parseScorePercent(it.score);
    if (s != null) earned += (s / 100) * w;
  }
  const remaining = totalWeight - cur.gradedWeight;
  const assume = assumedPercent != null ? assumedPercent : (cur.percent ?? 0);
  const projected = (earned + (assume / 100) * remaining) / totalWeight * 100;
  return round2(projected);
}

export interface NeededResult {
  /** Average percent needed on the remaining weighted work to hit the target. */
  needed: number;
  /** Weight (percent of grade) that is still ungraded. */
  remainingWeight: number;
  /** true when `needed` is between 0 and 100 (a realistic score). */
  achievable: boolean;
  /** true when the target is already locked in regardless of remaining work. */
  alreadySecured: boolean;
}

/** "What do I need on the rest to finish with `targetPercent`?" — over weighted items. */
export function neededForTarget(items: CourseItem[], targetPercent: number): NeededResult | null {
  const totalWeight = items.reduce((s, it) => s + (parseWeightPercent(it.weight) || 0), 0);
  if (totalWeight <= 0) return null;
  let earned = 0;
  let gradedWeight = 0;
  for (const it of items) {
    const w = parseWeightPercent(it.weight);
    if (w == null) continue;
    const s = parseScorePercent(it.score);
    if (s != null) { earned += (s / 100) * w; gradedWeight += w; }
  }
  const remaining = totalWeight - gradedWeight;
  if (remaining <= 0) {
    // nothing left to grade — compare final vs target
    const final = earned / totalWeight * 100;
    return { needed: 0, remainingWeight: 0, achievable: final >= targetPercent, alreadySecured: final >= targetPercent };
  }
  const needed = ((targetPercent / 100) * totalWeight - earned) / remaining * 100;
  return {
    needed: round2(needed),
    remainingWeight: round2(remaining),
    achievable: needed >= 0 && needed <= 100,
    alreadySecured: needed <= 0,
  };
}

/**
 * Standalone "what do I need?" for the free calculator — no items required.
 * `current` is your grade on the graded work so far; `remainingWeightPct` is the share
 * of the final grade still ungraded (e.g. a 40% final → 40). Returns the average score
 * needed on that remaining work to finish at `target`.
 */
export function neededManual(current: number, remainingWeightPct: number, target: number): NeededResult | null {
  const r = Math.max(0, Math.min(100, remainingWeightPct));
  if (r <= 0) return { needed: 0, remainingWeight: 0, achievable: current >= target, alreadySecured: current >= target };
  const gradedShare = (100 - r) / 100;
  const needed = (target - current * gradedShare) / (r / 100);
  return {
    needed: round2(needed),
    remainingWeight: r,
    achievable: needed >= 0 && needed <= 100,
    alreadySecured: needed <= 0,
  };
}

// ── Grading contracts (capped groups, best-of-variant schemes) ───────────────
// Some courses grade on more than flat per-item weights. Evaluate such a contract
// EXACTLY and deterministically here, so the result never depends on how the syllabus
// was phrased or on a nondeterministic extraction. Two real contracts handled:
//  • Capped group (ENGR 213): a set of components whose COMBINED contribution is capped
//    (Project+Quizzes+WebWork nominally 25% but count for at most 20% → 105% total → 100%).
//  • Best-of variants (PHYS 204): the exam split uses whichever eligible weighting is most
//    advantageous (Scheme A {M31,F50} vs Scheme B {M0,F81}, B needs Midterm ≥ 35%).

export type ContractScoreMap = Record<string, number | null | undefined>;

function componentBaseWeight(contract: GradingContract, key: string): number {
  return contract.components.find((c) => c.key === key)?.weight ?? 0;
}
function effectiveWeight(contract: GradingContract, variant: GradeVariant | null, key: string): number {
  if (variant && Object.prototype.hasOwnProperty.call(variant.weights, key)) return variant.weights[key];
  return componentBaseWeight(contract, key);
}
function scoreOf(scores: ContractScoreMap, key: string): number | null {
  const v = scores[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function variantEligible(variant: GradeVariant, scores: ContractScoreMap, assume: number | null): boolean {
  if (!variant.eligibility) return true;
  const s = scoreOf(scores, variant.eligibility.key);
  const val = s == null ? assume : s; // ungraded gate under projection → optimistic (most advantageous)
  return val == null ? true : val >= variant.eligibility.minScore;
}

/** Grade under ONE weighting, applying capped groups. `assume` fills ungraded components
 *  (null → exclude them = "grade on graded work so far"). Returns {percent, gradedWeight}
 *  where percent is null when nothing counts. */
function gradeUnderVariant(contract: GradingContract, variant: GradeVariant | null, scores: ContractScoreMap, assume: number | null): { percent: number | null; countedWeight: number } {
  const capKeys = new Set((contract.caps || []).flatMap((c) => c.keys));
  let earned = 0;
  let denom = 0;
  for (const c of contract.components) {
    if (capKeys.has(c.key)) continue;
    const w = effectiveWeight(contract, variant, c.key);
    if (w <= 0) continue;
    const s = scoreOf(scores, c.key);
    const val = s == null ? assume : s;
    if (val == null) continue;
    earned += (val / 100) * w;
    denom += w;
  }
  for (const cap of contract.caps || []) {
    let gEarned = 0;
    let gWeight = 0;
    let counted = false;
    for (const key of cap.keys) {
      const w = effectiveWeight(contract, variant, key);
      if (w <= 0) continue;
      const s = scoreOf(scores, key);
      const val = s == null ? assume : s;
      if (val == null) continue;
      gEarned += (val / 100) * w;
      gWeight += w;
      counted = true;
    }
    if (counted) {
      earned += Math.min(gEarned, cap.cap);
      denom += Math.min(gWeight, cap.cap);
    }
  }
  return { percent: denom > 0 ? (earned / denom) * 100 : null, countedWeight: denom };
}

/** The most advantageous ELIGIBLE variant's grade (or the base weighting when no variants).
 *  Returns the chosen variant label so the UI can explain which scheme was applied. */
function bestVariantGrade(contract: GradingContract, scores: ContractScoreMap, assume: number | null): { percent: number | null; variantLabel?: string } {
  // The base weighting (null) is ALWAYS a candidate: it is the unconditional default the
  // student is guaranteed, so an eligibility-gated variant can only ever add upside. This
  // also keeps the result correct if the extractor forgets to list the default scheme.
  const candidates: (GradeVariant | null)[] = contract.variants?.length ? [null, ...contract.variants] : [null];
  let best: { percent: number | null; variantLabel?: string } = { percent: null };
  for (const v of candidates) {
    if (v && !variantEligible(v, scores, assume)) continue;
    const g = gradeUnderVariant(contract, v, scores, assume);
    if (g.percent != null && (best.percent == null || g.percent > best.percent)) best = { percent: g.percent, variantLabel: v?.label };
  }
  return best;
}

export interface ContractGrade {
  percent: number | null;   // grade on graded work so far (null if nothing graded)
  letter: string | null;
  variantLabel?: string;    // which best-of scheme is currently winning, if any
}
/** Current standing on graded work under the contract (ungraded work excluded). */
export function contractCurrentGrade(contract: GradingContract, scores: ContractScoreMap): ContractGrade {
  const best = bestVariantGrade(contract, scores, null);
  const percent = best.percent == null ? null : round2(best.percent);
  return { percent, letter: percent == null ? null : letterForPercent(percent), variantLabel: best.variantLabel };
}
/** Projected FINAL grade if every ungraded component earns `assume` (default: current standing). */
export function contractProjectedFinal(contract: GradingContract, scores: ContractScoreMap, assume?: number): number | null {
  const fill = assume != null ? assume : (contractCurrentGrade(contract, scores).percent ?? 0);
  const best = bestVariantGrade(contract, scores, fill);
  return best.percent == null ? null : round2(best.percent);
}
/** "What do I need on the rest to finish at `target`?" — solved numerically so caps and
 *  best-of variants are honored exactly (no fragile closed-form inversion). */
export function contractNeededForTarget(contract: GradingContract, scores: ContractScoreMap, targetPercent: number): NeededResult | null {
  const allGraded = contract.components.every((c) => scoreOf(scores, c.key) != null);
  if (allGraded) {
    const finalPct = bestVariantGrade(contract, scores, null).percent;
    if (finalPct == null) return null;
    return { needed: 0, remainingWeight: 0, achievable: finalPct >= targetPercent, alreadySecured: finalPct >= targetPercent };
  }
  const atZero = contractProjectedFinal(contract, scores, 0);
  const atFull = contractProjectedFinal(contract, scores, 100);
  if (atZero == null || atFull == null) return null;
  // Weight still ungraded, under the base weighting (informational).
  const total = gradeUnderVariant(contract, null, scores, 100).countedWeight;
  const gradedWeight = gradeUnderVariant(contract, null, scores, null).countedWeight;
  const remainingWeight = round2(Math.max(0, total - gradedWeight));
  if (atZero >= targetPercent) return { needed: 0, remainingWeight, achievable: true, alreadySecured: true };
  if (atFull < targetPercent) return { needed: round2(((targetPercent - atZero) / Math.max(atFull - atZero, 1e-9)) * 100), remainingWeight, achievable: false, alreadySecured: false };
  // Monotonic in `assume` → binary-search the uniform score needed on remaining work.
  let lo = 0;
  let hi = 100;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    const g = contractProjectedFinal(contract, scores, mid);
    if (g != null && g >= targetPercent) hi = mid; else lo = mid;
  }
  return { needed: round2(hi), remainingWeight, achievable: hi >= 0 && hi <= 100, alreadySecured: false };
}

/** Sum of the contract's counted weight (post-cap) under the base weighting — should be ~100
 *  for a well-formed contract even when the listed components sum to more (ENGR 213: 105→100). */
export function contractTotalWeight(contract: GradingContract): number {
  return round2(gradeUnderVariant(contract, null, allHundred(contract), 100).countedWeight);
}
function allHundred(contract: GradingContract): ContractScoreMap {
  const m: ContractScoreMap = {};
  for (const c of contract.components) m[c.key] = 100;
  return m;
}

// ── Bridging CourseItems ↔ a contract's components ───────────────────────────
function normTokens(s: string): string[] {
  return String(s || "").toLowerCase().replace(/\d+(?:\.\d+)?\s*%/g, " ").replace(/[^a-z0-9]+/g, " ").split(/\s+/).filter((t) => t.length > 1 || /^\d+$/.test(t));
}

function rankedItemsForComponent(items: CourseItem[], component: { key: string; label: string }): Array<{ item: CourseItem; overlap: number }> {
  const wantedTokens = [...new Set([...normTokens(component.key), ...normTokens(component.label)])];
  const wanted = new Set(wantedTokens);
  const wantedNumbers = new Set(wantedTokens.filter((token) => /^\d+$/.test(token)));
  return items
    .map((item) => {
      const itemTokens = normTokens(item.title);
      const toks = new Set(itemTokens);
      const itemNumbers = new Set(itemTokens.filter((token) => /^\d+$/.test(token)));
      if (wantedNumbers.size && itemNumbers.size && ![...wantedNumbers].some((token) => itemNumbers.has(token))) {
        return { item, overlap: 0 };
      }
      let overlap = 0;
      for (const token of wanted) if (toks.has(token)) overlap++;
      return { item, overlap };
    })
    .filter((candidate) => candidate.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap || a.item.createdAt - b.item.createdAt);
}

/** Match a contract component to the CourseItem that carries its entered score. Matches on
 *  an explicit key token, then on label-token overlap (so "Final Exam" ↔ component "final"). */
export function itemForComponent(items: CourseItem[], component: { key: string; label: string }): CourseItem | undefined {
  return rankedItemsForComponent(items, component)[0]?.item;
}
/** Build the contract score map from the scores entered on matching CourseItems. */
export function contractScoresFromItems(contract: GradingContract, items: CourseItem[]): ContractScoreMap {
  const map: ContractScoreMap = {};
  const used = new Set<string>();
  for (const c of contract.components) {
    const it = rankedItemsForComponent(items, c).find((candidate) => !used.has(candidate.item.id))?.item;
    if (it) used.add(it.id);
    map[c.key] = it ? parseScorePercent(it.score) : null;
  }
  return map;
}

// ── Contract-aware entry points (the UI calls these) ─────────────────────────
// When a course carries a GradingContract, grade math must go through it (caps, best-of);
// otherwise the flat per-item behavior is unchanged. Keeping the dispatch here means call
// sites just pass the optional contract and never branch themselves.
export function courseGradeWithContract(items: CourseItem[], contract?: GradingContract): CourseGrade {
  if (!contract) return courseGrade(items);
  const scores = contractScoresFromItems(contract, items);
  const cur = contractCurrentGrade(contract, scores);
  return {
    percent: cur.percent,
    letter: cur.letter,
    basis: cur.percent == null ? "none" : "weighted",
    gradedCount: gradedItems(items).length,
    gradedWeight: 0,
    totalWeight: contractTotalWeight(contract),
    ...(cur.variantLabel ? { variantLabel: cur.variantLabel } : {}),
  };
}
export function projectedFinalWithContract(items: CourseItem[], contract?: GradingContract, assumedPercent?: number): number | null {
  if (!contract) return projectedFinal(items, assumedPercent);
  return contractProjectedFinal(contract, contractScoresFromItems(contract, items), assumedPercent);
}
export function neededForTargetWithContract(items: CourseItem[], contract: GradingContract | undefined, targetPercent: number): NeededResult | null {
  if (!contract) return neededForTarget(items, targetPercent);
  return contractNeededForTarget(contract, contractScoresFromItems(contract, items), targetPercent);
}

// ── GPA ──────────────────────────────────────────────────────────────────────
export interface CourseGpaRow {
  course: Course;
  percent: number | null;
  letter: string | null;
  points: number | null;
  credits: number;
  included: boolean; // false when no grade is available to count
}

export interface GpaResult {
  gpa: number | null;
  totalCredits: number;
  rows: CourseGpaRow[];
  weighted: boolean;
}

/**
 * Term GPA across courses. Each course's grade comes from its items (current standing);
 * courses with no graded work are listed but excluded from the average. Credits default
 * to 1 when unset so an all-unset term still averages evenly.
 */
export function computeGpa(
  courses: Course[],
  itemsByCourse: (courseId: string) => CourseItem[],
  opts: { weighted?: boolean; scale?: GpaScale } = {},
): GpaResult {
  const weighted = !!opts.weighted;
  const scale = opts.scale;
  const rows: CourseGpaRow[] = courses.map((course) => {
    const grade = courseGrade(itemsByCourse(course.id));
    const credits = course.credits != null && course.credits > 0 ? course.credits : 1;
    const included = grade.percent != null;
    return {
      course,
      percent: grade.percent,
      letter: grade.letter,
      points: grade.percent == null ? null : pointsForPercent(grade.percent, { weighted, honors: course.honors, scale }),
      credits,
      included,
    };
  });
  const counted = rows.filter((r) => r.included && r.points != null);
  const totalCredits = counted.reduce((s, r) => s + r.credits, 0);
  const gpa = totalCredits > 0
    ? round2(counted.reduce((s, r) => s + r.points! * r.credits, 0) / totalCredits)
    : null;
  return { gpa, totalCredits: round2(totalCredits), rows, weighted };
}

/** GPA from ad-hoc rows (the standalone free calculator: type a grade + credits). */
export interface ManualGpaRow { percent?: number | null; letter?: string | null; credits?: number | null; honors?: boolean }
export function computeManualGpa(rows: ManualGpaRow[], opts: { weighted?: boolean; scale?: GpaScale } = {}): { gpa: number | null; totalCredits: number } {
  const weighted = !!opts.weighted;
  const scale = opts.scale;
  let pts = 0;
  let credits = 0;
  for (const r of rows) {
    const percent = r.percent != null ? r.percent : (r.letter ? letterToPercent(r.letter) : null);
    if (percent == null) continue;
    const c = r.credits != null && r.credits > 0 ? r.credits : 1;
    pts += pointsForPercent(percent, { weighted, honors: r.honors, scale }) * c;
    credits += c;
  }
  return { gpa: credits > 0 ? round2(pts / credits) : null, totalCredits: round2(credits) };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
