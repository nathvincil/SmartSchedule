import { useEffect, useMemo, useState } from "react";
import { ChevronRight, GraduationCap, Lock, Sparkles, Target } from "lucide-react";
import { useStore } from "../lib/store";
import { coursesForTerm, resolveActiveTerm } from "../lib/terms";
import type { Course, CourseItem } from "../lib/types";
import {
  courseGrade,
  courseGradeWithContract,
  neededForTargetWithContract,
  projectedFinalWithContract,
  computeManualGpa,
  letterForPercent,
  neededManual,
  neededForTarget,
  normalizeGradeTargetInput,
  projectedFinal,
  parseScorePercent,
  parseWeightPercent,
  gpaMax,
  GPA_SCALES,
  type GpaScale,
  type ManualGpaRow,
} from "../lib/grades";
import type { CourseItemType } from "../lib/types";

// Item types that carry a grade (vs. lectures/office hours) — so extracted syllabus
// assignments/exams show up ready for a score even before a weight is entered.
const GRADED_TYPES: ReadonlySet<CourseItemType> = new Set(["deadline", "exam", "quiz", "lab", "grading"]);
const SCALE_KEY = "fasti.gradeScale";
function readScale(): GpaScale {
  try { const v = localStorage.getItem(SCALE_KEY); if (v === "4.0" || v === "4.3") return v; } catch { /* ignore */ }
  return "4.0";
}
import { TIERS } from "../lib/tiers";
import { Sheet, Tap, Pill, PrimaryButton } from "./ui";
import Paywall from "./Paywall";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";

/** GPA + what-if calculators (free) and per-course grade tracking (Plus). This is Fasti's
 *  answer to the grade-tracker category — no school-portal sync, grades are entered by hand
 *  against the weights Fasti already parses from a syllabus. */
