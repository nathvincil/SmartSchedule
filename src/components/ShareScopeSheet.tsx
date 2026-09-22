import { useEffect, useMemo, useState } from "react";
import { Check, Lock, Radio, UserRound } from "lucide-react";
import { projectEventsForShare, type ShareFilter } from "../lib/shareProjection";
import {
  eventCategoryCounts,
  formatShareFilterSummary,
  shareScopeFromFilter,
  shareScopeFromPreset,
  shareScopeToFilter,
  type ShareScopeDraft,
  type ShareScopePreset,
} from "../lib/shareScope";
import { createShareForPerson, updateShareScope } from "../lib/peopleHub";
import { nextClientMsgId, sendChatMessage } from "../lib/chat";
import { useStore } from "../lib/store";
import { friendlyApiError, upgradeTierFromError } from "../lib/apiErrors";
import type { PaywallContext } from "../lib/paywallContext";
import type { Category, ShareGrantSummary, SocialProfile } from "../lib/types";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import Paywall from "./Paywall";
import { PrimaryButton, Sheet, Tap } from "./ui";

const CATEGORIES: Category[] = ["work", "school", "personal", "fitness", "health", "social", "family", "project", "other"];
const PRESETS: ShareScopePreset[] = ["everything", "work", "school", "custom"];
type PermissionChoice = "view" | "edit" | "delete";

function permissionFromGrant(grant?: ShareGrantSummary | null): PermissionChoice {
  if (grant?.permissions.del) return "delete";
  if (grant?.permissions.edit) return "edit";
  return "view";
}

function permissionPayload(choice: PermissionChoice): { edit: boolean; del: boolean } {
  return { edit: choice === "edit" || choice === "delete", del: choice === "delete" };
}

function personInitial(profile: SocialProfile | null): string {
  return (profile?.displayName || profile?.handle || "F").trim().charAt(0).toUpperCase() || "F";
}

