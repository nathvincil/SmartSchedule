import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import dayjs from "dayjs";
import { Moon, Check, X, Lock, ChevronRight, RefreshCw, CheckCircle2, CalendarPlus } from "lucide-react";
import { useStore } from "../lib/store";
import { checkinSuggest, isQuotaError } from "../lib/ai";
import { durationH, expandEvents, fmtTime, todayISO } from "../lib/date";
import { CATEGORY_META } from "../lib/theme";
import { TIERS } from "../lib/tiers";
import type { CheckInAnswers, SchedEvent } from "../lib/types";
import { Sheet, PrimaryButton, Tap, Spinner, spring } from "./ui";
import SchedulePreview from "./SchedulePreview";
import Paywall from "./Paywall";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { maybeRequestReviewAfterCheckin } from "../lib/review";
import type { PaywallContext } from "../lib/paywallContext";
import { reportXpEvent } from "../lib/leaderboard";
import { XP_DAILY_CHECKIN } from "../lib/xp";
import { validatePlannerChanges } from "../lib/scheduleSafety";
import { areCheckInSuggestedChangesAllowed, buildCheckInEventPlan, isCheckInTrackableEvent, isValidCheckInMoveDate } from "../lib/checkInPlan";

/** The card shown on Today that opens the end-of-day reflection.
 *  `forceShow` keeps it visible even when not "due" (e.g. as a swipe pane next to
 *  the Wrapped card) — it just reflects the already-done state. */
