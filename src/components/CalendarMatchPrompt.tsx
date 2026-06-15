import { Smartphone, CalendarDays, Layers } from "lucide-react";
import { useStore } from "../lib/store";
import { Sheet, Tap, PrimaryButton } from "./ui";
import { haptics } from "../lib/haptics";

/** When a synced calendar hands Fasti something that looks like an event the user
 *  already has (same day + title, different time), we don't silently duplicate or
 *  overwrite — we ask. One calm sheet at a time: keep yours, use the calendar's, or
 *  keep both. This is what makes Fasti and the OS calendar coexist without friction. */
export default function CalendarMatchPrompt() {
  const pending = useStore((s) => s.pendingCalMatches);
  const resolve = useStore((s) => s.resolveCalMatch);
  const match = pending[0];

  const act = (keep: "mine" | "theirs" | "both") => {
    if (!match) return;
    haptics.impact(keep === "both" ? "light" : "medium");
    resolve(match.id, keep);
  };

  return (
    <Sheet open={!!match} onClose={() => act("both")} title="Same event, twice?">
      {match && (
        <div className="space-y-4 pb-2">
          <p className="text-[13.5px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
            Your calendar and Fasti both have <span className="font-semibold" style={{ color: "var(--text)" }}>{match.title}</span>. Which one should win?
          </p>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--accent-soft)" }}><Smartphone size={12} /> In Fasti</div>
              <div className="text-[13px] font-semibold mt-1.5 leading-snug">{match.mineDetail}</div>
            </div>
            <div className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--accent-soft)" }}><CalendarDays size={12} /> Calendar</div>
              <div className="text-[13px] font-semibold mt-1.5 leading-snug">{match.theirsDetail}</div>
            </div>
          </div>

          <div className="space-y-2">
            <PrimaryButton onClick={() => act("mine")}>
              <span className="inline-flex items-center gap-2"><Smartphone size={15} /> Keep mine &amp; sync it out</span>
            </PrimaryButton>
            <Tap haptic="medium" onClick={() => act("theirs")} className="w-full py-3.5 rounded-2xl text-[14px] font-semibold text-center flex items-center justify-center gap-2" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <CalendarDays size={15} /> Use the calendar's version
            </Tap>
            <Tap haptic="light" onClick={() => act("both")} className="w-full py-3 rounded-2xl text-[13.5px] font-semibold text-center flex items-center justify-center gap-2" style={{ color: "var(--text-dim)" }}>
              <Layers size={14} /> They're different — keep both
            </Tap>
          </div>

          {pending.length > 1 && (
            <div className="text-[11.5px] text-center" style={{ color: "var(--text-dim)" }}>
              {pending.length - 1} more to review
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
