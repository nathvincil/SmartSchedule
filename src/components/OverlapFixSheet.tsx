import { useEffect, useState } from "react";
import { AlertTriangle, Check, ArrowRight, GitMerge } from "lucide-react";
import { Sheet, PrimaryButton, Tap } from "./ui";
import Paywall from "./Paywall";
import type { SchedEvent } from "../lib/types";
import { useStore } from "../lib/store";
import { TIERS } from "../lib/tiers";
import { toMin, fromMin, fmtTime } from "../lib/date";
import { haptics } from "../lib/haptics";
import { CATEGORY_META } from "../lib/theme";
import { useT } from "../lib/useT";
import { isSharedEvent } from "../lib/shareSync";
import { conflictDismissalKeys } from "../lib/retention";
import { areRelatedCourseEvents } from "../lib/relatedCourseEvents";

/**
 * Resolve a time overlap between two consecutive events. Pre-fills a recommended
 * boundary (the midpoint of the overlap, so each event gives up half), which the
 * user can fine-tune — or hand off to the AI (Plus/Pro) to fix.
 */
export default function OverlapFixSheet({
  open,
  first,
  second,
  onClose,
  onApplied,
}: {
  open: boolean;
  first?: SchedEvent | null;
  second?: SchedEvent | null;
  onClose: () => void;
  onApplied?: () => void;
}) {
  const t = useT();
  const updateEvent = useStore((s) => s.updateEvent);
  const combineEvents = useStore((s) => s.combineEvents);
  const snoozeConflictAlert = useStore((s) => s.snoozeConflictAlert);
  const neverAskConflictAgain = useStore((s) => s.neverAskConflictAgain);
  const tier = useStore((s) => s.tier);
  const limits = TIERS[tier].limits;
  const [endA, setEndA] = useState("");
  const [startB, setStartB] = useState("");
  const [paywall, setPaywall] = useState(false);
  const [allOccurrences, setAllOccurrences] = useState(false);

  useEffect(() => {
    if (!open || !first || !second) return;
    setAllOccurrences(false);
    // recommended boundary = midpoint of the overlap region
    const mid = fromMin(Math.round((toMin(second.start) + toMin(first.end)) / 2));
    setEndA(mid);
    setStartB(mid);
  }, [open, first, second]);

  if (!first || !second) return <Sheet open={open} onClose={onClose} title={t("overlap.title")}><div /></Sheet>;

  const stillOverlaps = !!endA && !!startB && toMin(endA) > toMin(startB);
  const mA = CATEGORY_META[first.category] || CATEGORY_META.other;
  const mB = CATEGORY_META[second.category] || CATEGORY_META.other;
  const related = areRelatedCourseEvents(first, second);
  const needsSourceEditor = !!(first.combinedSources?.length || second.combinedSources?.length || isSharedEvent(first) || isSharedEvent(second));

  const apply = (ea = endA, sb = startB) => {
    if (needsSourceEditor) return; // Aggregate times must never overwrite one original or bypass shared approval.
    if (toMin(ea) > toMin(first.start)) updateEvent(first.id, { end: ea });
    if (toMin(second.end) > toMin(sb)) updateEvent(second.id, { start: sb });
    haptics.success();
    onApplied?.();
    onClose();
  };

  const aiFix = () => {
    if (!limits.aiEdits) {
      haptics.warning();
      setPaywall(true);
      return;
    }
    // smart resolution: balanced midpoint boundary (no gap, no overlap)
    apply();
  };

  const mergeEvents = () => {
    combineEvents([first, second], allOccurrences);
    haptics.success();
    onApplied?.();
    onClose();
  };

  return (
    <>
      <Sheet open={open} onClose={onClose} title={related ? t("calendar.mergeTitle") : t("overlap.title")}>
        <div className="space-y-4 pb-2">
          <div className="flex items-start gap-2.5 rounded-2xl px-3.5 py-3" style={{ background: related ? "rgba(103,232,249,0.10)" : "rgba(255,180,84,0.12)", border: related ? "1px solid rgba(103,232,249,0.35)" : "1px solid rgba(255,180,84,0.3)" }}>
            {related ? <GitMerge size={16} color="#67e8f9" className="shrink-0 mt-0.5" /> : <AlertTriangle size={16} color="#ffb454" className="shrink-0 mt-0.5" />}
            <p className="text-[13px] leading-snug" style={{ color: "var(--text-dim)" }}>{related ? t("calendar.relatedHelp") : t("overlap.sub")}</p>
          </div>

          {related && <div className="space-y-2">{[first, second].map((event, index) => <div key={index} className="glass rounded-2xl px-3.5 py-3">
            <p className="text-sm font-semibold">{event.title}</p>
            <p className="text-xs mt-1" style={{ color: "var(--text-dim)" }}>{fmtTime(event.start)} – {fmtTime(event.end)}</p>
          </div>)}</div>}

          <div className="grid grid-cols-2 gap-2">
            <Tap haptic="light" onClick={() => { conflictDismissalKeys(first, second).forEach((key) => snoozeConflictAlert(key)); onClose(); }}
              className="glass py-3 px-2 rounded-2xl text-[12px] font-semibold text-center">{t("conflict.remindLater")}</Tap>
            <Tap haptic="light" onClick={() => { conflictDismissalKeys(first, second).forEach((key) => neverAskConflictAgain(key)); onClose(); }}
              className="glass py-3 px-2 rounded-2xl text-[12px] font-semibold text-center">{t("conflict.neverAsk")}</Tap>
          </div>

          {!related && !needsSourceEditor && <>
          {/* first event — end time */}
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span>{mA.emoji}</span>
              <span className="text-[14px] font-semibold truncate">{first.title}</span>
              <span className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("overlap.ends")}</span>
            </div>
            <input type="time" value={endA} onChange={(e) => setEndA(e.target.value)} className="ovl-input" />
          </div>

          {/* second event — start time */}
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span>{mB.emoji}</span>
              <span className="text-[14px] font-semibold truncate">{second.title}</span>
              <span className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("overlap.starts")}</span>
            </div>
            <input type="time" value={startB} onChange={(e) => setStartB(e.target.value)} className="ovl-input" />
          </div>

          <div className="flex items-center justify-center gap-2 text-[12.5px]" style={{ color: stillOverlaps ? "#ffb454" : "var(--accent-soft)" }}>
            {stillOverlaps
              ? <><AlertTriangle size={13} /> {t("overlap.stillOverlaps")}</>
              : <>{fmtTime(endA)} <ArrowRight size={13} /> {fmtTime(startB)} · {t("overlap.clear")}</>}
          </div>

          <PrimaryButton onClick={() => apply()} disabled={!endA || !startB}>{t("overlap.apply")}</PrimaryButton>
          </>}

          {related ? <PrimaryButton onClick={mergeEvents}><GitMerge size={15} /> {t("calendar.merge")}</PrimaryButton>
            : <Tap haptic="medium" onClick={mergeEvents} className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl text-[13px] font-semibold"
            style={{ background: "color-mix(in srgb, var(--accent) 14%, var(--fill))", border: "1px solid color-mix(in srgb, var(--accent) 28%, transparent)", color: "var(--accent-soft)" }}>
            <GitMerge size={15} /> {t("calendar.combine")}
          </Tap>}
          <p className="text-xs" style={{ color: "var(--text-dim)" }}>{t("calendar.combineHelp")}</p>
          {([first, second].some((event) => event.recurrence && event.recurrence !== "none")) &&
            <label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={allOccurrences} onChange={(e) => setAllOccurrences(e.target.checked)}/>{t("calendar.combineSeries")}</label>}

          {!related && !needsSourceEditor && <Tap haptic="light" onClick={aiFix} className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl text-[13px] font-semibold"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
            <Check size={15} /> {t("overlap.aiFix")}{!limits.aiEdits && <span className="text-[10px] px-1.5 py-0.5 rounded-full" style={{ background: "var(--fill-2)" }}>{t("paywall.plus")}</span>}
          </Tap>}
        </div>
        <style>{`.ovl-input{width:100%;background:var(--fill);border:1px solid var(--card-border);border-radius:14px;padding:12px 14px;color:var(--text);font-size:15px;outline:none}.ovl-input:focus{border-color:var(--accent)}`}</style>
      </Sheet>
      <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="plus" source="overlap_fix" context="aiAsks" />
    </>
  );
}
