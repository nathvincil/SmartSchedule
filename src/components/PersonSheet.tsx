import { useEffect, useMemo, useState } from "react";
import { Ban, CalendarDays, Eye, EyeOff, Flag, GraduationCap, Link2, Mail, MessageCircle, Pencil, RefreshCw, Share2, SlidersHorizontal, Swords, Trash2, Trophy, UserMinus, X, type LucideIcon } from "lucide-react";
import { formatShareFilterSummary } from "../lib/shareScope";
import { leaveShare, respondSocialConnection, revokeShare, sendShareUpdate } from "../lib/peopleHub";
import { createShareLink } from "../lib/shareLink";
import { useStore, sharedEventStoreKey } from "../lib/store";
import type { ShareGrantSummary, ShareOfferPreviewEvent, SharingConfig, SocialConnection, SocialProfile } from "../lib/types";
import { projectEventsForShare, type ShareFilter } from "../lib/shareProjection";
import { refreshSharedEventsNow } from "../lib/shareSync";
import { haptics } from "../lib/haptics";
import { copyTextToClipboard } from "../lib/clipboard";
import { useT } from "../lib/useT";
import { friendlyApiError, upgradeTierFromError } from "../lib/apiErrors";
import { normalizeContactNickname, socialProfileHandleForDisplay, socialProfileNameForDisplay, socialProfileNameForViewer } from "../lib/userFacingText";
import Paywall from "./Paywall";
import { Sheet, Tap, Spinner, spring } from "./ui";
import ShareScopeSheet from "./ShareScopeSheet";
import { motion } from "motion/react";
import { resolveEventColor } from "../lib/eventAppearance";
import type { LeaderboardAcademicDetail } from "../lib/leaderboard";
import { badgeLabel } from "../lib/milestones";
import { proposeChallenge } from "../lib/challenges";
import { leaderboardCategoryForCourse, courseCategoryKey } from "../lib/courseCategory";
import {
  MAX_REPORT_DETAILS_LENGTH,
  REPORT_REASON_OPTIONS,
  blockModerationUser,
  moderationContactHref,
  submitModerationReport,
  type ModerationReportReason,
} from "../lib/moderation";

type BusyKey = string | null;
type PreviewDirection = "owned" | "received";
type SharePreviewState = { grant: ShareGrantSummary; direction: PreviewDirection };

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

function permissionIcon(grant: ShareGrantSummary): LucideIcon {
  if (grant.permissions.del) return Trash2;
  if (grant.permissions.edit) return Pencil;
  return Eye;
}

/** Previews are built from the same allow-listed payload as a recipient's view.
 * They never add a second route to private event fields. */
function sharePreviewEvent(event: Record<string, unknown>): ShareOfferPreviewEvent {
  return {
    id: String(event.id || ""),
    title: String(event.title || "Event"),
    ...(typeof event.category === "string" && event.category ? { category: event.category } : {}),
    ...(typeof event.color === "string" && event.color ? { color: event.color } : {}),
    date: String(event.date || ""),
    start: typeof event.start === "string" && event.start ? event.start : "00:00",
    end: typeof event.end === "string" && event.end ? event.end : "00:00",
    allDay: event.allDay === true,
    reminder: event.reminder === true,
    ...(event.cancelled === true ? { cancelled: true } : {}),
  };
}

function compareSharePreviewEvents(a: ShareOfferPreviewEvent, b: ShareOfferPreviewEvent): number {
  return a.date.localeCompare(b.date)
    || Number(b.allDay) - Number(a.allDay)
    || a.start.localeCompare(b.start)
    || a.title.localeCompare(b.title);
}

function formatSharedEventDate(value: string): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : null;
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(date)
    : value || "";
}

