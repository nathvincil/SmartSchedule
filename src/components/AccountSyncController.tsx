import { useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
import dayjs from "dayjs";
import { AlertTriangle, BellOff, Check, Cloud, GitMerge, Smartphone, Trash2 } from "lucide-react";
import { Sheet, Tap, PrimaryButton } from "./ui";
import {
  isCloudSyncConflictError,
  loadCurrentSyncConflict,
  pushIfChanged,
  resolveSyncConflict,
  startRealtimeSync,
  watchCloudUser,
  findScheduleConflicts,
  type ScheduleConflict,
  type SyncConflict,
} from "../lib/cloudSync";
import { useStore } from "../lib/store";
import { TIERS } from "../lib/tiers";
import { haptics } from "../lib/haptics";
import { isOwnerDebugEmail } from "../lib/debugEntitlement";
import { useT } from "../lib/useT";
import { conflictAlertKey, isConflictAlertSuppressed } from "../lib/retention";

const IGNORED_SCHEDULE_CONFLICTS_KEY = "fasti.ignored-schedule-conflicts-v1";

function readIgnoredScheduleConflictIds(): string[] {
  try {
    const raw = localStorage.getItem(IGNORED_SCHEDULE_CONFLICTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string").slice(-300) : [];
  } catch {
    return [];
  }
}

export default function AccountSyncController({ onOpenCalendar }: { onOpenCalendar: () => void }) {
  const t = useT();
  const [user, setUser] = useState<User | null>(null);
  const [conflict, setConflict] = useState<SyncConflict | null>(null);
  const [busy, setBusy] = useState<"local" | "remote" | "merge" | null>(null);
  const [scheduleConflicts, setScheduleConflicts] = useState<ScheduleConflict[]>([]);
  const [ignoredScheduleConflictIds] = useState<string[]>(readIgnoredScheduleConflictIds);
  const events = useStore((s) => s.events);
  const retention = useStore((s) => s.retention);
  const neverAskConflictAgain = useStore((s) => s.neverAskConflictAgain);
  const snoozeConflictAlert = useStore((s) => s.snoozeConflictAlert);
  const deleteEvent = useStore((s) => s.deleteEvent);
  const deleteEventsByImportLabel = useStore((s) => s.deleteEventsByImportLabel);
  const planCloudSync = useStore((s) => TIERS[s.tier].limits.cloudSync);
  const knownStoreCloudSync = useStore((s) =>
    !!s.subscription &&
    s.subscription.source === "store" &&
    (s.subscription.status === "active" || s.subscription.status === "cancelled")
  );
  const cloudSync = planCloudSync || knownStoreCloudSync || isOwnerDebugEmail(user?.email);

  useEffect(() => watchCloudUser(setUser), []);

  useEffect(() => {
    // only run cloud sync while the user's tier entitles it — downgrading stops it
    if (!user || !cloudSync) return;
    return startRealtimeSync(user, {
      onConflict: setConflict,
      onScheduleConflicts: setScheduleConflicts,
    });
  }, [user, cloudSync]);

  // Flush pending changes on BOTH transitions. On resume we catch a debounced push that was
  // cancelled while suspended; on SUSPEND (visibility→hidden / app→inactive) we flush the
  // change the user just made before the OS freezes the webview — the common "add a task, then
  // immediately background the app" pattern, where the short debounce would otherwise drop the
  // write and it never reaches the cloud. pushIfChanged is hash-deduped (no-ops when nothing
  // changed) and bails on a real conflict, so firing it on every transition is safe.
  useEffect(() => {
    if (!user || !cloudSync) return;
    let disposed = false;
    let removeApp: (() => void) | null = null;
    const surfaceConflict = async () => {
      const next = await loadCurrentSyncConflict(user).catch(() => null);
      if (!next || disposed) return;
      // A Firestore compare-and-set race is expected during normal use when
      // two devices wake together. The cloud reconciler already knows how to
      // merge these records, so resolve it automatically instead of making the
      // user choose a whole local or whole cloud snapshot.
      try {
        const conflicts = await resolveSyncConflict(user, next, "merge");
        if (!disposed && conflicts.length) setScheduleConflicts(conflicts);
      } catch {
        // A newer snapshot will retry reconciliation. Keep the UI usable while
        // the listener catches up rather than trapping the user in a modal.
      }
    };
    const nudge = () => {
      void pushIfChanged(user).catch((err) => {
        if (isCloudSyncConflictError(err)) void surfaceConflict();
      });
    };
    const onVisibilityChange = () => { nudge(); };
    const onPageExit = () => { nudge(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageExit);
    window.addEventListener("beforeunload", onPageExit);
    import("@capacitor/app")
      .then(async ({ App }) => {
        const sub = await App.addListener("appStateChange", () => { nudge(); });
        if (disposed) sub.remove(); else removeApp = () => { void sub.remove(); };
      })
      .catch(() => {});
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageExit);
      window.removeEventListener("beforeunload", onPageExit);
      removeApp?.();
    };
  }, [user, cloudSync]);

  const liveScheduleConflicts = useMemo(() => {
    if (!scheduleConflicts.length) return [];
    const pending = new Set(scheduleConflicts.map((item) => conflictAlertKey(item.a, item.b)));
    return findScheduleConflicts(events)
      .filter((item) => pending.has(conflictAlertKey(item.a, item.b)))
      .filter((item) => !ignoredScheduleConflictIds.includes(item.id) && !isConflictAlertSuppressed(retention, item.a, item.b, Date.now()));
  }, [events, ignoredScheduleConflictIds, scheduleConflicts, retention]);

  useEffect(() => {
    // Migrate the old popup-only decisions into account-synced suppression.
    for (const item of scheduleConflicts) {
      if (ignoredScheduleConflictIds.includes(item.id) && !isConflictAlertSuppressed(retention, item.a, item.b, Date.now())) {
        neverAskConflictAgain(conflictAlertKey(item.a, item.b));
      }
    }
  }, [scheduleConflicts, ignoredScheduleConflictIds, retention, neverAskConflictAgain]);

  const resolve = async (choice: "local" | "remote" | "merge") => {
    if (!user || !conflict || busy) return;
    setBusy(choice);
    try {
      const conflicts = await resolveSyncConflict(user, conflict, choice);
      setConflict(null);
      setScheduleConflicts(conflicts);
      haptics.success();
    } catch {
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const deleteOne = (id: string) => {
    deleteEvent(id);
    haptics.warning();
  };

  const deleteGroup = (label: string) => {
    if (!label) return;
    deleteEventsByImportLabel(label);
    haptics.warning();
  };

  const ignoreScheduleConflicts = () => {
    const ids = liveScheduleConflicts.map((item) => item.id);
    if (!ids.length) return;
    for (const item of liveScheduleConflicts) neverAskConflictAgain(conflictAlertKey(item.a, item.b));
    setScheduleConflicts((current) => current.filter((item) => !ids.includes(item.id)));
    haptics.impact("light");
  };

  const snoozeScheduleConflicts = () => {
    for (const item of liveScheduleConflicts) snoozeConflictAlert(conflictAlertKey(item.a, item.b));
    setScheduleConflicts([]);
  };

  return (
    <>
      <Sheet open={!!conflict} onClose={() => {}} title={t("syncConflict.title")}>
        {conflict && (
          <div className="space-y-4 pb-2">
            <div className="rounded-2xl p-3 flex items-start gap-3" style={{ background: "rgba(255,180,84,0.12)", border: "1px solid rgba(255,180,84,0.35)" }}>
              <AlertTriangle size={18} color="#ffb454" className="shrink-0 mt-0.5" />
              <div>
                <div className="text-[14px] font-semibold" style={{ color: "#ffb454" }}>{t("syncConflict.twoDevices")}</div>
                <div className="text-[12.5px] mt-1 leading-relaxed" style={{ color: "var(--text-dim)" }}>
                  Choose one version to keep, or merge both together. This can include schedules, courses, money data, notes, and history.
                </div>
              </div>
            </div>

            {(conflict.remoteUpdatedAt || conflict.remoteDeviceId) && (
              <div className="rounded-2xl p-3 text-[12.5px] leading-relaxed" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
                Cloud version: {conflict.remoteUpdatedAt ? dayjs(conflict.remoteUpdatedAt).format("MMM D, h:mm A") : "time unknown"}
                {conflict.remoteDeviceId ? ` · device ${conflict.remoteDeviceId.slice(0, 8)}` : ""}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <ChoiceCard icon={Smartphone} title={t("syncConflict.thisDevice")} sub={t("syncConflict.keepHere")} onClick={() => resolve("local")} loading={busy === "local"} />
              <ChoiceCard icon={Cloud} title="Cloud" sub={t("syncConflict.keepSynced")} onClick={() => resolve("remote")} loading={busy === "remote"} />
            </div>
            <PrimaryButton loading={busy === "merge"} onClick={() => resolve("merge")}>
              <span className="inline-flex items-center gap-2"><GitMerge size={16} /> Merge both</span>
            </PrimaryButton>

            {conflict.conflicts.length > 0 && (
              <div className="rounded-2xl p-3 text-[12.5px]" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
                We found {conflict.conflicts.length} schedule conflict{conflict.conflicts.length === 1 ? "" : "s"}. After merging, you can clean them up here.
              </div>
            )}
          </div>
        )}
      </Sheet>

      <Sheet open={liveScheduleConflicts.length > 0 && !conflict} onClose={snoozeScheduleConflicts} title={t("syncConflict.scheduleTitle")}>
        <div className="space-y-4 pb-2">
          <div className="text-[13px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
            These events overlap after sync. Remove what you do not want, or open Calendar to adjust the timing.
          </div>
          <div className="space-y-3">
            {liveScheduleConflicts.slice(0, 8).map((item) => (
              <ConflictPair
                key={item.id}
                conflict={item}
                onDelete={deleteOne}
                onDeleteGroup={deleteGroup}
              />
            ))}
          </div>
          <div className="flex gap-3">
            <Tap haptic="light" onClick={snoozeScheduleConflicts} className="flex-1 py-3 rounded-2xl text-[13px] font-semibold glass text-center">
              {t("conflict.remindLater")}
            </Tap>
            <div className="flex-1">
              <PrimaryButton onClick={() => { setScheduleConflicts([]); onOpenCalendar(); }}>
                Open Calendar
              </PrimaryButton>
            </div>
          </div>
          <Tap haptic="light" onClick={ignoreScheduleConflicts} className="w-full py-2.5 rounded-2xl text-[12.5px] font-semibold text-center" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>
            <span className="inline-flex items-center gap-2"><BellOff size={14} /> {t("conflict.neverAsk")}</span>
          </Tap>
        </div>
      </Sheet>
    </>
  );
}

function ChoiceCard({
  icon: Icon,
  title,
  sub,
  onClick,
  loading,
}: {
  icon: typeof Smartphone;
  title: string;
  sub: string;
  onClick: () => void;
  loading: boolean;
}) {
  return (
    <Tap haptic="medium" disabled={loading} onClick={onClick} className="rounded-2xl p-4 text-left min-w-0"
      style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      <div className="w-9 h-9 rounded-xl flex items-center justify-center mb-3" style={{ background: "var(--fill-2)" }}>
        {loading ? <Check size={16} color="var(--accent-soft)" /> : <Icon size={17} color="var(--accent-soft)" />}
      </div>
      <div className="text-[14px] font-bold">{title}</div>
      <div className="text-[11.5px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{sub}</div>
    </Tap>
  );
}

function ConflictPair({
  conflict,
  onDelete,
  onDeleteGroup,
}: {
  conflict: ScheduleConflict;
  onDelete: (id: string) => void;
  onDeleteGroup: (label: string) => void;
}) {
  return (
    <div className="glass rounded-2xl p-3">
      <div className="text-[11.5px] font-semibold mb-2" style={{ color: "var(--text-dim)" }}>
        {dayjs(conflict.date).format("ddd, MMM D")}
      </div>
      <EventLine event={conflict.a} onDelete={onDelete} onDeleteGroup={onDeleteGroup} />
      <div className="h-px my-2" style={{ background: "var(--card-border)" }} />
      <EventLine event={conflict.b} onDelete={onDelete} onDeleteGroup={onDeleteGroup} />
    </div>
  );
}

function EventLine({
  event,
  onDelete,
  onDeleteGroup,
}: {
  event: ScheduleConflict["a"];
  onDelete: (id: string) => void;
  onDeleteGroup: (label: string) => void;
}) {
  return (
    <div className="flex gap-3 items-start">
      <div className="flex-1 min-w-0">
        <div className="text-[13.5px] font-semibold truncate">{event.title}</div>
        <div className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>{event.start}-{event.end}{event.importLabel ? ` · ${event.importLabel}` : ""}</div>
      </div>
      <div className="flex gap-1.5 shrink-0">
        {event.importLabel && (
          <Tap haptic="heavy" onClick={() => onDeleteGroup(event.importLabel!)} className="px-2.5 h-8 rounded-xl text-[11px] font-semibold"
            style={{ background: "rgba(255,80,80,0.1)", color: "#ff6b6b" }}>
            Group
          </Tap>
        )}
        <Tap haptic="heavy" onClick={() => onDelete(event.id)} className="w-8 h-8 rounded-xl flex items-center justify-center"
          style={{ background: "rgba(255,80,80,0.1)", color: "#ff6b6b" }}>
          <Trash2 size={14} />
        </Tap>
      </div>
    </div>
  );
}
