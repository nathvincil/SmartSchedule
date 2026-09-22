import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { CalendarCheck, ChevronRight } from "lucide-react";
import { useStore } from "../lib/store";
import { readCalendarSyncStatus, subscribeCalendarSyncStatus } from "../lib/calendarSyncStatus";
import { useT } from "../lib/useT";
import { Sheet, Spinner, Tap } from "./ui";
import { trackAnalyticsEvent } from "../lib/analytics";
const CalendarSyncSettings = lazy(() => import("./CalendarSyncSettings"));

export default function CalendarConnectionStatus() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const prefs = useStore((s) => s.calendarSync);
  const own = useStore((s) => s.events);
  const shared = useStore((s) => s.sharedEvents);
  const reviews = useStore((s) => s.pendingCalMatches.length);
  const status = useSyncExternalStore(subscribeCalendarSyncStatus, readCalendarSyncStatus, readCalendarSyncStatus);
  const pending = [...own, ...Object.values(shared)].filter((event) => event.deviceDirty || event.deviceDeletePending).length;
  const key = !prefs.enabled ? "growth.syncOff" : status.phase === "running" ? "growth.syncRunning" : status.phase === "failed" || pending || reviews ? "growth.syncAttention" : prefs.lastSync ? "growth.syncReady" : "growth.syncNever";
  return <>
    <Tap className="min-h-11 flex gap-2 items-center growth-secondary mb-2" onClick={() => { setOpen(true); trackAnalyticsEvent({ name: "calendar_connections_viewed", feature: "calendar", meta: { pending, reviews, state: status.phase } }); }} ariaLabel={t("growth.syncTitle")}>
      <CalendarCheck size={16}/><span>{t(key)}</span><ChevronRight size={14}/>
    </Tap>
    <Sheet open={open} onClose={() => setOpen(false)} title={t("growth.syncTitle")}>
      <div className="space-y-4">
        <div className="growth-surface" role="status"><strong>{t(key)}</strong>
          {!!prefs.lastSync && <p className="growth-secondary mt-2">{t("calsync.lastSync", { when: new Date(prefs.lastSync).toLocaleString() })}</p>}
          <p className="growth-secondary mt-2">{t("growth.syncPending", { n: pending, reviews })}</p>
          {status.phase === "failed" && <p className="growth-secondary mt-2">{t("calsync.failed")}</p>}
        </div>
        {open && <Suspense fallback={<Spinner/>}><CalendarSyncSettings/></Suspense>}
      </div>
    </Sheet>
  </>;
}
