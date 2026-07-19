import { useEffect, useMemo, useState } from "react";
import { Ban, Eye, EyeOff, Flag, Link2, Mail, MessageCircle, Pencil, RefreshCw, Share2, SlidersHorizontal, Trash2, UserMinus, X, type LucideIcon } from "lucide-react";
import { formatShareFilterSummary } from "../lib/shareScope";
import { leaveShare, respondSocialConnection, revokeShare, sendShareUpdate } from "../lib/peopleHub";
import { createShareLink } from "../lib/shareLink";
import { useStore, sharedEventStoreKey } from "../lib/store";
import type { ShareGrantSummary, SharingConfig, SocialConnection, SocialProfile } from "../lib/types";
import type { ShareFilter } from "../lib/shareProjection";
import { haptics } from "../lib/haptics";
import { copyTextToClipboard } from "../lib/clipboard";
import { useT } from "../lib/useT";
import { friendlyApiError, upgradeTierFromError } from "../lib/apiErrors";
import { normalizeContactNickname, socialProfileHandleForDisplay, socialProfileNameForDisplay, socialProfileNameForViewer } from "../lib/userFacingText";
import Paywall from "./Paywall";
import { Sheet, Tap, Spinner, spring } from "./ui";
import ShareScopeSheet from "./ShareScopeSheet";
import { motion } from "motion/react";
import {
  MAX_REPORT_DETAILS_LENGTH,
  REPORT_REASON_OPTIONS,
  blockModerationUser,
  moderationContactHref,
  submitModerationReport,
  type ModerationReportReason,
} from "../lib/moderation";

type BusyKey = string | null;

function initials(profile: SocialProfile, nicknames: Record<string, string> = {}): string {
  const source = socialProfileNameForViewer(profile, nicknames, "F");
  return source.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "F";
}

/** Individual events hidden from a share via the calendar's per-event "Hide" action
 *  (EventDetailSheet.hideSharedEvent) leave no trace anywhere the user would think to
 *  look — the event just vanishes. This finds them so PersonSheet can offer a way back. */
function hiddenEventKeysForShare(shareId: string, hiddenEventIds: string[], sharedEvents: Record<string, { shareId: string }>): string[] {
  const hidden = new Set(hiddenEventIds);
  return Object.keys(sharedEvents).filter((key) => sharedEvents[key].shareId === shareId && hidden.has(key));
}

function permissionLabel(grant: ShareGrantSummary, t: (key: string) => string): string {
  if (grant.permissions.del) return t("people.badge.canEditDelete");
  if (grant.permissions.edit) return t("people.badge.canEdit");
  return t("people.badge.viewOnly");
}

