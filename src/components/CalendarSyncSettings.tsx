import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { CalendarSync, Check, Lock, RefreshCw, Repeat, Users } from "lucide-react";
import { useStore } from "../lib/store";
import { requestCalendarSyncAccess, runCalendarSync } from "../lib/calendarSync";
import { calendarPlatformSupported, hasCalendarAccess, listDeviceCalendars, type DeviceCalendar } from "../lib/deviceCalendar";
import { friendlyApiError } from "../lib/apiErrors";
import { TIERS } from "../lib/tiers";
import Paywall from "./Paywall";
import { Tap, spring } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { startUpgradeIntent, unlockUpgradeIntent } from "../lib/upgradeOutcome";
import { trackCalendarSyncEvent } from "../lib/calendarSyncAnalytics";

export default function CalendarSyncSettings() {
  const t = useT();
  const prefs = useStore((s) => s.calendarSync);
  const sharedEvents = useStore((s) => s.sharedEvents);
  const setCalendarSync = useStore((s) => s.setCalendarSync);
  const tier = useStore((s) => s.tier);
  const locked = !TIERS[tier].limits.calendarSync;
  const supported = calendarPlatformSupported();
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState("");
  const [paywall, setPaywall] = useState(false);
  const [upgradeIntentId, setUpgradeIntentId] = useState<string>();
  const [resumeNotice, setResumeNotice] = useState(false);
  const [result, setResult] = useState<{ pulled: number; pushed: number; deviceDupsRemoved: number } | null>(null);
  const [deviceCalendars, setDeviceCalendars] = useState<DeviceCalendar[]>([]);
  const [loadingCalendars, setLoadingCalendars] = useState(false);
  const sharedOwnerOptions = useMemo(() => {
    const owners = new Map<string, string>();
    for (const event of Object.values(sharedEvents)) {
      if (!owners.has(event.shareOwnerUid)) owners.set(event.shareOwnerUid, event.shareOwnerName);
    }
    return [...owners.entries()]
      .map(([uid, name]) => ({ uid, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [sharedEvents]);
  const selectedOwnerUids = prefs.sharedOwnerUids;
  const allFriendsSelected = sharedOwnerOptions.length > 0 && sharedOwnerOptions.every(({ uid }) =>
    !selectedOwnerUids || selectedOwnerUids.includes(uid),
  );
  const selectedFriendCount = sharedOwnerOptions.filter(({ uid }) =>
    !selectedOwnerUids || selectedOwnerUids.includes(uid),
  ).length;

  useEffect(() => {
    if (!supported || locked || !prefs.enabled) {
      setDeviceCalendars([]);
      return;
    }
    let alive = true;
    setLoadingCalendars(true);
    void listDeviceCalendars().then((calendars) => {
      if (!alive) return;
      const available = calendars || [];
      setDeviceCalendars(available);
      setLoadingCalendars(false);
      if ((!prefs.sharedCalendarId || !available.some((calendar) => calendar.id === prefs.sharedCalendarId)) && available.length) {
        const preferred = available.find((calendar) => calendar.title === "Fasti Shared") || available[0];
        setCalendarSync({ sharedCalendarId: preferred.id, sharedCalendarTitle: preferred.title });
      }
    }).catch(() => {
      if (alive) setLoadingCalendars(false);
    });
    return () => { alive = false; };
  }, [locked, prefs.enabled, prefs.sharedCalendarId, setCalendarSync, supported]);

  const selectSharedCalendar = (calendarId: string) => {
    const selected = deviceCalendars.find((calendar) => calendar.id === calendarId);
    if (!selected) return;
    setCalendarSync({ sharedCalendarId: selected.id, sharedCalendarTitle: selected.title });
    setResult(null);
    haptics.selection();
    // Re-home existing managed shared entries immediately after the preference lands.
    window.setTimeout(() => { void runCalendarSync({ force: true, reason: "manual" }); }, 0);
  };

  const applyFriendFilter = (nextOwnerUids?: string[]) => {
    setCalendarSync({ sharedOwnerUids: nextOwnerUids });
    setResult(null);
    haptics.selection();
    // Apply the choice to the native calendar immediately; automatic sync keeps it current later.
    window.setTimeout(() => { void runCalendarSync({ force: true, reason: "manual" }); }, 0);
  };

  const toggleFriend = (uid: string) => {
    const selected = new Set(selectedOwnerUids || sharedOwnerOptions.map(({ uid: ownerUid }) => ownerUid));
    if (selected.has(uid)) selected.delete(uid);
    else selected.add(uid);
    const next = [...selected];
    const includesEveryVisibleFriend = sharedOwnerOptions.length > 0 && sharedOwnerOptions.every(({ uid: ownerUid }) => selected.has(ownerUid));
    applyFriendFilter(includesEveryVisibleFriend ? undefined : next);
  };

  const toggleMaster = async () => {
    if (locked) {
      trackCalendarSyncEvent("calendar_sync_intent", "settings", { scope: "full", tier });
      trackCalendarSyncEvent("calendar_sync_paywall_shown", "settings", { scope: "full", gateReason: "tier_locked", tier });
      setUpgradeIntentId(startUpgradeIntent("calendarSync")); setPaywall(true); haptics.warning(); return;
    }
    const next = !prefs.enabled;
    setError("");
    haptics.impact("light");
    if (next) {
      trackCalendarSyncEvent("calendar_sync_intent", "settings", { scope: "full", tier });
      if (supported) {
        const ok = await requestCalendarSyncAccess("settings", "full");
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
      trackCalendarSyncEvent("calendar_sync_enabled", "settings", { tier, auto: prefs.auto, scope: "full" });
    } else {
      setCalendarSync({ enabled: false });
      trackCalendarSyncEvent("calendar_sync_disabled", "settings", { tier, scope: "full" });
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
            <Tap haptic="medium" onClick={() => {
              trackCalendarSyncEvent("calendar_sync_intent", "settings", { scope: "full", tier });
              trackCalendarSyncEvent("calendar_sync_paywall_shown", "settings", { scope: "full", gateReason: "tier_locked", tier });
              setUpgradeIntentId(startUpgradeIntent("calendarSync")); setPaywall(true); haptics.warning();
            }} className="shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-full text-[12px] font-bold text-white" style={{ background: "var(--grad)" }}>
              <Lock size={12} /> {TIERS.plus.name}
            </Tap>
          ) : (
            <Toggle on={prefs.enabled} onClick={toggleMaster} />
          )}
        </Row>

        {!locked && prefs.enabled && (
          <>
            <div className="mt-2 rounded-2xl p-3" style={{ background: "color-mix(in srgb, var(--accent) 8%, var(--fill))", border: "1px solid color-mix(in srgb, var(--accent) 20%, var(--card-border))" }}>
              <div className="text-[13px] font-semibold">{t("calsync.whatSyncs")}</div>
              <div className="text-[11.5px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>{t("calsync.whatSyncsDesc")}</div>
              <div className="mt-2.5 space-y-2">
                <div className="flex items-start gap-2">
                  <span aria-hidden="true">📅</span>
                  <div><div className="text-[12px] font-semibold">{t("calsync.yourEvents")}</div><div className="text-[11px]" style={{ color: "var(--text-dim)" }}>{t("calsync.yourEventsDesc")}</div></div>
                </div>
                <div className="flex items-start gap-2">
                  <span aria-hidden="true">👥</span>
                  <div><div className="text-[12px] font-semibold">{t("calsync.sharedEvents")}</div><div className="text-[11px]" style={{ color: "var(--text-dim)" }}>{t("calsync.sharedEventsDesc")}</div></div>
                </div>
              </div>
            </div>
            <Divider />
            <Row icon={Repeat} label={t("calsync.auto")} sub={t("calsync.autoDesc")}>
              <Toggle on={prefs.auto} onClick={() => { setCalendarSync({ auto: !prefs.auto }); haptics.selection(); }} />
            </Row>

            <Divider />
            <div className="py-2">
              <div className="text-[14px] font-medium">{t("calsync.sharedEvents")}</div>
              <div className="text-[11.5px] mt-0.5 mb-2.5" style={{ color: "var(--text-dim)" }}>{t("calsync.sharedCalendarDesc")}</div>
              {loadingCalendars ? (
                <div className="flex items-center gap-2 text-[12px]" style={{ color: "var(--text-dim)" }}><RefreshCw size={13} className="animate-spin" /> {t("calsync.loadingCalendars")}</div>
              ) : deviceCalendars.length ? (
                <select
                  aria-label={t("calsync.sharedCalendar")}
                  value={prefs.sharedCalendarId || deviceCalendars[0].id}
                  onChange={(event) => selectSharedCalendar(event.target.value)}
                  className="w-full rounded-xl px-3 py-2.5 text-[13px] outline-none"
                  style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
                >
                  {deviceCalendars.map((calendar) => <option key={calendar.id} value={calendar.id}>{calendar.title}</option>)}
                </select>
              ) : (
                <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("calsync.noCalendars")}</div>
              )}
              {prefs.sharedCalendarTitle && <div className="text-[10.5px] mt-1.5" style={{ color: "var(--text-dim)" }}>{t("calsync.sharedCalendarSelected", { calendar: prefs.sharedCalendarTitle })}</div>}

              <div className="mt-4 rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                <div className="flex items-start gap-2.5">
                  <Users size={17} color="var(--accent-soft)" className="shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[13px] font-semibold">{t("calsync.sharedPeopleTitle")}</div>
                      {sharedOwnerOptions.length > 0 && <div className="text-[11px] font-semibold" style={{ color: "var(--accent-soft)" }}>{t("calsync.sharedPeopleCount", { selected: selectedFriendCount, total: sharedOwnerOptions.length })}</div>}
                    </div>
                    <div className="text-[11.5px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{t("calsync.sharedPeopleDesc")}</div>
                  </div>
                </div>
                {sharedOwnerOptions.length === 0 ? (
                  <div className="text-[11.5px] mt-3 pl-7" style={{ color: "var(--text-dim)" }}>{t("calsync.sharedPeopleEmpty")}</div>
                ) : (
                  <div className="mt-3 rounded-xl overflow-hidden" style={{ border: "1px solid var(--card-border)" }}>
                    <button
                      type="button"
                      onClick={() => applyFriendFilter(undefined)}
                      aria-pressed={allFriendsSelected}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left text-[12.5px] font-semibold"
                      style={{ background: allFriendsSelected ? "color-mix(in srgb, var(--accent) 11%, var(--fill))" : "transparent", color: "var(--text)" }}
                    >
                      <span>{t("calsync.sharedPeopleAll")}</span>
                      {allFriendsSelected && <Check size={15} color="var(--accent-soft)" />}
                    </button>
                    {sharedOwnerOptions.map(({ uid, name }) => {
                      const selected = !selectedOwnerUids || selectedOwnerUids.includes(uid);
                      return (
                        <button
                          key={uid}
                          type="button"
                          onClick={() => toggleFriend(uid)}
                          aria-pressed={selected}
                          className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left text-[12.5px]"
                          style={{ borderTop: "1px solid var(--card-border)", background: selected ? "color-mix(in srgb, var(--accent) 5%, var(--fill))" : "transparent", color: "var(--text)" }}
                        >
                          <span className="truncate">{name}</span>
                          {selected && <Check size={15} color="var(--accent-soft)" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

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
      {resumeNotice && <p className="growth-secondary mt-3" role="status">{t("growth.resumeCalendar")}</p>}
      <Paywall open={paywall} onClose={() => setPaywall(false)} intentId={upgradeIntentId} onSuccess={() => {
        if (!TIERS[useStore.getState().tier].limits.calendarSync) return;
        trackCalendarSyncEvent("calendar_sync_access_unlocked", "settings", { tier: useStore.getState().tier });
        unlockUpgradeIntent(upgradeIntentId); setResumeNotice(true);
      }} highlight="plus" source="calendar_sync_settings" context="calendarSync" />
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
