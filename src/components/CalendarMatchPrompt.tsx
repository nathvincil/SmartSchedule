import { Smartphone, CalendarDays, Layers } from "lucide-react";
import { useStore } from "../lib/store";
import { Sheet, Tap, PrimaryButton } from "./ui";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import { trackAnalyticsEvent } from "../lib/analytics";

/** When a synced calendar hands Fasti something that looks like an event the user
 *  already has (same day + title, different time), we don't silently duplicate or
 *  overwrite — we ask. One calm sheet at a time: keep yours, use the calendar's, or
 *  keep both. This is what makes Fasti and the OS calendar coexist without friction. */
export default function CalendarMatchPrompt() {
  const t = useT();
  const pending = useStore((s) => s.pendingCalMatches);
  const resolve = useStore((s) => s.resolveCalMatch);
  const undo = useStore((s) => s.calendarMatchUndo);
  const undoChoice = useStore((s) => s.undoCalMatch);
  const finish = useStore((s) => s.finishCalMatch);
  const match = pending[0];
  const local = useStore((s) => s.events.find((event) => event.id === match?.localId));

  const act = (keep: "mine" | "theirs" | "both") => {
    if (!match) return;
    haptics.impact(keep === "both" ? "light" : "medium");
    resolve(match.id, keep);
    trackAnalyticsEvent({ name: "calendar_duplicate_reviewed", feature: "calendar", meta: { choice: keep } });
  };

  if (undo) return (
    <Sheet key="confirmation" open onClose={finish} title={t("calendar.reviewSaved")}>
      <div className="space-y-3 pb-2">
        <PrimaryButton onClick={finish}>{t("common.done")}</PrimaryButton>
        <Tap onClick={undoChoice} className="w-full py-3 text-center">{t("calendar.reviewUndo")}</Tap>
      </div>
    </Sheet>
  );

  return (
    <Sheet key="review" open={!!match} onClose={() => act("both")} title={t("ui.sameEventTwice")}>
      {match && (
        <div className="space-y-4 pb-2">
          <p className="text-[13.5px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
            {t("ui.whichWins", { title: match.title })}
          </p>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--accent-soft)" }}><Smartphone size={12} /> {t("ui.inFasti")}</div>
              <div className="text-[13px] font-semibold mt-1.5 leading-snug">{match.mineDetail}</div>
            </div>
            <div className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--accent-soft)" }}><CalendarDays size={12} /> {t("ui.calendar")}</div>
              <div className="text-[13px] font-semibold mt-1.5 leading-snug">{match.theirsDetail}</div>
            </div>
          </div>

          <div className="space-y-2">
            <PrimaryButton onClick={() => act("mine")}>
              <span className="inline-flex items-center gap-2"><Smartphone size={15} /> {t(match.localShareId ? "calendar.keepShared" : "ui.keepMineSync")}</span>
            </PrimaryButton>
            {!match.localShareId && (!local?.recurrence || local.recurrence === "none") && <Tap haptic="medium" onClick={() => act("theirs")} className="w-full py-3.5 rounded-2xl text-[14px] font-semibold text-center flex items-center justify-center gap-2" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <CalendarDays size={15} /> {t("ui.useCalendarVersion")}
            </Tap>}
            <Tap haptic="light" onClick={() => act("both")} className="w-full py-3 rounded-2xl text-[13.5px] font-semibold text-center flex items-center justify-center gap-2" style={{ color: "var(--text-dim)" }}>
              <Layers size={14} /> {t("ui.keepBoth")}
            </Tap>
          </div>

          {pending.length > 1 && (
            <div className="text-[11.5px] text-center" style={{ color: "var(--text-dim)" }}>
              {t("ui.moreToReview", { count: pending.length - 1 })}
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
