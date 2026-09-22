import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Bell, BellRing, CalendarClock, ChevronDown, MessageCircle, Moon, Sunrise, Send, Trash2 } from "lucide-react";
import { useStore } from "../lib/store";
import { notifPermission, sendTestNotification, buildPlan } from "../lib/notify";
import { checkNotifications } from "../lib/permissions";
import { eventReminderGroups, pruneImportReminderOverrides } from "../lib/reminderGroups";
import { Tap, spring } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";

const LEAD_OPTIONS = [10, 15, 30, 60];
const IMPORT_LEAD_OPTIONS: (number | null | undefined)[] = [undefined, null, 15, 30, 60];
const IMPORT_GROUP_INITIAL_LIMIT = 3;
const IMPORT_GROUP_PAGE_SIZE = 3;

export default function NotificationSettings() {
  const t = useT();
  const prefs = useStore((s) => s.notifPrefs);
  const setNotifPrefs = useStore((s) => s.setNotifPrefs);
  const clearImportReminderGroup = useStore((s) => s.clearImportReminderGroup);
  const events = useStore((s) => s.events);
  const goals = useStore((s) => s.goals);
  const importJobs = useStore((s) => s.importJobs);
  const courses = useStore((s) => s.courses);
  const cancelledImportJobIds = useStore((s) => s.cancelledImportJobIds);
  const language = useStore((s) => s.language);
  const sharingConfig = useStore((s) => s.sharingConfig);
  const [granted, setGranted] = useState<boolean | null>(null);
  const [visibleImportGroups, setVisibleImportGroups] = useState(IMPORT_GROUP_INITIAL_LIMIT);

  const planCount = buildPlan(events, goals, prefs, language).length;
  const importGroups = eventReminderGroups(events, importJobs, courses, cancelledImportJobIds);
  const shownImportGroups = importGroups.slice(0, visibleImportGroups);
  const hiddenImportGroupCount = Math.max(0, importGroups.length - shownImportGroups.length);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      checkNotifications().then((state) => {
        if (!cancelled) setGranted(state === "granted" ? true : state === "denied" ? false : null);
      }).catch(() => {});
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    const pruned = pruneImportReminderOverrides(prefs, events, importJobs, courses, cancelledImportJobIds);
    if (pruned !== prefs) setNotifPrefs({ importReminderOverrides: pruned.importReminderOverrides });
  }, [cancelledImportJobIds, courses, events, importJobs, prefs, setNotifPrefs]);

  useEffect(() => {
    setVisibleImportGroups((current) => Math.min(Math.max(IMPORT_GROUP_INITIAL_LIMIT, current), Math.max(IMPORT_GROUP_INITIAL_LIMIT, importGroups.length)));
  }, [importGroups.length]);

  const setImportReminder = (label: string, value: number | null | undefined) => {
    const next = { ...(prefs.importReminderOverrides || {}) };
    if (value === undefined) delete next[label];
    else next[label] = value;
    setNotifPrefs({ importReminderOverrides: next });
  };

  const deleteImportReminderGroup = (label: string) => {
    clearImportReminderGroup(label);
    haptics.warning();
  };

  const toggleMaster = async () => {
    const next = !prefs.enabled;
    if (next) {
      const ok = await notifPermission();
      setGranted(ok);
      if (!ok) {
        setNotifPrefs({ enabled: false });
        haptics.warning();
        return;
      }
    }
    setNotifPrefs({ enabled: next });
    haptics.impact("light");
  };

  return (
    <div className="mb-6">
      <div className="text-[12px] uppercase tracking-wide font-semibold mb-2.5 px-1" style={{ color: "var(--text-dim)" }}>{t("notif.title")}</div>
      <div className="glass rounded-3xl p-4 space-y-1">
        <Row icon={Bell} label={t("notif.enable")} sub={prefs.enabled ? t("notif.scheduled", { n: planCount }) : t("notif.off")}>
          <Toggle on={prefs.enabled} onClick={toggleMaster} />
        </Row>

        {prefs.enabled && (
          <>
            {sharingConfig?.sharing.enabled && (
              <>
                <Divider />
                <Row icon={MessageCircle} label={t("notif.chatMessages")}>
                  <Toggle on={prefs.chatNotifications !== false} onClick={() => { setNotifPrefs({ chatNotifications: prefs.chatNotifications === false }); haptics.selection(); }} />
                </Row>
              </>
            )}
            <Divider />
            <Row icon={BellRing} label={t("notif.eventReminders")}>
              <Toggle on={prefs.eventReminders} onClick={() => { setNotifPrefs({ eventReminders: !prefs.eventReminders }); haptics.selection(); }} />
            </Row>
            {prefs.eventReminders && (
              <div className="space-y-3 pb-2 pl-9">
                <div className="flex gap-2">
                  {LEAD_OPTIONS.map((m) => (
                    <Tap key={m} haptic="selection" onClick={() => { setNotifPrefs({ leadMinutes: m }); haptics.selection(); }}
                      className="flex-1 py-2 rounded-xl text-[12px] font-semibold"
                      style={{ background: prefs.leadMinutes === m ? "var(--grad)" : "var(--fill)", color: prefs.leadMinutes === m ? "#fff" : "var(--text-dim)", border: `1px solid ${prefs.leadMinutes === m ? "transparent" : "var(--card-border)"}` }}>
                      {t("notif.minBefore", { m })}
                    </Tap>
                  ))}
                </div>
                {importGroups.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("notif.importGroups")}</div>
                    {shownImportGroups.map((g) => (
                      <ImportReminderRow
                        key={g.label}
                        label={g.label}
                        value={prefs.importReminderOverrides?.[g.label]}
                        onChange={(v) => setImportReminder(g.label, v)}
                        onDelete={() => deleteImportReminderGroup(g.label)}
                      />
                    ))}
                    {importGroups.length > IMPORT_GROUP_INITIAL_LIMIT && (
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-[10.5px] tabular-nums" style={{ color: "var(--text-dim)" }}>
                          {shownImportGroups.length} / {importGroups.length}
                        </span>
                        <Tap
                          haptic="selection"
                          onClick={() => setVisibleImportGroups((current) => current >= importGroups.length ? IMPORT_GROUP_INITIAL_LIMIT : Math.min(importGroups.length, current + IMPORT_GROUP_PAGE_SIZE))}
                          className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-semibold"
                          style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}
                        >
                          <span>{hiddenImportGroupCount > 0 ? t("notif.showMore", { n: Math.min(IMPORT_GROUP_PAGE_SIZE, hiddenImportGroupCount) }) : t("notif.showLess")}</span>
                          <motion.span animate={{ rotate: hiddenImportGroupCount > 0 ? 0 : 180 }} transition={spring}>
                            <ChevronDown size={13} />
                          </motion.span>
                        </Tap>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <Divider />
            <Row icon={Moon} label={t("notif.dailyCheckin")} sub={prefs.dailyCheckin ? t("notif.atHour", { h: fmtHour(prefs.checkinHour) }) : undefined}>
              <Toggle on={prefs.dailyCheckin} onClick={() => { setNotifPrefs({ dailyCheckin: !prefs.dailyCheckin }); haptics.selection(); }} />
            </Row>
            {prefs.dailyCheckin && <HourPicker value={prefs.checkinHour} options={[18, 19, 20, 21, 22]} onChange={(h) => setNotifPrefs({ checkinHour: h })} />}

            <Divider />
            <Row icon={Sunrise} label={t("notif.morningSummary")} sub={prefs.morningSummary ? t("notif.atHour", { h: fmtHour(prefs.summaryHour) }) : undefined}>
              <Toggle on={prefs.morningSummary} onClick={() => { setNotifPrefs({ morningSummary: !prefs.morningSummary }); haptics.selection(); }} />
            </Row>
            {prefs.morningSummary && <HourPicker value={prefs.summaryHour} options={[6, 7, 8, 9]} onChange={(h) => setNotifPrefs({ summaryHour: h })} />}

            <Divider />
            <Row icon={CalendarClock} label={t("notif.preday")} sub={t("notif.predaySub")}>
              <Toggle on={prefs.predayReminders !== false} onClick={() => { setNotifPrefs({ predayReminders: prefs.predayReminders === false }); haptics.selection(); }} />
            </Row>
            {prefs.predayReminders !== false && <HourPicker value={prefs.predayHour ?? 20} options={[18, 19, 20, 21, 22]} onChange={(h) => setNotifPrefs({ predayHour: h })} />}

            <Divider />
            <Tap haptic="medium" onClick={async () => { const ok = await sendTestNotification(language); setGranted(ok); ok ? haptics.success() : haptics.warning(); }}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-[13px] font-semibold mt-1" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
              <Send size={14} /> {t("notif.test")}
            </Tap>
            {granted === false && <div className="text-[11.5px] text-center pt-1" style={{ color: "#ffb454" }}>{t("notif.denied")}</div>}
          </>
        )}
      </div>
    </div>
  );
}

function ImportReminderRow({ label, value, onChange, onDelete }: { label: string; value: number | null | undefined; onChange: (value: number | null | undefined) => void; onDelete: () => void }) {
  const t = useT();
  const deleteLabel = `${t("import.delete")} ${label}`;
  return (
    <div className="rounded-2xl p-2.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      <div className="flex items-center gap-2 mb-2">
        <div className="text-[12px] font-semibold truncate flex-1 min-w-0">{label}</div>
        <Tap
          haptic="none"
          ariaLabel={deleteLabel}
          title={deleteLabel}
          onClick={onDelete}
          className="shrink-0 grid place-items-center rounded-lg"
          style={{ width: 28, height: 28, background: "rgba(255,80,80,0.12)", color: "#ff6b6b" }}
        >
          <Trash2 size={13} />
        </Tap>
      </div>
      <div className="grid gap-1.5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(58px, 1fr))" }}>
        {IMPORT_LEAD_OPTIONS.map((m, i) => {
          const active = value === m || (value === undefined && m === undefined);
          const text = m === undefined ? t("notif.default") : m === null ? t("notif.off") : `${m}m`;
          return (
            <Tap key={i} haptic="selection" onClick={() => { onChange(m); haptics.selection(); }} className="py-1.5 rounded-lg text-[10.5px] font-semibold"
              style={{ background: active ? "var(--grad)" : "var(--fill-2)", color: active ? "#fff" : "var(--text-dim)" }}>
              {text}
            </Tap>
          );
        })}
      </div>
    </div>
  );
}

function Row({ icon: Icon, label, sub, children }: { icon: typeof Bell; label: string; sub?: string; children: React.ReactNode }) {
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

function HourPicker({ value, options, onChange }: { value: number; options: number[]; onChange: (h: number) => void }) {
  return (
    <div className="flex gap-2 pb-2 pl-9">
      {options.map((h) => (
        <Tap key={h} haptic="selection" onClick={() => { onChange(h); haptics.selection(); }}
          className="flex-1 py-2 rounded-xl text-[12px] font-semibold"
          style={{ background: value === h ? "var(--grad)" : "var(--fill)", color: value === h ? "#fff" : "var(--text-dim)", border: `1px solid ${value === h ? "transparent" : "var(--card-border)"}` }}>
          {fmtHour(h)}
        </Tap>
      ))}
    </div>
  );
}

function fmtHour(h: number): string {
  const ampm = h >= 12 ? "PM" : "AM";
  const hh = h % 12 || 12;
  return `${hh} ${ampm}`;
}