export function CheckInCard({ events, forceShow = false }: { events: SchedEvent[]; forceShow?: boolean }) {
  const t = useT();
  const checkIns = useStore((s) => s.checkIns);
  const rotationCycles = useStore((s) => s.rotationCycles);
  const breaks = useStore((s) => s.breaks);
  const [open, setOpen] = useState(false);
  const iso = todayISO();

  const doneToday = checkIns.some((c) => c.date === iso);

  // Open the sheet when the launch-week retention CTA dispatches the open event.
  // Without this the "tune in for check-in" button only switched tabs without
  // surfacing the actual check-in flow.
  useEffect(() => {
    const onOpen = () => {
      if (!doneToday) setOpen(true);
    };
    window.addEventListener("fasti-open-checkin", onOpen);
    window.addEventListener("fasti-open-checkin-sheet", onOpen);
    return () => {
      window.removeEventListener("fasti-open-checkin", onOpen);
      window.removeEventListener("fasti-open-checkin-sheet", onOpen);
    };
  }, [doneToday]);

  const due = useMemo(() => {
    if (doneToday) return false;
    const now = dayjs();
    const todays = expandEvents(events, now.startOf("day"), now.endOf("day"), { rotationCycles, breaks })
      .filter((e) => e.date === iso && isCheckInTrackableEvent(e));
    const hasPast = todays.some((e) => dayjs(`${e.date}T${e.end}`).isBefore(now));
    return now.hour() >= 16 || hasPast;
  }, [breaks, doneToday, events, iso, rotationCycles]);

  // Saving the reflection makes `doneToday` true immediately. Keep the card
  // mounted until its open sheet closes so the result, XP, preview, and undo
  // controls cannot disappear mid-flow.
  if (!due && !forceShow && !open) return null;

  const subtitle = doneToday ? t("checkin.doneToday") : t("checkin.cta");
  return (
    <>
      <Tap haptic="light" disabled={doneToday} onClick={() => setOpen(true)} className="w-full text-left">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring}
          className="rounded-3xl p-4 flex items-center gap-3" style={{ background: "linear-gradient(135deg, color-mix(in srgb,var(--accent) 20%,transparent), color-mix(in srgb,var(--accent-2) 12%,transparent))", border: "1px solid color-mix(in srgb,var(--accent) 35%,transparent)" }}>
          <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--grad)" }}>
            {doneToday ? <Check size={22} color="#fff" strokeWidth={2.5} /> : <Moon size={22} color="#fff" />}
          </div>
          <div className="flex-1">
            <div className="text-[15px] font-bold">{t("checkin.title")}</div>
            <div className="text-[12.5px]" style={{ color: "var(--text-dim)" }}>{subtitle}</div>
          </div>
          {!doneToday && <ChevronRight size={18} color="var(--accent-soft)" />}
        </motion.div>
      </Tap>
      <CheckInSheet key={open ? "checkin-open" : "checkin-closed"} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function CheckInSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const events = useStore((s) => s.events);
  const rotationCycles = useStore((s) => s.rotationCycles);
  const breaks = useStore((s) => s.breaks);
  const tier = useStore((s) => s.tier);
  const addCheckIn = useStore((s) => s.addCheckIn);
  const applyChanges = useStore((s) => s.applyChanges);
  const undoChangeSet = useStore((s) => s.undoChangeSet);
  const redoChangeSet = useStore((s) => s.redoChangeSet);
  const bumpAiAsks = useStore((s) => s.bumpAiAsks);
  const freshUsage = useStore((s) => s.freshUsage);
  const syncStoreEntitlement = useStore((s) => s.syncStoreEntitlement);
  const limits = TIERS[tier].limits;
  const iso = todayISO();

  const todays = useMemo(
    () => expandEvents(events, dayjs(iso).startOf("day"), dayjs(iso).endOf("day"), { rotationCycles, breaks })
      .filter((e) => e.date === iso && isCheckInTrackableEvent(e))
      .sort((a, b) => a.start.localeCompare(b.start)),
    [breaks, events, iso, rotationCycles]
  );

  const [step, setStep] = useState(0);
  const [manageable, setManageable] = useState<CheckInAnswers["manageable"]>(null);
  const [commuteIssue, setCommuteIssue] = useState<boolean | null>(null);
  const [doneIds, setDoneIds] = useState<Set<string>>(new Set(todays.map((e) => e.id)));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ reply: string; changeSetIds: string[] } | null>(null);
  const [xpGranted, setXpGranted] = useState(0);
  const [paywall, setPaywall] = useState(false);
  const [paywallContext, setPaywallContext] = useState<PaywallContext | undefined>(undefined);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState(() => dayjs().add(1, "day").format("YYYY-MM-DD"));
  const finalizeRef = useRef(false);
  const knownEventIdsRef = useRef(new Set(todays.map((event) => event.id)));

  const plannedHours = useMemo(
    () => todays.reduce((sum, event) => sum + durationH(event), 0),
    [todays],
  );

  // Calendar/account hydration may complete after the sheet first mounts.
  // Preserve explicit choices, but never let a newly synced row silently enter
  // the checklist as "missed" and become eligible for an automatic move.
  useEffect(() => {
    const liveIds = todays.map((event) => event.id);
    if (step < 2) {
      knownEventIdsRef.current = new Set(liveIds);
      setDoneIds(new Set(liveIds));
      return;
    }
    const newlyHydrated = liveIds.filter((id) => !knownEventIdsRef.current.has(id));
    for (const id of liveIds) knownEventIdsRef.current.add(id);
    if (newlyHydrated.length > 0) {
      setDoneIds((selected) => new Set([...selected, ...newlyHydrated]));
    }
  }, [step, todays]);

  const close = onClose;

  const buildAnswers = (): CheckInAnswers => ({
    manageable, commuteIssue: commuteIssue === true,
    doneIds: [...doneIds],
    missedIds: todays.filter((e) => !doneIds.has(e.id)).map((e) => e.id),
    text: text.trim() || undefined,
  });

  const finalizeCheckIn = async (rescheduleMissed: boolean) => {
    if (finalizeRef.current) return;
    finalizeRef.current = true;
    setBusy(true);
    setStep(99);
    const latestBeforeCheckIn = useStore.getState();
    // Notifications and hydrated screens can outlive the card that opened this
    // sheet. Refuse to run calendar actions twice for the same local day even if
    // stale UI or a rapid second tap reaches finalization.
    if (latestBeforeCheckIn.checkIns.some((checkIn) => checkIn.date === iso)) {
      setResult({ reply: t("checkin.doneToday"), changeSetIds: [] });
      setBusy(false);
      finalizeRef.current = false;
      return;
    }
    let localChangeSetIds: string[] = [];
    let localWarning = "";
    let answers = buildAnswers();
    let reflectionSaved = false;
    try {
      const localPlan = buildCheckInEventPlan({
        events: latestBeforeCheckIn.events,
        occurrences: todays,
        doneIds,
        moveMissedTo: rescheduleMissed ? rescheduleDate : undefined,
        expansionOptions: { rotationCycles: latestBeforeCheckIn.rotationCycles, breaks: latestBeforeCheckIn.breaks },
      });
      const localChangeSetId = localPlan.changes.length > 0
        ? applyChanges(localPlan.changes, t("checkin.planLabel")).id
        : undefined;
      localChangeSetIds = localChangeSetId ? [localChangeSetId] : [];
      localWarning = rescheduleMissed && localPlan.rescheduleSafety && !localPlan.rescheduleApplied
        ? t("checkin.rescheduleUnsafe")
        : "";
      answers = {
        ...answers,
        rescheduleMissedTo: localPlan.rescheduleApplied ? rescheduleDate : undefined,
      };
      addCheckIn(iso, answers);
      reflectionSaved = true;
    } catch (error) {
      console.error("[checkin] local save failed", error);
      // The reflection is valuable even if a calendar mutation fails. Retry it
      // without claiming that unfinished work moved, then leave the user with a
      // normal completion screen instead of a permanent spinner.
      answers = buildAnswers();
      try {
        addCheckIn(iso, answers);
        reflectionSaved = true;
      } catch {
        // A later retry remains possible because no same-day record was saved.
      }
    }
    const withLocalWarning = (reply: string) => localWarning ? `${reply} ${localWarning}` : reply;
    if (!reflectionSaved) {
      setRescheduleOpen(false);
      setResult({ reply: withLocalWarning(t("checkin.thanks")), changeSetIds: localChangeSetIds });
      setBusy(false);
      finalizeRef.current = false;
      return;
    }
    void reportXpEvent({
      source: "checkIn",
      action: "completed",
      itemId: `daily-reset:${iso}`,
      timestamp: Date.now(),
      amount: XP_DAILY_CHECKIN,
    }).then((xp) => {
      if (xp.grantedXp > 0) setXpGranted(xp.grantedXp);
    }).catch(() => {
      // XP is a reward, not a reason to block a saved check-in when offline.
    });
    setRescheduleOpen(false);
    haptics.success();
    // A saved check-in is a positive value moment; the review module applies the
    // maturity, spacing, and rolling-year limits before asking the store.
    setTimeout(() => { maybeRequestReviewAfterCheckin(); }, 1800);

    let planTier = tier;
    let planLimits = limits;
    if (!planLimits.aiEdits || (planLimits.aiAsksPerMonth >= 0 && freshUsage().aiAsks >= planLimits.aiAsksPerMonth)) {
      try {
        planTier = await syncStoreEntitlement({ force: true });
        planLimits = TIERS[planTier].limits;
      } catch {
        // The reflection is already saved. Keep the local tier so an entitlement
        // outage cannot strand the check-in sheet in its loading state.
      }
    }
    if (!planLimits.aiEdits) {
      setResult({ reply: withLocalWarning(t("checkin.thanks")), changeSetIds: localChangeSetIds });
      setBusy(false);
      finalizeRef.current = false;
      return;
    }
    if (planLimits.aiAsksPerMonth >= 0 && freshUsage().aiAsks >= planLimits.aiAsksPerMonth) {
      setPaywallContext(planTier === "free" ? "aiAsks" : "aiAsksPro");
      setPaywall(true);
      setResult({ reply: withLocalWarning(t("checkin.thanks")), changeSetIds: localChangeSetIds });
      setBusy(false);
      finalizeRef.current = false;
      return;
    }

    try {
      const current = useStore.getState();
      const currentDayEvents = expandEvents(
        current.events,
        dayjs(iso).startOf("day"),
        dayjs(iso).endOf("day"),
        { rotationCycles: current.rotationCycles, breaks: current.breaks },
      ).filter((event) => event.date === iso && isCheckInTrackableEvent(event));
      const res = await checkinSuggest({
        answers,
        dayEvents: currentDayEvents,
        events: current.events,
        goals: current.goals,
        calendarSync: current.calendarSync,
        rotationCycles: current.rotationCycles,
        breaks: current.breaks,
        today: iso,
        lang: current.language,
      });
      bumpAiAsks();
      const latestEvents = useStore.getState().events;
      const latestState = useStore.getState();
      const safety = validatePlannerChanges(latestEvents, res.changes, {
        maxBufferDayMinutes: 12 * 60,
        expansionOptions: { rotationCycles: latestState.rotationCycles, breaks: latestState.breaks },
      });
      const policySafe = areCheckInSuggestedChangesAllowed(res.changes, {
        events: latestEvents,
        expansionOptions: { rotationCycles: latestState.rotationCycles, breaks: latestState.breaks },
        lockedEventIds: answers.rescheduleMissedTo ? new Set(answers.missedIds) : undefined,
      });
      if (res.unsafe || !policySafe) {
        setResult({ reply: withLocalWarning(t("checkin.unsafePlan")), changeSetIds: localChangeSetIds });
      } else if (res.changes.length > 0 && safety.safe) {
        const cs = applyChanges(res.changes, t("checkin.planLabel"));
        setResult({ reply: withLocalWarning(res.reply), changeSetIds: [...localChangeSetIds, cs.id] });
      } else if (res.changes.length > 0) {
        setResult({ reply: withLocalWarning(t("checkin.unsafePlan")), changeSetIds: localChangeSetIds });
      } else {
        setResult({ reply: withLocalWarning(res.reply), changeSetIds: localChangeSetIds });
      }
      haptics.success();
    } catch (err) {
      if (isQuotaError(err, "planner")) {
        let currentTier = planTier;
        let currentLimits = planLimits;
        try {
          currentTier = await syncStoreEntitlement({ force: true });
          currentLimits = TIERS[currentTier].limits;
        } catch {
          // Keep the last verified entitlement when the store cannot refresh.
        }
        if (currentTier !== "pro") { setPaywallContext(currentTier === "free" ? "aiAsks" : "aiAsksPro"); setPaywall(true); }
        setResult({ reply: withLocalWarning(t("limit.aiBody", { n: currentLimits.aiAsksPerMonth, tier: TIERS[currentTier].name })), changeSetIds: localChangeSetIds });
        haptics.warning();
      } else {
        setResult({ reply: withLocalWarning(t("checkin.thanks")), changeSetIds: localChangeSetIds });
      }
    } finally {
      setBusy(false);
      finalizeRef.current = false;
    }
  };

  const submit = () => {
    const missed = todays.filter((e) => !doneIds.has(e.id));
    if (missed.length > 0) {
      setRescheduleOpen(true);
      haptics.selection();
      return;
    }
    void finalizeCheckIn(false);
  };

  const STEPS = 4;
  const history = useStore((s) => s.history);
  const changeSets = useMemo(
    () => (result?.changeSetIds || []).flatMap((id) => {
      const changeSet = history.find((candidate) => candidate.id === id);
      return changeSet ? [changeSet] : [];
    }),
    [history, result?.changeSetIds],
  );
  const missedEvents = todays.filter((e) => !doneIds.has(e.id));
  const tomorrow = dayjs(iso).add(1, "day").format("YYYY-MM-DD");
  const moveDateIsFuture = isValidCheckInMoveDate(rescheduleDate, iso);

  return (
    <Sheet open={open} onClose={close} title={t("checkin.title")}>
      {step < STEPS && (
        <div className="flex gap-1.5 mb-4">
          {Array.from({ length: STEPS }).map((_, i) => (
            <div key={i} className="h-1 rounded-full flex-1" style={{ background: i <= step ? "var(--grad)" : "var(--fill-2)" }} />
          ))}
        </div>
      )}

      <AnimatePresence mode="wait">
        {step === 0 && (
          <Step key="0">
            <div className="rounded-2xl px-3.5 py-3 mb-4" style={{ background: "color-mix(in srgb, var(--accent) 9%, transparent)", border: "1px solid color-mix(in srgb, var(--accent) 22%, transparent)" }}>
              <div className="text-[13px] font-semibold">{t("checkin.dayContext", { count: todays.length, hours: Number.isInteger(plannedHours) ? plannedHours.toFixed(0) : plannedHours.toFixed(1) })}</div>
              <div className="text-[11.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("checkin.dayContextHint")}</div>
            </div>
            <Q text={t("checkin.q1")} />
            <div className="space-y-2.5">
              {(["good", "tight", "rough"] as const).map((v) => (
                <Choice key={v} active={manageable === v} emoji={v === "good" ? "😌" : v === "tight" ? "😅" : "😣"} label={t(`checkin.${v}`)}
                  onClick={() => { setManageable(v); haptics.selection(); }} />
              ))}
            </div>
            <Nav onNext={() => setStep(1)} nextDisabled={!manageable} t={t} />
          </Step>
        )}

        {step === 1 && (
          <Step key="1">
            <Q text={t("checkin.q2")} />
            <div className="space-y-2.5">
              <Choice active={commuteIssue === true} emoji="🚗" label={t("checkin.commuteYes")} onClick={() => { setCommuteIssue(true); haptics.selection(); }} />
              <Choice active={commuteIssue === false} emoji="👍" label={t("checkin.commuteNo")} onClick={() => { setCommuteIssue(false); haptics.selection(); }} />
            </div>
            <Nav onBack={() => setStep(0)} onNext={() => setStep(2)} nextDisabled={commuteIssue === null} t={t} />
          </Step>
        )}

        {step === 2 && (
          <Step key="2">
            <Q text={t("checkin.q3")} />
            {todays.length === 0 ? (
              <div className="text-[13px] py-3" style={{ color: "var(--text-dim)" }}>{t("checkin.noEvents")}</div>
            ) : (
              <div className="space-y-2 max-h-[40vh] overflow-y-auto no-scrollbar">
                {todays.map((e) => {
                  const m = CATEGORY_META[e.category] || CATEGORY_META.other;
                  const done = doneIds.has(e.id);
                  return (
                    <Tap key={e.id} haptic="selection" onClick={() => setDoneIds((d) => { const n = new Set(d); n.has(e.id) ? n.delete(e.id) : n.add(e.id); return n; })}
                      className="w-full flex items-center gap-3 rounded-2xl p-3" style={{ background: "var(--fill)", opacity: done ? 1 : 0.6 }}>
                      <div className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0" style={{ background: done ? "var(--grad)" : "var(--fill-2)" }}>
                        {done ? <Check size={14} color="#fff" strokeWidth={3} /> : <X size={13} color="var(--text-dim)" />}
                      </div>
                      <span className="text-lg">{m.emoji}</span>
                      <span className="flex-1 text-left text-[14px] font-medium truncate">{e.title}</span>
                      <span className="text-[11px]" style={{ color: "var(--text-dim)" }}>{fmtTime(e.start)}</span>
                    </Tap>
                  );
                })}
              </div>
            )}
            <Nav onBack={() => setStep(1)} onNext={() => setStep(3)} t={t} />
          </Step>
        )}

        {step === 3 && (
          <Step key="3">
            <Q text={t("checkin.q4")} />
            <textarea value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder={t("checkin.textPh")} rows={3}
              className="w-full rounded-2xl p-3.5 text-[14px] outline-none resize-none glass" style={{ color: "var(--text)" }} />
            <div className="mt-4"><PrimaryButton onClick={submit}>{t("checkin.submit")}</PrimaryButton></div>
            <Tap haptic="light" onClick={() => setStep(2)} className="w-full text-center py-3 text-[13px] mt-1" style={{ color: "var(--text-dim)" }}>{t("common.back")}</Tap>
          </Step>
        )}

        {step === 99 && (
          <Step key="result">
            {busy ? (
              <div className="flex flex-col items-center py-8 gap-3">
                <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1.4, ease: "linear" }} className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: "var(--grad)" }}>
                  <RefreshCw size={21} color="#fff" />
                </motion.div>
                <div className="text-[13px]" style={{ color: "var(--text-dim)" }}>{t("checkin.analyzing")}</div>
              </div>
            ) : (
              <div className="pb-2">
                <div className="flex items-start gap-3 mb-1">
                  <div className="w-9 h-9 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--grad)" }}><CheckCircle2 size={17} color="#fff" /></div>
                  <p className="text-[14px] leading-relaxed pt-1">{result?.reply}</p>
                </div>
                {xpGranted > 0 && <div className="text-[12px] font-semibold mt-3" style={{ color: "var(--accent-soft)" }}>{t("checkin.xpEarned", { n: xpGranted })}</div>}
                {changeSets.map((changeSet) => (
                  <SchedulePreview
                    key={changeSet.id}
                    changeSet={changeSet}
                    onRewind={() => undoChangeSet(changeSet.id)}
                    onRestore={() => redoChangeSet(changeSet.id)}
                  />
                ))}
                {!limits.aiEdits && (
                  <Tap haptic="medium" onClick={() => { setPaywallContext(tier === "free" ? "aiAsks" : "aiAsksPro"); setPaywall(true); }} className="mt-3 w-full flex items-center gap-2 rounded-2xl p-3"
                    style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)", border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)" }}>
                    <Lock size={15} color="var(--accent-soft)" />
                    <span className="text-[12.5px] font-semibold flex-1 text-left" style={{ color: "var(--accent-soft)" }}>{t("checkin.aiUpsell")}</span>
                    <span className="text-[12px] font-bold px-2.5 py-1 rounded-full" style={{ background: "var(--grad)", color: "#fff" }}>{t("common.upgrade")}</span>
                  </Tap>
                )}
                <div className="mt-4"><PrimaryButton onClick={close}>{t("common.done")}</PrimaryButton></div>
              </div>
            )}
          </Step>
        )}
      </AnimatePresence>

      <Paywall open={paywall} onClose={() => { setPaywall(false); setPaywallContext(undefined); }} highlight={tier === "free" ? "plus" : "pro"} source="check_in" context={paywallContext} />
      <Sheet open={rescheduleOpen} onClose={() => setRescheduleOpen(false)} title={t("checkin.rescheduleTitle")}>
        <div className="space-y-4 pb-2">
          <div className="rounded-2xl p-3.5 flex items-start gap-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)" }}>
              <CalendarPlus size={17} color="var(--accent-soft)" />
            </div>
            <div className="min-w-0">
              <div className="text-[14px] font-bold">{t("checkin.missedCount", { count: missedEvents.length })}</div>
              <div className="text-[12px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>
                {t("checkin.rescheduleHint")}
              </div>
            </div>
          </div>
          <div className="space-y-2 max-h-[24vh] overflow-y-auto no-scrollbar">
            {missedEvents.map((e) => (
              <div key={e.id} className="flex items-center gap-2 rounded-2xl px-3 py-2.5" style={{ background: "var(--fill)" }}>
                <span className="text-[12px] font-semibold tabular-nums" style={{ color: "var(--text-dim)" }}>{fmtTime(e.start)}</span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{e.title}</span>
              </div>
            ))}
          </div>
          <label className="block">
            <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("checkin.moveTo")}</div>
            <input
              type="date"
              value={rescheduleDate}
              min={tomorrow}
              onChange={(e) => setRescheduleDate(e.target.value)}
              className="w-full rounded-2xl p-3 text-[14px] outline-none"
              style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
            />
          </label>
          <div className="flex gap-3">
            <Tap haptic="light" onClick={() => void finalizeCheckIn(false)} className="flex-1 py-3.5 rounded-2xl text-[13px] font-semibold text-center glass">
              {t("checkin.keepMissed")}
            </Tap>
            <div className="flex-1">
              <PrimaryButton disabled={!moveDateIsFuture} onClick={() => void finalizeCheckIn(true)}>{t("checkin.moveThem")}</PrimaryButton>
            </div>
          </div>
        </div>
      </Sheet>
    </Sheet>
  );
}

