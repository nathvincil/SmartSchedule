import { useState } from "react";
import { motion } from "motion/react";
import { CalendarSync, RefreshCw, Repeat, Lock } from "lucide-react";
import { useStore } from "../lib/store";
import { runCalendarSync } from "../lib/calendarSync";
import { calendarPlatformSupported, hasCalendarAccess, requestCalendarAccess } from "../lib/deviceCalendar";
import { friendlyApiError } from "../lib/apiErrors";
import { TIERS } from "../lib/tiers";
import Paywall from "./Paywall";
import { Tap, spring } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";

export default function CalendarSyncSettings() {
  const t = useT();
  const prefs = useStore((s) => s.calendarSync);
  const setCalendarSync = useStore((s) => s.setCalendarSync);
  const tier = useStore((s) => s.tier);
  const locked = !TIERS[tier].limits.calendarSync;
  const supported = calendarPlatformSupported();
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState("");
  const [paywall, setPaywall] = useState(false);
  const [result, setResult] = useState<{ pulled: number; pushed: number; deviceDupsRemoved: number } | null>(null);

  const toggleMaster = async () => {
    if (locked) { setPaywall(true); haptics.warning(); return; }
    const next = !prefs.enabled;
    setError("");
    haptics.impact("light");
    if (next) {
      if (supported) {
        const ok = await requestCalendarAccess();
        setDenied(!ok);
        if (!ok) {
          setCalendarSync({ enabled: false });
          setError(t("calsync.denied"));
          haptics.error?.();
          return;
        }
      } else {
        setDenied(false);
      }
      setCalendarSync({ enabled: true });
    } else {
      setCalendarSync({ enabled: false });
      setDenied(false);
      setResult(null);
    }
  };

  const syncNow = async () => {
    if (busy) return;
    setBusy(true);
    setResult(null);
    setError("");
    try {
      // Backstop: never let the spinner run longer than this, even if a native
      // calendar write stalls. The sync itself is also internally time-budgeted.
      const r = await Promise.race([
        runCalendarSync({ force: true, reason: "manual" }),
        new Promise<"timeout">((res) => setTimeout(() => res("timeout"), 25000)),
      ]);
      if (r === "timeout") {
        setError(t("calsync.slow"));
        haptics.error?.();
      } else if (r) {
        setResult(r);
        setDenied(false);
        haptics.success();
      } else {
        // A null result does NOT mean the user revoked access. runCalendarSync returns null
        // for transient reasons too — a slow/timed-out native calendar bridge, a failed
        // device read, a plugin that didn't load in time. Disabling the master toggle on
        // those was the "calendar sync turns itself off after a few times" bug. Only ever
        // disable on a CONFIRMED loss of access; otherwise show a soft, non-destructive hint.
        if (!supported) {
          setError(t("calsync.webOnly"));
        } else if (!(await hasCalendarAccess())) {
          setDenied(true);
          setCalendarSync({ enabled: false });
          setError(t("calsync.denied"));
          haptics.error?.();
        } else {
          setError(t("calsync.slow"));
          haptics.error?.();
        }
      }
    } catch (err) {
      setDenied(false);
      setError(friendlyApiError(err, t));
      haptics.error?.();
    } finally {
      setBusy(false);
    }
  };

  const lastSync = prefs.lastSync
    ? new Date(prefs.lastSync).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : null;

  return (
    <div className="mb-6">
      <div className="text-[12px] uppercase tracking-wide font-semibold mb-2.5 px-1" style={{ color: "var(--text-dim)" }}>{t("calsync.title")}</div>
      <div className="glass rounded-3xl p-4 space-y-1">
        <Row icon={CalendarSync} label={t("calsync.enable")} sub={locked ? t("tier.plusFeature") : prefs.enabled ? (lastSync ? t("calsync.lastSync", { when: lastSync }) : t("calsync.on")) : t("calsync.desc")}>
          {locked ? (
            <Tap haptic="medium" onClick={() => { setPaywall(true); haptics.warning(); }} className="shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-full text-[12px] font-bold text-white" style={{ background: "var(--grad)" }}>
              <Lock size={12} /> {TIERS.plus.name}
            </Tap>
          ) : (
            <Toggle on={prefs.enabled} onClick={toggleMaster} />
          )}
        </Row>

        {!locked && prefs.enabled && (
          <>
            <Divider />
            <Row icon={Repeat} label={t("calsync.auto")} sub={t("calsync.autoDesc")}>
              <Toggle on={prefs.auto} onClick={() => { setCalendarSync({ auto: !prefs.auto }); haptics.selection(); }} />
            </Row>

            <Divider />
            <Tap haptic="medium" onClick={syncNow}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-[13px] font-semibold mt-1" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)", opacity: busy ? 0.6 : 1 }}>
              <motion.span animate={busy ? { rotate: 360 } : { rotate: 0 }} transition={busy ? { repeat: Infinity, duration: 1, ease: "linear" } : { duration: 0.2 }} style={{ display: "inline-flex" }}>
                <RefreshCw size={14} />
              </motion.span>
              {busy ? t("calsync.syncing") : t("calsync.syncNow")}
            </Tap>
            {result && (
              <div className="text-[11.5px] text-center pt-1.5" style={{ color: "var(--text-dim)" }}>
                {t("calsync.result", { pulled: result.pulled, pushed: result.pushed })}
                {result.deviceDupsRemoved > 0 && (
                  <span style={{ color: "var(--accent-soft)" }}> · {t("calsync.deduped", { count: result.deviceDupsRemoved })}</span>
                )}
              </div>
            )}
            {(denied || error) && <div className="text-[11.5px] text-center pt-1.5" style={{ color: error ? "#ff9b9b" : "#ffb454" }}>{error || (supported ? t("calsync.denied") : t("calsync.webOnly"))}</div>}
          </>
        )}
        {!locked && !prefs.enabled && !supported && (
          <div className="text-[11.5px] pt-1 pl-9" style={{ color: "var(--text-dim)" }}>{t("calsync.webOnly")}</div>
        )}
      </div>
      <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="plus" source="calendar_sync_settings" context="calendarSync" />
    </div>
  );
}

function Row({ icon: Icon, label, sub, children }: { icon: typeof CalendarSync; label: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-2">
      <Icon size={18} color="var(--accent-soft)" className="shrink-0" />
      <div className="flex-1 min-w-0">
        <div className="text-[14px] font-medium">{label}</div>
        {sub && <div className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>{sub}</div>}
      </div>
      {children}
    </div>
  );
}

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <Tap haptic="none" onClick={onClick} className="shrink-0 rounded-full p-0.5" style={{ width: 46, height: 28, background: on ? "var(--grad)" : "var(--fill-2)" }}>
      <motion.div className="rounded-full bg-white" style={{ width: 24, height: 24 }} animate={{ x: on ? 18 : 0 }} transition={spring} />
    </Tap>
  );
}

function Divider() {
  return <div className="h-px" style={{ background: "var(--card-border)" }} />;
}