export default function PersonSheet({
  open,
  profile,
  connection,
  shares,
  sharingConfig,
  attentionShareIds = [],
  onClose,
  onChanged,
  onBlocked,
  onMessage,
  onReviewOffer,
  leaderboardDetail,
}: {
  open: boolean;
  profile: SocialProfile | null;
  connection?: SocialConnection | null;
  shares: { owned: ShareGrantSummary[]; received: ShareGrantSummary[] };
  sharingConfig: SharingConfig | null;
  attentionShareIds?: string[];
  onClose: () => void;
  onChanged: (options?: { dismiss?: boolean }) => void | Promise<void>;
  onBlocked?: (profile: SocialProfile, pairId: string) => void;
  onMessage?: (profile: SocialProfile) => void;
  onReviewOffer?: (grant: ShareGrantSummary) => void;
  leaderboardDetail?: LeaderboardAcademicDetail;
}) {
  const t = useT();
  const importJobs = useStore((s) => s.importJobs);
  const events = useStore((s) => s.events);
  const courses = useStore((s) => s.courses);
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
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pendingShareAction, setPendingShareAction] = useState<{ kind: "revoke" | "leave"; shareId: string } | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState<ModerationReportReason>("harassment");
  const [reportDetails, setReportDetails] = useState("");
  const [reportResult, setReportResult] = useState("");
  const [nicknameOpen, setNicknameOpen] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState("");
  const [sharePreview, setSharePreview] = useState<SharePreviewState | null>(null);
  const [challengeOpen, setChallengeOpen] = useState(false);
  const [challengeWindowDays, setChallengeWindowDays] = useState<3 | 7>(3);
  const [challengeCategoryKey, setChallengeCategoryKey] = useState("");
  const attentionShares = useMemo(() => new Set(attentionShareIds), [attentionShareIds]);
  /** A mutual, accepted connection — the only state in which messaging/sharing is real. */
  const isAcceptedFriend = connection?.status === "accepted";

  const contactNickname = profile ? contactNicknames[profile.uid] || "" : "";
  useEffect(() => {
    setNicknameDraft(contactNickname);
    setNicknameOpen(false);
  }, [profile?.uid, contactNickname]);

  useEffect(() => {
    setSharePreview(null);
    setChallengeOpen(false);
    setChallengeWindowDays(3);
    setChallengeCategoryKey("");
  }, [profile?.uid]);

  const outgoing = useMemo(
    () => profile ? shares.owned.filter((grant) => grant.status === "active" && grant.audience.uids.includes(profile.uid)) : [],
    [profile, shares.owned],
  );
  const incoming = useMemo(
    () => profile ? shares.received.filter((grant) => grant.status === "active" && grant.ownerUid === profile.uid) : [],
    [profile, shares.received],
  );
  const directOutgoing = useMemo(() => outgoing.filter((grant) => grant.audience.type === "user"), [outgoing]);
  const directIncoming = useMemo(() => incoming.filter((grant) => grant.audience.type === "user"), [incoming]);
  const challengeCategories = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const course of courses) {
      const category = leaderboardCategoryForCourse(course);
      const key = courseCategoryKey(category || undefined);
      if (key && category) byKey.set(key, `${category.subject} · ${category.level}`);
    }
    return [...byKey.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [courses]);

  const previewEvents = useMemo(() => {
    if (!sharePreview) return [];
    if (sharePreview.direction === "owned") {
      const filter = (sharePreview.grant.filter && typeof sharePreview.grant.filter === "object"
        ? sharePreview.grant.filter
        : {}) as ShareFilter;
      return projectEventsForShare(events, filter).events
        .map((event) => sharePreviewEvent(event))
        .sort(compareSharePreviewEvents);
    }
    return Object.values(sharedEvents)
      .filter((event) => event.shareId === sharePreview.grant.shareId)
      .map((event) => sharePreviewEvent(event as unknown as Record<string, unknown>))
      .sort(compareSharePreviewEvents);
  }, [events, sharePreview, sharedEvents]);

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

  const run = async (key: string, fn: () => Promise<void>, options: { dismiss?: boolean } = {}) => {
    setBusy(key);
    setToast("");
    try {
      await fn();
      await onChanged(options);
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
    if (!confirmRemove) {
      setConfirmRemove(true);
      haptics.warning();
      return;
    }
    void run("remove", async () => {
      for (const grant of directOutgoing) await revokeShare(grant.shareId);
      for (const grant of directIncoming) await leaveShare(grant.shareId);
      await respondSocialConnection(connection.pairId, "remove");
      setConfirmRemove(false);
    });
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
      setReportResult(t("ui.reportSent"));
      haptics.success();
    } catch {
      setReportResult(t("ui.reportFailed"));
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

  const sendChallenge = () => {
    void run("challenge", async () => {
      await proposeChallenge({
        toUid: profile.uid,
        windowDays: challengeWindowDays,
        ...(challengeCategoryKey ? { categoryKey: challengeCategoryKey } : {}),
      });
      setChallengeOpen(false);
      setToast(t("people.challenge.sent"));
    }, { dismiss: false });
  };

  const refreshShare = (grant: ShareGrantSummary, direction: PreviewDirection) => {
    void run(`refresh:${direction}:${grant.shareId}`, async () => {
      if (direction === "owned") {
        // The server projects and diffs by the original event id, so a retry
        // repairs the recipient's view without creating another event.
        await sendShareUpdate(grant.shareId, events);
      } else {
        // Received events are isolated in the shared-event store; reloading only
        // replaces this projection and preserves any native-calendar linkage.
        await refreshSharedEventsNow();
      }
    }, { dismiss: false });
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

          {attentionShareIds.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={spring}
              className="rounded-[15px] px-3.5 py-3 flex items-center gap-3"
              style={{ background: "color-mix(in srgb, var(--accent) 11%, var(--bg-soft))", border: "1px solid color-mix(in srgb, var(--accent) 32%, var(--card-border))" }}
            >
              <div className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
                <RefreshCw size={16} color="var(--accent-soft)" />
              </div>
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold">
                  {attentionShareIds.length === 1 ? t("people.activity.share") : t("people.activity.shares", { n: attentionShareIds.length })}
                </div>
                <div className="text-[11.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("people.activity.openUpdatedShare")}</div>
              </div>
            </motion.div>
          )}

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
                    <Tap haptic="medium" onClick={saveNickname} className="min-h-9 px-3 rounded-[11px] text-[12px] font-semibold" style={{ background: "var(--accent-control)", color: "#fff" }}>{t("common.save")}</Tap>
                  </div>
                </div>
              </div>
            )}
          </div>

          {leaderboardDetail && (
            <div className="rounded-[18px] p-4 space-y-3" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
              <div className="flex items-center gap-2">
                <GraduationCap size={17} color="var(--accent-soft)" />
                <div className="text-[14px] font-semibold">{t("ui.academicDetail")}</div>
                <span className="ml-auto text-[10px] font-bold" style={{ color: "var(--text-dim)" }}>{t("person.sharedByUser")}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl p-2 text-center" style={{ background: "var(--fill)" }}><div className="text-[17px] font-bold tabular-nums">{leaderboardDetail.avgGrade ?? "—"}{leaderboardDetail.avgGrade != null ? "%" : ""}</div><div className="text-[9.5px]" style={{ color: "var(--text-dim)" }}>{t("ui.average")}</div></div>
                <div className="rounded-xl p-2 text-center" style={{ background: "var(--fill)" }}><div className="text-[17px] font-bold tabular-nums">{leaderboardDetail.gpa?.toFixed(2) ?? "—"}</div><div className="text-[9.5px]" style={{ color: "var(--text-dim)" }}>GPA</div></div>
                <div className="rounded-xl p-2 text-center" style={{ background: "var(--fill)" }}><div className="text-[11px] font-bold leading-tight">{leaderboardDetail.topCategory || "—"}</div><div className="text-[9.5px] mt-1" style={{ color: "var(--text-dim)" }}>{t("ui.topCategory")}</div></div>
              </div>
              <div>
                <div className="text-[10.5px] uppercase tracking-wide font-bold mb-2" style={{ color: "var(--text-dim)" }}>{t("ui.fullEarnedBadges", { count: leaderboardDetail.badges.length })}</div>
                {leaderboardDetail.badges.length ? (
                  <div className="grid gap-1.5 max-h-56 overflow-y-auto no-scrollbar">
                    {leaderboardDetail.badges.map((badge) => (
                      <div key={badge.id} className="rounded-xl px-3 py-2 flex items-center gap-2" style={{ background: "var(--fill)" }}>
                        <Trophy size={13} color="#fbbf24" className="shrink-0" />
                        <span className="text-[11.5px] font-semibold flex-1 min-w-0 truncate">{badgeLabel(badge)}</span>
                        <span className="text-[9.5px] shrink-0" style={{ color: "var(--text-dim)" }}>{new Date(badge.earnedAt).toLocaleDateString()}</span>
                      </div>
                    ))}
                  </div>
                ) : <div className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>{t("person.noBadges")}</div>}
              </div>
            </div>
          )}

          {/* Relationship gating. This sheet also opens from the leaderboard, where the
              person is a stranger and no `connection` is passed at all — messaging or
              opening a share composer for someone who never accepted a request is not a
              real capability, so those actions are hidden rather than offered and then
              failing. Report and Block are deliberately NOT gated: being able to report
              or block a stranger you just found on a leaderboard is exactly when those
              matter most. Remove stays available for any existing connection (including
              a pending request) so an outgoing request can still be withdrawn. */}
          <div className="grid grid-cols-3 min-[520px]:grid-cols-6 gap-2">
            {isAcceptedFriend && (
              <ActionButton icon={MessageCircle} label={t("people.action.message")} onClick={message} />
            )}
            {isAcceptedFriend && (
              <ActionButton icon={Share2} label={t("people.action.share")} onClick={() => { setEditingGrant(null); setShareOpen(true); }} />
            )}
            {isAcceptedFriend && (
              <ActionButton icon={Swords} label={t("people.challenge.action")} onClick={() => { setChallengeOpen(true); haptics.selection(); }} busy={busy === "challenge"} />
            )}
            {!!connection && (
              <ActionButton icon={UserMinus} label={t("people.action.remove")} onClick={remove} busy={busy === "remove"} />
            )}
            <ActionButton icon={Flag} label={t("person.report")} onClick={openReport} danger />
            <ActionButton icon={Ban} label={t("people.action.block")} onClick={block} busy={busy === "block"} danger />
          </div>

          {confirmRemove && (
            <div role="alert" className="rounded-[16px] p-3 flex items-center gap-2" style={{ background: "color-mix(in srgb, #ff5c5c 12%, transparent)", border: "1px solid color-mix(in srgb, #ff5c5c 24%, transparent)" }}>
              <div className="min-w-0 flex-1 text-[12px] font-semibold" style={{ color: "#ff8f9b" }}>
                Remove this connection? {directOutgoing.length + directIncoming.length > 0
                  ? `${directOutgoing.length + directIncoming.length} direct calendar share(s) will end. Group shares stay active.`
                  : "You will need a new request to reconnect."}
              </div>
              <Tap haptic="light" onClick={() => setConfirmRemove(false)} className="px-3 py-2 rounded-[11px] text-[12px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{t("common.cancel")}</Tap>
              <Tap haptic="heavy" onClick={remove} className="px-3 py-2 rounded-[11px] text-[12px] font-semibold" style={{ background: "color-mix(in srgb, #ff5c5c 12%, transparent)", color: "#ff8f9b" }}>{t("people.action.remove")}</Tap>
            </div>
          )}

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
                  <div className="text-[14px] font-semibold">{t("person.report")}</div>
                  <div className="text-[11.5px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{t("person.reportNote")}</div>
                </div>
                <Tap haptic="light" onClick={() => setReporting(false)} ariaLabel={t("common.closeReport")} className="w-7 h-7 rounded-full flex items-center justify-center shrink-0"><X size={14} /></Tap>
              </div>
              <select value={reportReason} onChange={(event) => setReportReason(event.target.value as ModerationReportReason)} aria-label={t("safety.reasonAria")} className="w-full rounded-[13px] px-3 py-2.5 text-[13px] outline-none" style={{ background: "var(--fill)", color: "var(--text)", border: "1px solid var(--card-border)" }}>
                {REPORT_REASON_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
              <textarea value={reportDetails} onChange={(event) => setReportDetails(event.target.value)} maxLength={MAX_REPORT_DETAILS_LENGTH} rows={3} aria-label={t("safety.detailsAria")} placeholder={t("safety.optionalContextPh")} className="w-full rounded-[13px] px-3 py-2.5 text-[13px] outline-none resize-none" style={{ background: "var(--fill)", color: "var(--text)", border: "1px solid var(--card-border)" }} />
              {reportResult && <div className="text-[12px] font-semibold" style={{ color: reportResult === t("ui.reportSent") ? "var(--accent-soft)" : "#ff8f9b" }}>{reportResult}</div>}
              <div className="flex items-center justify-between gap-2">
                <a href={moderationContactHref()} className="min-h-9 flex items-center gap-1.5 text-[11.5px] font-semibold" style={{ color: "var(--accent-soft)" }}><Mail size={13} /> {t("ui.safetySupport")}</a>
                {reportResult !== t("ui.reportSent") && <Tap haptic="medium" disabled={busy === "report"} onClick={() => void report()} className="px-3 py-2 rounded-[12px] text-[12.5px] font-semibold" style={{ background: "var(--accent-control)", color: "#fff" }}>{busy === "report" ? <Spinner size={13} /> : t("common.sendReport")}</Tap>}
              </div>
            </div>
          )}

          {toast && <div className="text-[12px] font-semibold text-center" style={{ color: [t("people.chat.comingSoon"), t("people.share.linkCopied"), t("people.share.icsCopied"), t("people.nickname.saved"), t("people.nickname.resetDone")].includes(toast) ? "var(--accent-soft)" : "#ff8f9b" }}>{toast}</div>}

          {/* Sharing state is only meaningful for an accepted connection. For a stranger
              opened from the leaderboard these would render "You are not sharing anything
              with them yet", implying a capability that does not exist until they connect.
              Still shown if any grant exists, so an in-flight share is never hidden. */}
          {(isAcceptedFriend || outgoing.length > 0 || incoming.length > 0) && (<>
          <GrantSection title={t("people.sheet.outgoing")} empty={t("people.sheet.outgoingEmpty")}>
            {outgoing.map((grant) => (
              <GrantCard key={grant.shareId} grant={grant} title={displayName} summary={formatShareFilterSummary((grant.filter || {}) as ShareFilter, importJobs, t)}>
                <Badge icon={RefreshCw} tone={grant.autoSync ? "accent" : "neutral"}>{grant.autoSync ? t("people.badge.autoSyncing") : t("people.badge.manualSnapshot")}</Badge>
                <Badge icon={permissionIcon(grant)} tone={grant.permissions.edit || grant.permissions.del ? "accent" : "neutral"}>{permissionLabel(grant, t)}</Badge>
                <Badge icon={CalendarDays}>{t("people.badge.eventsShared", { n: grant.eventCount })}</Badge>
                <div className="flex gap-2 mt-3 w-full">
                  <PrimaryAction icon={CalendarDays} label={t("people.share.viewEvents")} onClick={() => { setSharePreview({ grant, direction: "owned" }); haptics.selection(); }} />
                  <PrimaryAction icon={SlidersHorizontal} label={t("people.share.editScope")} onClick={() => { setEditingGrant(grant); setShareOpen(true); }} />
                </div>
                <div className="flex items-center justify-between mt-2 w-full">
                  <div className="flex items-center gap-1.5">
                    <IconAction icon={RefreshCw} label={t("people.share.refresh")} busy={busy === `refresh:owned:${grant.shareId}`} onClick={() => refreshShare(grant, "owned")} />
                    <IconAction icon={Link2} label={t("people.share.copyLink")} busy={busy === `link:${grant.shareId}:invite`} onClick={() => void copyLink(grant.shareId, "invite")} />
                    {/* ICS subscribe link is a Pro feature — shown whenever the feature is
                        enabled so a non-Pro user taps into the coherent Pro paywall. */}
                    {sharingConfig?.sharing.icsFeed && <IconAction icon={Link2} label={t("people.share.copyIcs")} busy={busy === `link:${grant.shareId}:ics`} onClick={() => { if (tier === "pro") { void copyLink(grant.shareId, "ics"); } else { haptics.warning(); setPaywall("pro"); } }} />}
                  </div>
                  {pendingShareAction?.kind === "revoke" && pendingShareAction.shareId === grant.shareId ? (
                    <div role="alert" className="flex items-center gap-1.5">
                      <DangerLink label={t("common.cancel")} onClick={() => setPendingShareAction(null)} />
                      <DangerLink label={t("people.share.revoke")} busy={busy === `revoke:${grant.shareId}`} onClick={() => void run(`revoke:${grant.shareId}`, async () => { await revokeShare(grant.shareId); setPendingShareAction(null); })} />
                    </div>
                  ) : (
                    <DangerLink label={t("people.share.revoke")} busy={busy === `revoke:${grant.shareId}`} onClick={() => { setPendingShareAction({ kind: "revoke", shareId: grant.shareId }); haptics.warning(); }} />
                  )}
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
                <GrantCard
                  key={grant.shareId}
                  grant={grant}
                  title={grant.groupName || socialProfileNameForViewer(grant.ownerProfile || profile, contactNicknames, displayName)}
                  summary={formatShareFilterSummary((grant.filter || {}) as ShareFilter, importJobs, t)}
                  attention={attentionShares.has(grant.shareId)}
                >
                  {attentionShares.has(grant.shareId) && <Badge icon={RefreshCw} tone="accent">{t("people.activity.updated")}</Badge>}
                  {pending && <Badge icon={Eye}>{t("people.shareOffer.pending")}</Badge>}
                  {!pending && <Badge icon={permissionIcon(grant)} tone={grant.permissions.edit || grant.permissions.del ? "accent" : "neutral"}>{permissionLabel(grant, t)}</Badge>}
                  <Badge icon={CalendarDays}>{t("people.badge.eventsShared", { n: grant.eventCount })}</Badge>
                  {hiddenEventKeys.length > 0 && (
                    <div className="mt-2 w-full">
                      <PrimaryAction
                        icon={Eye}
                        label={t("people.share.unhideEvents", { n: hiddenEventKeys.length })}
                        onClick={() => { hiddenEventKeys.forEach((key) => toggleShareHidden("event", key, false)); haptics.selection(); }}
                      />
                    </div>
                  )}
                  {pending ? (
                    <div className="mt-3 w-full">
                      <PrimaryAction icon={Eye} label={t("people.shareOffer.review")} onClick={() => { haptics.selection(); onReviewOffer?.(grant); }} />
                    </div>
                  ) : (
                    <>
                      <div className="flex gap-2 mt-3 w-full">
                        <PrimaryAction icon={CalendarDays} label={t("people.share.viewEvents")} onClick={() => { setSharePreview({ grant, direction: "received" }); haptics.selection(); }} />
                        <PrimaryAction icon={hidden ? Eye : EyeOff} label={hidden ? t("people.share.show") : t("people.share.hide")} onClick={() => { toggleShareHidden("share", grant.shareId, !hidden); haptics.selection(); }} />
                      </div>
                      <div className="flex items-center justify-between mt-2 w-full">
                        <IconAction icon={RefreshCw} label={t("people.share.refresh")} busy={busy === `refresh:received:${grant.shareId}`} onClick={() => refreshShare(grant, "received")} />
                        {pendingShareAction?.kind === "leave" && pendingShareAction.shareId === grant.shareId ? (
                          <div role="alert" className="flex items-center gap-1.5">
                            <DangerLink label={t("common.cancel")} onClick={() => setPendingShareAction(null)} />
                            <DangerLink label={t("people.share.leave")} busy={busy === `leave:${grant.shareId}`} onClick={() => void run(`leave:${grant.shareId}`, async () => { await leaveShare(grant.shareId); setPendingShareAction(null); })} />
                          </div>
                        ) : (
                          <DangerLink label={t("people.share.leave")} busy={busy === `leave:${grant.shareId}`} onClick={() => { setPendingShareAction({ kind: "leave", shareId: grant.shareId }); haptics.warning(); }} />
                        )}
                      </div>
                    </>
                  )}
                </GrantCard>
              );
            })}
          </GrantSection>
          </>)}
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
      <Sheet open={challengeOpen} onClose={() => setChallengeOpen(false)} title={t("people.challenge.title")}>
        <div className="space-y-4 pb-2">
          <div className="rounded-[16px] p-3.5" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
            <div className="flex items-center gap-2">
              <Swords size={17} color="var(--accent-soft)" />
              <div className="text-[14px] font-semibold">{t("people.challenge.headToHead")}</div>
            </div>
            <div className="text-[12px] leading-relaxed mt-1.5" style={{ color: "var(--text-dim)" }}>
              {t("people.challenge.explainer", { name: displayName })}
            </div>
          </div>

          <div>
            <div className="text-[10.5px] uppercase tracking-[0.14em] font-semibold mb-2 px-1" style={{ color: "var(--text-dim)" }}>{t("people.challenge.duration")}</div>
            <div className="grid grid-cols-2 gap-2">
              {([3, 7] as const).map((days) => (
                <Tap
                  key={days}
                  haptic="selection"
                  onClick={() => setChallengeWindowDays(days)}
                  className="min-h-12 rounded-[14px] text-[13px] font-semibold"
                  style={{
                    background: challengeWindowDays === days ? "var(--accent-control)" : "var(--fill)",
                    color: challengeWindowDays === days ? "#fff" : "var(--text)",
                    border: "1px solid var(--card-border)",
                  }}
                >
                  {t("people.challenge.days", { n: days })}
                </Tap>
              ))}
            </div>
          </div>

          <label className="block text-[10.5px] uppercase tracking-[0.14em] font-semibold px-1" style={{ color: "var(--text-dim)" }}>
            {t("people.challenge.category")}
            <select
              value={challengeCategoryKey}
              onChange={(event) => setChallengeCategoryKey(event.target.value)}
              className="mt-2 w-full rounded-[14px] px-3 py-3 text-[13px] outline-none normal-case tracking-normal"
              style={{ background: "var(--fill)", color: "var(--text)", border: "1px solid var(--card-border)" }}
            >
              <option value="">{t("people.challenge.allSources")}</option>
              {challengeCategories.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>

          <Tap
            haptic="medium"
            disabled={busy === "challenge"}
            onClick={sendChallenge}
            className="w-full min-h-12 rounded-[15px] flex items-center justify-center gap-2 text-[13.5px] font-semibold"
            style={{ background: "var(--accent-control)", color: "#fff" }}
          >
            {busy === "challenge" ? <Spinner size={15} /> : <Swords size={16} />}
            {t("people.challenge.send")}
          </Tap>
        </div>
      </Sheet>
      <Sheet open={!!sharePreview} onClose={() => setSharePreview(null)} title={t("people.share.eventsTitle")}>
        {sharePreview && (
          <div className="space-y-4 pb-2">
            <div className="rounded-[16px] p-3" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 13%, transparent)", color: "var(--accent-soft)" }}>
                  <CalendarDays size={16} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold truncate">{sharePreview.direction === "owned" ? displayName : sharePreview.grant.groupName || socialProfileNameForViewer(sharePreview.grant.ownerProfile || profile, contactNicknames, displayName)}</div>
                  <div className="text-[11.5px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{t("people.share.previewCurrent")}</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 mt-3">
                <Badge icon={CalendarDays}>{t("people.share.previewCount", { n: previewEvents.length })}</Badge>
                <Badge icon={permissionIcon(sharePreview.grant)} tone={sharePreview.grant.permissions.edit || sharePreview.grant.permissions.del ? "accent" : "neutral"}>{permissionLabel(sharePreview.grant, t)}</Badge>
                <Badge icon={RefreshCw} tone={sharePreview.grant.autoSync ? "accent" : "neutral"}>{sharePreview.grant.autoSync ? t("people.badge.autoSyncing") : t("people.badge.manualSnapshot")}</Badge>
              </div>
            </div>

            <div className="space-y-4">
              {Object.entries(previewEvents.reduce<Record<string, ShareOfferPreviewEvent[]>>((groups, event) => {
                (groups[event.date] ||= []).push(event);
                return groups;
              }, {})).map(([date, dateEvents]) => (
                <section key={date}>
                  <div className="text-[10.5px] uppercase tracking-[0.14em] font-semibold mb-2 px-1" style={{ color: "var(--text-dim)" }}>{formatSharedEventDate(date)}</div>
                  <div className="space-y-2">
                    {dateEvents.map((event) => (
                      <motion.div key={event.id} layout transition={spring} className="rounded-[15px] px-3 py-2.5 flex items-center gap-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                        <span className="w-1.5 min-h-10 self-stretch rounded-full shrink-0" style={{ background: resolveEventColor(event, "var(--accent)") }} />
                        <div className="min-w-0 flex-1">
                          <div className="text-[13.5px] font-semibold truncate">{event.title}</div>
                          <div className="text-[11.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>
                            {event.reminder ? t("people.shareOffer.reminder") : event.allDay ? t("people.shareOffer.allDay") : `${event.start} - ${event.end}`}
                            {event.cancelled ? ` · ${t("people.shareOffer.cancelled")}` : ""}
                          </div>
                        </div>
                        {event.category && <span className="text-[10.5px] font-semibold max-w-20 truncate" style={{ color: "var(--text-dim)" }}>{event.category}</span>}
                      </motion.div>
                    ))}
                  </div>
                </section>
              ))}
              {!previewEvents.length && <div className="rounded-[15px] px-4 py-7 text-center text-[12.5px] leading-relaxed" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>{t("people.share.previewEmpty")}</div>}
            </div>

            <div className="rounded-[16px] p-3" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
              <div className="text-[12.5px] font-semibold">{t("people.share.reloadTitle")}</div>
              <div className="text-[11.5px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>{t("people.share.reloadSub")}</div>
              <div className="mt-3">
                <MiniButton
                  icon={RefreshCw}
                  label={t("people.share.refresh")}
                  busy={busy === `refresh:${sharePreview.direction}:${sharePreview.grant.shareId}`}
                  onClick={() => refreshShare(sharePreview.grant, sharePreview.direction)}
                />
              </div>
            </div>
          </div>
        )}
      </Sheet>
      <Paywall open={!!paywall} onClose={() => setPaywall(null)} highlight={paywall || "pro"} source="people_person_sheet" context="icsFeed" />
    </>
  );
}

