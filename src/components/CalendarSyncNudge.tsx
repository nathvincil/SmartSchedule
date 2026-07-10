import { useEffect, useMemo, useState } from "react";
import { CalendarSync } from "lucide-react";
import { useStore } from "../lib/store";
import { TIERS } from "../lib/tiers";
import { calendarPlatformSupported, deviceCalendarName } from "../lib/deviceCalendar";
import { enableFullCalendarSync, countDeviceEventsMissingFromApp, countPushableEvents, calendarSyncNudgeEligible } from "../lib/calendarSync";
import Paywall from "./Paywall";
import { Sheet, PrimaryButton, Tap } from "./ui";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";

const RECENT_IMPORT_MS = 3 * 24 * 60 * 60 * 1000; // an import within 3 days = "just imported" moment
const OPEN_DELAY_MS = 1400; // let the app settle before the sheet slides up
const REVERSE_READ_TIMEOUT_MS = 5000; // never let a slow calendar read delay the prompt
const DEFER_RETRY_MS = 8000; // if another sheet is open, wait and retry rather than stack on top
const MAX_DEFERS = 5;

export default function CalendarSyncNudge() {
  const t = useT();
  const tier = useStore((s) => s.tier);
  const entitled = TIERS[tier].limits.calendarSync;
  const prefs = useStore((s) => s.calendarSync);
  const setCalendarSync = useStore((s) => s.setCalendarSync);
  const onboarded = useStore((s) => s.onboarded);
  const events = useStore((s) => s.events);
  const importJobs = useStore((s) => s.importJobs);
  const [open, setOpen] = useState(false);
  const [paywall, setPaywall] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pullCount, setPullCount] = useState<number | null>(null); // reverse-discovery: events in OS calendar not in Fasti

  const supported = calendarPlatformSupported();
  const calName = deviceCalendarName();
  // Memoized so the always-mounted nudge doesn't re-scan large arrays on every event change.
  const pushable = useMemo(() => countPushableEvents(events), [events]);
  const recentImport = useMemo(
    () => importJobs.some((j) => j.accepted && Date.now() - j.createdAt < RECENT_IMPORT_MS),
    [importJobs],
  );

  // HARD GUARD lives in calendarSyncNudgeEligible: `!prefs.enabled` means someone who already
  // turned sync on in Settings is NEVER prompted again. Also silent after opt-out / cap / cooldown.
  const baseEligible = calendarSyncNudgeEligible({ prefs, supported, onboarded, pushable });

  useEffect(() => {
    if (!baseEligible) return;
    let cancelled = false;
    let defers = 0;
    let timer = 0;
    const tryOpen = async () => {
      if (cancelled) return;
      // Don't stack over another sheet/dialog (import review, paywall, editor…). Defer and retry
      // so the prompt appears in a calm moment instead of on top of whatever the user is doing.
      if (typeof document !== "undefined" && document.querySelector('[role="dialog"]')) {
        if (defers++ < MAX_DEFERS) timer = window.setTimeout(tryOpen, DEFER_RETRY_MS);
        return;
      }
      // Reverse-discovery read is capped so a slow/again-hung native bridge can't delay the prompt.
      const missing = await Promise.race([
        countDeviceEventsMissingFromApp().catch(() => null),
        new Promise<number | null>((res) => window.setTimeout(() => res(null), REVERSE_READ_TIMEOUT_MS)),
      ]);
      if (cancelled) return;
      setPullCount(missing);
      setOpen(true);
      // Record the show immediately so the cap/cooldown holds even if they force-quit next.
      setCalendarSync({
        nudgeLastAt: Date.now(),
        nudgeCount: (useStore.getState().calendarSync.nudgeCount || 0) + 1,
      });
    };
    timer = window.setTimeout(tryOpen, OPEN_DELAY_MS);
    return () => { cancelled = true; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseEligible]);

  // Adaptive message — lead with the most concrete hook available, but it's one prompt, not three.
  const bodyKey =
    pullCount && pullCount > 0
      ? (entitled ? "calsync.nudgePull" : "calsync.nudgePullLocked")
      : recentImport
        ? (entitled ? "calsync.nudgeImport" : "calsync.nudgeImportLocked")
        : (entitled ? "calsync.nudgeBody" : "calsync.nudgeBodyLocked");

  const turnOn = async () => {
    if (busy) return;
    if (!entitled) { setOpen(false); haptics.warning(); setPaywall(true); return; }
    setBusy(true);
    const ok = await enableFullCalendarSync();
    setBusy(false);
    if (ok) { haptics.success(); setOpen(false); }
    // If access was denied, leave the sheet open so they can retry or dismiss.
  };

  const dismiss = (optOut: boolean) => {
    if (optOut) setCalendarSync({ nudgeOptOut: true });
    haptics.selection();
    setOpen(false);
  };

  return (
    <>
      <Sheet open={open} onClose={() => setOpen(false)} title={t("calsync.nudgeTitle", { calendar: calName })}>
        <div className="space-y-4 pb-2">
          <div className="flex gap-3">
            <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
              <CalendarSync size={21} color="var(--accent-soft)" />
            </div>
            <p className="text-[13px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
              {t(bodyKey, { calendar: calName, count: pullCount || 0 })}
            </p>
          </div>
          <PrimaryButton onClick={turnOn}>
            <span className="inline-flex items-center gap-2">
              <CalendarSync size={16} /> {t(entitled ? "calsync.nudgeCta" : "calsync.nudgeCtaLocked")}
            </span>
          </PrimaryButton>
          <div className="flex gap-3">
            <Tap haptic="light" onClick={() => dismiss(false)} className="flex-1 py-3 rounded-2xl text-[13px] font-semibold text-center" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              {t("calsync.notNow")}
            </Tap>
            <Tap haptic="light" onClick={() => dismiss(true)} className="flex-1 py-3 rounded-2xl text-[13px] font-semibold text-center" style={{ color: "var(--text-dim)" }}>
              {t("calsync.dontShow")}
            </Tap>
          </div>
        </div>
      </Sheet>
      <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="plus" source="calendar_sync_nudge" />
    </>
  );
}
