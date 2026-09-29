import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import dayjs from "dayjs";
import { ImagePlus, FileText, Check, X, Lock, Tag, Trash2, BellOff, CheckCircle2, AlertCircle, Repeat, Plus, ClipboardPaste, CalendarRange, Search, ChevronDown, ChevronUp, ChevronRight, Share2, Pencil } from "lucide-react";
import { useStore } from "../lib/store";
import { CATEGORY_META } from "../lib/theme";
import { fmtTime } from "../lib/date";
import { TIERS, tierAllowsImportKind } from "../lib/tiers";
import { PrimaryButton, Tap, spring, Spinner, Sheet } from "../components/ui";
import Paywall from "../components/Paywall";
import EventEditor from "../components/EventEditor";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { filterDuplicateMeetings } from "../lib/courseSync";
import { alignImportDateToPeriod, defaultImportPeriod, defaultImportRecurrence, importPeriodError, importRecurrenceEnd, type ImportJob, type ImportKind, type ImportVariation } from "../lib/importJob";
import { deleteImportPayload } from "../lib/importPayloadStore";
import ShareScheduleFlow from "../components/ShareScheduleFlow";
import { shareScopeForImport } from "../lib/shareScope";
import type { PaywallContext } from "../lib/paywallContext";
import type { Category, Recurrence, SchedEvent } from "../lib/types";
import { flushAnalytics, trackAnalyticsEvent } from "../lib/analytics";
import { fetchUploadAllowance, type UploadAllowance } from "../lib/uploadCredits";
import ScheduleUpdateReview from "../components/ScheduleUpdateReview";
import { scheduleFields, type ScheduleRevisionPlan } from "../lib/scheduleRevision";
import { startUpgradeIntent, unlockUpgradeIntent, completeUpgradeIntent } from "../lib/upgradeOutcome";

const IMPORT_CATS = Object.keys(CATEGORY_META) as Category[];
const IMPORT_REMINDERS: (number | null | undefined)[] = [undefined, null, 10, 15, 30, 60];
const IMPORT_RECURRENCES: Recurrence[] = ["none", "daily", "weekly", "biweekly", "monthly", "yearly"];

const DEFAULT_IMPORT_PERIOD = defaultImportPeriod();

function importVariationShift(job: ImportJob, nextRecurrence: Recurrence, nextVariation: ImportVariation): number {
  if (nextRecurrence !== "biweekly") return 0;
  if (job.recurrence === "biweekly") {
    if (job.variation === nextVariation) return 0;
    return nextVariation === "b" ? 7 : -7;
  }
  return nextVariation === "b" ? 7 : 0;
}

function importVariationOffset(job: ImportJob, recurrence: Recurrence, variation: ImportVariation): number {
  if (recurrence === "weekly" && job.rotationCount && job.rotationCount > 1) {
    const index = variation === "c" ? 2 : variation === "b" ? 1 : 0;
    return index * (job.rotationWeeks ?? 1) * 7;
  }
  return recurrence === "biweekly" && variation === "b" ? 7 : 0;
}

function importSeriesKey(job: ImportJob, event: Pick<SchedEvent, "title" | "date" | "start">, variation: ImportVariation) {
  return [
    job.label,
    variation,
    (event.title || "").toLowerCase().replace(/\s+/g, " ").trim(),
    dayjs(event.date).format("d"),
    event.start,
    job.category,
  ].join("|");
}