function ActionButton({ icon: Icon, label, onClick, busy, danger }: { icon: LucideIcon; label: string; onClick: () => void; busy?: boolean; danger?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="min-h-[62px] rounded-[16px] p-2 flex flex-col items-center justify-center gap-1 text-[10.5px] font-semibold text-center" style={{ background: danger ? "color-mix(in srgb, #ff5c5c 12%, transparent)" : "var(--fill)", color: danger ? "#ff8f9b" : "var(--text)", border: "1px solid var(--card-border)" }}>
      {busy ? <Spinner size={16} /> : <Icon size={17} color={danger ? "#ff8f9b" : "var(--accent-soft)"} />}
      <span className="leading-tight break-words max-w-full">{label}</span>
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

function GrantCard({ title, summary, children, attention = false }: { grant: ShareGrantSummary; title: string; summary: string; children: React.ReactNode; attention?: boolean }) {
  return (
    <motion.div
      layout
      initial={attention ? { opacity: 0.8, y: 4 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={spring}
      className="rounded-[18px] p-3.5"
      style={{
        background: attention ? "color-mix(in srgb, var(--accent) 8%, var(--bg-soft))" : "var(--bg-soft)",
        border: attention ? "1px solid color-mix(in srgb, var(--accent) 40%, var(--card-border))" : "1px solid var(--card-border)",
      }}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="w-7 h-7 rounded-full flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)" }}>
          <Share2 size={13} color="var(--accent-soft)" />
        </span>
        <div className="text-[14.5px] font-semibold truncate">{title}</div>
      </div>
      <div className="text-[12px] mt-1.5 pl-9 leading-snug" style={{ color: "var(--text-dim)" }}>{summary}</div>
      <div className="flex flex-wrap gap-1.5 mt-2.5 pl-9">{children}</div>
    </motion.div>
  );
}

/** Tone communicates meaning at a glance: "accent" for a stronger/live state (auto-sync
 *  on, edit access granted), "neutral" for the passive default (manual snapshot,
 *  view-only, a plain count) — so the badge row reads instead of being a wall of
 *  identical gray pills. */
function Badge({ icon: Icon, tone = "neutral", children }: { icon?: LucideIcon; tone?: "accent" | "neutral"; children: React.ReactNode }) {
  const accent = tone === "accent";
  return (
    <span
      className="inline-flex items-center gap-1 pl-1.5 pr-2 py-1 rounded-full text-[10.5px] font-semibold"
      style={{ background: accent ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--fill)", color: accent ? "var(--accent-soft)" : "var(--text-dim)" }}
    >
      {Icon && <Icon size={11} />}
      {children}
    </span>
  );
}

/** The one or two most-used actions on a share card — full label, equal-weight pill,
 *  side by side. Kept to two per row so nothing truncates. */
function PrimaryAction({ icon: Icon, label, onClick, busy }: { icon: LucideIcon; label: string; onClick: () => void; busy?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="flex-1 min-h-11 px-3 py-2 rounded-2xl flex items-center justify-center gap-1.5 text-[12.5px] font-semibold" style={{ background: "var(--fill)", color: "var(--text)", border: "1px solid var(--card-border)" }}>
      {busy ? <Spinner size={14} /> : <Icon size={15} color="var(--accent-soft)" />}
      <span className="truncate">{label}</span>
    </Tap>
  );
}

/** Low-frequency utility actions (refresh, copy a link) as icon-only circles instead
 *  of full labeled buttons — self-explanatory from the icon, and avoids the
 *  long-label truncation ("Copy calendar feed link…") a text button would have here. */
function IconAction({ icon: Icon, label, onClick, busy }: { icon: LucideIcon; label: string; onClick: () => void; busy?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} ariaLabel={label} title={label} className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      {busy ? <Spinner size={13} /> : <Icon size={14} color="var(--accent-soft)" />}
    </Tap>
  );
}

/** A destructive action (revoke/leave) reads as more serious when it's de-emphasized,
 *  not given the same visual weight as the primary actions — a plain red text link,
 *  not another filled box the same size as everything else. */
function DangerLink({ label, onClick, busy }: { label: string; onClick: () => void; busy?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="min-h-9 px-2 flex items-center gap-1 text-[12px] font-semibold" style={{ color: "#ff8f9b" }}>
      {busy ? <Spinner size={12} /> : null}
      <span>{label}</span>
    </Tap>
  );
}

function MiniButton({ icon: Icon, label, onClick, busy, danger }: { icon: LucideIcon; label: string; onClick: () => void; busy?: boolean; danger?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="min-h-10 px-3 py-2 rounded-[14px] flex items-center justify-center gap-1.5 text-[12px] font-semibold" style={{ background: danger ? "color-mix(in srgb, #ff5c5c 12%, transparent)" : "transparent", color: danger ? "#ff8f9b" : "var(--text)", border: "1px solid var(--card-border)" }}>
      {busy ? <Spinner size={14} /> : <Icon size={14} color={danger ? "#ff8f9b" : "var(--accent-soft)"} />}
      <span className="truncate">{label}</span>
    </Tap>
  );
}