export default function ShareScopeSheet({
  open,
  target,
  grant,
  initialScope,
  chatNotifyToUid,
  onClose,
  onDone,
}: {
  open: boolean;
  target: SocialProfile | null;
  grant?: ShareGrantSummary | null;
  initialScope?: ShareScopeDraft | null;
  /** When set, posts a chat message to this uid after a new share is created. */
  chatNotifyToUid?: string;
  onClose: () => void;
  onDone: () => void | Promise<void>;
}) {
  const t = useT();
  const events = useStore((s) => s.events);
  const importJobs = useStore((s) => s.importJobs);
  const tier = useStore((s) => s.tier);
  const [scope, setScope] = useState<ShareScopeDraft>(() => shareScopeFromPreset("everything"));
  const [permission, setPermission] = useState<PermissionChoice>("view");
  const [autoSync, setAutoSync] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [paywall, setPaywall] = useState(false);
  // One paywall serves two Plus gates here — auto-sync vs. the free active-share limit —
  // so the contextual copy is set per-trigger.
  const [paywallCtx, setPaywallCtx] = useState<PaywallContext>("shareAutoSync");

  useEffect(() => {
    if (!open) return;
    setScope(grant ? shareScopeFromFilter((grant.filter || {}) as ShareFilter) : (initialScope || shareScopeFromPreset("everything")));
    setPermission(permissionFromGrant(grant));
    setAutoSync(grant ? grant.autoSync : tier !== "free");
    setMessage("");
  }, [grant, initialScope, open, tier]);

  const filter = useMemo(() => shareScopeToFilter(scope), [scope]);
  const projected = useMemo(() => projectEventsForShare(events, filter, { maxEvents: 2000 }), [events, filter]);
  const categoryCounts = useMemo(() => eventCategoryCounts(events), [events]);
  const previewEvents = projected.events.slice(0, 5);
  const isFree = tier === "free";
  const isUpdate = !!grant;

  const choosePreset = (preset: ShareScopePreset) => {
    setScope(shareScopeFromPreset(preset));
    haptics.selection();
  };

  const toggleCategory = (category: Category) => {
    setScope((current) => {
      const active = current.categories.includes(category);
      return {
        ...current,
        preset: "custom",
        categories: active ? current.categories.filter((c) => c !== category) : [...current.categories, category],
      };
    });
  };

  const toggleImport = (id: string) => {
    setScope((current) => {
      const active = current.importJobIds.includes(id);
      return {
        ...current,
        preset: "custom",
        importJobIds: active ? current.importJobIds.filter((x) => x !== id) : [...current.importJobIds, id],
      };
    });
  };

  const toggleAutoSync = () => {
    if (isFree) {
      haptics.warning();
      setPaywallCtx("shareAutoSync");
      setPaywall(true);
      return;
    }
    setAutoSync((value) => !value);
    haptics.selection();
  };

  const save = async () => {
    if (!target) return;
    setSaving(true);
    setMessage("");
    try {
      const permissions = permissionPayload(permission);
      if (grant) {
        await updateShareScope({ shareId: grant.shareId, filter, permissions, autoSync: autoSync && !isFree, events });
      } else {
        await createShareForPerson({ targetUid: target.uid, filter, permissions, autoSync: autoSync && !isFree, events });
        if (chatNotifyToUid) {
          const summary = formatShareFilterSummary(filter, importJobs, t);
          const syncLabel = autoSync && !isFree ? t("people.badge.autoSyncing") : t("people.badge.manualSnapshot");
          // The share is already durable. A best-effort chat notice must never make
          // a successful calendar share look failed or invite a duplicate retry.
          void sendChatMessage({
            toUid: chatNotifyToUid,
            text: t("people.chat.sharedSchedule", { summary, n: projected.events.length, sync: syncLabel }),
            clientMsgId: nextClientMsgId(),
          }).catch((err) => console.warn("[sharing] schedule notice failed", err));
        }
      }
      haptics.success();
      await onDone();
    } catch (err) {
      // Free users hit the active-share limit as upgrade_required — send them to the
      // same Plus paywall this sheet already uses for auto-sync, not a raw error.
      if (upgradeTierFromError(err)) { setPaywallCtx("shareLimit"); setPaywall(true); haptics.warning(); return; }
      setMessage(friendlyApiError(err, t));
      haptics.error();
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Sheet open={open} onClose={onClose} title={isUpdate ? t("people.share.editTitle") : t("people.share.title")}>
        <div className="space-y-4 pb-2">
          <div className="rounded-[16px] p-3 flex items-center gap-3" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
            <div className="w-11 h-11 rounded-full flex items-center justify-center shrink-0 overflow-hidden text-[15px] font-semibold" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)" }}>
              {target ? personInitial(target) : <UserRound size={18} />}
            </div>
            <div className="min-w-0">
              <div className="text-[14px] font-semibold truncate">{target?.displayName || t("people.share.audience")}</div>
              <div className="text-[12px] truncate" style={{ color: "var(--text-dim)" }}>
                {target?.handle ? `@${target.handle}` : t("people.share.onePerson")}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {PRESETS.map((preset) => {
              const active = scope.preset === preset;
              return (
                <Tap
                  key={preset}
                  haptic="selection"
                  onClick={() => choosePreset(preset)}
                  className="h-10 rounded-[12px] text-[12px] font-semibold"
                  style={{ background: active ? "var(--accent-control)" : "var(--fill)", color: active ? "#fff" : "var(--text-dim)", border: active ? "1px solid var(--accent-control)" : "1px solid var(--card-border)" }}
                >
                  {t(`people.preset.${preset}`)}
                </Tap>
              );
            })}
          </div>

          <ControlPanel title={t("people.share.categories")}>
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((category) => {
                const active = scope.categories.includes(category);
                return (
                  <Tap
                    key={category}
                    haptic="selection"
                    onClick={() => toggleCategory(category)}
                    className="px-3 py-2 rounded-[12px] text-[12px] font-semibold"
                    style={{ background: active ? "var(--accent-control)" : "var(--fill-2)", color: active ? "#fff" : "var(--text-dim)" }}
                  >
                    {t(`area.${category}`)} {categoryCounts[category] ? `(${categoryCounts[category]})` : ""}
                  </Tap>
                );
              })}
            </div>
          </ControlPanel>

          {importJobs.length > 0 && (
            <ControlPanel title={t("people.share.imports")}>
              <div className="flex flex-wrap gap-2">
                {importJobs.slice(0, 30).map((job) => {
                  const active = scope.importJobIds.includes(job.id);
                  return (
                    <Tap
                      key={job.id}
                      haptic="selection"
                      onClick={() => toggleImport(job.id)}
                      className="max-w-full px-3 py-2 rounded-[12px] text-[12px] font-semibold"
                      style={{ background: active ? "var(--accent-control)" : "var(--fill-2)", color: active ? "#fff" : "var(--text-dim)" }}
                    >
                      <span className="block truncate">{job.label || t("people.share.importFallback")}</span>
                    </Tap>
                  );
                })}
              </div>
            </ControlPanel>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Field label={t("people.share.from")} value={scope.dateFrom} type="date" onChange={(dateFrom) => setScope((s) => ({ ...s, preset: "custom", dateFrom }))} />
            <Field label={t("people.share.to")} value={scope.dateTo} type="date" onChange={(dateTo) => setScope((s) => ({ ...s, preset: "custom", dateTo }))} />
            <Field label={t("people.share.after")} value={scope.timeFrom} type="time" onChange={(timeFrom) => setScope((s) => ({ ...s, preset: "custom", timeFrom }))} />
            <Field label={t("people.share.before")} value={scope.timeTo} type="time" onChange={(timeTo) => setScope((s) => ({ ...s, preset: "custom", timeTo }))} />
          </div>

          <ControlPanel title={t("people.share.details")}>
            <ToggleRow label={t("people.share.notes")} on={scope.includeNotes} onClick={() => setScope((s) => ({ ...s, preset: "custom", includeNotes: !s.includeNotes }))} />
            <ToggleRow label={t("people.share.tasks")} on={scope.includeTasks} onClick={() => setScope((s) => ({ ...s, preset: "custom", includeTasks: !s.includeTasks }))} />
            <ToggleRow label={t("people.share.completion")} on={scope.includeCompletion} onClick={() => setScope((s) => ({ ...s, preset: "custom", includeCompletion: !s.includeCompletion }))} />
            <ToggleRow label={t("people.share.location")} on={scope.includeLocation} onClick={() => setScope((s) => ({ ...s, preset: "custom", includeLocation: !s.includeLocation }))} />
            <ToggleRow label={t("people.share.deviceEvents")} on={scope.includeDeviceEvents} onClick={() => setScope((s) => ({ ...s, preset: "custom", includeDeviceEvents: !s.includeDeviceEvents }))} />
          </ControlPanel>

          <ControlPanel title={t("people.share.permissions")}>
            <PermissionRow active={permission === "view"} title={t("people.perm.view")} sub={t("people.perm.viewSub")} onClick={() => setPermission("view")} />
            <PermissionRow active={permission === "edit"} title={t("people.perm.edit")} sub={t("people.perm.editSub")} onClick={() => setPermission("edit")} />
            <PermissionRow active={permission === "delete"} title={t("people.perm.delete")} sub={t("people.perm.deleteSub")} onClick={() => setPermission("delete")} />
            <ToggleRow label={isFree ? t("people.share.autoSyncLocked") : t("people.share.autoSync")} on={autoSync && !isFree} onClick={toggleAutoSync} icon={isFree ? <Lock size={13} /> : undefined} />
          </ControlPanel>

          <div className="rounded-[16px] p-3" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
            <div className="text-[13px] font-semibold">{t("people.share.previewCount", { n: projected.events.length })}</div>
            <div className="text-[12px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>
              {formatShareFilterSummary(filter, importJobs, t)}
            </div>
            {projected.events.length === 0 && (
              <div className="mt-2 text-[12px] font-semibold" style={{ color: "#ffb454" }}>{t("people.share.zero")}</div>
            )}
            <div className="mt-2 [&>*+*]:border-t [&>*+*]:border-[color:var(--card-border)]">
              {previewEvents.map((event) => (
                <div key={event.id} className="min-h-8 px-1 py-2 flex items-center justify-between gap-2 text-[12px]">
                  <span className="font-medium truncate">{String(event.title || t("cal.event"))}</span>
                  <span className="shrink-0" style={{ color: "var(--text-dim)" }}>{String(event.date || "")}</span>
                </div>
              ))}
            </div>
          </div>

          {message && <div className="text-[12px] font-semibold text-center" style={{ color: "#ff8f9b" }}>{message}</div>}
          <PrimaryButton onClick={save} loading={saving} disabled={!target}>
            {isUpdate ? t("people.share.update") : t("people.share.create")}
          </PrimaryButton>
        </div>
      </Sheet>
      <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="plus" source="people_share_scope" context={paywallCtx} />
    </>
  );
}

function ControlPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[16px] p-3 space-y-3" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
      <Label>{title}</Label>
      {children}
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <div className="text-[10.5px] uppercase tracking-[0.14em] font-semibold" style={{ color: "var(--text-dim)" }}>{children}</div>;
}

