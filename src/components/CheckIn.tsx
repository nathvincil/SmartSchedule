import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import dayjs from "dayjs";
import { Moon, Check, X, Lock, ChevronRight, RefreshCw, CheckCircle2, CalendarPlus } from "lucide-react";
import { useStore } from "../lib/store";
import { computeWeek } from "../lib/diagnostics";
import { checkinSuggest, isQuotaError } from "../lib/ai";
import { expandEvents, todayISO, fmtTime } from "../lib/date";
import { CATEGORY_META } from "../lib/theme";
import { TIERS } from "../lib/tiers";
import type { CheckInAnswers, SchedEvent } from "../lib/types";
import { Sheet, PrimaryButton, Tap, Spinner, spring } from "./ui";
import SchedulePreview from "./SchedulePreview";
import Paywall from "./Paywall";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { maybeRequestReviewAfterCheckin } from "../lib/review";
import { recurringOccurrenceDonePatch } from "../lib/recurrenceScope";
import type { PaywallContext } from "../lib/paywallContext";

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
    const onOpen = () => setOpen(true);
    window.addEventListener("fasti-open-checkin", onOpen);
    window.addEventListener("fasti-open-checkin-sheet", onOpen);
    return () => {
      window.removeEventListener("fasti-open-checkin", onOpen);
      window.removeEventListener("fasti-open-checkin-sheet", onOpen);
    };
  }, []);

  const due = useMemo(() => {
    if (doneToday) return false;
    const now = dayjs();
    const todays = expandEvents(events, now.startOf("day"), now.endOf("day"), { rotationCycles, breaks }).filter((e) => e.date === iso);
    const hasPast = todays.some((e) => dayjs(`${e.date}T${e.end}`).isBefore(now));
    return now.hour() >= 16 || hasPast;
  }, [breaks, doneToday, events, iso, rotationCycles]);

  if (!due && !forceShow) return null;

  const subtitle = doneToday ? t("checkin.doneToday") : t("checkin.cta");
  return (
    <>
      <Tap haptic="light" onClick={() => setOpen(true)} className="w-full text-left">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring}
          className="rounded-3xl p-4 flex items-center gap-3" style={{ background: "linear-gradient(135deg, color-mix(in srgb,var(--accent) 20%,transparent), color-mix(in srgb,var(--accent-2) 12%,transparent))", border: "1px solid color-mix(in srgb,var(--accent) 35%,transparent)" }}>
          <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--grad)" }}>
            {doneToday ? <Check size={22} color="#fff" strokeWidth={2.5} /> : <Moon size={22} color="#fff" />}
          </div>
          <div className="flex-1">
            <div className="text-[15px] font-bold">{t("checkin.title")}</div>
            <div className="text-[12.5px]" style={{ color: "var(--text-dim)" }}>{subtitle}</div>
          </div>
          <ChevronRight size={18} color="var(--accent-soft)" />
        </motion.div>
      </Tap>
      <CheckInSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function CheckInSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const events = useStore((s) => s.events);
  const goals = useStore((s) => s.goals);
  const rotationCycles = useStore((s) => s.rotationCycles);
  const breaks = useStore((s) => s.breaks);
  const tier = useStore((s) => s.tier);
  const language = useStore((s) => s.language);
  const calendarSync = useStore((s) => s.calendarSync);
  const addCheckIn = useStore((s) => s.addCheckIn);
  const updateEvent = useStore((s) => s.updateEvent);
  const applyChanges = useStore((s) => s.applyChanges);
  const undoChangeSet = useStore((s) => s.undoChangeSet);
  const redoChangeSet = useStore((s) => s.redoChangeSet);
  const bumpAiAsks = useStore((s) => s.bumpAiAsks);
  const freshUsage = useStore((s) => s.freshUsage);
  const syncStoreEntitlement = useStore((s) => s.syncStoreEntitlement);
  const limits = TIERS[tier].limits;
  const iso = todayISO();

  const todays = useMemo(
    () => expandEvents(events, dayjs(iso).startOf("day"), dayjs(iso).endOf("day"), { rotationCycles, breaks }).filter((e) => e.date === iso).sort((a, b) => a.start.localeCompare(b.start)),
    [breaks, events, iso, rotationCycles]
  );

  const [step, setStep] = useState(0);
  const [manageable, setManageable] = useState<CheckInAnswers["manageable"]>(null);
  const [commuteIssue, setCommuteIssue] = useState(false);
  const [doneIds, setDoneIds] = useState<Set<string>>(new Set(todays.map((e) => e.id)));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ reply: string; changeSetId?: string } | null>(null);
  const [paywall, setPaywall] = useState(false);
  const [paywallContext, setPaywallContext] = useState<PaywallContext | undefined>(undefined);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState(() => dayjs().add(1, "day").format("YYYY-MM-DD"));

  const reset = () => { setStep(0); setManageable(null); setCommuteIssue(false); setDoneIds(new Set(todays.map((e) => e.id))); setText(""); setResult(null); setRescheduleOpen(false); setRescheduleDate(dayjs().add(1, "day").format("YYYY-MM-DD")); };

  const close = () => { onClose(); setTimeout(reset, 300); };

  const buildAnswers = (): CheckInAnswers => ({
    manageable, commuteIssue,
    doneIds: [...doneIds],
    missedIds: todays.filter((e) => !doneIds.has(e.id)).map((e) => e.id),
    text: text.trim() || undefined,
  });

  const finalizeCheckIn = async (rescheduleMissed: boolean) => {
    const answers: CheckInAnswers = {
      ...buildAnswers(),
      rescheduleMissedTo: rescheduleMissed ? rescheduleDate : undefined,
    };
    for (const e of todays) {
      // Check-in is about today only, so recurring series receive a per-date override.
      const recurs = (!!e.recurrence && e.recurrence !== "none") || (!!e.rotationCycleId && Number.isInteger(e.rotationDayIndex));
      const isDone = doneIds.has(e.id);
      if (recurs) {
        const series = events.find((x) => x.id === e.id) || e;
        updateEvent(e.id, recurringOccurrenceDonePatch(series, e.date, isDone));
      } else if (isDone) {
        updateEvent(e.id, { done: true });
      } else {
        updateEvent(e.id, { done: false, ...(rescheduleMissed ? { date: rescheduleDate } : {}) });
      }
    }
    addCheckIn(iso, answers);
    setRescheduleOpen(false);
    haptics.success();
    // ask for a review after the first check-in, then at most weekly (OS-throttled)
    setTimeout(() => { maybeRequestReviewAfterCheckin(); }, 1800);

    let planTier = tier;
    let planLimits = limits;
    if (!planLimits.aiEdits || (planLimits.aiAsksPerMonth >= 0 && freshUsage().aiAsks >= planLimits.aiAsksPerMonth)) {
      planTier = await syncStoreEntitlement({ force: true });
      planLimits = TIERS[planTier].limits;
    }
    if (!planLimits.aiEdits) { setResult({ reply: t("checkin.thanks") }); setStep(99); return; }
    if (planLimits.aiAsksPerMonth >= 0 && freshUsage().aiAsks >= planLimits.aiAsksPerMonth) { setPaywallContext(planTier === "free" ? "aiAsks" : "aiAsksPro"); setPaywall(true); setResult({ reply: t("checkin.thanks") }); setStep(99); return; }

    setBusy(true);
    setStep(99);
    try {
      const res = await checkinSuggest({ answers, dayEvents: todays, events, goals, calendarSync, today: iso, lang: language });
      bumpAiAsks();
      if (res.changes.length > 0) {
        const cs = applyChanges(res.changes, t("checkin.planLabel"));
        setResult({ reply: res.reply, changeSetId: cs.id });
      } else {
        setResult({ reply: res.reply });
      }
      haptics.success();
    } catch (err) {
      if (isQuotaError(err, "planner")) {
        const freshTier = await syncStoreEntitlement({ force: true });
        const freshLimits = TIERS[freshTier].limits;
        const currentTier = freshTier || planTier;
        const currentLimits = freshLimits || planLimits;
        if (currentTier !== "pro") { setPaywallContext(currentTier === "free" ? "aiAsks" : "aiAsksPro"); setPaywall(true); }
        setResult({ reply: t("limit.aiBody", { n: currentLimits.aiAsksPerMonth, tier: TIERS[currentTier].name }) });
        haptics.warning();
      } else {
        setResult({ reply: t("checkin.thanks") });
      }
    } finally {
      setBusy(false);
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
  const changeSet = useStore((s) => (result?.changeSetId ? s.history.find((c) => c.id === result.changeSetId) : undefined));
  const missedEvents = todays.filter((e) => !doneIds.has(e.id));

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
              <Choice active={commuteIssue} emoji="🚗" label={t("checkin.commuteYes")} onClick={() => { setCommuteIssue(true); haptics.selection(); }} />
              <Choice active={!commuteIssue && manageable !== null} emoji="👍" label={t("checkin.commuteNo")} onClick={() => { setCommuteIssue(false); haptics.selection(); }} />
            </div>
            <Nav onBack={() => setStep(0)} onNext={() => setStep(2)} t={t} />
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
            <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={t("checkin.textPh")} rows={3}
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
                {changeSet && <SchedulePreview changeSet={changeSet} onRewind={() => undoChangeSet(changeSet.id)} onRestore={() => redoChangeSet(changeSet.id)} />}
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
      <Sheet open={rescheduleOpen} onClose={() => setRescheduleOpen(false)} title="Reschedule missed events?">
        <div className="space-y-4 pb-2">
          <div className="rounded-2xl p-3.5 flex items-start gap-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)" }}>
              <CalendarPlus size={17} color="var(--accent-soft)" />
            </div>
            <div className="min-w-0">
              <div className="text-[14px] font-bold">You marked {missedEvents.length} as not done.</div>
              <div className="text-[12px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>
                Move them to another day, or keep them as missed in today&apos;s check-in.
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
            <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>Move to</div>
            <input
              type="date"
              value={rescheduleDate}
              onChange={(e) => setRescheduleDate(e.target.value)}
              className="w-full rounded-2xl p-3 text-[14px] outline-none"
              style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
            />
          </label>
          <div className="flex gap-3">
            <Tap haptic="light" onClick={() => void finalizeCheckIn(false)} className="flex-1 py-3.5 rounded-2xl text-[13px] font-semibold text-center glass">
              Keep missed
            </Tap>
            <div className="flex-1">
              <PrimaryButton onClick={() => void finalizeCheckIn(true)}>Move them</PrimaryButton>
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
