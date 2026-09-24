import { useCallback, useEffect, useRef, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { ChevronDown, ChevronRight, Copy, Crown, Flag, LogOut, Mail, MessageCircle, Pencil, ShieldCheck, Trash2, UserMinus, UserPlus, UsersRound, X } from "lucide-react";
import { motion } from "motion/react";
import Portal from "./Portal";
import { Spinner, Tap, spring } from "./ui";
import Paywall from "./Paywall";
import { addGroupMember, createGroup, createGroupInvite, disbandGroup, fetchMyGroups, joinGroup, kickGroupMember, leaveGroup, updateGroup, type Group } from "../lib/groups";
import { cachedPeopleHubData, fetchPeopleHubData } from "../lib/peopleHub";
import { friendlyApiError, upgradeTierFromError } from "../lib/apiErrors";
import { haptics } from "../lib/haptics";
import { copyTextToClipboard } from "../lib/clipboard";
import { useStore } from "../lib/store";
import type { SocialConnection } from "../lib/types";
import type { PeopleChatActivity } from "../lib/peopleActivity";
import { useT } from "../lib/useT";
import { watchCloudUser } from "../lib/cloudSync";
import { startVisiblePolling } from "../lib/visiblePolling";
import { socialProfileNameForViewer } from "../lib/userFacingText";
import { auth, authenticatedFirestoreSubscription, db } from "../lib/firebase";
import {
  MAX_REPORT_DETAILS_LENGTH,
  REPORT_REASON_OPTIONS,
  acceptCommunityConduct,
  hasAcceptedCommunityConduct,
  moderationContactHref,
  preflightSocialPost,
  submitModerationReport,
  type ModerationReportReason,
} from "../lib/moderation";

type BusyKey = string | null;

function groupActionErrorMessage(error: unknown, t: (key: string, vars?: Record<string, string | number>) => string): string {
  return friendlyApiError(error, t);
}

function sameGroups(current: Group[], next: Group[]): boolean {
  if (current === next) return true;
  if (current.length !== next.length) return false;
  return current.every((group, index) => JSON.stringify(group) === JSON.stringify(next[index]));
}

export default function GroupsSection({
  onMessage,
  activityByGroupId = new Map(),
}: {
  onMessage?: (group: Group) => void;
  activityByGroupId?: Map<string, PeopleChatActivity>;
}) {
  const t = useT();
  const tier = useStore((s) => s.tier);
  const contactNicknames = useStore((s) => s.contactNicknames);
  const canCreateGroup = tier === "plus" || tier === "pro";
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [groups, setGroups] = useState<Group[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyKey>(null);
  const [error, setError] = useState("");
  const [paywall, setPaywall] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinToken, setJoinToken] = useState("");
  const [inviteUrl, setInviteUrl] = useState<{ groupId: string; url: string } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editPhotoRef, setEditPhotoRef] = useState("");
  const [addingId, setAddingId] = useState<string | null>(null);
  const [connections, setConnections] = useState<SocialConnection[]>(cachedPeopleHubData()?.connections || []);
  const [conductOpen, setConductOpen] = useState(false);
  const [conductChecked, setConductChecked] = useState(false);
  const [conductBusy, setConductBusy] = useState(false);
  const [conductError, setConductError] = useState("");
  const [reportGroupId, setReportGroupId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState<ModerationReportReason>("harassment");
  const [reportDetails, setReportDetails] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportResult, setReportResult] = useState("");
  const [pendingDestructiveAction, setPendingDestructiveAction] = useState<{ kind: "kick" | "leave" | "disband"; groupId: string; uid?: string; label: string } | null>(null);
  const conductAcceptedRef = useRef(hasAcceptedCommunityConduct(auth?.currentUser?.uid || ""));
  const pendingConductActionRef = useRef<(() => void) | null>(null);
  const totalUnread = [...activityByGroupId.values()].reduce((sum, activity) => sum + activity.unread, 0);
  const loadVersion = useRef(0);
  const groupsRef = useRef(groups);
  groupsRef.current = groups;

  const load = useCallback(async (silent = false) => {
    const uid = auth?.currentUser?.uid;
    const version = ++loadVersion.current;
    if (!uid) return false;
    if (!silent) setLoading(true);
    if (!silent) setError("");
    try {
      const nextGroups = await fetchMyGroups();
      if (uid !== auth?.currentUser?.uid || version !== loadVersion.current) return false;
      const changed = !sameGroups(groupsRef.current, nextGroups);
      groupsRef.current = nextGroups;
      setGroups((current) => sameGroups(current, nextGroups) ? current : nextGroups);
      setLoaded(true);
      return changed;
    } catch {
      if (!silent && version === loadVersion.current) setError(t("people.groups.loadFailed"));
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (!open) return;
    let unsubGroups: (() => void) | null = null;
    const poll = startVisiblePolling(() => load(true), { minMs: 30_000, maxMs: 5 * 60_000, immediate: false });
    const unsubUser = watchCloudUser((user) => {
      loadVersion.current++;
      groupsRef.current = [];
      setGroups([]);
      setLoaded(false);
      setLoading(!!user?.uid);
      setConnections(cachedPeopleHubData()?.connections || []);
      if (user?.uid) conductAcceptedRef.current = hasAcceptedCommunityConduct(user.uid);
      unsubGroups?.();
      unsubGroups = null;
      if (user?.uid) poll.trigger();
      const firestore = db;
      if (!firestore || !user?.uid) return;
      unsubGroups = authenticatedFirestoreSubscription(user.uid, () => {
        const mine = query(collection(firestore, "share_groups"), where("memberUids", "array-contains", user.uid));
        return onSnapshot(mine, () => poll.trigger(), (err) => {
          console.warn("[groups] realtime listener error", err);
        });
      });
    });
    return () => {
      loadVersion.current++;
      poll.stop();
      unsubGroups?.();
      unsubUser();
    };
  }, [open, load]);

  const requireConductAcceptance = (action: () => void): boolean => {
    const uid = auth?.currentUser?.uid || "";
    if (uid && (conductAcceptedRef.current || hasAcceptedCommunityConduct(uid))) {
      conductAcceptedRef.current = true;
      return true;
    }
    pendingConductActionRef.current = action;
    setConductChecked(false);
    setConductError("");
    setConductOpen(true);
    return false;
  };

  const confirmConduct = async () => {
    if (!conductChecked || conductBusy) return;
    setConductBusy(true);
    setConductError("");
    try {
      await acceptCommunityConduct(auth?.currentUser?.uid || "");
      conductAcceptedRef.current = true;
      const next = pendingConductActionRef.current;
      pendingConductActionRef.current = null;
      setConductOpen(false);
      next?.();
    } catch {
      setConductError("We couldn't record your agreement. Check your connection and try again.");
    } finally {
      setConductBusy(false);
    }
  };

  const screenGroupText = async (surface: "group_name" | "group_photo", text: string): Promise<boolean> => {
    try {
      const result = await preflightSocialPost({ surface, text });
      if (result.allowed) return true;
      setError("That group detail may break the Community Rules. Please revise it before posting.");
      haptics.warning();
      return false;
    } catch (error) {
      // Group create/update endpoints enforce the same rules authoritatively.
      console.warn("[moderation] group preflight unavailable; deferring to mutation check", error);
      return true;
    }
  };

  const submitCreate = async () => {
    const name = newName.trim();
    if (!name || busy) return;
    if (!requireConductAcceptance(() => void submitCreate())) return;
    setBusy("create");
    setError("");
    try {
      if (!(await screenGroupText("group_name", name))) return;
      await createGroup(name);
      setNewName("");
      setCreating(false);
      await load();
      haptics.success();
    } catch (err) {
      // Server can still reject if the client tier is stale — surface the same
      // coherent Plus paywall rather than a raw error.
      if (upgradeTierFromError(err)) { setCreating(false); setPaywall(true); haptics.warning(); return; }
      setError(friendlyApiError(err, t));
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const submitJoin = async () => {
    const token = joinToken.trim();
    if (!token || busy) return;
    setBusy("join");
    setError("");
    try {
      await joinGroup(token);
      setJoinToken("");
      setJoining(false);
      await load();
      haptics.success();
    } catch (err) {
      setError(friendlyApiError(err, t));
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const invite = async (groupId: string) => {
    setBusy(`invite:${groupId}`);
    setError("");
    try {
      const res = await createGroupInvite(groupId);
      setInviteUrl({ groupId, url: res.url });
      await copyTextToClipboard(res.url);
      haptics.success();
    } catch (err) {
      setError(friendlyApiError(err, t));
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const submitEdit = async (groupId: string) => {
    const name = editName.trim();
    if (!name || busy) return;
    if (!requireConductAcceptance(() => void submitEdit(groupId))) return;
    setBusy(`edit:${groupId}`);
    setError("");
    try {
      if (!(await screenGroupText("group_name", name))) return;
      if (editPhotoRef.trim() && !(await screenGroupText("group_photo", editPhotoRef.trim()))) return;
      await updateGroup(groupId, { name, photoRef: editPhotoRef.trim() || null });
      setEditingId(null);
      await load();
      haptics.success();
    } catch (err) {
      setError(friendlyApiError(err, t));
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const leave = async (groupId: string) => {
    setBusy(`leave:${groupId}`);
    try {
      await leaveGroup(groupId);
      await load();
      haptics.success();
    } catch {
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const disband = async (groupId: string) => {
    setBusy(`disband:${groupId}`);
    try {
      await disbandGroup(groupId);
      setExpandedId(null);
      await load();
      haptics.success();
    } catch {
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const kick = async (groupId: string, uid: string) => {
    setBusy(`kick:${groupId}:${uid}`);
    try {
      await kickGroupMember(groupId, uid);
      await load();
      haptics.success();
    } catch {
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const openAdd = async (groupId: string) => {
    setAddingId(groupId);
    setError("");
    try { setConnections((await fetchPeopleHubData()).connections); } catch { /* best-effort — picker keeps the last cached result */ }
  };

  const addMember = async (groupId: string, uid: string) => {
    setBusy(`add:${groupId}:${uid}`);
    try {
      await addGroupMember(groupId, uid);
      await load();
      haptics.success();
    } catch (err) {
      setError(groupActionErrorMessage(err, t));
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const openGroupReport = (groupId: string) => {
    setReportGroupId(groupId);
    setReportReason("harassment");
    setReportDetails("");
    setReportResult("");
    haptics.selection();
  };

  const reportGroup = async () => {
    if (!reportGroupId || reportBusy) return;
    setReportBusy(true);
    setReportResult("");
    try {
      await submitModerationReport({ type: "group", groupId: reportGroupId }, reportReason, reportDetails);
      setReportResult(t("ui.reportSent"));
      haptics.success();
    } catch {
      setReportResult(t("ui.reportFailed"));
      haptics.error();
    } finally {
      setReportBusy(false);
    }
  };

  return (
    <section>
      <Tap onClick={() => setOpen((v) => !v)} className="w-full rounded-[16px] p-3 flex items-center justify-between text-left" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
        <div className="flex items-center gap-2 min-w-0">
          <UsersRound size={16} color="var(--text-dim)" />
          <span className="text-[13px] font-semibold">{t("people.groups.title")}</span>
          {groups.length > 0 && <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-md" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{groups.length}</span>}
          {totalUnread > 0 && (
            <span className="min-w-5 h-5 px-1.5 rounded-full inline-flex items-center justify-center text-[10px] font-bold text-white" style={{ background: "#ff6675" }}>
              {totalUnread > 99 ? "99+" : totalUnread}
            </span>
          )}
        </div>
        <ChevronDown size={17} color="var(--text-dim)" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.18s ease" }} />
      </Tap>

      {open && (
        <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="mt-2 rounded-[16px] p-2 space-y-2" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
          {loading ? (
            <div className="flex items-center justify-center py-6"><Spinner /></div>
          ) : (
            <>
              {groups.length === 0 && (
                <div className="rounded-[16px] text-center p-4" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
                  <div className="font-semibold text-[14px]" style={{ color: "var(--text)" }}>{t("people.groups.emptyTitle")}</div>
                  <div className="text-[12px] mt-1">{t("people.groups.emptyBody")}</div>
                </div>
              )}

              {groups.map((group) => {
                const expanded = expandedId === group.groupId;
                const activity = activityByGroupId.get(group.groupId);
                return (
                  <div key={group.groupId} className="rounded-[16px] p-3" style={{ background: "var(--fill)" }}>
                    <Tap
                      onClick={() => activity && onMessage ? onMessage(group) : setExpandedId(expanded ? null : group.groupId)}
                      className="w-full flex items-center gap-3 text-left"
                    >
                      <div className="relative w-10 h-10 rounded-[12px] flex items-center justify-center shrink-0 overflow-visible text-[14px] font-semibold" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)" }}>
                        {group.photoRef ? (
                          <img src={group.photoRef} alt="" className="w-full h-full rounded-[12px] object-cover overflow-hidden" />
                        ) : (
                          group.name.trim().charAt(0).toUpperCase() || "G"
                        )}
                        {activity && <span className="absolute -right-1 -top-1 w-3 h-3 rounded-full border-2" style={{ background: "#ff6675", borderColor: "var(--fill)" }} />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] font-semibold truncate flex items-center gap-1.5">
                          {group.name}
                          {group.isOwner && <Crown size={12} color="var(--accent-soft)" />}
                        </div>
                        <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("people.groups.memberCount", { n: group.members.length })}</div>
                        {activity && (
                          <div className="inline-flex mt-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold" style={{ background: "color-mix(in srgb, #ff6675 11%, transparent)", color: "#ff6675" }}>
                            {groupActivityLabel(activity, t)}
                          </div>
                        )}
                      </div>
                      {activity && onMessage
                        ? <ChevronRight size={16} color="#ff6675" />
                        : <ChevronDown size={16} color="var(--text-dim)" style={{ transform: expanded ? "rotate(180deg)" : "none", transition: "transform 0.18s ease" }} />}
                    </Tap>

                    {expanded && (
                      <div className="mt-3 space-y-2">
                        {onMessage && (
                          <Tap
                            haptic="selection"
                            onClick={() => onMessage(group)}
                            className="w-full py-2.5 rounded-[14px] text-[12.5px] font-semibold text-center flex items-center justify-center gap-1.5"
                            style={{ background: "color-mix(in srgb, var(--accent) 13%, transparent)", color: "var(--accent-soft)", border: "1px solid color-mix(in srgb, var(--accent) 24%, transparent)" }}
                          >
                            <MessageCircle size={14} /> {t("people.action.message")}
                          </Tap>
                        )}
                        <Tap
                          haptic="light"
                          onClick={() => openGroupReport(group.groupId)}
                          className="w-full py-2.5 rounded-[14px] text-[12.5px] font-semibold text-center flex items-center justify-center gap-1.5"
                          style={{ background: "transparent", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}
                        >
                          <Flag size={13} /> Report group
                        </Tap>
                        {reportGroupId === group.groupId && (
                          <div className="rounded-[14px] p-3 space-y-2.5" style={{ background: "var(--fill-2)", border: "1px solid var(--card-border)" }}>
                            <div className="flex items-start gap-2">
                              <Flag size={15} color="#ff8f9b" className="mt-0.5 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <div className="text-[13.5px] font-semibold">{t("groups.report")}</div>
                                <div className="text-[11.5px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{t("groups.reportNote")}</div>
                              </div>
                              <Tap haptic="light" onClick={() => setReportGroupId(null)} ariaLabel={t("common.closeReport")} className="w-7 h-7 rounded-full flex items-center justify-center shrink-0"><X size={14} /></Tap>
                            </div>
                            <select value={reportReason} onChange={(event) => setReportReason(event.target.value as ModerationReportReason)} aria-label={t("safety.reasonAria")} className="w-full rounded-[12px] px-3 py-2.5 text-[13px] outline-none" style={{ background: "var(--fill)", color: "var(--text)", border: "1px solid var(--card-border)" }}>
                              {REPORT_REASON_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </select>
                            <textarea value={reportDetails} onChange={(event) => setReportDetails(event.target.value)} maxLength={MAX_REPORT_DETAILS_LENGTH} rows={3} aria-label={t("safety.detailsAria")} placeholder={t("safety.optionalContextPh")} className="w-full rounded-[12px] px-3 py-2.5 text-[13px] outline-none resize-none" style={{ background: "var(--fill)", color: "var(--text)", border: "1px solid var(--card-border)" }} />
                            {reportResult && <div className="text-[11.5px] font-semibold" style={{ color: reportResult === t("ui.reportSent") ? "var(--accent-soft)" : "#ff8f9b" }}>{reportResult}</div>}
                            <div className="flex items-center justify-between gap-2">
                              <a href={moderationContactHref()} className="min-h-9 flex items-center gap-1.5 text-[11.5px] font-semibold" style={{ color: "var(--accent-soft)" }}><Mail size={13} /> {t("ui.safetySupport")}</a>
                              {reportResult !== t("ui.reportSent") && <Tap haptic="medium" disabled={reportBusy} onClick={() => void reportGroup()} className="px-3 py-2 rounded-[11px] text-[12.5px] font-semibold" style={{ background: "var(--accent-control)", color: "#fff" }}>{reportBusy ? <Spinner size={13} /> : t("common.sendReport")}</Tap>}
                            </div>
                          </div>
                        )}
                        {group.members.map((member) => {
                          return (
                            <div key={member.uid} className="flex items-center gap-2.5 rounded-[12px] px-2.5 py-2" style={{ background: "var(--fill-2)" }}>
                              <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 overflow-hidden text-[12px] font-semibold" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)" }}>
                                {socialProfileNameForViewer(member.profile, contactNicknames, "F").trim().charAt(0).toUpperCase() || "F"}
                              </div>
                              <div className="min-w-0 flex-1 text-[13px] font-semibold truncate">
                                {socialProfileNameForViewer(member.profile, contactNicknames, t("people.profile.shareNameFallback"))}
                                {member.role === "owner" && <span className="ml-1.5 text-[10.5px] font-semibold" style={{ color: "var(--text-dim)" }}>{t("people.groups.owner")}</span>}
                              </div>
                              {group.isOwner && member.role !== "owner" && (
                                <Tap aria-label={`Remove ${socialProfileNameForViewer(member.profile, contactNicknames, "member")} from ${group.name}`} haptic="light" disabled={busy === `kick:${group.groupId}:${member.uid}`} onClick={() => { setPendingDestructiveAction({ kind: "kick", groupId: group.groupId, uid: member.uid, label: socialProfileNameForViewer(member.profile, contactNicknames, "this member") }); haptics.warning(); }} className="w-7 h-7 rounded-full flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, #ff5c5c 12%, transparent)" }}>
                                  {busy === `kick:${group.groupId}:${member.uid}` ? <Spinner size={12} /> : <UserMinus size={13} color="#ff8f9b" />}
                                </Tap>
                              )}
                            </div>
                          );
                        })}

                        {inviteUrl?.groupId === group.groupId && (
                          <div className="text-[11.5px] px-2.5 py-2 rounded-[11px] truncate" style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)", color: "var(--accent-soft)" }}>
                            {t("people.groups.inviteCopied")}
                          </div>
                        )}

                        {group.isOwner && editingId === group.groupId ? (
                          <div className="rounded-[14px] p-2.5 space-y-2" style={{ background: "var(--fill-2)" }}>
                            <input value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={40} placeholder={t("people.groups.namePlaceholder")}
                              className="w-full rounded-[13px] px-3 py-2 text-[13px] outline-none" style={{ background: "var(--fill)", color: "var(--text)" }} />
                            <input value={editPhotoRef} onChange={(e) => setEditPhotoRef(e.target.value)} placeholder={t("people.groups.photoPlaceholder")}
                              className="w-full rounded-[13px] px-3 py-2 text-[13px] outline-none" style={{ background: "var(--fill)", color: "var(--text)" }} />
                            <div className="grid grid-cols-2 gap-2">
                              <Tap haptic="light" onClick={() => setEditingId(null)} className="py-2 rounded-[11px] text-[12.5px] font-semibold text-center" style={{ background: "transparent", border: "1px solid var(--card-border)", color: "var(--text)" }}>
                                {t("common.back")}
                              </Tap>
                              <Tap haptic="medium" disabled={!editName.trim() || busy === `edit:${group.groupId}`} onClick={() => void submitEdit(group.groupId)} className="py-2 rounded-[11px] text-[12.5px] font-semibold text-center" style={{ background: "var(--accent-control)", color: "#fff" }}>
                                {busy === `edit:${group.groupId}` ? <Spinner size={13} /> : t("people.groups.save")}
                              </Tap>
                            </div>
                          </div>
                        ) : addingId === group.groupId ? (
                          <div className="rounded-[14px] p-2.5 space-y-1.5" style={{ background: "var(--fill-2)" }}>
                            <div className="flex items-center justify-between px-0.5 mb-0.5">
                              <span className="text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--text-dim)" }}>{t("people.groups.addFriend")}</span>
                              <Tap haptic="light" onClick={() => setAddingId(null)} className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"><X size={13} /></Tap>
                            </div>
                            {(() => {
                              const memberUids = new Set(group.members.map((m) => m.uid));
                              const candidates = connections.filter((c) => c.status === "accepted" && !memberUids.has(c.otherUid));
                              if (!candidates.length) {
                                return <div className="text-[12px] px-0.5 py-2" style={{ color: "var(--text-dim)" }}>{t("people.groups.noCandidates")}</div>;
                              }
                              return candidates.map((c) => (
                                <Tap
                                  key={c.otherUid}
                                  haptic="selection"
                                  disabled={busy === `add:${group.groupId}:${c.otherUid}`}
                                  onClick={() => void addMember(group.groupId, c.otherUid)}
                                  className="w-full flex items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-left"
                                  style={{ background: "var(--fill)" }}
                                >
                                  <div className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 overflow-hidden text-[11px] font-semibold" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)" }}>
                                    {socialProfileNameForViewer(c.profile, contactNicknames, "F").trim().charAt(0).toUpperCase() || "F"}
                                  </div>
                                  <div className="min-w-0 flex-1 text-[13px] font-semibold truncate">{socialProfileNameForViewer(c.profile, contactNicknames, t("people.profile.shareNameFallback"))}</div>
                                  {busy === `add:${group.groupId}:${c.otherUid}` ? <Spinner size={13} /> : <UserPlus size={14} color="var(--accent-soft)" />}
                                </Tap>
                              ));
                            })()}
                          </div>
                        ) : (
                          <div className="grid grid-cols-2 gap-2">
                            {group.isOwner && (
                              <>
                                <Tap haptic="light" onClick={() => void openAdd(group.groupId)} className="py-2.5 rounded-[14px] text-[12.5px] font-semibold text-center flex items-center justify-center gap-1.5" style={{ background: "transparent", border: "1px solid var(--card-border)", color: "var(--text)" }}>
                                  <UserPlus size={13} color="var(--accent-soft)" /> {t("people.groups.addFriend")}
                                </Tap>
                                <Tap haptic="light" onClick={() => { setEditingId(group.groupId); setEditName(group.name); setEditPhotoRef(group.photoRef || ""); }} className="py-2.5 rounded-[14px] text-[12.5px] font-semibold text-center flex items-center justify-center gap-1.5" style={{ background: "transparent", border: "1px solid var(--card-border)", color: "var(--text)" }}>
                                  <Pencil size={13} color="var(--accent-soft)" /> {t("people.groups.edit")}
                                </Tap>
                              </>
                            )}
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-2">
                          {group.isOwner && (
                            <Tap haptic="light" disabled={busy === `invite:${group.groupId}`} onClick={() => void invite(group.groupId)} className="py-2.5 rounded-[14px] text-[12.5px] font-semibold text-center flex items-center justify-center gap-1.5" style={{ background: "transparent", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
                              {busy === `invite:${group.groupId}` ? <Spinner size={13} /> : <Copy size={14} />} {t("people.groups.invite")}
                            </Tap>
                          )}
                          <Tap haptic="light" disabled={busy === `leave:${group.groupId}` || busy === `disband:${group.groupId}`}
                            onClick={() => { setPendingDestructiveAction({ kind: group.isOwner ? "disband" : "leave", groupId: group.groupId, label: group.name }); haptics.warning(); }}
                            className="py-2.5 rounded-[14px] text-[12.5px] font-semibold text-center flex items-center justify-center gap-1.5"
                            style={{ background: "color-mix(in srgb, #ff5c5c 12%, transparent)", color: "#ff8f9b" }}>
                            {busy === `leave:${group.groupId}` || busy === `disband:${group.groupId}` ? <Spinner size={13} /> : group.isOwner ? <Trash2 size={14} /> : <LogOut size={14} />}
                            {group.isOwner ? t("people.groups.disband") : t("people.groups.leave")}
                          </Tap>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {error && <div className="text-[12px] font-semibold text-center px-2" style={{ color: "#ff8f9b" }}>{error}</div>}

              {creating ? (
                <div className="rounded-[16px] p-3 space-y-2" style={{ background: "var(--fill)" }}>
                  <div className="flex items-center gap-2">
                    <input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={40} placeholder={t("people.groups.namePlaceholder")}
                      className="flex-1 min-w-0 rounded-[13px] px-3 py-2 text-[13px] outline-none" style={{ background: "var(--fill-2)", color: "var(--text)" }} />
                    <Tap haptic="light" onClick={() => { setCreating(false); setNewName(""); }} className="w-8 h-8 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}><X size={14} /></Tap>
                  </div>
                  <Tap haptic="medium" disabled={!newName.trim() || busy === "create"} onClick={() => void submitCreate()} className="w-full py-2.5 rounded-[14px] text-[13px] font-semibold text-center" style={{ background: "var(--accent-control)", color: "#fff" }}>
                    {busy === "create" ? <Spinner size={14} /> : t("people.groups.create")}
                  </Tap>
                </div>
              ) : joining ? (
                <div className="rounded-[16px] p-3 space-y-2" style={{ background: "var(--fill)" }}>
                  <div className="flex items-center gap-2">
                    <input value={joinToken} onChange={(e) => setJoinToken(e.target.value)} placeholder={t("people.groups.joinPlaceholder")}
                      className="flex-1 min-w-0 rounded-[13px] px-3 py-2 text-[13px] outline-none" style={{ background: "var(--fill-2)", color: "var(--text)" }} />
                    <Tap haptic="light" onClick={() => { setJoining(false); setJoinToken(""); }} className="w-8 h-8 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}><X size={14} /></Tap>
                  </div>
                  <Tap haptic="medium" disabled={!joinToken.trim() || busy === "join"} onClick={() => void submitJoin()} className="w-full py-2.5 rounded-[14px] text-[13px] font-semibold text-center" style={{ background: "var(--accent-control)", color: "#fff" }}>
                    {busy === "join" ? <Spinner size={14} /> : t("people.groups.join")}
                  </Tap>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {/* Always shown — creating a group is a Plus feature, so a free user
                      taps into the coherent Plus paywall rather than never seeing it. */}
                  <Tap haptic="light" onClick={() => { if (canCreateGroup) { setCreating(true); } else { haptics.warning(); setPaywall(true); } }} className="py-2.5 rounded-[14px] text-[12.5px] font-semibold text-center" style={{ background: "transparent", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
                    {t("people.groups.newGroup")}
                  </Tap>
                  <Tap haptic="light" onClick={() => setJoining(true)} className="py-2.5 rounded-[14px] text-[12.5px] font-semibold text-center" style={{ background: "transparent", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
                    {t("people.groups.joinWithLink")}
                  </Tap>
                </div>
              )}
            </>
          )}
        </motion.div>
      )}
      {pendingDestructiveAction && (
        <Portal><div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center overflow-y-auto overscroll-contain p-3" style={{ paddingTop: "max(calc(var(--safe-top) + 12px), 12px)", paddingBottom: "max(calc(var(--safe-bottom) + 12px), 12px)" }} role="dialog" aria-modal="true" aria-labelledby="group-delete-title">
          <button type="button" className="absolute inset-0" aria-label={t("groups.cancelActionAria")} style={{ background: "rgba(0,0,0,0.58)" }} onClick={() => setPendingDestructiveAction(null)} />
          <div className="relative w-full max-w-[420px] max-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-24px)] overflow-y-auto overscroll-contain rounded-[18px] p-4 space-y-3" style={{ background: "var(--card)", border: "1px solid var(--card-border)", boxShadow: "0 20px 60px rgba(0,0,0,0.42)" }}>
            <h2 id="group-delete-title" className="text-[17px] font-semibold">
              {pendingDestructiveAction.kind === "kick" ? `Remove ${pendingDestructiveAction.label}?` : pendingDestructiveAction.kind === "disband" ? `Delete ${pendingDestructiveAction.label}?` : `Leave ${pendingDestructiveAction.label}?`}
            </h2>
            <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
              {pendingDestructiveAction.kind === "disband"
                ? "The group and its active group shares will end for every member."
                : pendingDestructiveAction.kind === "kick"
                  ? "They will lose access to this group and its group shares."
                  : "You will lose access to this group and its group shares."}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Tap haptic="light" onClick={() => setPendingDestructiveAction(null)} className="py-2.5 rounded-[13px] text-[13px] font-semibold text-center" style={{ border: "1px solid var(--card-border)" }}>{t("common.cancel")}</Tap>
              <Tap haptic="heavy" onClick={() => { const action = pendingDestructiveAction; setPendingDestructiveAction(null); if (action.kind === "kick" && action.uid) void kick(action.groupId, action.uid); else if (action.kind === "disband") void disband(action.groupId); else void leave(action.groupId); }} className="py-2.5 rounded-[13px] text-[13px] font-semibold text-center" style={{ background: "rgba(255,92,92,0.14)", color: "#ff8f9b", border: "1px solid rgba(255,92,92,0.28)" }}>
                {pendingDestructiveAction.kind === "disband" ? t("people.groups.disband") : pendingDestructiveAction.kind === "leave" ? t("people.groups.leave") : t("people.action.remove")}
              </Tap>
            </div>
          </div>
        </div></Portal>
      )}
      {conductOpen && (
        <Portal><div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center overflow-y-auto overscroll-contain p-3" style={{ paddingTop: "max(calc(var(--safe-top) + 12px), 12px)", paddingBottom: "max(calc(var(--safe-bottom) + 12px), 12px)" }} role="dialog" aria-modal="true" aria-labelledby="group-conduct-title">
          <button type="button" className="absolute inset-0" aria-label={t("common.close")} style={{ background: "rgba(0,0,0,0.58)" }} onClick={() => { pendingConductActionRef.current = null; setConductOpen(false); }} />
          <div className="relative w-full max-w-[420px] max-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-24px)] overflow-y-auto overscroll-contain rounded-[18px] p-4 space-y-3" style={{ background: "var(--card)", border: "1px solid var(--card-border)", boxShadow: "0 20px 60px rgba(0,0,0,0.42)" }}>
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 13%, transparent)" }}><ShieldCheck size={18} color="var(--accent-soft)" /></div>
              <div className="min-w-0 flex-1">
                <h2 id="group-conduct-title" className="text-[17px] font-semibold">{t("safety.beforePost")}</h2>
                <p className="text-[12.5px] mt-1 leading-relaxed" style={{ color: "var(--text-dim)" }}>{t("safety.rules")}</p>
              </div>
            </div>
            <label className="flex items-start gap-2.5 rounded-[13px] p-3 text-[12.5px] leading-snug" style={{ background: "var(--fill)" }}>
              <input type="checkbox" checked={conductChecked} onChange={(event) => setConductChecked(event.target.checked)} className="mt-0.5 w-4 h-4 accent-[var(--accent)]" />
              <span>{t("safety.agreeTo")} <a href="https://getfasti.com/terms" target="_blank" rel="noreferrer" className="font-semibold" style={{ color: "var(--accent-soft)" }}>{t("safety.termsLink")}</a>{t("safety.agreeAfter")}</span>
            </label>
            <div className="text-[11.5px] leading-snug" style={{ color: "var(--text-dim)" }}>{t("safety.seeThe")} <a href="https://getfasti.com/privacy" target="_blank" rel="noreferrer" className="font-semibold" style={{ color: "var(--accent-soft)" }}>{t("safety.privacyPolicy")}</a> {t("safety.recordsNote")}</div>
            {conductError && <div className="text-[12px] font-semibold" style={{ color: "#ff8f9b" }}>{conductError}</div>}
            <div className="grid grid-cols-2 gap-2">
              <Tap haptic="light" onClick={() => { pendingConductActionRef.current = null; setConductOpen(false); }} className="py-2.5 rounded-[13px] text-[13px] font-semibold text-center" style={{ border: "1px solid var(--card-border)" }}>{t("common.cancel")}</Tap>
              <Tap haptic="medium" disabled={!conductChecked || conductBusy} onClick={() => void confirmConduct()} className="py-2.5 rounded-[13px] text-[13px] font-semibold text-center" style={{ background: conductChecked ? "var(--accent-control)" : "var(--fill)", color: conductChecked ? "#fff" : "var(--text-dim)" }}>{conductBusy ? <Spinner size={14} /> : t("common.agreeContinue")}</Tap>
            </div>
          </div>
        </div></Portal>
      )}
      <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="plus" source="people_groups" context="groupCreate" />
    </section>
  );
}

function groupActivityLabel(
  activity: PeopleChatActivity,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  if (activity.kind === "proposal") return t("people.activity.proposal");
  if (activity.kind === "planner") return t("people.activity.planner");
  return activity.unread === 1
    ? t("people.activity.message")
    : t("people.activity.messages", { n: activity.unread });
}