function Step({ children }: { children: React.ReactNode }) {
  return <motion.div initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.25 }}>{children}</motion.div>;
}
function Q({ text }: { text: string }) {
  return <h3 className="text-[17px] font-bold leading-snug mb-4">{text}</h3>;
}
function Choice({ active, emoji, label, onClick }: { active: boolean; emoji: string; label: string; onClick: () => void }) {
  return (
    <Tap haptic="none" onClick={onClick} className="w-full flex items-center gap-3 rounded-2xl p-3.5"
      style={{ background: active ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--fill)", border: `1px solid ${active ? "color-mix(in srgb, var(--accent) 50%, transparent)" : "var(--card-border)"}` }}>
      <span className="text-2xl">{emoji}</span>
      <span className="flex-1 text-left text-[15px] font-semibold">{label}</span>
      {active && <div className="w-5 h-5 rounded-full flex items-center justify-center" style={{ background: "var(--grad)" }}><Check size={12} color="#fff" strokeWidth={3} /></div>}
    </Tap>
  );
}
function Nav({ onBack, onNext, nextDisabled, t }: { onBack?: () => void; onNext: () => void; nextDisabled?: boolean; t: (k: string) => string }) {
  return (
    <div className="flex gap-3 mt-5">
      {onBack && <Tap haptic="light" onClick={onBack} className="px-5 rounded-2xl glass flex items-center text-[14px] font-semibold">{t("common.back")}</Tap>}
      <div className="flex-1"><PrimaryButton disabled={nextDisabled} onClick={onNext}>{t("checkin.next")}</PrimaryButton></div>
    </div>
  );
}