function Field({ label, value, type, onChange }: { label: string; value: string; type: "date" | "time"; onChange: (value: string) => void }) {
  return (
    <label className="rounded-[14px] p-3 block min-w-0" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
      <Label>{label}</Label>
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 w-full bg-transparent outline-none text-[14px] font-semibold" style={{ color: "var(--text)" }} />
    </label>
  );
}

function ToggleRow({ label, on, onClick, icon }: { label: string; on: boolean; onClick: () => void; icon?: React.ReactNode }) {
  return (
    <Tap onClick={onClick} className="w-full min-h-11 rounded-[12px] flex items-center justify-between gap-3 px-3 py-2 text-left">
      <span className="min-w-0 text-[13px] font-medium inline-flex items-center gap-1.5">{icon}{label}</span>
      <span className="w-11 h-7 rounded-full p-1 flex shrink-0" style={{ background: on ? "var(--accent-control)" : "var(--fill-2)", justifyContent: on ? "flex-end" : "flex-start" }}>
        <span className="w-5 h-5 rounded-full bg-white" />
      </span>
    </Tap>
  );
}

function PermissionRow({ active, title, sub, onClick }: { active: boolean; title: string; sub: string; onClick: () => void }) {
  return (
    <Tap onClick={onClick} haptic="selection" className="w-full rounded-[12px] p-3 flex items-center gap-3 text-left" style={{ background: active ? "color-mix(in srgb, var(--accent) 12%, transparent)" : "transparent", border: active ? "1px solid color-mix(in srgb, var(--accent) 38%, transparent)" : "1px solid var(--card-border)" }}>
      <span className="w-7 h-7 rounded-full flex items-center justify-center shrink-0" style={{ background: active ? "var(--accent-control)" : "var(--fill)" }}>
        {active ? <Check size={14} color="#fff" strokeWidth={3} /> : <Radio size={14} color="var(--text-dim)" />}
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold">{title}</span>
        <span className="block text-[12px] leading-snug" style={{ color: "var(--text-dim)" }}>{sub}</span>
      </span>
    </Tap>
  );
}