export default function ImportScreen({
  onStartImport,
  onRetryImport,
  onDone,
}: {
  onStartImport: (
    input: (
      { source: "file"; file: File } |
      { source: "text"; text: string }
    ) & { label: string; category: Category; recurrence: Recurrence; startDate?: string; endDate?: string; indefinite?: boolean; kind: ImportKind; variation: ImportVariation; reminderLeadMinutes?: number | null; parentImportId?: string; rotationCount?: 2 | 3; rotationWeeks?: 1 | 2 }
  ) => string | Promise<string | void> | void;
  onRetryImport?: (job: ImportJob) => void | Promise<void>;
  onDone: () => void;
}) {
  const t = useT();
  const addEvents = useStore((s) => s.addEvents);
  const tier = useStore((s) => s.tier);
  const events = useStore((s) => s.events);
  const usage = useStore((s) => s.usage);
  const freshUsage = useStore((s) => s.freshUsage);
  const syncStoreEntitlement = useStore((s) => s.syncStoreEntitlement);
  const importJobs = useStore((s) => s.importJobs);
  const updateImportJob = useStore((s) => s.updateImportJob);
  const applyImportRotation = useStore((s) => s.applyImportRotation);
  const removeImportJob = useStore((s) => s.removeImportJob);
  const deleteEventsByImportJob = useStore((s) => s.deleteEventsByImportJob);
  const updateEvent = useStore((s) => s.updateEvent);
  const syncCoursesFromSchedule = useStore((s) => s.syncCoursesFromSchedule);
  const markRetentionAction = useStore((s) => s.markRetentionAction);
  const sharingConfig = useStore((s) => s.sharingConfig);
  const limits = TIERS[tier].limits;
  const sharingEnabled = sharingConfig?.sharing.enabled === true;
  const [shareFlowOpen, setShareFlowOpen] = useState(false);
  const [shareImportId, setShareImportId] = useState<string | null>(null);
  const [updateTargetId, setUpdateTargetId] = useState("");
  const applyScheduleRevision = useStore((s) => s.applyScheduleRevision);

  const fileRef = useRef<HTMLInputElement>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"choose" | "setup" | "text">("choose");
  const [source, setSource] = useState<"file" | "text">("file");
  const [setupStep, setSetupStep] = useState<"label" | "category" | "options">("label");
  const [label, setLabel] = useState("");
  const [category, setCategory] = useState<Category>("work");
  const [text, setText] = useState("");
  const [kind, setKind] = useState<ImportKind>("schedule");
  const [recurrence, setRecurrence] = useState<Recurrence>("none");
  const [recurrenceTouched, setRecurrenceTouched] = useState(false);
  const [startDate, setStartDate] = useState(DEFAULT_IMPORT_PERIOD.startDate);
  const [endDate, setEndDate] = useState(DEFAULT_IMPORT_PERIOD.endDate);
  const [indefinite, setIndefinite] = useState(false);
  const [variation, setVariation] = useState<ImportVariation>("a");
  const [reminderLeadMinutes, setReminderLeadMinutes] = useState<number | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState(false);
  const [upgradeIntentId, setUpgradeIntentId] = useState<string>();
  const [resumeNotice, setResumeNotice] = useState(false);
  useEffect(() => { if (paywall) setUpgradeIntentId(startUpgradeIntent("import")); }, [paywall]);
  const [paywallContext, setPaywallContext] = useState<PaywallContext>("import");
  const [reviewId, setReviewId] = useState<string | null>(null);
  useEffect(() => { setUpdateTargetId(""); }, [reviewId]);
  const [editingExtractedIndex, setEditingExtractedIndex] = useState<number | null>(null);
  const [editingAddedId, setEditingAddedId] = useState<string | null>(null);
  const [editingImportTypeId, setEditingImportTypeId] = useState<string | null>(null);
  const [deletePromptJobId, setDeletePromptJobId] = useState<string | null>(null);
  const [alternateContext, setAlternateContext] = useState<{ parent: ImportJob; variation: "b" | "c" } | null>(null);
  const [importHistoryExpanded, setImportHistoryExpanded] = useState(false);
  const [importSearch, setImportSearch] = useState("");
  const [uploadAllowance, setUploadAllowance] = useState<UploadAllowance | null>(null);

  const uploadBlockedFor = (planLimits = limits) => planLimits.uploadsPerMonth >= 0 && freshUsage().uploads >= planLimits.uploadsPerMonth;
  const uploadBlocked = () => uploadBlockedFor();
  const blockIfUploadLimitStillApplies = async (): Promise<boolean> => {
    if (tier === "free") {
      try {
        const allowance = await fetchUploadAllowance();
        setUploadAllowance(allowance);
        if (allowance.available > 0) return false;
      } catch {
        // The server remains authoritative when the allowance preview is unavailable.
        return false;
      }
      haptics.warning();
      setError(t("limit.uploadsBody", { n: 2, tier: TIERS.free.name }));
      setPaywallContext("uploadLimit");
      setPaywall(true);
      return true;
    }
    if (!uploadBlocked()) return false;
    const freshTier = await syncStoreEntitlement({ force: true });
    const freshLimits = TIERS[freshTier].limits;
    if (!uploadBlockedFor(freshLimits)) return false;
    haptics.warning();
    setError(t("limit.uploadsBody", { n: freshLimits.uploadsPerMonth, tier: TIERS[freshTier].name }));
    setPaywallContext("import");
    setPaywall(true);
    return true;
  };

  useEffect(() => {
    let cancelled = false;
    if (tier !== "free") {
      setUploadAllowance(null);
      return;
    }
    fetchUploadAllowance().then((allowance) => {
      if (!cancelled) setUploadAllowance(allowance);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [tier, usage.uploads]);
  const blockIfSyllabusAiStillLocked = async (candidateKind: ImportKind = kind): Promise<boolean> => {
    if (tierAllowsImportKind(tier, candidateKind)) return false;
    const freshTier = await syncStoreEntitlement({ force: true });
    if (tierAllowsImportKind(freshTier, candidateKind)) return false;
    haptics.warning();
    setPaywallContext("syllabusAi");
    setPaywall(true);
    return true;
  };
  const reviewJob = reviewId ? importJobs.find((j) => j.id === reviewId && j.status === "ready") ?? null : null;
  const addedEvents = reviewJob?.accepted
    ? events.filter((e) => e.importJobId === reviewJob.id || e.importLatestJobId === reviewJob.id || (!e.importJobId && e.importLabel === reviewJob.label))
    : [];
  const editingExtracted = editingExtractedIndex != null ? reviewJob?.results?.[editingExtractedIndex] ?? null : null;
  const editingAdded = editingAddedId ? events.find((e) => e.id === editingAddedId) ?? null : null;
  const deletePromptJob = deletePromptJobId ? importJobs.find((j) => j.id === deletePromptJobId) ?? null : null;
  const deletePromptEvents = deletePromptJob
    ? events.filter((e) => e.importJobId === deletePromptJob.id || (!e.importJobId && e.importLabel === deletePromptJob.label))
    : [];
  const importSearchTerm = importSearch.trim().toLowerCase();
  const importHistoryHasOverflow = importJobs.length > 5;
  // Persisted installs can contain older jobs in legacy order. Always derive the
  // display order from creation time so the five newest imports stay visible;
  // only older history belongs behind “See more”.
  const orderedImportJobs = [...importJobs].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const searchedImportJobs = importSearchTerm ? orderedImportJobs.filter((j) => importJobMatches(j, importSearchTerm)) : orderedImportJobs;
  const visibleImportJobs = importHistoryExpanded ? searchedImportJobs : searchedImportJobs.slice(0, 5);
  const hiddenImportCount = Math.max(0, importJobs.length - 5);

  useEffect(() => {
    if (!importHistoryExpanded && importSearch) setImportSearch("");
  }, [importHistoryExpanded, importSearch]);

  useEffect(() => {
    if ((category !== "school" || !tierAllowsImportKind(tier, kind)) && kind === "syllabus") setKind("schedule");
    if (!recurrenceTouched) setRecurrence(defaultImportRecurrence(category, category === "school" ? kind : "schedule"));
  }, [category, kind, recurrenceTouched, tier]);

  // if the reviewed job vanished (deleted elsewhere), drop back to the list
  useEffect(() => {
    if (reviewId && !importJobs.some((j) => j.id === reviewId)) setReviewId(null);
  }, [reviewId, importJobs]);

  const resetWizard = () => {
    setPendingFile(null);
    setResumeNotice(false);
    setLabel("");
    setCategory("work");
    setText("");
    setKind("schedule");
    setRecurrence("none");
    setRecurrenceTouched(false);
    const period = defaultImportPeriod();
    setStartDate(period.startDate);
    setEndDate(period.endDate);
    setIndefinite(period.indefinite);
    setVariation("a");
    setReminderLeadMinutes(undefined);
    setMode("choose");
    setSetupStep("label");
  };

  const beginSetup = async (nextSource: "file" | "text") => {
    setSource(nextSource);
    if (await blockIfUploadLimitStillApplies()) return;
    setError(null);
    setSource(nextSource);
    setSetupStep("label");
    setMode("setup");
  };

  const guardUpload = async (): Promise<boolean> => {
    if (!label.trim()) {
      haptics.warning();
      setError(t("import.errLabel"));
      return false;
    }
    if (await blockIfSyllabusAiStillLocked()) return false;
    if (await blockIfUploadLimitStillApplies()) return false;
    const rangeError = importPeriodError({ recurrence, startDate, endDate, indefinite });
    if (rangeError) {
      haptics.warning();
      setError(t(`import.period${rangeError === "start" ? "Start" : rangeError === "end" ? "End" : "Order"}Error`));
      return false;
    }
    return true;
  };

  const nextSetup = async () => {
    if (setupStep === "label") {
      if (!label.trim()) {
        haptics.warning();
        setError(t("import.errLabel"));
        return;
      }
      setError(null);
      setSetupStep("category");
      return;
    }
    if (setupStep === "category") {
      if (category !== "school") setKind("schedule");
      setSetupStep("options");
      return;
    }
    if (source === "file") {
      if (!(await guardUpload())) return;
      fileRef.current?.click();
      return;
    }
    setMode("text");
  };

  const backSetup = () => {
    if (setupStep === "options") setSetupStep("category");
    else if (setupStep === "category") setSetupStep("label");
    else setMode("choose");
  };

  const onFile = async (file: File) => {
    setPendingFile(file);
    if (!(await guardUpload())) return;
    setError(null);
    try {
      await onStartImport({
        source: "file", file, label: cleanLabel(label), category, recurrence,
        ...(recurrence !== "none" ? { startDate, endDate: indefinite ? undefined : endDate, indefinite } : {}),
        kind, variation, reminderLeadMinutes,
      });
    } catch (caught) {
      if (caught instanceof Error && caught.message === "syllabus_ai_upgrade_required") {
        setError(t("import.errSyllabusUpgrade"));
      }
      return;
    }
    if (fileRef.current) fileRef.current.value = "";
    resetWizard();
  };

  const onText = async () => {
    if (!text.trim()) return;
    if (!(await guardUpload())) return;
    setError(null);
    try {
      await onStartImport({
        source: "text", text, label: cleanLabel(label), category, recurrence,
        ...(recurrence !== "none" ? { startDate, endDate: indefinite ? undefined : endDate, indefinite } : {}),
        kind, variation, reminderLeadMinutes,
      });
    } catch (caught) {
      if (caught instanceof Error && caught.message === "syllabus_ai_upgrade_required") {
        setError(t("import.errSyllabusUpgrade"));
      }
      return;
    }
    resetWizard();
  };

  const toggleSelect = (i: number) => {
    if (!reviewJob?.results) return;
    updateImportJob(reviewJob.id, { results: reviewJob.results.map((x, j) => (j === i ? { ...x, _selected: !x._selected } : x)) });
  };

  const saveExtractedEdit = (event: Omit<SchedEvent, "id">) => {
    if (!reviewJob?.results || editingExtractedIndex == null) return;
    if (Object.entries(event).some(([key, value]) => JSON.stringify((reviewJob.results![editingExtractedIndex] as any)?.[key]) !== JSON.stringify(value))) trackAnalyticsEvent({ name: "import_corrected", feature: "import", meta: { stage: "review" } });
    updateImportJob(reviewJob.id, {
      results: reviewJob.results.map((old, i) => (
        i === editingExtractedIndex
          ? { ...old, ...event, confidence: old.confidence, _selected: old._selected }
          : old
      )),
    });
    setEditingExtractedIndex(null);
  };

  const saveAddedEdit = (event: Omit<SchedEvent, "id">) => {
    if (!editingAddedId) return;
    updateEvent(editingAddedId, event);
    setEditingAddedId(null);
  };

  const applyJobRecurrence = (job: ImportJob, next: Recurrence, nextVariation: ImportVariation = job.variation) => {
    const shift = importVariationShift(job, next, nextVariation);
    const offsetDays = importVariationOffset(job, next, nextVariation);
    const recurrenceStepDays = next === "weekly" && job.rotationCount && job.rotationCount > 1
      ? job.rotationCount * (job.rotationWeeks ?? 1) * 7
      : undefined;
    const results = job.results?.map((r) => {
      const shifted = !job.startDate && shift ? dayjs(r.date).add(shift, "day").format("YYYY-MM-DD") : r.date;
      const date = alignImportDateToPeriod(shifted, next, job.startDate, offsetDays);
      return {
        ...r,
        date,
        recurrence: next,
        recurrenceEnd: importRecurrenceEnd({ ...job, recurrence: next }, date),
        recurrenceStepDays,
        seriesKey: importSeriesKey(job, { ...r, date }, nextVariation),
      };
    });
    updateImportJob(job.id, {
      recurrence: next,
      variation: next === "biweekly" ? nextVariation : job.variation,
      ...(results ? { results } : {}),
    });
    for (const event of events.filter((e) => (e.importJobId === job.id || (!e.importJobId && e.importLabel === job.label)) && (e.importCategory === job.category || e.category === job.category))) {
      const shifted = !job.startDate && shift ? dayjs(event.date).add(shift, "day").format("YYYY-MM-DD") : event.date;
      const date = alignImportDateToPeriod(shifted, next, job.startDate, offsetDays);
      updateEvent(event.id, {
        date,
        recurrence: next,
        recurrenceEnd: importRecurrenceEnd({ ...job, recurrence: next }, date),
        recurrenceStepDays,
        seriesKey: importSeriesKey(job, { ...event, date }, nextVariation),
      });
    }
    haptics.success();
  };

  const applyJobPeriod = (job: ImportJob, period: Pick<ImportJob, "startDate" | "endDate" | "indefinite">) => {
    const nextJob = { ...job, ...period };
    if (importPeriodError(nextJob)) return;
    const offsetDays = importVariationOffset(nextJob, nextJob.recurrence, nextJob.variation);
    const patchEvent = <T extends Pick<SchedEvent, "date" | "recurrence">>(event: T) => {
      const date = alignImportDateToPeriod(event.date, event.recurrence || nextJob.recurrence, nextJob.startDate, offsetDays);
      return {
        ...event,
        date,
        recurrenceEnd: importRecurrenceEnd({ ...nextJob, recurrence: event.recurrence || nextJob.recurrence }, date),
      };
    };
    const results = nextJob.results?.map(patchEvent);
    updateImportJob(job.id, { ...period, ...(results ? { results } : {}) });
    for (const event of events.filter((e) => e.importJobId === job.id || (!e.importJobId && e.importLabel === job.label))) {
      updateEvent(event.id, patchEvent(event));
    }
    haptics.selection();
  };

  const applyImportType = (job: ImportJob, nextCategory: Category, nextKind: ImportKind) => {
    const kindForCategory = nextCategory === "school" ? nextKind : "schedule";
    updateImportJob(job.id, { category: nextCategory, kind: kindForCategory });
    // Keep already-added events consistent with the import metadata. This is
    // deliberately an import-level edit: the user should not have to correct
    // every extracted event one by one after choosing the wrong source type.
    for (const event of events.filter((candidate) => candidate.importJobId === job.id || (!candidate.importJobId && candidate.importLabel === job.label))) {
      updateEvent(event.id, { category: nextCategory, importCategory: nextCategory });
    }
    setEditingImportTypeId(null);
    haptics.success();
  };

  const confirmReview = async () => {
    const jb = importJobs.find((j) => j.id === reviewId);
    if (!jb || jb.status !== "ready" || !jb.results) return;
    const importLabel = jb.label;
    let chosen = jb.results.filter((r) => r._selected).map(({ _selected, confidence, ...e }) => ({ ...e, category: jb.category, importJobId: jb.id, importCategory: jb.category, importLabel, importBaseline: scheduleFields(e) }));
    // skip class meetings already on the schedule (distinct sections survive — see filterDuplicateMeetings)
    if (jb.category === "school") {
      const { kept } = filterDuplicateMeetings(chosen, events);
      chosen = kept;
    }
    // enforce active-events cap
    let planTier = tier;
    let planLimits = limits;
    const acceptedImportCount = importJobs.filter((job) => job.accepted).length;
    const canUseFreeImportOverage = planTier === "free" && acceptedImportCount < 2;
    if (planLimits.activeEvents >= 0 && !canUseFreeImportOverage) {
      const activeEventCount = events.filter((e) => !e.cancelled && !e.deviceDeletePending).length;
      const room = Math.max(0, planLimits.activeEvents - activeEventCount);
      if (chosen.length > room) {
        planTier = await syncStoreEntitlement({ force: true });
        planLimits = TIERS[planTier].limits;
      }
    }
    if (planLimits.activeEvents >= 0) {
      const activeEventCount = events.filter((e) => !e.cancelled && !e.deviceDeletePending).length;
      const room = Math.max(0, planLimits.activeEvents - activeEventCount);
      if (chosen.length > room) {
        haptics.warning();
        setPaywallContext("import");
        setPaywall(true);
        setError(t("limit.eventsBody", { n: planLimits.activeEvents, tier: TIERS[planTier].name }));
        return;
      }
    }
    addEvents(chosen, { bypassActiveEventLimit: canUseFreeImportOverage });
    // This is the meaningful import outcome: the user accepted parsed rows and
    // they were written to the schedule. `import_ready` only means parsing
    // finished and must not be treated as activation by itself.
    trackAnalyticsEvent({
      name: "import_accepted",
      category: "feature",
      feature: "import",
      screen: "import",
      meta: {
        source: jb.source,
        kind: jb.kind,
        category: jb.category,
        events: chosen.length,
      },
    });
    // Try to transmit the positive outcome immediately while the app is active;
    // the persistent queue remains the fallback for offline or backgrounded use.
    void flushAnalytics();
    if (jb.category === "school") syncCoursesFromSchedule();
    updateImportJob(jb.id, { accepted: true, addedCount: chosen.length, dismissed: true });
    if (chosen.length) completeUpgradeIntent("import");
    markRetentionAction(`ret:import:${jb.id}`);
    setReviewId(null);
    haptics.success();
    if (chosen.length > 0) {
      void import("../lib/referralPrompt").then((m) => m.maybeShowReferralPrompt("import_accepted"));
    }
    onDone();
  };

  const requestDeleteImport = (job: ImportJob) => {
    haptics.warning();
    setDeletePromptJobId(job.id);
  };

  const deleteImportOnly = () => {
    if (!deletePromptJob) return;
    void deleteImportPayload(deletePromptJob.id).catch(() => {});
    removeImportJob(deletePromptJob.id);
    if (reviewId === deletePromptJob.id) setReviewId(null);
    setDeletePromptJobId(null);
    haptics.success();
  };

  const deleteImportAndEvents = () => {
    if (!deletePromptJob) return;
    deleteEventsByImportJob(deletePromptJob.id, deletePromptJob.label);
    void deleteImportPayload(deletePromptJob.id).catch(() => {});
    removeImportJob(deletePromptJob.id);
    if (reviewId === deletePromptJob.id) setReviewId(null);
    setDeletePromptJobId(null);
    haptics.success();
  };

  return (
    <div className="app-page app-page-wide" style={{ paddingBottom: "var(--app-page-bottom)" }}>
      <h1 className="text-[26px] font-bold tracking-tight mb-1">{t("import.title")}</h1>
      <p className="text-[14px] mb-5" style={{ color: "var(--text-dim)" }}>{t("import.sub")}</p>
      {resumeNotice && <p className="growth-surface mb-4" role="status">{t("growth.resumeImport")}</p>}
      {pendingFile && resumeNotice && <Tap className="growth-input mb-4" disabled={paywall} onClick={() => void onFile(pendingFile)}>{t("common.continue")} · {pendingFile.name}</Tap>}
      <input
        ref={fileRef}
        type="file"
        accept="image/*,application/pdf,text/plain,text/csv,.txt,.csv"
        aria-hidden="true"
        tabIndex={-1}
        className="fixed opacity-0 pointer-events-none"
        style={{ width: 1, height: 1, left: -1, top: -1 }}
        onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])}
      />

      <AnimatePresence>
        {error && (
          <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            className="rounded-2xl p-3 mb-4 text-[13px]" style={{ background: "rgba(255,80,80,0.12)", border: "1px solid rgba(255,80,80,0.3)", color: "#ff9b9b" }}>
            {error}
          </motion.div>
        )}
      </AnimatePresence>

      {reviewJob && !reviewJob.accepted && reviewJob.kind === "schedule" && <label className="growth-surface block mb-4 text-sm font-semibold">{t("growth.updateTarget")}
        <select className="growth-input mt-2" value={updateTargetId} onChange={(event) => setUpdateTargetId(event.target.value)}>
          <option value="">{t("growth.newImport")}</option>
          {importJobs.filter((job) => job.accepted && job.kind === "schedule" && !job.updateTargetId && job.category === reviewJob.category && events.some((event) => event.importJobId === job.id)).map((job) => <option key={job.id} value={job.id}>{job.label}</option>)}
        </select>
      </label>}
      {reviewJob && !reviewJob.accepted && importJobs.some((job) => job.id === updateTargetId && job.accepted) ? <ScheduleUpdateReview key={`${reviewJob.id}:${updateTargetId}`} job={reviewJob} target={importJobs.find((job) => job.id === updateTargetId)!} events={events} onBack={() => setUpdateTargetId("")} onApply={(plan: ScheduleRevisionPlan, selected: number[]) => {
        const result = applyScheduleRevision(plan, selected);
        if (result === "stale") { setError(t("growth.stale")); return; }
        if (result === "limit") { setPaywallContext("import"); setPaywall(true); return; }
        trackAnalyticsEvent({ name: "schedule_update_applied", feature: "import", screen: "import", meta: { changed: plan.rows.filter((row) => row.status === "changed" && selected.includes(row.index)).length, added: plan.rows.filter((row) => row.status === "added" && selected.includes(row.index)).length } });
        markRetentionAction(`ret:import:${reviewJob.id}`);
        if (plan.rows.some((row) => ["added", "changed"].includes(row.status) && selected.includes(row.index))) completeUpgradeIntent("import");
        setUpdateTargetId(""); setReviewId(null); setError(null); haptics.success(); onDone();
      }}/> : reviewJob ? (
        <ReviewView
          job={reviewJob}
          addedEvents={addedEvents}
          onBack={() => setReviewId(null)}
          onToggle={toggleSelect}
          onEditExtracted={setEditingExtractedIndex}
          onEditAdded={setEditingAddedId}
          onEditType={() => setEditingImportTypeId(reviewJob.id)}
          onRecurrenceChange={applyJobRecurrence}
          onPeriodChange={applyJobPeriod}
          onConfirm={confirmReview}
        />
      ) : (
        <>
          {/* upload allowance hint */}
          {mode === "choose" && tier === "free" && uploadAllowance ? (
            <div className="flex items-center gap-2 mb-3 text-[12px]" style={{ color: "var(--text-dim)" }}>
              {uploadAllowance.available === 0 && <Lock size={12} />}
              {uploadAllowance.available > 0
                ? `${uploadAllowance.available} upload${uploadAllowance.available === 1 ? "" : "s"} available`
                : "No uploads available · get a quick refill below"}
            </div>
          ) : mode === "choose" && limits.uploadsPerMonth >= 0 && (
            <div className="flex items-center gap-2 mb-3 text-[12px]" style={{ color: "var(--text-dim)" }}>
              {uploadBlocked() && <Lock size={12} />}
              {freshUsage().uploads} / {limits.uploadsPerMonth} · {TIERS[tier].name}
            </div>
          )}

          {mode === "choose" && (
            <Tap
              haptic="light"
              onClick={() => { haptics.impact("light"); void beginSetup("file"); }}
              className="w-full mb-4 rounded-2xl px-4 py-3.5 inline-flex items-center justify-center gap-2.5 text-[14px] font-bold"
              style={{ background: "var(--grad)", color: "#fff", boxShadow: "0 14px 28px -22px var(--accent)" }}
              aria-label={t("import.uploadTitle")}
            >
              <ImagePlus size={18} />
              {t("import.uploadTitle")}
            </Tap>
          )}

          {/* pending & recent imports */}
          {mode === "choose" && importJobs.length > 0 && (
            <div className="mb-5">
              <div className="flex items-center justify-between gap-3 mb-2 px-1">
                <div className="text-[11px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{t("import.recent")}</div>
                {importHistoryHasOverflow && (
                  <Tap
                    haptic="selection"
                    onClick={() => setImportHistoryExpanded((v) => !v)}
                    className="shrink-0 px-2.5 py-1.5 rounded-full text-[11.5px] font-bold inline-flex items-center gap-1"
                    style={{ background: "var(--fill)", color: "var(--accent-soft)", border: "1px solid var(--card-border)" }}
                  >
                    {importHistoryExpanded ? t("import.showLess") : t("import.showMore", { n: hiddenImportCount })}
                    {importHistoryExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </Tap>
                )}
              </div>
              {importHistoryExpanded && importHistoryHasOverflow && (
                <label className="mb-2.5 flex items-center gap-2 rounded-2xl px-3 py-2.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                  <Search size={15} color="var(--text-dim)" />
                  <input
                    value={importSearch}
                    onChange={(e) => setImportSearch(e.target.value)}
                    placeholder={t("import.searchPh")}
                    className="min-w-0 flex-1 bg-transparent outline-none text-[13px]"
                    style={{ color: "var(--text)" }}
                  />
                </label>
              )}
              <div className="space-y-2.5">
                <AnimatePresence initial={false}>
                  {visibleImportJobs.map((j) => (
                    <ImportJobRow
                      key={j.id}
                      job={j}
                      siblings={importJobs}
                      sharingEnabled={sharingEnabled}
                      onAccept={() => { haptics.impact("light"); setReviewId(j.id); }}
                      onEditType={() => setEditingImportTypeId(j.id)}
                      onRetry={onRetryImport ? () => { haptics.impact("medium"); void onRetryImport(j); } : undefined}
                      onShare={j.accepted ? () => { haptics.selection(); setShareImportId(j.id); setShareFlowOpen(true); } : undefined}
                      onDeactivate={() => { haptics.selection(); updateImportJob(j.id, { dismissed: true }); }}
                      onDelete={() => requestDeleteImport(j)}
                      onAddAlternate={(parent, nextVariation) => {
                        haptics.impact("medium");
                        setAlternateContext({ parent, variation: nextVariation });
                      }}
                    />
                  ))}
                </AnimatePresence>
                {importHistoryExpanded && searchedImportJobs.length === 0 && (
                  <div className="rounded-2xl px-3 py-4 text-center text-[13px]" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
                    {t("import.noMatches")}
                  </div>
                )}
              </div>
            </div>
          )}

          <AnimatePresence mode="wait">
            {mode === "choose" && (
              <motion.div key="choose" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-3">
                <ImportCard icon={ImagePlus} title={t("import.uploadTitle")} sub={t("import.uploadSub")} locked={uploadBlocked()}
                  onClick={() => { haptics.impact("light"); beginSetup("file"); }} primary />
                <ImportCard icon={FileText} title={t("import.pasteTitle")} sub={t("import.pasteSub")} locked={uploadBlocked()}
                  onClick={() => { haptics.impact("light"); beginSetup("text"); }} />
              </motion.div>
            )}

            {mode === "setup" && (
              <motion.div key={`setup-${setupStep}`} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="glass rounded-3xl p-4">
                <div className="mb-3 text-[11px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>
                  {source === "file" ? t("import.uploadTitle") : t("import.pasteTitle")} · {setupStep === "label" ? "1/3" : setupStep === "category" ? "2/3" : "3/3"}
                </div>
                {setupStep === "label" && (
                  <LabelField label={label} setLabel={setLabel} />
                )}
                {setupStep === "category" && (
                  <ImportCategoryPicker category={category} setCategory={setCategory} />
                )}
                {setupStep === "options" && (
                  <ImportOptions
                    category={category}
                    kind={kind}
                    setKind={(nextKind) => {
                      if (!tierAllowsImportKind(tier, nextKind)) {
                        haptics.warning();
                        setPaywallContext("syllabusAi");
                        setPaywall(true);
                        return;
                      }
                      setKind(nextKind);
                    }}
                    syllabusAi={limits.syllabusAi}
                    recurrence={recurrence}
                    setRecurrence={(next) => { setRecurrenceTouched(true); setRecurrence(next); }}
                    startDate={startDate}
                    setStartDate={setStartDate}
                    endDate={endDate}
                    setEndDate={setEndDate}
                    indefinite={indefinite}
                    setIndefinite={setIndefinite}
                    variation={variation}
                    setVariation={setVariation}
                    reminderLeadMinutes={reminderLeadMinutes}
                    setReminderLeadMinutes={setReminderLeadMinutes}
                  />
                )}
                <div className="flex gap-3 mt-4">
                  <Tap haptic="light" onClick={backSetup} className="px-5 rounded-2xl glass flex items-center">{t("common.back")}</Tap>
                  <div className="flex-1">
                    <PrimaryButton disabled={setupStep === "label" && !label.trim()} onClick={nextSetup}>
                      {setupStep === "options" ? (source === "file" ? t("import.chooseFile") : t("common.continue")) : t("common.continue")}
                    </PrimaryButton>
                  </div>
                </div>
              </motion.div>
            )}

            {mode === "text" && (
              <motion.div key="text" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <ImportSetupSummary label={label} category={category} recurrence={recurrence} startDate={startDate} endDate={endDate} indefinite={indefinite} kind={kind} variation={variation} reminderLeadMinutes={reminderLeadMinutes} />
                <textarea
                  value={text} onChange={(e) => setText(e.target.value)}
                  placeholder={t("import.pastePlaceholder")}
                  rows={8}
                  className="w-full rounded-2xl p-4 text-[14px] outline-none resize-none glass"
                  style={{ color: "var(--text)" }}
                />
                <div className="flex gap-3 mt-3">
                  <Tap haptic="light" onClick={() => { setMode("setup"); setSetupStep("options"); }} className="px-5 rounded-2xl glass flex items-center">{t("common.back")}</Tap>
                  <div className="flex-1"><PrimaryButton disabled={!text.trim()} onClick={onText}>{t("import.extract")}</PrimaryButton></div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}

      <Paywall open={paywall} onClose={() => setPaywall(false)} intentId={upgradeIntentId} onSuccess={() => {
        if (!tierAllowsImportKind(useStore.getState().tier, kind)) return;
        unlockUpgradeIntent(upgradeIntentId);
        setError(null); setResumeNotice(true);
        if (!reviewId && mode === "choose") { setSetupStep("label"); setMode("setup"); }
        void fetchUploadAllowance().then(setUploadAllowance).catch(() => {});
      }} highlight="plus" source="import" context={paywallContext} />
      <Sheet open={!!deletePromptJob} onClose={() => setDeletePromptJobId(null)} title={t("import.deletePromptTitle")}>
        {deletePromptJob && (
          <div className="pb-1">
            <p className="text-[14px] leading-relaxed mb-4" style={{ color: "var(--text-dim)" }}>
              {deletePromptEvents.length
                ? t("import.deletePromptBody", { label: deletePromptJob.label, n: deletePromptEvents.length })
                : t("growth.deleteImport", { label: deletePromptJob.label })}
            </p>
            <div className="space-y-2">
              {deletePromptEvents.length > 0 && (
                <Tap haptic="heavy" onClick={deleteImportAndEvents} className="w-full py-3.5 rounded-2xl text-[14px] font-bold flex items-center justify-center gap-2" style={{ background: "rgba(255,80,80,0.14)", color: "#ff6b6b", border: "1px solid rgba(255,80,80,0.36)" }}>
                  <Trash2 size={16} /> {t("import.deleteWithEvents", { n: deletePromptEvents.length })}
                </Tap>
              )}
              <Tap haptic="selection" onClick={deleteImportOnly} className="w-full py-3.5 rounded-2xl text-[14px] font-semibold flex items-center justify-center gap-2" style={{ background: "var(--fill)", color: "var(--text)", border: "1px solid var(--card-border)" }}>
                {t("import.deleteImportOnly")}
              </Tap>
              <Tap haptic="light" onClick={() => setDeletePromptJobId(null)} className="w-full py-3 text-[13px] font-semibold text-center" style={{ color: "var(--text-dim)" }}>
                {t("common.cancel")}
              </Tap>
            </div>
          </div>
        )}
      </Sheet>
      <EventEditor
        open={editingExtractedIndex != null || !!editingAddedId}
        onClose={() => { setEditingExtractedIndex(null); setEditingAddedId(null); }}
        initial={(editingAdded || editingExtracted) as Partial<SchedEvent> | null}
        onSave={editingAdded ? saveAddedEdit : saveExtractedEdit}
      />
      <ImportTypeSheet
        job={editingImportTypeId ? importJobs.find((job) => job.id === editingImportTypeId) ?? null : null}
        open={!!editingImportTypeId}
        tier={tier}
        syllabusAi={limits.syllabusAi}
        onClose={() => setEditingImportTypeId(null)}
        onSave={applyImportType}
      />
      <AlternateScheduleSheet
        context={alternateContext}
        onClose={() => setAlternateContext(null)}
        importJobs={importJobs}
        onStart={async (parent, variation, rotationWeeks, source) => {
          if (await blockIfSyllabusAiStillLocked(parent.kind)) return;
          // Determine new total count (parent + the existing children + this new one).
          // We pessimistically use the highest variation as the count: adding C → 3.
          const rotationCount: 2 | 3 = variation === "c" ? 3 : 2;
          // Promote the parent A first so its existing events get the right cycle step,
          // THEN kick off the B/C import. If the user later adds C, applyImportRotation
          // is called again with count=3 to re-patch.
          applyImportRotation(parent.id, { rotationCount, rotationWeeks });
          // The "Add C" path is also called for an existing B sibling — patch siblings too.
          for (const sib of importJobs.filter((j) => j.parentImportId === parent.id)) {
            updateImportJob(sib.id, { rotationCount, rotationWeeks });
          }
          const baseLabel = parent.label.replace(/\s+\((A|B|C)\)$/, "");
          try {
            await onStartImport({
              ...source,
              label: `${baseLabel} (${variation.toUpperCase()})`,
              category: parent.category,
              recurrence: parent.recurrence,
              startDate: parent.startDate,
              endDate: parent.endDate,
              indefinite: parent.indefinite,
              kind: parent.kind,
              variation,
              parentImportId: parent.id,
              rotationCount,
              rotationWeeks,
              reminderLeadMinutes: parent.reminderLeadMinutes,
            });
            setAlternateContext(null);
          } catch (caught) {
            if (caught instanceof Error && caught.message === "syllabus_ai_upgrade_required") {
              setError(t("import.errSyllabusUpgrade"));
            }
          }
        }}
      />
      <ShareScheduleFlow
        open={shareFlowOpen}
        onClose={() => { setShareFlowOpen(false); setShareImportId(null); }}
        initialScope={shareImportId ? shareScopeForImport(shareImportId) : null}
      />
    </div>
  );
}

function importJobMatches(job: ImportJob, term: string): boolean {
  return [
    job.label,
    job.status,
    job.category,
    job.kind,
    job.recurrence,
    job.variation,
    job.messageKey,
  ].some((value) => String(value || "").toLowerCase().includes(term));
}

/** A single pending/recent import in the list, with accept / deactivate / delete. */
/** Sheet for attaching a B or C alternate to an existing import. Lets the user pick
 *  rotation cadence (1 or 2 weeks per slot) and supply the alternate's schedule via
 *  file or pasted text. The actual import then runs in the background just like the
 *  primary one — this sheet only collects the inputs. */
function AlternateScheduleSheet({
  context,
  onClose,
  importJobs,
  onStart,
}: {
  context: { parent: ImportJob; variation: "b" | "c" } | null;
  onClose: () => void;
  importJobs: ImportJob[];
  onStart: (parent: ImportJob, variation: "b" | "c", rotationWeeks: 1 | 2, source: { source: "file"; file: File } | { source: "text"; text: string }) => void | Promise<void>;
}) {
  const t = useT();
  // The cadence the user picked when adding the FIRST alternate sticks for the
  // whole set (mixing 1- and 2-week rotations would be incoherent), so reuse the
  // parent's existing rotationWeeks if present.
  const lockedCadence = context?.parent?.rotationWeeks;
  const [rotationWeeks, setRotationWeeks] = useState<1 | 2>(lockedCadence ?? 1);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!context) return;
    setRotationWeeks(context.parent.rotationWeeks ?? 1);
    setText("");
    setFile(null);
  }, [context?.parent?.id, context?.variation]);

  if (!context) return <Sheet open={false} onClose={onClose} title=""><span /></Sheet>;
  const { parent, variation } = context;
  const existing = importJobs.filter((j) => j.parentImportId === parent.id).map((j) => j.variation);
  const canSubmit = !!file || text.trim().length >= 6;

  return (
    <Sheet open={!!context} onClose={onClose} title={`Add ${variation.toUpperCase()} schedule`}>
      <div className="space-y-4 pb-2">
        <div className="rounded-2xl p-3 text-[12.5px] leading-snug" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          Pairs with <span className="font-bold">{parent.label}</span> as an alternating schedule. {variation === "c" ? "A → B → C will rotate together." : "A and B will alternate."}
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wide font-bold mb-2" style={{ color: "var(--text-dim)" }}>{t("import.howOften")}</div>
          <div className="grid grid-cols-2 gap-2">
            {([1, 2] as const).map((w) => {
              const active = rotationWeeks === w;
              const disabled = !!lockedCadence && lockedCadence !== w;
              return (
                <Tap key={w} haptic="selection" disabled={disabled} onClick={() => setRotationWeeks(w)} className="py-3 rounded-2xl text-[13px] font-bold text-center"
                  style={{ background: active ? "var(--grad)" : "var(--fill)", color: active ? "#fff" : "var(--text-dim)", border: `1px solid ${active ? "transparent" : "var(--card-border)"}`, opacity: disabled ? 0.5 : 1 }}>
                  Every {w === 1 ? "week" : "2 weeks"}
                  {disabled && <div className="text-[10px] font-medium mt-0.5">{t("import.lockedToA")}</div>}
                </Tap>
              );
            })}
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wide font-bold mb-2" style={{ color: "var(--text-dim)" }}>Provide the {variation.toUpperCase()} schedule</div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,application/pdf,text/plain,text/csv,.txt,.csv"
            aria-hidden="true"
            tabIndex={-1}
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); }}
          />
          <div className="grid grid-cols-2 gap-2 mb-2">
            <Tap haptic="medium" onClick={() => fileRef.current?.click()} className="py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-2"
              style={{ background: file ? "color-mix(in srgb, var(--accent) 18%, var(--fill))" : "var(--fill)", border: "1px solid var(--card-border)", color: file ? "var(--accent-soft)" : "var(--text)" }}>
              <ImagePlus size={15} /> {file ? "Replace file" : "Choose file"}
            </Tap>
            <Tap haptic="medium" onClick={() => setFile(null)} disabled={!file} className="py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-2"
              style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)", opacity: file ? 1 : 0.4 }}>
              <X size={15} /> Clear
            </Tap>
          </div>
          {file && <div className="text-[11.5px] mb-2 truncate" style={{ color: "var(--text-dim)" }}>{file.name}</div>}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t("import.pasteTextPh")}
            rows={5}
            className="w-full rounded-2xl p-3 text-[14px] resize-none"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
          />
        </div>

        <PrimaryButton
          disabled={!canSubmit}
          onClick={() => {
            if (file) void onStart(parent, variation, rotationWeeks, { source: "file", file });
            else if (text.trim()) void onStart(parent, variation, rotationWeeks, { source: "text", text: text.trim() });
          }}
        >
          <span className="inline-flex items-center gap-2"><Plus size={15} strokeWidth={3} /> Start {variation.toUpperCase()} import</span>
        </PrimaryButton>
        <div className="text-[11.5px] text-center" style={{ color: "var(--text-dim)" }}>
          {existing.length > 0 ? `Existing alternates: ${existing.map((v) => v.toUpperCase()).join(", ")}` : "This will be the first alternate."}
        </div>
      </div>
    </Sheet>
  );
}

