import { useState } from "react";
import { CalendarSync, CalendarPlus, Repeat, Check, Lock, type LucideIcon } from "lucide-react";
import type { SchedEvent } from "../lib/types";
import { useStore } from "../lib/store";
import { TIERS } from "../lib/tiers";
import { calendarPlatformSupported, deviceCalendarName } from "../lib/deviceCalendar";
import { mirrorEventToDevice, enableFullCalendarSync } from "../lib/calendarSync";
import Paywall from "./Paywall";
import { Sheet, Tap, Spinner } from "./ui";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import { trackCalendarSyncEvent } from "../lib/calendarSyncAnalytics";

/**
 * Per-event doorway to device-calendar sync — the discoverable placement for a feature that
 * otherwise only lived three screens deep in Settings. Shown on the event detail card:
 *  - Free tier   → tap opens the Plus paywall (no trip to Settings).
 *  - Plus/Pro    → tap opens a scope choice: mirror JUST this event once, or turn on full
 *                  two-way sync permanently. Once linked (or full sync is on) it flips to a
 *                  quiet "On {calendar}" / "Syncing with {calendar}" status instead.
 */
export default function EventCalendarSyncRow({ event }: { event: SchedEvent }) {
  const t = useT();
  const tier = useStore((s) => s.tier);
  const syncEnabled = useStore((s) => s.calendarSync.enabled);
  const syncAuto = useStore((s) => s.calendarSync.auto);
  const entitled = TIERS[tier].limits.calendarSync;
  const supported = calendarPlatformSupported();
  const calName = deviceCalendarName();
  const [scope, setScope] = useState(false);
  const [paywall, setPaywall] = useState(false);
  const [busy, setBusy] = useState<"one" | "all" | null>(null);
  const [error, setError] = useState("");

  if (!supported) return null;

  // Occurrence-aware: for a recurring series, only THIS occurrence's link counts, so mirroring
  // one instance doesn't make every other instance falsely read as "on your calendar".
  const recurring = !!event.recurrence && event.recurrence !== "none";
  const linked =
    event.origin === "device" ||
    !!event.extId ||
    (recurring ? !!event.deviceSyncIds?.[event.date] : Object.keys(event.deviceSyncIds || {}).length > 0);
  // Reminders are local-notification items, not OS calendar blocks — nothing to mirror.
  if (event.reminder && !linked) return null;

  if (linked) {
    return (
      <div className="flex items-center justify-center gap-2 text-[12.5px] font-semibold py-1" style={{ color: "var(--accent-soft)" }}>
        <Check size={14} /> {t("calsync.onCalendar", { calendar: calName })}
      </div>
    );
  }
  // Master AUTO-sync is on: the controller pushes this out automatically — say so, don't offer a
  // button. (Only claim "Syncing" when auto is actually on; enabled-but-auto-off falls through to
  // the manual mirror button below, since nothing would push it otherwise.)
  if (syncEnabled && syncAuto && entitled) {
    return (
      <div className="flex items-center justify-center gap-2 text-[12.5px] font-semibold py-1" style={{ color: "var(--accent-soft)" }}>
        <CalendarSync size={14} /> {t("calsync.syncingWith", { calendar: calName })}
      </div>
    );
  }

  const onTap = () => {
    trackCalendarSyncEvent("calendar_sync_intent", "event_calendar_sync", { scope: entitled ? "chooser" : "feature_entry", tier });
    if (!entitled) {
      trackCalendarSyncEvent("calendar_sync_paywall_shown", "event_calendar_sync", { scope: "feature_entry", gateReason: "tier_locked", tier });
      haptics.warning(); setPaywall(true); return;
    }
    haptics.impact("light");
    setError("");
    setScope(true);
  };

  const doOne = async () => {
    if (busy) return;
    trackCalendarSyncEvent("calendar_sync_scope_selected", "event_calendar_sync", { scope: "single_event", tier });
    setBusy("one"); setError("");
    // Mirror exactly the instance the user is looking at (bounded to one native write).
    const r = await mirrorEventToDevice(event.id, {
      date: event.date, start: event.start, end: event.end, allDay: !!event.allDay, title: event.title,
    });
    setBusy(null);
    // Success only when something was actually written (pushed > 0). A truthy { pushed: 0 } means the
    // native write silently refused — don't fake a success buzz; the store never linked it, so the row
    // wouldn't flip anyway. null = access denied / not entitled; { pushed: 0 } = the write failed.
    if (r?.pushed) { haptics.success(); setScope(false); } // store update flips the row to "On {calendar}"
    else { setError(t(r ? "calsync.failed" : "calsync.denied")); haptics.error?.(); }
  };

  const doAll = async () => {
    if (busy) return;
    trackCalendarSyncEvent("calendar_sync_scope_selected", "event_calendar_sync", { scope: "full", tier });
    setBusy("all"); setError("");
    const ok = await enableFullCalendarSync("event_calendar_sync");
    setBusy(null);
    if (ok) { haptics.success(); setScope(false); }
    else { setError(t("calsync.denied")); haptics.error?.(); }
  };

  return (
    <>
      <Tap haptic="none" onClick={onTap}
        className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-[13px] font-semibold"
        style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
        {entitled ? <CalendarSync size={15} /> : <Lock size={13} />} {t("calsync.addToCalendar", { calendar: calName })}
      </Tap>

      <Sheet open={scope} onClose={() => setScope(false)} title={t("calsync.scopeTitle")}>
        <p className="text-[13px] mb-4" style={{ color: "var(--text-dim)" }}>{t("calsync.scopeSub")}</p>
        <div className="space-y-2.5 pb-1">
          <ScopeOption icon={CalendarPlus} title={t("calsync.scopeOne")} sub={t("calsync.scopeOneSub", { calendar: calName })} busy={busy === "one"} onClick={doOne} />
          <ScopeOption icon={Repeat} title={t("calsync.scopeAll")} sub={t("calsync.scopeAllSub")} grad busy={busy === "all"} onClick={doAll} />
          {error && <div className="text-[11.5px] text-center pt-1" style={{ color: "#ff9b9b" }}>{error}</div>}
          <Tap haptic="light" onClick={() => setScope(false)} className="w-full py-3 rounded-2xl text-[13px] font-semibold text-center" style={{ color: "var(--text-dim)" }}>
            {t("common.cancel")}
          </Tap>
        </div>
      </Sheet>
      <Paywall open={paywall} onClose={() => setPaywall(false)} onSuccess={() => {
        if (TIERS[useStore.getState().tier].limits.calendarSync) {
          trackCalendarSyncEvent("calendar_sync_access_unlocked", "event_calendar_sync", { tier: useStore.getState().tier });
        }
      }} highlight="plus" source="event_calendar_sync" context="calendarSync" />
    </>
  );
}

function ScopeOption({
  icon: Icon,
  title,
  sub,
  onClick,
  grad,
  busy,
}: {
  icon: LucideIcon;
  title: string;
  sub: string;
  onClick: () => void;
  grad?: boolean;
  busy?: boolean;
}) {
  return (
    <Tap haptic="medium" onClick={onClick} className="w-full rounded-2xl p-3.5 flex items-center gap-3 text-left" style={{ background: grad ? "var(--grad)" : "var(--fill)", color: grad ? "#fff" : "var(--text)", border: "1px solid var(--card-border)", opacity: busy ? 0.7 : 1 }}>
      <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: grad ? "rgba(255,255,255,0.18)" : "var(--fill-2)" }}>
        {busy ? <Spinner size={18} /> : <Icon size={18} color={grad ? "#fff" : "var(--accent-soft)"} />}
      </div>
      <div className="min-w-0">
        <div className="text-[13.5px] font-semibold">{title}</div>
        <div className="text-[12px] leading-snug" style={{ color: grad ? "rgba(255,255,255,0.74)" : "var(--text-dim)" }}>{sub}</div>
      </div>
    </Tap>
  );
}