export default function GradesSheet({
  open,
  onClose,
  initialCourseId,
}: {
  open: boolean;
  onClose: () => void;
  initialCourseId?: string | null;
}) {
  const t = useT();
  const allCourses = useStore((s) => s.courses);
  const activeTerm = useStore((s) => s.activeTerm);
  // Grades and GPA follow the semester selected in the workspace. Without this, adding a
  // second semester would silently fold old courses into the GPA the user is looking at.
  // `scopedTerm` resolves an unknown/stale term back to "all", so this can never show an
  // empty grade sheet just because a term string drifted.
  const scopedTerm = useMemo(() => resolveActiveTerm(activeTerm, allCourses), [activeTerm, allCourses]);
  const courses = useMemo(() => coursesForTerm(allCourses, scopedTerm), [allCourses, scopedTerm]);
  const courseItems = useStore((s) => s.courseItems);
  const updateCourse = useStore((s) => s.updateCourse);
  const tier = useStore((s) => s.tier);
  const canTrack = TIERS[tier].limits.grades;

  const [tab, setTab] = useState<"grades" | "gpa">("grades");
  const [weighted, setWeighted] = useState(false);
  const [scale, setScaleState] = useState<GpaScale>(readScale);
  const setScale = (s: GpaScale) => { setScaleState(s); try { localStorage.setItem(SCALE_KEY, s); } catch { /* ignore */ } };
  const [openCourseId, setOpenCourseId] = useState<string | null>(null);
  const [paywall, setPaywall] = useState(false);

  // Ephemeral rows for the free GPA calculator — grade is typed (or seeded from tracked
  // grades for Plus); credits/honors persist to the course so they stick.
  const [gpaGrade, setGpaGrade] = useState<Record<string, string>>({});

  const itemsFor = useMemo(() => {
    const map = new Map<string, CourseItem[]>();
    for (const it of courseItems) {
      if (it.status === "dismissed") continue;
      const list = map.get(it.courseId) || [];
      list.push(it);
      map.set(it.courseId, list);
    }
    return (id: string) => map.get(id) || [];
  }, [courseItems]);

  useEffect(() => {
    if (!open) return;
    setTab(initialCourseId ? "grades" : "grades");
    setOpenCourseId(initialCourseId || null);
    // seed the GPA calculator from tracked grades where they exist
    const seed: Record<string, string> = {};
    for (const c of courses) {
      const g = courseGradeWithContract(itemsFor(c.id), c.gradingContract);
      if (g.percent != null) seed[c.id] = String(g.percent);
    }
    setGpaGrade(seed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    const onTourAnchor = (event: Event) => {
      const anchor = (event as CustomEvent<{ anchor?: string }>).detail?.anchor;
      if (anchor === "tour-grades-gpa" || anchor === "tour-grades-what-if") setTab("gpa");
      else if (anchor === "tour-grades-add-grade" || anchor === "tour-grades-weight") setTab("grades");
    };
    window.addEventListener("fasti-tour-anchor", onTourAnchor);
    return () => window.removeEventListener("fasti-tour-anchor", onTourAnchor);
  }, []);

  const gpaRows: (ManualGpaRow & { course: Course })[] = courses.map((c) => {
    const raw = gpaGrade[c.id]?.trim();
    const percent = raw ? parseScorePercent(raw) : null;
    return { course: c, percent, credits: c.credits ?? 1, honors: !!c.honors };
  });
  const gpa = computeManualGpa(gpaRows, { weighted, scale });

  function requireTrack(): boolean {
    if (canTrack) return true;
    haptics.warning();
    setPaywall(true);
    return false;
  }

  return (
    <Sheet open={open} onClose={onClose} title={t("grades.title")}>
      <div className="space-y-4 pb-3">
        {/* tab switch */}
        <div className="flex gap-2">
          <Pill active={tab === "grades"} onClick={() => setTab("grades")}>{t("grades.tab.grades")}</Pill>
          <Pill active={tab === "gpa"} onClick={() => setTab("gpa")}>{t("grades.tab.gpa")}</Pill>
        </div>

        {tab === "grades" ? (
          <GradesTab
            courses={courses}
            itemsFor={itemsFor}
            canTrack={canTrack}
            openCourseId={openCourseId}
            setOpenCourseId={setOpenCourseId}
            requireTrack={requireTrack}
          />
        ) : (
          <GpaTab
            gpa={gpa.gpa}
            totalCredits={gpa.totalCredits}
            weighted={weighted}
            setWeighted={setWeighted}
            scale={scale}
            setScale={setScale}
            rows={gpaRows}
            gpaGrade={gpaGrade}
            setGpaGrade={setGpaGrade}
            updateCourse={updateCourse}
          />
        )}
      </div>
      <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="plus" source="courses" context="grades" />
      <GradeStyles />
    </Sheet>
  );
}

// ── Grades tab (per-course tracking — Plus) ────────────────────────────────────
function GradesTab({
  courses,
  itemsFor,
  canTrack,
  openCourseId,
  setOpenCourseId,
  requireTrack,
}: {
  courses: Course[];
  itemsFor: (id: string) => CourseItem[];
  canTrack: boolean;
  openCourseId: string | null;
  setOpenCourseId: (id: string | null) => void;
  requireTrack: () => boolean;
}) {
  const t = useT();
  if (courses.length === 0) {
    return <EmptyCard text={t("grades.emptyTracking")} />;
  }
  if (!canTrack) {
    return (
      <div className="space-y-3">
        <LockedTeaser onUnlock={requireTrack} />
        <div className="space-y-2 opacity-40 pointer-events-none select-none">
          {courses.slice(0, 3).map((c) => (
            <div key={c.id} className="glass rounded-2xl p-3.5 flex items-center justify-between">
              <div className="font-semibold text-[14px]">{c.code || c.name}</div>
              <div className="text-[15px] font-bold tabular-nums" style={{ color: "var(--text-dim)" }}>—</div>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {courses.map((c) => {
        const items = itemsFor(c.id);
        const g = courseGradeWithContract(items, c.gradingContract);
        const expanded = openCourseId === c.id;
        return (
          <div key={c.id} className="glass rounded-2xl overflow-hidden">
            <Tap haptic="selection" onClick={() => setOpenCourseId(expanded ? null : c.id)} className="w-full text-left p-3.5 flex items-center gap-3">
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: c.color }} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-[14px] truncate">{c.code || c.name}</div>
                <div className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>
                  {g.percent == null
                    ? t("grades.noGrades")
                    : g.basis === "weighted"
                      ? t("grades.gradedWeighted", { count: g.gradedCount, weight: Math.round(g.gradedWeight) })
                      : t("grades.graded", { count: g.gradedCount })}
                </div>
              </div>
              <GradeBadge percent={g.percent} letter={g.letter} />
              <ChevronRight size={16} color="var(--text-dim)" style={{ transform: expanded ? "rotate(90deg)" : "none", transition: "transform .2s" }} />
            </Tap>
            {expanded && <CourseGradeDetail course={c} items={items} />}
          </div>
        );
      })}
    </div>
  );
}

function CourseGradeDetail({ course, items }: { course: Course; items: CourseItem[] }) {
  const t = useT();
  const updateCourseItem = useStore((s) => s.updateCourseItem);
  const updateCourse = useStore((s) => s.updateCourse);
  // Every gradable item shows here — the assignments/exams Fasti already pulled from the
  // syllabus appear ready for a score, even before a weight is entered. Weighted-but-odd
  // types (e.g. a "topic" with a weight) are included too.
  const rows = items.filter((it) => parseWeightPercent(it.weight) != null || parseScorePercent(it.score) != null || GRADED_TYPES.has(it.type));
  const g = courseGradeWithContract(items, course.gradingContract);
  const target = parseScorePercent(course.gradeTarget) ?? 90;
  const need = neededForTargetWithContract(items, course.gradingContract, target);
  const projected = projectedFinalWithContract(items, course.gradingContract);

  return (
    <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t" style={{ borderColor: "var(--card-border)" }}>
      {/* summary strip */}
      <div className="grid grid-cols-3 gap-2 pt-3">
        <MiniStat label={t("grades.current")} value={g.percent == null ? "—" : `${round1(g.percent)}%`} sub={g.letter || ""} />
        <MiniStat label={t("grades.projected")} value={projected == null ? "—" : `${round1(projected)}%`} sub={projected == null ? "" : letterForPercent(projected)} />
        <MiniStat label={t("grades.needFor", { target })} value={need == null ? "—" : need.alreadySecured ? t("grades.locked") : need.achievable ? `${round1(need.needed)}%` : t("grades.notApplicable")} sub={need && !need.alreadySecured && need.achievable ? t("grades.onRest") : need && !need.achievable ? t("grades.notReachable") : ""} />
      </div>

      {/* per-item scores */}
      <div className="space-y-1.5">
        {course.gradingContract && (
          <div className="rounded-xl px-3 py-2 text-[11px] leading-snug" style={{ color: "#ffcf70", background: "rgba(255,180,84,0.10)", border: "1px solid rgba(255,180,84,0.25)" }}>
            {t("grades.syllabusRulesActive")}
          </div>
        )}
        {rows.length === 0 ? (
          <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("grades.noGradableItems")}</div>
        ) : rows.map((it) => (
          <div key={it.id} className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] truncate">{it.title}</div>
              <input
                className="grade-weight"
                data-tour="tour-grades-weight"
                aria-label={t("grades.itemWeightAria", { title: it.title })}
                inputMode="decimal"
                placeholder={t("grades.weightPlaceholder")}
                defaultValue={parseWeightPercent(it.weight) != null ? String(parseWeightPercent(it.weight)) : ""}
                onChange={(e) => {
                  const v = e.target.value.trim();
                  const nextWeight = parseWeightPercent(v);
                  const previousWeight = parseWeightPercent(it.weight);
                  updateCourseItem(it.id, { weight: v ? `${v.replace(/%/g, "")}%` : undefined });
                  if (course.gradingContract && nextWeight !== previousWeight) updateCourse(course.id, { gradingContract: undefined });
                }}
              />
            </div>
            <input
              className="grade-score"
              data-tour="tour-grades-add-grade"
              aria-label={t("grades.itemScoreAria", { title: it.title })}
              inputMode="text"
              placeholder={t("grades.scorePlaceholder")}
              defaultValue={it.score || ""}
              onChange={(e) => updateCourseItem(it.id, { score: e.target.value.trim() || undefined })}
            />
          </div>
        ))}
      </div>

      {/* course settings: target + credits + honors */}
      <div className="grid grid-cols-3 gap-2">
        <LabeledInput label={t("grades.targetPercent")} defaultValue={course.gradeTarget ? String(parseScorePercent(course.gradeTarget) ?? "") : ""} placeholder="90"
          onBlur={(v) => updateCourse(course.id, { gradeTarget: normalizeGradeTargetInput(course.gradeTarget, v) })} />
        <LabeledInput label={t("grades.credits")} defaultValue={course.credits != null ? String(course.credits) : ""} placeholder="3"
          onBlur={(v) => updateCourse(course.id, { credits: v ? Number(v) : undefined })} />
        <div>
          <div className="grade-label">{t("grades.honors")}</div>
          <Tap haptic="selection" onClick={() => updateCourse(course.id, { honors: !course.honors })}
            className="w-full rounded-xl py-2.5 text-[12px] font-semibold text-center"
            style={{ background: course.honors ? "var(--grad)" : "var(--fill)", color: course.honors ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
            {course.honors ? t("grades.on") : t("grades.off")}
          </Tap>
        </div>
      </div>
    </div>
  );
}

// ── GPA tab (calculator — free) ────────────────────────────────────────────────
function GpaTab({
  gpa,
  totalCredits,
  weighted,
  setWeighted,
  scale,
  setScale,
  rows,
  gpaGrade,
  setGpaGrade,
  updateCourse,
}: {
  gpa: number | null;
  totalCredits: number;
  weighted: boolean;
  setWeighted: (v: boolean) => void;
  scale: GpaScale;
  setScale: (s: GpaScale) => void;
  rows: { course: Course; percent?: number | null; credits?: number | null; honors?: boolean }[];
  gpaGrade: Record<string, string>;
  setGpaGrade: (updater: (prev: Record<string, string>) => Record<string, string>) => void;
  updateCourse: (id: string, patch: Partial<Course>) => void;
}) {
  const t = useT();
  return (
    <div className="space-y-4">
      {/* GPA hero */}
      <div className="glass rounded-3xl p-5 text-center" data-tour="tour-grades-gpa">
        <div className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{t("grades.termGpa")}</div>
        <div className="flex items-end justify-center gap-1 mt-1">
          <span className="text-[44px] leading-none font-bold tabular-nums" style={{ background: "var(--grad)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>
            {gpa == null ? "—" : gpa.toFixed(2)}
          </span>
          <span className="text-[16px] font-semibold pb-1" style={{ color: "var(--text-dim)" }}>/ {gpaMax(scale).toFixed(1)}</span>
        </div>
        <div className="text-[11.5px] mt-1" style={{ color: "var(--text-dim)" }}>{weighted ? t("grades.creditCountWeighted", { count: totalCredits }) : t("grades.creditCount", { count: totalCredits })}</div>
        <div className="flex gap-2 justify-center mt-3 flex-wrap">
          <Pill active={!weighted} onClick={() => setWeighted(false)}>{t("grades.unweighted")}</Pill>
          <Pill active={weighted} onClick={() => setWeighted(true)}>{t("grades.weighted")}</Pill>
        </div>
        <div className="flex gap-2 justify-center mt-2 flex-wrap items-center">
          <span className="text-[11px] font-semibold" style={{ color: "var(--text-dim)" }}>{t("grades.scale")}</span>
          {GPA_SCALES.map((sc) => <Pill key={sc} active={scale === sc} onClick={() => setScale(sc)}>{t("grades.scaleMax", { scale: sc })}</Pill>)}
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyCard text={t("grades.emptyGpa")} />
      ) : (
        <div className="space-y-1.5">
          {rows.map(({ course, percent }) => (
            <div key={course.id} className="glass rounded-2xl p-3 flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: course.color }} />
              <div className="min-w-0 flex-1 text-[13px] font-semibold truncate">{course.code || course.name}</div>
              {percent != null && <span className="text-[12px] font-bold tabular-nums" style={{ color: "var(--text-dim)" }}>{letterForPercent(percent)}</span>}
              <input
                className="grade-score"
                inputMode="text"
                placeholder={t("grades.gradePlaceholder")}
                value={gpaGrade[course.id] ?? ""}
                onChange={(e) => setGpaGrade((prev) => ({ ...prev, [course.id]: e.target.value }))}
              />
              <input
                className="grade-weight"
                inputMode="numeric"
                placeholder={t("grades.creditPlaceholder")}
                defaultValue={course.credits != null ? String(course.credits) : ""}
                onBlur={(e) => { const v = e.target.value.trim(); updateCourse(course.id, { credits: v ? Number(v) : undefined }); }}
              />
            </div>
          ))}
        </div>
      )}

      <WhatIfCard />

      <div className="text-[11px] leading-relaxed px-1" style={{ color: "var(--text-dim)" }}>
        {t("grades.gpaHelp")}
      </div>
    </div>
  );
}

function WhatIfCard() {
  const t = useT();
  const [current, setCurrent] = useState("");
  const [remaining, setRemaining] = useState("");
  const [target, setTarget] = useState("");
  const c = parseScorePercent(current);
  const r = remaining.trim() ? Number(remaining.replace(/%/g, "")) : null;
  const targetPercent = parseScorePercent(target);
  const res = c != null && r != null && Number.isFinite(r) && targetPercent != null ? neededManual(c, r, targetPercent) : null;

  return (
    <div className="glass rounded-3xl p-4 space-y-3" data-tour="tour-grades-what-if">
      <div className="flex items-center gap-2">
        <Target size={16} color="var(--accent-soft)" />
        <div className="text-[13px] font-bold">{t("grades.whatIfTitle")}</div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <LabeledInput label={t("grades.gradeNow")} defaultValue="" placeholder="88" onChange={setCurrent} />
        <LabeledInput label={t("grades.finalWorth")} defaultValue="" placeholder="40" onChange={setRemaining} />
        <LabeledInput label={t("grades.wantPercent")} defaultValue="" placeholder="90" onChange={setTarget} />
      </div>
      {res && (
        <div className="rounded-2xl p-3 text-[13px] text-center" style={{ background: "var(--fill)" }}>
          {res.alreadySecured
            ? <span style={{ color: "#3ddc84" }}>{t("grades.alreadySecured")}</span>
            : res.achievable
              ? <>{t("grades.youNeedBefore")} <b style={{ color: "var(--accent-soft)" }}>{round1(res.needed)}%</b> {t("grades.youNeedAfter", { remaining: round1(res.remainingWeight) })}</>
              : <span style={{ color: "#ff6b6b" }}>{t("grades.notReachableFull")}</span>}
        </div>
      )}
    </div>
  );
}

// ── small building blocks ──────────────────────────────────────────────────────
function GradeBadge({ percent, letter }: { percent: number | null; letter: string | null }) {
  if (percent == null) return <span className="text-[15px] font-bold" style={{ color: "var(--text-dim)" }}>—</span>;
  return (
    <div className="text-right shrink-0">
      <div className="text-[16px] font-bold tabular-nums leading-none">{round1(percent)}%</div>
      <div className="text-[11px] font-semibold" style={{ color: "var(--accent-soft)" }}>{letter}</div>
    </div>
  );
}

function MiniStat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl p-2.5 text-center" style={{ background: "var(--fill)" }}>
      <div className="text-[15px] font-bold tabular-nums leading-tight">{value}</div>
      {sub ? <div className="text-[10.5px] font-semibold" style={{ color: "var(--accent-soft)" }}>{sub}</div> : null}
      <div className="text-[9.5px] uppercase tracking-wide font-semibold mt-0.5 truncate" style={{ color: "var(--text-dim)" }}>{label}</div>
    </div>
  );
}

function LabeledInput({ label, defaultValue, placeholder, onBlur, onChange }: { label: string; defaultValue: string; placeholder?: string; onBlur?: (v: string) => void; onChange?: (v: string) => void }) {
  return (
    <div>
      <div className="grade-label">{label}</div>
      <input className="grade-input-sm" inputMode="decimal" placeholder={placeholder} defaultValue={defaultValue}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
        onBlur={onBlur ? (e) => onBlur(e.target.value.trim()) : undefined} />
    </div>
  );
}

function LockedTeaser({ onUnlock }: { onUnlock: () => void }) {
  const t = useT();
  return (
    <div className="rounded-3xl p-5 text-center" style={{ background: "var(--grad)", color: "#fff" }}>
      <div className="flex items-center justify-center gap-2 mb-1">
        <Sparkles size={18} /><span className="font-bold text-[15px]">{t("grades.trackEvery")}</span>
      </div>
      <p className="text-[12.5px] opacity-90 leading-relaxed mb-3">
        {t("grades.trackEverySub")}
      </p>
      <div className="max-w-[220px] mx-auto">
        <PrimaryButton onClick={onUnlock}>
          <span className="flex items-center justify-center gap-2"><Lock size={15} /> {t("sync.unlock", { tier: "Plus" })}</span>
        </PrimaryButton>
      </div>
    </div>
  );
}

function EmptyCard({ text }: { text: string }) {
  return <div className="glass rounded-3xl p-5 text-[13px] text-center" style={{ color: "var(--text-dim)" }}>{text}</div>;
}

function round1(n: number): number { return Math.round(n * 10) / 10; }

function GradeStyles() {
  return (
    <style>{`
      .grade-label { font-size: 10.5px; font-weight: 700; color: var(--text-dim); text-transform: uppercase; letter-spacing: .03em; margin-bottom: 4px; }
      .grade-input-sm, .grade-score, .grade-weight {
        width: 100%; background: var(--fill); border: 1px solid var(--card-border);
        border-radius: 12px; padding: 9px 10px; color: var(--text); font-size: 13px; outline: none; min-width: 0;
      }
      .grade-score { width: 68px; text-align: center; font-weight: 700; }
      .grade-weight { width: 96px; text-align: center; }
      .grade-input-sm:focus, .grade-score:focus, .grade-weight:focus { border-color: var(--accent); }
      .grade-input-sm::placeholder, .grade-score::placeholder, .grade-weight::placeholder { color: var(--text-dim); opacity: .6; }
    `}</style>
  );
}