function ImportJobRow({ job, onAccept, onEditType, onRetry, onDeactivate, onDelete, siblings, onAddAlternate, onShare, sharingEnabled }: { job: ImportJob; onAccept: () => void; onEditType: () => void; onRetry?: () => void; onDeactivate: () => void; onDelete: () => void; siblings: ImportJob[]; onAddAlternate?: (parent: ImportJob, nextVariation: "b" | "c") => void; onShare?: () => void; sharingEnabled?: boolean }) {
  const t = useT();
  const m = CATEGORY_META[job.category] || CATEGORY_META.other;
  const count = job.results?.length ?? 0;
  const uploading = job.status === "uploading";
  const ready = job.status === "ready" && !job.accepted;
  const errored = job.status === "error";
  const retryable = errored && job.resumable !== false && !!job.source && !!onRetry;
  const accepted = !!job.accepted;
  const canOpen = ready || accepted;

  // Rotation controls only make sense on a weekly-cadence accepted ROOT (the A)
  // — never on the child B/C jobs themselves. We surface which variations are
  // still missing so the button label is explicit ("Add B schedule", "Add C schedule").
  const isRoot = !job.parentImportId;
  const rotationEligible = accepted && job.recurrence === "weekly" && isRoot;
  const childVariations = new Set(siblings.filter((s) => s.parentImportId === job.id).map((s) => s.variation));
  const nextVariation: "b" | "c" | null = !childVariations.has("b") ? "b" : !childVariations.has("c") ? "c" : null;

  const statusText = accepted
    ? t("import.jobAccepted", { n: job.addedCount ?? 0 })
    : uploading
      ? t("import.jobUploading")
      : ready
        ? t("import.jobReady", { n: count })
        : t(job.messageKey || "import.bgError");

  const secondaryActionClass = "min-h-[46px] rounded-2xl px-3 py-2 text-[12px] font-bold flex items-center justify-center gap-1.5 transition-colors";
  const secondaryActionStyle = { background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" };
  const hasSecondaryAction = (accepted && sharingEnabled && !!onShare) || retryable || ((ready || errored) && !job.dismissed);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, marginBottom: 0 }}
      transition={spring}
      className="glass rounded-[26px] p-3.5 sm:p-4"
      style={{ opacity: job.dismissed && !accepted ? 0.6 : 1, border: "1px solid color-mix(in srgb, var(--card-border) 88%, transparent)", boxShadow: "0 16px 36px -30px rgba(0,0,0,0.65)" }}
    >
      <div
        className="flex items-start gap-3"
        role={canOpen ? "button" : undefined}
        tabIndex={canOpen ? 0 : undefined}
        aria-label={canOpen ? `${accepted ? t("import.preview") : t("import.review")}: ${job.label}` : undefined}
        onClick={canOpen ? onAccept : undefined}
        onKeyDown={(e) => {
          if (!canOpen || (e.key !== "Enter" && e.key !== " ")) return;
          e.preventDefault();
          onAccept();
        }}
      >
        <span className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: errored ? "rgba(255,80,80,0.14)" : m.glow }}>
          {uploading ? <Spinner size={17} /> : accepted ? <CheckCircle2 size={18} color="#4ade80" /> : ready ? <span className="text-[18px]">{m.emoji}</span> : <AlertCircle size={18} color="#ff9b9b" />}
        </span>
        <div className="flex-1 min-w-0 pt-0.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="font-bold text-[15px] truncate">{job.label}</div>
            <span className="shrink-0 rounded-full px-2 py-1 text-[9.5px] font-black uppercase tracking-wide" style={{ background: errored ? "rgba(255,80,80,0.13)" : accepted ? "rgba(74,222,128,0.13)" : "color-mix(in srgb, var(--accent) 12%, var(--fill))", color: errored ? "#ff8585" : accepted ? "#4ade80" : "var(--accent-soft)" }}>
              {errored ? "Needs attention" : accepted ? "Added" : uploading ? "Processing" : "Ready"}
            </span>
          </div>
          <div className="text-[12px] mt-1 truncate" style={{ color: errored ? "#ff9b9b" : "var(--text-dim)" }}>{statusText}</div>
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            <span className="rounded-lg px-2 py-1 text-[10px] font-bold" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}>{m.emoji} {t(`area.${job.category}`)}</span>
            {count > 0 && <span className="rounded-lg px-2 py-1 text-[10px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{count} events</span>}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 mt-3">
        {canOpen && (
          <Tap haptic="medium" onClick={onAccept} className="col-span-2 min-h-[48px] rounded-2xl px-3 py-2 text-[13px] font-black flex items-center justify-center gap-2" style={{ background: "var(--grad)", color: "#fff", boxShadow: "0 12px 24px -18px var(--accent)" }}>
            <Check size={15} strokeWidth={3} /> {accepted ? t("import.preview") : t("import.review")}
          </Tap>
        )}
        <Tap haptic="selection" onClick={onEditType} className={`${secondaryActionClass} ${hasSecondaryAction ? "" : "col-span-2"}`} style={{ ...secondaryActionStyle, color: "var(--accent-soft)" }}>
          <Pencil size={15} /> {t("import.editType")}
        </Tap>
        {accepted && sharingEnabled && onShare ? (
          <Tap haptic="selection" onClick={onShare} className={secondaryActionClass} style={{ ...secondaryActionStyle, color: "var(--accent-soft)" }}>
            <Share2 size={15} /> {t("import.share")}
          </Tap>
        ) : retryable ? (
          <Tap haptic="medium" onClick={onRetry} className={secondaryActionClass} style={{ ...secondaryActionStyle, color: "var(--accent-soft)" }}>
            Retry
          </Tap>
        ) : (ready || errored) && !job.dismissed ? (
          <Tap haptic="selection" onClick={onDeactivate} className={secondaryActionClass} style={secondaryActionStyle}>
            <BellOff size={15} /> {t("import.deactivate")}
          </Tap>
        ) : null}
        <Tap haptic="heavy" onClick={onDelete} className={`${secondaryActionClass} col-span-2`} style={{ background: "rgba(255,80,80,0.09)", border: "1px solid rgba(255,80,80,0.18)", color: "#ff6b6b" }}>
          <Trash2 size={15} /> {t("import.delete")}
        </Tap>
      </div>

      {/* Rotation row: A↔B↔C alternating schedule controls. Visible only on the root A,
          so the user attaches alternates to their main timetable and we never offer to
          add a "B of a B." */}
      {rotationEligible && (
        <div className="mt-3 pt-3 flex flex-wrap items-center gap-2" style={{ borderTop: "1px solid var(--card-border)" }}>
          <div className="flex items-center gap-1 text-[11px] font-bold" style={{ color: "var(--text-dim)" }}>
            <span className="px-1.5 py-0.5 rounded" style={{ background: "color-mix(in srgb, var(--accent) 16%, var(--fill))", color: "var(--accent-soft)" }}>A</span>
            {(["b", "c"] as const).map((v) => (
              <span key={v} className="px-1.5 py-0.5 rounded" style={{ background: childVariations.has(v) ? "color-mix(in srgb, var(--accent) 16%, var(--fill))" : "var(--fill-2)", color: childVariations.has(v) ? "var(--accent-soft)" : "var(--text-dim)", opacity: childVariations.has(v) ? 1 : 0.55 }}>{v.toUpperCase()}</span>
            ))}
            {job.rotationWeeks ? <span className="ml-1" style={{ color: "var(--text-dim)" }}>· every {job.rotationWeeks === 1 ? "week" : "2 weeks"}</span> : null}
          </div>
          {nextVariation && onAddAlternate && (
            <Tap haptic="medium" onClick={() => onAddAlternate(job, nextVariation)} className="ml-auto min-h-9 px-3.5 py-1.5 rounded-xl text-[11.5px] font-bold flex items-center gap-1" style={{ background: "var(--grad)", color: "#fff" }}>
              <Plus size={12} strokeWidth={3} /> Add {nextVariation.toUpperCase()} schedule
            </Tap>
          )}
        </div>
      )}

      {/* Child variation badge so the user can see it's attached to a parent. */}
      {job.parentImportId && (
        <div className="mt-2 text-[11px] font-semibold flex items-center gap-1" style={{ color: "var(--text-dim)" }}>
          <span className="px-1.5 py-0.5 rounded" style={{ background: "color-mix(in srgb, var(--accent) 16%, var(--fill))", color: "var(--accent-soft)" }}>{job.variation.toUpperCase()}</span>
          alternates with {siblings.find((s) => s.id === job.parentImportId)?.label || "main"} schedule
        </div>
      )}
    </motion.div>
  );
}

