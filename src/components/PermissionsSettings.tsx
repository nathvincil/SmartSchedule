import { useEffect, useState } from "react";
import { Bell, CalendarDays, MapPin, Check, Lock, type LucideIcon } from "lucide-react";
import { Tap, Spinner } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { checkPermission, requestPermission, type PermKey, type PermState } from "../lib/permissions";
import { useStore } from "../lib/store";
import { TIERS } from "../lib/tiers";
import Paywall from "./Paywall";

const ITEMS: { key: PermKey; icon: LucideIcon; titleKey: string; subKey: string }[] = [
  { key: "notifications", icon: Bell, titleKey: "perm.notifications", subKey: "perm.notificationsSub" },
  { key: "calendar", icon: CalendarDays, titleKey: "perm.calendar", subKey: "perm.calendarSub" },
  { key: "location", icon: MapPin, titleKey: "perm.location", subKey: "perm.locationSub" },
];

export default function PermissionsSettings() {
  const t = useT();
  const tier = useStore((s) => s.tier);
  const calendarLocked = !TIERS[tier].limits.calendarSync;
  const [states, setStates] = useState<Record<PermKey, PermState>>({ notifications: "prompt", calendar: "prompt", location: "prompt" });
  const [busy, setBusy] = useState<PermKey | "all" | null>(null);
  const [paywall, setPaywall] = useState(false);

  // update each row independently so one slow/hanging check can't stall the others
  const refresh = () => {
    for (const i of ITEMS) {
      checkPermission(i.key)
        .then((s) => setStates((p) => ({ ...p, [i.key]: s })))
        .catch(() => {});
    }
  };
  useEffect(() => { refresh(); }, []);

  const request = async (key: PermKey) => {
    if (busy) return;
    if (key === "calendar" && calendarLocked) {
      setPaywall(true);
      haptics.warning();
      return;
    }
    setBusy(key);
    try {
      const s = await requestPermission(key);
      setStates((p) => ({ ...p, [key]: s }));
      s === "granted" ? haptics.success() : haptics.warning();
    } finally {
      setBusy(null);
    }
  };

  const requestAll = async () => {
    if (busy) return;
    setBusy("all");
    try {
      for (const i of ITEMS) {
        if (i.key === "calendar" && calendarLocked) continue;
        if (states[i.key] === "granted" || states[i.key] === "unavailable") continue;
        const s = await requestPermission(i.key);
        setStates((p) => ({ ...p, [i.key]: s }));
      }
      haptics.success();
    } finally {
      setBusy(null);
    }
  };

  const pending = ITEMS.some((i) => states[i.key] === "prompt" && !(i.key === "calendar" && calendarLocked));

  return (
    <div className="mb-6">
      <div className="text-[12px] uppercase tracking-wide font-semibold mb-2.5 px-1" style={{ color: "var(--text-dim)" }}>{t("perm.title")}</div>
      <div className="glass rounded-3xl p-4 space-y-1">
        {ITEMS.map((it, idx) => (
          <div key={it.key}>
            {idx > 0 && <Divider />}
            <Row icon={it.icon} label={t(it.titleKey)} sub={t(it.subKey)}>
              <StatusButton state={states[it.key]} busy={busy === it.key} locked={it.key === "calendar" && calendarLocked} onClick={() => request(it.key)} />
            </Row>
          </div>
        ))}

        {pending && (
          <>
            <Divider />
            <Tap haptic="medium" onClick={requestAll}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-[13px] font-semibold mt-1"
              style={{ background: "var(--grad)", color: "#fff", opacity: busy === "all" ? 0.6 : 1 }}>
              {busy === "all" ? <Spinner size={14} /> : null}
              {busy === "all" ? t("perm.requesting") : t("perm.allowAll")}
            </Tap>
          </>
        )}
      </div>
      <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="plus" source="permissions_settings" context="calendarSync" />
    </div>
  );
}

function StatusButton({ state, busy, locked, onClick }: { state: PermState; busy: boolean; locked?: boolean; onClick: () => void }) {
  const t = useT();
  if (locked)
    return (
      <Tap haptic="medium" onClick={onClick} className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[12px] font-bold text-white" style={{ background: "var(--grad)" }}>
        <Lock size={12} /> {TIERS.plus.name}
      </Tap>
    );
  if (busy) return <span className="shrink-0"><Spinner size={16} /></span>;
  if (state === "granted")
    return (
      <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[12px] font-semibold" style={{ background: "rgba(74,222,128,0.14)", color: "#4ade80" }}>
        <Check size={13} /> {t("perm.allowed")}
      </span>
    );
  if (state === "unavailable")
    return <span className="shrink-0 text-[11.5px]" style={{ color: "var(--text-dim)" }}>{t("perm.unavailable")}</span>;
  if (state === "denied")
    return (
      <Tap haptic="selection" onClick={onClick} className="shrink-0 px-3 py-1.5 rounded-full text-[12px] font-semibold" style={{ background: "rgba(255,180,84,0.15)", color: "#ffb454" }}>
        {t("perm.inSettings")}
      </Tap>
    );
  return (
    <Tap haptic="medium" onClick={onClick} className="shrink-0 px-3.5 py-1.5 rounded-full text-[12px] font-bold" style={{ background: "var(--grad)", color: "#fff" }}>
      {t("perm.allow")}
    </Tap>
  );
}

function Row({ icon: Icon, label, sub, children }: { icon: LucideIcon; label: string; sub?: string; children: React.ReactNode }) {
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

function Divider() {
  return <div className="h-px" style={{ background: "var(--card-border)" }} />;
}