export default function PersonSheet({
  open,
  profile,
  connection,
  shares,
  sharingConfig,
  onClose,
  onChanged,
  onBlocked,
  onMessage,
  onReviewOffer,
}: {
  open: boolean;
  profile: SocialProfile | null;
  connection?: SocialConnection | null;
  shares: { owned: ShareGrantSummary[]; received: ShareGrantSummary[] };
  sharingConfig: SharingConfig | null;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
  onBlocked?: (profile: SocialProfile, pairId: string) => void;
  onMessage?: (profile: SocialProfile) => void;
  onReviewOffer?: (grant: ShareGrantSummary) => void;
}) {
  const t = useT();
  const importJobs = useStore((s) => s.importJobs);
  const events = useStore((s) => s.events);
  const shareView = useStore((s) => s.shareView);
  const sharedEvents = useStore((s) => s.sharedEvents);
  const toggleShareHidden = useStore((s) => s.toggleShareHidden);
  const contactNicknames = useStore((s) => s.contactNicknames);
  const setContactNickname = useStore((s) => s.setContactNickname);
  const tier = useStore((s) => s.tier);
  const [shareOpen, setShareOpen] = useState(false);
  const [editingGrant, setEditingGrant] = useState<ShareGrantSummary | null>(null);
  const [busy, setBusy] = useState<BusyKey>(null);
  const [toast, setToast] = useState("");
  const [paywall, setPaywall] = useState<null | "plus" | "pro">(null);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState<ModerationReportReason>("harassment");
  const [reportDetails, setReportDetails] = useState("");
  const [reportResult, setReportResult] = useState("");
  const [nicknameOpen, setNicknameOpen] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState("");

  const contactNickname = profile ? contactNicknames[profile.uid] || "" : "";
  useEffect(() => {
    setNicknameDraft(contactNickname);
    setNicknameOpen(false);
  }, [profile?.uid, contactNickname]);

  const outgoing = useMemo(
    () => profile ? shares.owned.filter((grant) => grant.status === "active" && grant.audience.uids.includes(profile.uid)) : [],
    [profile, shares.owned],
  );
  const incoming = useMemo(
    () => profile ? shares.received.filter((grant) => grant.status === "active" && grant.ownerUid === profile.uid) : [],
    [profile, shares.received],
  );

  if (!profile) return <Sheet open={false} onClose={onClose} title=""><div /></Sheet>;

  const displayName = socialProfileNameForViewer(profile, contactNicknames, t("people.profile.shareNameFallback"));
  const canonicalName = socialProfileNameForDisplay(profile, t("people.profile.shareNameFallback"));

  const saveNickname = (value = nicknameDraft) => {
    const next = normalizeContactNickname(value);
    setContactNickname(profile.uid, next);
    setNicknameDraft(next);
    setNicknameOpen(false);
    setToast(next ? t("people.nickname.saved") : t("people.nickname.resetDone"));
    haptics.success();
  };

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setToast("");
    try {
      await fn();
      await onChanged();
      haptics.success();
    } catch (err) {
      setToast(friendlyApiError(err, t));
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const remove = () => {
    if (!connection) return;
    void run("remove", () => respondSocialConnection(connection.pairId, "remove"));
  };

  const block = () => {
    if (!confirmBlock) {
      setConfirmBlock(true);
      haptics.warning();
      return;
    }
    void run("block", async () => {
      const result = await blockModerationUser(profile.uid);
      onBlocked?.(profile, result.pairId);
    });
  };

  const openReport = () => {
    setReporting(true);
    setReportReason("harassment");
    setReportDetails("");
    setReportResult("");
    haptics.selection();
  };

  const report = async () => {
    if (busy === "report") return;
    setBusy("report");
    setReportResult("");
    try {
      await submitModerationReport({ type: "user", userUid: profile.uid }, reportReason, reportDetails);
      setReportResult("Report sent. This person was not notified.");
      haptics.success();
    } catch {
      setReportResult("We couldn't send this report. Try again or contact Safety Support.");
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const copyLink = async (shareId: string, kind: "invite" | "ics") => {
    setBusy(`link:${shareId}:${kind}`);
    setToast("");
    try {
      const res = await createShareLink(shareId, kind);
      const copyText = kind === "ics" ? res.webcalUrl || res.url : res.url;
      await copyTextToClipboard(copyText);
      setToast(kind === "ics" ? t("people.share.icsCopied") : t("people.share.linkCopied"));
      haptics.success();
    } catch (err) {
      const upgrade = upgradeTierFromError(err);
      if (upgrade) { setPaywall(upgrade); haptics.warning(); return; }
      setToast(friendlyApiError(err, t));
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const message = () => {
    haptics.selection();
    if (sharingConfig?.sharing.chat && profile) {
      onMessage?.(profile);
      return;
    }
    setToast(t("people.chat.comingSoon"));
  };

  return (
    <>
      <Sheet open={open} onClose={onClose} title="">
        <div className="space-y-4 pb-2">
          <div className="flex items-start gap-3">
            <div className="w-14 h-14 rounded-full flex items-center justify-center shrink-0 overflow-hidden text-[18px] font-semibold" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)" }}>
              {initials(profile, contactNicknames)}
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-[22px] font-semibold leading-tight truncate">{displayName}</h2>
              {socialProfileHandleForDisplay(profile) && <div className="text-[13px] mt-1 truncate" style={{ color: "var(--text-dim)" }}>{socialProfileHandleForDisplay(profile)}</div>}
            </div>
          </div>

          <div className="rounded-[16px] p-3" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
            {!nicknameOpen ? (
              <div className="flex items-center gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[10.5px] uppercase tracking-[0.14em] font-semibold" style={{ color: "var(--text-dim)" }}>{t("people.nickname.label")}</div>
                  <div className="text-[13px] font-semibold truncate mt-1">{displayName}</div>
                  <div className="text-[11px] mt-0.5" style={{ color: "var(--text-dim)" }}>{contactNickname ? t("people.nickname.forYou") : canonicalName}</div>
                </div>
                <Tap haptic="light" onClick={() => { setNicknameDraft(contactNickname); setNicknameOpen(true); }} ariaLabel={t("people.nickname.edit")} className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0" style={{ background: "var(--fill)", color: "var(--accent-soft)", border: "1px solid var(--card-border)" }}>
                  <Pencil size={15} />
                </Tap>
              </div>
            ) : (
              <div className="space-y-2.5">
                <label className="block text-[11px] font-semibold" style={{ color: "var(--text-dim)" }}>
                  {t("people.nickname.inputLabel")}
                  <input
                    autoFocus
                    value={nicknameDraft}
                    onChange={(event) => setNicknameDraft(event.target.value)}
                    onKeyDown={(event) => { if (event.key === "Enter") saveNickname(); if (event.key === "Escape") setNicknameOpen(false); }}
                    maxLength={48}
                    placeholder={canonicalName}
                    className="mt-1.5 w-full rounded-[12px] px-3 py-2.5 text-[13px] outline-none"
                    style={{ background: "var(--fill)", color: "var(--text)", border: "1px solid var(--card-border)" }}
                  />
                </label>
                <div className="flex items-center justify-between gap-2">
                  <Tap haptic="light" disabled={!contactNickname} onClick={() => saveNickname("")} className="min-h-9 px-3 rounded-[11px] text-[12px] font-semibold" style={{ color: contactNickname ? "#ff8f9b" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
                    {t("people.nickname.reset")}
                  </Tap>
                  <div className="flex items-center gap-2">
                    <Tap haptic="light" onClick={() => setNicknameOpen(false)} className="min-h-9 px-3 rounded-[11px] text-[12px] font-semibold" style={{ color: "var(--text-dim)" }}>{t("common.cancel")}</Tap>
                    <Tap haptic="medium" onClick={saveNickname} className="min-h-9 px-3 rounded-[11px] text-[12px] font-semibold" style={{ background: "var(--accent)", color: "#fff" }}>{t("common.save")}</Tap>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-5 gap-2">
            <ActionButton icon={MessageCircle} label={t("people.action.message")} onClick={message} />
            <ActionButton icon={Share2} label={t("people.action.share")} onClick={() => { setEditingGrant(null); setShareOpen(true); }} />
            <ActionButton icon={UserMinus} label={t("people.action.remove")} onClick={remove} busy={busy === "remove"} />
            <ActionButton icon={Flag} label="Report" onClick={openReport} danger />
            <ActionButton icon={Ban} label={t("people.action.block")} onClick={block} busy={busy === "block"} danger />
          </div>

          {confirmBlock && (
            <div className="rounded-[16px] p-3 flex items-center gap-2" style={{ background: "color-mix(in srgb, #ff5c5c 12%, transparent)", border: "1px solid color-mix(in srgb, #ff5c5c 24%, transparent)" }}>
              <div className="min-w-0 flex-1 text-[12px] font-semibold" style={{ color: "#ff8f9b" }}>{t("people.block.confirm")} Existing content in shared groups may remain visible.</div>
              <Tap haptic="light" onClick={() => setConfirmBlock(false)} className="px-3 py-2 rounded-[11px] text-[12px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{t("common.cancel")}</Tap>
              <Tap haptic="heavy" onClick={block} className="px-3 py-2 rounded-[11px] text-[12px] font-semibold" style={{ background: "color-mix(in srgb, #ff5c5c 12%, transparent)", color: "#ff8f9b" }}>{t("people.action.block")}</Tap>
            </div>
          )}

          {reporting && (
            <div className="rounded-[16px] p-3 space-y-3" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
              <div className="flex items-start gap-2.5">
                <Flag size={16} color="#ff8f9b" className="mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-semibold">Report this person</div>
                  <div className="text-[11.5px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>They are not notified. Safety staff receive the account ID, your reason, and optional notes, and can review relevant account activity.</div>
                </div>
                <Tap haptic="light" onClick={() => setReporting(false)} ariaLabel="Close report" className="w-7 h-7 rounded-full flex items-center justify-center shrink-0"><X size={14} /></Tap>
              </div>
              <select value={reportReason} onChange={(event) => setReportReason(event.target.value as ModerationReportReason)} aria-label="Report reason" className="w-full rounded-[13px] px-3 py-2.5 text-[13px] outline-none" style={{ background: "var(--fill)", color: "var(--text)", border: "1px solid var(--card-border)" }}>
                {REPORT_REASON_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
              <textarea value={reportDetails} onChange={(event) => setReportDetails(event.target.value)} maxLength={MAX_REPORT_DETAILS_LENGTH} rows={3} aria-label="Optional report details" placeholder="Optional context. Do not include passwords or unrelated private information." className="w-full rounded-[13px] px-3 py-2.5 text-[13px] outline-none resize-none" style={{ background: "var(--fill)", color: "var(--text)", border: "1px solid var(--card-border)" }} />
              {reportResult && <div className="text-[12px] font-semibold" style={{ color: reportResult.startsWith("Report sent") ? "var(--accent-soft)" : "#ff8f9b" }}>{reportResult}</div>}
              <div className="flex items-center justify-between gap-2">
                <a href={moderationContactHref()} className="min-h-9 flex items-center gap-1.5 text-[11.5px] font-semibold" style={{ color: "var(--accent-soft)" }}><Mail size={13} /> Safety Support</a>
                {!reportResult.startsWith("Report sent") && <Tap haptic="medium" disabled={busy === "report"} onClick={() => void report()} className="px-3 py-2 rounded-[12px] text-[12.5px] font-semibold" style={{ background: "var(--accent)", color: "#fff" }}>{busy === "report" ? <Spinner size={13} /> : "Send report"}</Tap>}
              </div>
            </div>
          )}

          {toast && <div className="text-[12px] font-semibold text-center" style={{ color: [t("people.chat.comingSoon"), t("people.share.linkCopied"), t("people.share.icsCopied"), t("people.nickname.saved"), t("people.nickname.resetDone")].includes(toast) ? "var(--accent-soft)" : "#ff8f9b" }}>{toast}</div>}

          <GrantSection title={t("people.sheet.outgoing")} empty={t("people.sheet.outgoingEmpty")}>
            {outgoing.map((grant) => (
              <GrantCard key={grant.shareId} grant={grant} title={displayName} summary={formatShareFilterSummary((grant.filter || {}) as ShareFilter, importJobs, t)}>
                <Badge>{grant.autoSync ? t("people.badge.autoSyncing") : t("people.badge.manualSnapshot")}</Badge>
                <Badge>{permissionLabel(grant, t)}</Badge>
                <Badge>{t("people.badge.eventsShared", { n: grant.eventCount })}</Badge>
                <div className="grid grid-cols-2 gap-2 mt-3">
                  <MiniButton icon={SlidersHorizontal} label={t("people.share.editScope")} onClick={() => { setEditingGrant(grant); setShareOpen(true); }} />
                  {!grant.autoSync && <MiniButton icon={RefreshCw} label={t("people.share.sendUpdate")} busy={busy === `send:${grant.shareId}`} onClick={() => void run(`send:${grant.shareId}`, () => sendShareUpdate(grant.shareId, events))} />}
                  <MiniButton icon={Link2} label={t("people.share.copyLink")} busy={busy === `link:${grant.shareId}:invite`} onClick={() => void copyLink(grant.shareId, "invite")} />
                  {/* ICS subscribe link is a Pro feature — shown whenever the feature is
                      enabled so a non-Pro user taps into the coherent Pro paywall. */}
                  {sharingConfig?.sharing.icsFeed && <MiniButton icon={Link2} label={t("people.share.copyIcs")} busy={busy === `link:${grant.shareId}:ics`} onClick={() => { if (tier === "pro") { void copyLink(grant.shareId, "ics"); } else { haptics.warning(); setPaywall("pro"); } }} />}
                  <MiniButton icon={Trash2} label={t("people.share.revoke")} busy={busy === `revoke:${grant.shareId}`} onClick={() => void run(`revoke:${grant.shareId}`, () => revokeShare(grant.shareId))} danger />
                </div>
              </GrantCard>
            ))}
          </GrantSection>

          <GrantSection title={t("people.sheet.incoming")} empty={t("people.sheet.incomingEmpty")}>
            {incoming.map((grant) => {
              const hidden = shareView.hiddenShareIds.includes(grant.shareId);
              const pending = grant.offerStatus === "pending";
              const hiddenEventKeys = hiddenEventKeysForShare(grant.shareId, shareView.hiddenEventIds, sharedEvents);
              return (
                <GrantCard key={grant.shareId} grant={grant} title={grant.groupName || socialProfileNameForViewer(grant.ownerProfile || profile, contactNicknames, displayName)} summary={formatShareFilterSummary((grant.filter || {}) as ShareFilter, importJobs, t)}>
                  {pending && <Badge>{t("people.shareOffer.pending")}</Badge>}
                  {!pending && <Badge>{permissionLabel(grant, t)}</Badge>}
                  <Badge>{t("people.badge.eventsShared", { n: grant.eventCount })}</Badge>
                  {hiddenEventKeys.length > 0 && (
                    <div className="mt-2">
                      <MiniButton
                        icon={Eye}
                        label={t("people.share.unhideEvents", { n: hiddenEventKeys.length })}
                        onClick={() => { hiddenEventKeys.forEach((key) => toggleShareHidden("event", key, false)); haptics.selection(); }}
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2 mt-3 w-full">
                    {pending ? (
                      <div className="col-span-2">
                        <MiniButton icon={Eye} label={t("people.shareOffer.review")} onClick={() => { haptics.selection(); onReviewOffer?.(grant); }} />
                      </div>
                    ) : (
                      <>
                        <MiniButton icon={hidden ? Eye : EyeOff} label={hidden ? t("people.share.show") : t("people.share.hide")} onClick={() => { toggleShareHidden("share", grant.shareId, !hidden); haptics.selection(); }} />
                        <MiniButton icon={X} label={t("people.share.leave")} busy={busy === `leave:${grant.shareId}`} onClick={() => void run(`leave:${grant.shareId}`, () => leaveShare(grant.shareId))} danger />
                      </>
                    )}
                  </div>
                </GrantCard>
              );
            })}
          </GrantSection>
        </div>
      </Sheet>
      <ShareScopeSheet
        open={shareOpen}
        target={profile}
        grant={editingGrant}
        onClose={() => { setShareOpen(false); setEditingGrant(null); }}
        onDone={async () => {
          setShareOpen(false);
          setEditingGrant(null);
          await onChanged();
        }}
      />
      <Paywall open={!!paywall} onClose={() => setPaywall(null)} highlight={paywall || "pro"} source="people_person_sheet" context="icsFeed" />
    </>
  );
}

function ActionButton({ icon: Icon, label, onClick, busy, danger }: { icon: LucideIcon; label: string; onClick: () => void; busy?: boolean; danger?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="min-h-[58px] rounded-[16px] p-2 flex flex-col items-center justify-center gap-1 text-[10.5px] font-semibold text-center" style={{ background: danger ? "color-mix(in srgb, #ff5c5c 12%, transparent)" : "var(--fill)", color: danger ? "#ff8f9b" : "var(--text)", border: "1px solid var(--card-border)" }}>
      {busy ? <Spinner size={16} /> : <Icon size={17} color={danger ? "#ff8f9b" : "var(--accent-soft)"} />}
      <span className="leading-tight">{label}</span>
    </Tap>
  );
}

function GrantSection({ title, empty, children }: { title: string; empty: string; children: React.ReactNode }) {
  const list = Array.isArray(children) ? children.filter(Boolean) : children;
  const hasChildren = Array.isArray(list) ? list.length > 0 : !!list;
  return (
    <section>
      <h3 className="text-[10.5px] uppercase tracking-[0.14em] font-semibold mb-2 px-1" style={{ color: "var(--text-dim)" }}>{title}</h3>
      <div className="space-y-2">
        {hasChildren ? list : <div className="rounded-[16px] p-4 text-center text-[12px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{empty}</div>}
      </div>
    </section>
  );
}

function GrantCard({ title, summary, children }: { grant: ShareGrantSummary; title: string; summary: string; children: React.ReactNode }) {
  return (
    <motion.div layout transition={spring} className="rounded-[16px] p-3" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
      <div className="flex items-center gap-2 min-w-0">
        <span className="w-5 h-5 rounded-full flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)" }}>
          <Share2 size={11} color="var(--accent-soft)" />
        </span>
        <div className="text-[14px] font-semibold truncate">{title}</div>
      </div>
      <div className="text-[12px] mt-1 pl-7 leading-snug" style={{ color: "var(--text-dim)" }}>{summary}</div>
      <div className="flex flex-wrap gap-1.5 mt-2 pl-7">{children}</div>
    </motion.div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="px-2 py-0.5 rounded-md text-[10.5px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{children}</span>;
}

function MiniButton({ icon: Icon, label, onClick, busy, danger }: { icon: LucideIcon; label: string; onClick: () => void; busy?: boolean; danger?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="min-h-10 px-3 py-2 rounded-[14px] flex items-center justify-center gap-1.5 text-[12px] font-semibold" style={{ background: danger ? "color-mix(in srgb, #ff5c5c 12%, transparent)" : "transparent", color: danger ? "#ff8f9b" : "var(--text)", border: "1px solid var(--card-border)" }}>
      {busy ? <Spinner size={14} /> : <Icon size={14} color={danger ? "#ff8f9b" : "var(--accent)"} />}
      <span className="truncate">{label}</span>
    </Tap>
  );
}