/** Focused review of one import — edit extracted events before add, or added events after. */
function ReviewView({
  job,
  addedEvents,
  onBack,
  onToggle,
  onEditExtracted,
  onEditAdded,
  onEditType,
  onRecurrenceChange,
  onPeriodChange,
  onConfirm,
}: {
  job: ImportJob;
  addedEvents: SchedEvent[];
  onBack: () => void;
  onToggle: (i: number) => void;
  onEditExtracted: (i: number) => void;
  onEditAdded: (id: string) => void;
  onEditType: () => void;
  onRecurrenceChange: (job: ImportJob, next: Recurrence, variation?: ImportVariation) => void;
  onPeriodChange: (job: ImportJob, period: Pick<ImportJob, "startDate" | "endDate" | "indefinite">) => void;
  onConfirm: () => void;
}) {
  const t = useT();
  const results = job.results ?? [];
  const selectedCount = results.filter((r) => r._selected).length;
  const accepted = !!job.accepted;
  const reviewItems = accepted ? addedEvents : results;
  const sourcePreviewRows = ((job as ImportJob & { sourcePreviewRows?: string[][] }).sourcePreviewRows || []).slice(0, 3);
  return (
    <motion.div key="review" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <span className="text-sm font-semibold">
            {accepted ? t("import.addedPreview", { n: addedEvents.length }) : t("import.selected", { n: selectedCount, total: results.length })}
          </span>
          <div className="inline-flex items-center gap-1.5 mt-1 px-2 py-1 rounded-lg text-[11px] font-semibold" style={{ background: "var(--fill)", color: "var(--accent-soft)", border: "1px solid var(--card-border)" }}>
            <Tag size={11} /> {job.label}
          </div>
          <div className="text-[11.5px] mt-1" style={{ color: "var(--text-dim)" }}>
            {CATEGORY_META[job.category].emoji} {t(`area.${job.category}`)} · {t(`rec.${job.recurrence}`)}{job.kind === "syllabus" ? ` · ${t("import.kind.syllabus")}` : ""}{job.recurrence === "biweekly" ? ` · ${t(`import.week${job.variation.toUpperCase()}`)}` : ""}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Tap haptic="selection" onClick={onEditType} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[12px] font-semibold" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
            <Pencil size={13} /> {t("import.editType")}
          </Tap>
          <Tap haptic="selection" onClick={onBack} className="text-[13px]" style={{ color: "var(--text-dim)" }}>
            {t("common.back")}
          </Tap>
        </div>
      </div>
      {sourcePreviewRows.length > 0 && (
        <div className="mb-3 rounded-2xl p-3 flex items-stretch gap-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <div className="w-24 rounded-xl p-2 shrink-0 overflow-hidden" style={{ background: "linear-gradient(145deg, rgba(255,255,255,0.16), rgba(24,224,200,0.10))", border: "1px solid rgba(255,255,255,0.14)" }}>
            <div className="flex items-center gap-1.5 text-[10px] font-bold mb-2" style={{ color: "var(--accent-soft)" }}>
              <ImagePlus size={11} /> {t("growth.sourcePhoto")}
            </div>
            <div className="space-y-1">
              {sourcePreviewRows.map((row, i) => (
                <div key={i} className="grid grid-cols-[18px_1fr] gap-1 text-[8px] leading-tight rounded-md px-1 py-0.5" style={{ background: "rgba(255,255,255,0.08)", color: "var(--text)" }}>
                  <span className="font-bold" style={{ color: "var(--accent-soft)" }}>{row[0]}</span>
                  <span className="truncate">{row[1]} · {row[2]}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="min-w-0 flex-1 flex flex-col justify-center">
            <div className="text-[12px] uppercase tracking-wide font-bold" style={{ color: "var(--text-dim)" }}>{t("import.photoToCalendar")}</div>
            <div className="text-[15px] font-bold mt-0.5">{t("import.foundBelow")}</div>
            <div className="text-[11.5px] mt-1" style={{ color: "var(--text-dim)" }}>
              {t("growth.reviewHint")}
            </div>
          </div>
        </div>
      )}
      {!job.updateTargetId && <ImportRecurrenceControls job={job} onChange={onRecurrenceChange} onPeriodChange={onPeriodChange} />}
      <div className="space-y-2.5 mb-4">
        {reviewItems.length === 0 && (
          <div className="glass rounded-2xl p-4 text-[13px]" style={{ color: "var(--text-dim)" }}>{t("import.noAddedEvents")}</div>
        )}
        {reviewItems.map((r, i) => {
          const m = CATEGORY_META[job.category] || CATEGORY_META.other;
          const conf = Math.round(("confidence" in r ? r.confidence ?? 0.8 : 0.8) * 100);
          const low = conf < 75;
          const selected = accepted || ("_selected" in r && r._selected);
          return (
            <motion.div key={i} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: i * 0.04 }}>
              <motion.div
                role="button"
                tabIndex={0}
                onClick={() => accepted ? onEditAdded((r as SchedEvent).id) : onEditExtracted(i)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  accepted ? onEditAdded((r as SchedEvent).id) : onEditExtracted(i);
                }}
                className="w-full text-left glass rounded-2xl p-3.5 flex items-center gap-3"
                style={{ opacity: selected ? 1 : 0.45, borderColor: selected ? `${m.color}55` : "var(--card-border)", cursor: "pointer" }}>
                {!accepted && (
                  <button
                    type="button"
                    onClick={(ev) => { ev.stopPropagation(); onToggle(i); }}
                    className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0"
                    style={{ background: selected ? "var(--grad)" : "var(--fill-2)" }}
                    aria-label={selected ? t("import.unselectEvent") : t("import.selectEvent")}
                  >
                    {selected ? <Check size={14} color="#fff" strokeWidth={3} /> : <X size={13} color="var(--text-dim)" />}
                  </button>
                )}
                <div className="text-lg">{m.emoji}</div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-[14px] truncate">{r.title}</div>
                  <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>
                    {r.date} · {fmtTime(r.start)}–{fmtTime(r.end)}{r.location ? ` · ${r.location}` : ""}
                  </div>
                  <div className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}>
                    <Tag size={10} /> {job.label} · {t(`area.${job.category}`)}
                  </div>
                </div>
                {accepted ? (
                  <div className="text-[11px] font-bold px-2 py-1 rounded-lg shrink-0" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}>
                    {t("import.editEvent")}
                  </div>
                ) : (
                  <div className="text-[11px] font-bold px-2 py-1 rounded-lg shrink-0"
                    style={{ background: low ? "rgba(255,180,84,0.15)" : "rgba(74,222,128,0.15)", color: low ? "#ffb454" : "#4ade80" }}>
                    {conf}%
                  </div>
                )}
              </motion.div>
            </motion.div>
          );
        })}
      </div>
      {!accepted && (
        <PrimaryButton disabled={selectedCount === 0} onClick={onConfirm}>
          {t("import.addN", { n: selectedCount })}
        </PrimaryButton>
      )}
    </motion.div>
  );
}

function ImportTypeSheet({
  job,
  open,
  tier,
  syllabusAi,
  onClose,
  onSave,
}: {
  job: ImportJob | null;
  open: boolean;
  tier: keyof typeof TIERS;
  syllabusAi: boolean;
  onClose: () => void;
  onSave: (job: ImportJob, category: Category, kind: ImportKind) => void;
}) {
  const t = useT();
  const [category, setCategory] = useState<Category>(job?.category || "other");
  const [kind, setKind] = useState<ImportKind>(job?.kind || "schedule");

  useEffect(() => {
    if (!job) return;
    setCategory(job.category);
    setKind(job.kind);
  }, [job]);

  if (!job) return null;
  const syllabusLocked = !syllabusAi || !tierAllowsImportKind(tier, "syllabus");
  return (
    <Sheet open={open} onClose={onClose} title={t("import.editType")}>
      <div className="space-y-5 pb-2">
        <div>
          <div className="text-[13px] font-semibold mb-2">{t("import.category")}</div>
          <ImportCategoryPicker category={category} setCategory={(next) => {
            setCategory(next);
            if (next !== "school") setKind("schedule");
          }} />
        </div>
        {category === "school" && (
          <div>
            <div className="text-[13px] font-semibold mb-2">{t("import.type")}</div>
            <div className="grid grid-cols-2 gap-2">
              {(["schedule", "syllabus"] as ImportKind[]).map((nextKind) => {
                const active = kind === nextKind;
                const locked = nextKind === "syllabus" && syllabusLocked;
                return (
                  <Tap key={nextKind} haptic="selection" disabled={locked} onClick={() => {
                    if (locked) return;
                    setKind(nextKind);
                  }} className="rounded-2xl p-3 text-left" style={{ background: active ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--fill)", border: `1px solid ${active ? "var(--accent)" : "var(--card-border)"}`, opacity: locked ? 0.5 : 1 }}>
                    <div className="text-[13px] font-semibold">{t(`import.kind.${nextKind}`)}</div>
                    {nextKind === "syllabus" && <div className="text-[11px] mt-1" style={{ color: "var(--text-dim)" }}>{locked ? t("tier.plusFeature") : t("import.syllabusHint")}</div>}
                  </Tap>
                );
              })}
            </div>
          </div>
        )}
        <p className="text-[12px] leading-snug" style={{ color: "var(--text-dim)" }}>{t("import.editTypeHint")}</p>
        <PrimaryButton onClick={() => onSave(job, category, kind)}>{t("import.saveType")}</PrimaryButton>
      </div>
    </Sheet>
  );
}

function ImportRecurrenceControls({
  job,
  onChange,
  onPeriodChange,
}: {
  job: ImportJob;
  onChange: (job: ImportJob, next: Recurrence, variation?: ImportVariation) => void;
  onPeriodChange: (job: ImportJob, period: Pick<ImportJob, "startDate" | "endDate" | "indefinite">) => void;
}) {
  const t = useT();
  const resultDates = (job.results || []).map((event) => event.date).filter(Boolean).sort();
  const inferredStartDate = job.startDate || resultDates[0] || defaultImportPeriod().startDate;
  const resultEndDates = (job.results || []).map((event) => event.recurrenceEnd).filter((date): date is string => !!date).sort();
  const inferredEndDate = job.endDate || resultEndDates[resultEndDates.length - 1];
  const inferredIndefinite = job.indefinite ?? !inferredEndDate;
  return (
    <div className="rounded-2xl p-3 mb-4" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      <div className="flex items-center gap-2 mb-2">
        <Repeat size={14} color="var(--accent-soft)" />
        <div className="text-[12px] uppercase tracking-wide font-bold" style={{ color: "var(--text-dim)" }}>{t("editor.repeats")}</div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {IMPORT_RECURRENCES.map((r) => (
          <Tap key={r} haptic="selection" onClick={() => onChange(job, r)} className="py-2 rounded-xl text-[11.5px] font-semibold"
            style={{ background: job.recurrence === r ? "color-mix(in srgb, var(--accent) 22%, transparent)" : "var(--card)", color: job.recurrence === r ? "var(--accent-soft)" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
            {t(`rec.${r}`)}
          </Tap>
        ))}
      </div>
      {job.recurrence === "biweekly" && (
        <div className="grid grid-cols-2 gap-2 mt-2">
          {(["a", "b"] as ImportVariation[]).map((v) => (
            <Tap key={v} haptic="selection" onClick={() => onChange(job, "biweekly", v)} className="py-2 rounded-xl text-[12px] font-semibold"
              style={{ background: job.variation === v ? "var(--grad)" : "var(--card)", color: job.variation === v ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
              {t(`import.week${v.toUpperCase()}`)}
            </Tap>
          ))}
        </div>
      )}
      {job.recurrence !== "none" && (
        <div className="mt-3 pt-3" style={{ borderTop: "1px solid var(--card-border)" }}>
          <ImportPeriodFields
            startDate={inferredStartDate}
            endDate={inferredEndDate || defaultImportPeriod(inferredStartDate).endDate}
            indefinite={inferredIndefinite}
            onChange={(period) => onPeriodChange(job, period)}
            compact
          />
        </div>
      )}
    </div>
  );
}

function ImportSetupSummary({ label, category, recurrence, startDate, endDate, indefinite, kind, variation, reminderLeadMinutes }: { label: string; category: Category; recurrence: Recurrence; startDate: string; endDate: string; indefinite: boolean; kind: ImportKind; variation: ImportVariation; reminderLeadMinutes: number | null | undefined }) {
  const t = useT();
  const m = CATEGORY_META[category];
  const reminder = reminderLeadMinutes === undefined ? t("notif.default") : reminderLeadMinutes === null ? t("notif.off") : t("notif.minBefore", { m: reminderLeadMinutes });
  return (
    <div className="mb-3 rounded-2xl p-3 flex items-center gap-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: m.glow }}>{m.emoji}</div>
      <div className="min-w-0">
        <div className="text-[13px] font-semibold truncate">{label}</div>
        <div className="text-[11px]" style={{ color: "var(--text-dim)" }}>
          {t(`area.${category}`)} · {t(`rec.${recurrence}`)}{recurrence !== "none" ? ` · ${startDate} → ${indefinite ? t("import.periodIndefinite") : endDate}` : ""} · {reminder}{kind === "syllabus" ? ` · ${t("import.kind.syllabus")}` : ""}{recurrence === "biweekly" ? ` · ${t(`import.week${variation.toUpperCase()}`)}` : ""}
        </div>
      </div>
    </div>
  );
}

function ImportCategoryPicker({ category, setCategory, compact }: { category: Category; setCategory: (v: Category) => void; compact?: boolean }) {
  const t = useT();
  return (
    <div>
      {!compact && <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("import.category")}</div>}
      <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 py-1">
        {IMPORT_CATS.map((c) => {
          const active = category === c;
          const m = CATEGORY_META[c];
          return (
            <Tap key={c} haptic="selection" onClick={() => setCategory(c)}
              className="px-3 py-2 rounded-xl text-[12px] font-semibold whitespace-nowrap flex items-center gap-1.5 shrink-0"
              style={{ background: active ? m.glow : "var(--fill)", border: `1px solid ${active ? m.color : "var(--card-border)"}`, color: active ? "#fff" : "var(--text-dim)" }}>
              <span>{m.emoji}</span> {t(`area.${c}`)}
            </Tap>
          );
        })}
      </div>
      {!compact && <div className="text-[11.5px] mt-1.5" style={{ color: "var(--text-dim)" }}>{t("import.categoryHint")}</div>}
    </div>
  );
}

function ImportOptions({
  category,
  kind,
  setKind,
  syllabusAi,
  recurrence,
  setRecurrence,
  startDate,
  setStartDate,
  endDate,
  setEndDate,
  indefinite,
  setIndefinite,
  variation,
  setVariation,
  reminderLeadMinutes,
  setReminderLeadMinutes,
  compact,
}: {
  category: Category;
  kind: ImportKind;
  setKind: (v: ImportKind) => void;
  syllabusAi: boolean;
  recurrence: Recurrence;
  setRecurrence: (v: Recurrence) => void;
  startDate: string;
  setStartDate: (v: string) => void;
  endDate: string;
  setEndDate: (v: string) => void;
  indefinite: boolean;
  setIndefinite: (v: boolean) => void;
  variation: ImportVariation;
  setVariation: (v: ImportVariation) => void;
  reminderLeadMinutes: number | null | undefined;
  setReminderLeadMinutes: (v: number | null | undefined) => void;
  compact?: boolean;
}) {
  const t = useT();
  return (
    <div className="space-y-2.5">
      {category === "school" ? (
        <div className="grid grid-cols-2 gap-2">
          {(["schedule", "syllabus"] as ImportKind[]).map((k) => {
            const locked = k === "syllabus" && !syllabusAi;
            return (
            <Tap key={k} haptic="selection" onClick={() => setKind(k)} className="py-2.5 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1.5"
              style={{ background: kind === k ? "var(--grad)" : "var(--fill)", color: kind === k ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
              {locked && <Lock size={12} />} {t(`import.kind.${k}`)}
            </Tap>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl p-3 text-[12px]" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
          {t("import.scheduleOnly")}
        </div>
      )}
      <div>
        {!compact && <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("editor.repeats")}</div>}
        <div className="grid grid-cols-3 gap-2">
          {IMPORT_RECURRENCES.map((r) => (
            <Tap key={r} haptic="selection" onClick={() => setRecurrence(r)} className="py-2 rounded-xl text-[11.5px] font-semibold"
              style={{ background: recurrence === r ? "color-mix(in srgb, var(--accent) 22%, transparent)" : "var(--fill)", color: recurrence === r ? "var(--accent-soft)" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
              {t(`rec.${r}`)}
            </Tap>
          ))}
        </div>
      </div>
      {recurrence === "biweekly" && (
        <div className="grid grid-cols-2 gap-2">
          {(["a", "b"] as ImportVariation[]).map((v) => (
            <Tap key={v} haptic="selection" onClick={() => setVariation(v)} className="py-2 rounded-xl text-[12px] font-semibold"
              style={{ background: variation === v ? "var(--fill-2)" : "var(--fill)", color: variation === v ? "var(--accent-soft)" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
              {t(`import.week${v.toUpperCase()}`)}
            </Tap>
          ))}
        </div>
      )}
      {recurrence !== "none" && (
        <ImportPeriodFields
          startDate={startDate}
          endDate={endDate}
          indefinite={indefinite}
          onChange={(period) => {
            if (period.startDate !== undefined) setStartDate(period.startDate);
            if (period.endDate !== undefined) setEndDate(period.endDate);
            if (period.indefinite !== undefined) setIndefinite(period.indefinite);
          }}
          compact={compact}
        />
      )}
      <div>
        {!compact && <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("notif.eventReminder")}</div>}
        <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(86px, 1fr))" }}>
          {IMPORT_REMINDERS.map((m, i) => {
            const active = reminderLeadMinutes === m || (reminderLeadMinutes === undefined && m === undefined);
            const label = m === undefined ? t("notif.default") : m === null ? t("notif.off") : t("notif.minBefore", { m });
            return (
              <Tap key={i} haptic="selection" onClick={() => setReminderLeadMinutes(m)}
                className="py-2 rounded-xl text-[11.5px] font-semibold"
                style={{ background: active ? "var(--grad)" : "var(--fill)", color: active ? "#fff" : "var(--text-dim)", border: `1px solid ${active ? "transparent" : "var(--card-border)"}` }}>
                {label}
              </Tap>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ImportPeriodFields({
  startDate,
  endDate,
  indefinite,
  onChange,
  compact,
}: {
  startDate: string;
  endDate: string;
  indefinite: boolean;
  onChange: (period: { startDate: string; endDate?: string; indefinite: boolean }) => void;
  compact?: boolean;
}) {
  const t = useT();
  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <CalendarRange size={14} color="var(--accent-soft)" />
        <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("import.period")}</div>
      </div>
      <div className="grid grid-cols-2 gap-2 mb-2">
        <Tap haptic="selection" onClick={() => onChange({ startDate, endDate, indefinite: false })} className="py-2.5 rounded-xl text-[11.5px] font-semibold"
          style={{ background: !indefinite ? "var(--grad)" : "var(--fill)", color: !indefinite ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
          {t("import.periodFinite")}
        </Tap>
        <Tap haptic="selection" onClick={() => onChange({ startDate, endDate: undefined, indefinite: true })} className="py-2.5 rounded-xl text-[11.5px] font-semibold"
          style={{ background: indefinite ? "var(--grad)" : "var(--fill)", color: indefinite ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
          {t("import.periodIndefinite")}
        </Tap>
      </div>
      <div className={`grid ${indefinite ? "grid-cols-1" : "grid-cols-2"} gap-2`}>
        <label className="block">
          <span className="block text-[10.5px] font-semibold mb-1" style={{ color: "var(--text-dim)" }}>{t("import.periodStart")}</span>
          <input type="date" value={startDate} onChange={(event) => onChange({ startDate: event.target.value, endDate, indefinite })}
            className="w-full rounded-xl px-3 py-2.5 text-[12px] outline-none" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }} />
        </label>
        {!indefinite && (
          <label className="block">
            <span className="block text-[10.5px] font-semibold mb-1" style={{ color: "var(--text-dim)" }}>{t("import.periodEnd")}</span>
            <input type="date" value={endDate} min={startDate} onChange={(event) => onChange({ startDate, endDate: event.target.value, indefinite: false })}
              className="w-full rounded-xl px-3 py-2.5 text-[12px] outline-none" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }} />
          </label>
        )}
      </div>
      {indefinite && !compact && <div className="text-[11px] mt-1.5" style={{ color: "var(--text-dim)" }}>{t("import.periodIndefiniteHint")}</div>}
    </div>
  );
}

function cleanLabel(label: string) {
  return label.trim().replace(/\s+/g, " ");
}

function LabelField({ label, setLabel }: { label: string; setLabel: (v: string) => void }) {
  const t = useT();
  return (
    <label className="block">
      <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("import.label")}</div>
      <div className="relative">
        <Tag size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2" color="var(--accent-soft)" />
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={t("import.labelPh")}
          className="w-full rounded-2xl py-3.5 pl-10 pr-4 text-[14px] outline-none glass"
          style={{ color: "var(--text)" }}
        />
      </div>
    </label>
  );
}

function ImportCard({ icon: Icon, title, sub, onClick, primary, locked }: { icon: typeof ImagePlus; title: string; sub: string; onClick: () => void; primary?: boolean; locked?: boolean }) {
  return (
    <Tap haptic="light" onClick={onClick} className="group w-full min-h-[92px] text-left rounded-[26px] p-4 flex items-center gap-3.5 relative transition-transform active:scale-[0.99]"
      style={primary
        ? { background: "linear-gradient(135deg,color-mix(in srgb,var(--accent) 18%,transparent),color-mix(in srgb,var(--accent-2) 12%,transparent))", border: "1px solid color-mix(in srgb,var(--accent) 40%,transparent)", boxShadow: "0 16px 32px -26px var(--accent)", opacity: locked ? 0.6 : 1 }
        : { background: "var(--card)", border: "1px solid var(--card-border)", boxShadow: "0 14px 30px -28px rgba(0,0,0,0.75)", opacity: locked ? 0.6 : 1 }}>
      <div className="w-[52px] h-[52px] rounded-[18px] flex items-center justify-center shrink-0"
        style={{ background: primary ? "var(--grad)" : "var(--fill-2)", border: primary ? "none" : "1px solid var(--card-border)" }}>
        <Icon size={22} color="#fff" />
      </div>
      <div className="flex-1 min-w-0">
        {primary && <div className="text-[9.5px] uppercase tracking-[0.14em] font-black mb-1" style={{ color: "var(--accent-soft)" }}>Recommended</div>}
        <div className="font-bold text-[15px] leading-tight">{title}</div>
        <div className="text-[12.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{sub}</div>
      </div>
      <div className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
        {locked ? <Lock size={15} color="var(--text-dim)" /> : <ChevronRight size={18} color="var(--accent-soft)" />}
      </div>
    </Tap>
  );
}
