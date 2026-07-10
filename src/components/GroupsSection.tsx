import { useEffect, useState } from "react";
import { ChevronDown, Copy, Crown, LogOut, Trash2, UserMinus, UsersRound, X } from "lucide-react";
import { motion } from "motion/react";
import { Spinner, Tap, spring } from "./ui";
import { createGroup, createGroupInvite, disbandGroup, fetchMyGroups, joinGroup, kickGroupMember, leaveGroup, type Group } from "../lib/groups";
import { shareOwnerAccent } from "../lib/shareScope";
import { haptics } from "../lib/haptics";
import { useStore } from "../lib/store";
import { useT } from "../lib/useT";

type BusyKey = string | null;

export default function GroupsSection() {
  const t = useT();
  const tier = useStore((s) => s.tier);
  const canCreateGroup = tier === "plus" || tier === "pro";
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [groups, setGroups] = useState<Group[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyKey>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinToken, setJoinToken] = useState("");
  const [inviteUrl, setInviteUrl] = useState<{ groupId: string; url: string } | null>(null);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      setGroups(await fetchMyGroups());
      setLoaded(true);
    } catch {
      setError(t("people.groups.loadFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && !loaded) void load();
  }, [open, loaded]);

  const submitCreate = async () => {
    const name = newName.trim();
    if (!name || busy) return;
    setBusy("create");
    setError("");
    try {
      await createGroup(name);
      setNewName("");
      setCreating(false);
      await load();
      haptics.success();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("people.groups.actionFailed"));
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
      setError(err instanceof Error ? err.message : t("people.groups.joinFailed"));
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
      navigator.clipboard?.writeText(res.url).catch(() => {});
      haptics.success();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("people.groups.actionFailed"));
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

  return (
    <section>
      <Tap onClick={() => setOpen((v) => !v)} className="w-full rounded-[20px] p-3 flex items-center justify-between text-left" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
        <div className="flex items-center gap-2 min-w-0">
          <UsersRound size={16} color="var(--text-dim)" />
          <span className="text-[13px] font-bold">{t("people.groups.title")}</span>
          {groups.length > 0 && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>{groups.length}</span>}
        </div>
        <ChevronDown size={17} color="var(--text-dim)" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.18s ease" }} />
      </Tap>

      {open && (
        <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="mt-2 glass rounded-[22px] p-2 space-y-2">
          {loading ? (
            <div className="flex items-center justify-center py-6"><Spinner /></div>
          ) : (
            <>
              {groups.length === 0 && (
                <div className="rounded-[20px] text-center p-4" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
                  <div className="font-bold text-[14px]" style={{ color: "var(--text)" }}>{t("people.groups.emptyTitle")}</div>
                  <div className="text-[12px] mt-1">{t("people.groups.emptyBody")}</div>
                </div>
              )}

              {groups.map((group) => {
                const expanded = expandedId === group.groupId;
                return (
                  <div key={group.groupId} className="rounded-[20px] p-3" style={{ background: "var(--fill)" }}>
                    <Tap onClick={() => setExpandedId(expanded ? null : group.groupId)} className="w-full flex items-center gap-3 text-left">
                      <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 text-white font-black" style={{ background: "var(--grad)" }}>
                        {group.name.trim().charAt(0).toUpperCase() || "G"}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] font-bold truncate flex items-center gap-1.5">
                          {group.name}
                          {group.isOwner && <Crown size={12} color="var(--accent-soft)" />}
                        </div>
                        <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("people.groups.memberCount", { n: group.members.length })}</div>
                      </div>
                      <ChevronDown size={16} color="var(--text-dim)" style={{ transform: expanded ? "rotate(180deg)" : "none", transition: "transform 0.18s ease" }} />
                    </Tap>

                    {expanded && (
                      <div className="mt-3 space-y-2">
                        {group.members.map((member) => {
                          const accent = shareOwnerAccent(member.uid);
                          return (
                            <div key={member.uid} className="flex items-center gap-2.5 rounded-2xl px-2.5 py-2" style={{ background: "var(--fill-2)" }}>
                              <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 text-[12px] font-black text-white" style={{ background: `linear-gradient(135deg, ${accent.border}, var(--accent))` }}>
                                {(member.profile.displayName || member.profile.handle || "F").trim().charAt(0).toUpperCase() || "F"}
                              </div>
                              <div className="min-w-0 flex-1 text-[13px] font-semibold truncate">
                                {member.profile.displayName || member.profile.handle || member.uid}
                                {member.role === "owner" && <span className="ml-1.5 text-[10.5px] font-bold" style={{ color: "var(--text-dim)" }}>{t("people.groups.owner")}</span>}
                              </div>
                              {group.isOwner && member.role !== "owner" && (
                                <Tap haptic="light" disabled={busy === `kick:${group.groupId}:${member.uid}`} onClick={() => void kick(group.groupId, member.uid)} className="w-7 h-7 rounded-full flex items-center justify-center shrink-0" style={{ background: "rgba(255,80,80,0.12)" }}>
                                  {busy === `kick:${group.groupId}:${member.uid}` ? <Spinner size={12} /> : <UserMinus size={13} color="#ff7b8a" />}
                                </Tap>
                              )}
                            </div>
                          );
                        })}

                        {inviteUrl?.groupId === group.groupId && (
                          <div className="text-[11.5px] px-2.5 py-2 rounded-xl truncate" style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)", color: "var(--accent-soft)" }}>
                            {t("people.groups.inviteCopied")}
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-2">
                          {group.isOwner && (
                            <Tap haptic="light" disabled={busy === `invite:${group.groupId}`} onClick={() => void invite(group.groupId)} className="py-2.5 rounded-2xl text-[12.5px] font-bold text-center flex items-center justify-center gap-1.5" style={{ background: "var(--fill-2)", color: "var(--accent-soft)" }}>
                              {busy === `invite:${group.groupId}` ? <Spinner size={13} /> : <Copy size={14} />} {t("people.groups.invite")}
                            </Tap>
                          )}
                          <Tap haptic="light" disabled={busy === `leave:${group.groupId}` || busy === `disband:${group.groupId}`}
                            onClick={() => void (group.isOwner ? disband(group.groupId) : leave(group.groupId))}
                            className="py-2.5 rounded-2xl text-[12.5px] font-bold text-center flex items-center justify-center gap-1.5"
                            style={{ background: "rgba(255,80,80,0.12)", color: "#ff7b8a" }}>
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
                <div className="rounded-[20px] p-3 space-y-2" style={{ background: "var(--fill)" }}>
                  <div className="flex items-center gap-2">
                    <input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={40} placeholder={t("people.groups.namePlaceholder")}
                      className="flex-1 min-w-0 rounded-xl px-3 py-2 text-[13px]" style={{ background: "var(--fill-2)", border: "1px solid var(--card-border)", color: "var(--text)" }} />
                    <Tap haptic="light" onClick={() => { setCreating(false); setNewName(""); }} className="w-8 h-8 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}><X size={14} /></Tap>
                  </div>
                  <Tap haptic="medium" disabled={!newName.trim() || busy === "create"} onClick={() => void submitCreate()} className="w-full py-2.5 rounded-2xl text-[13px] font-bold text-center text-white" style={{ background: "var(--grad)" }}>
                    {busy === "create" ? <Spinner size={14} /> : t("people.groups.create")}
                  </Tap>
                </div>
              ) : joining ? (
                <div className="rounded-[20px] p-3 space-y-2" style={{ background: "var(--fill)" }}>
                  <div className="flex items-center gap-2">
                    <input value={joinToken} onChange={(e) => setJoinToken(e.target.value)} placeholder={t("people.groups.joinPlaceholder")}
                      className="flex-1 min-w-0 rounded-xl px-3 py-2 text-[13px]" style={{ background: "var(--fill-2)", border: "1px solid var(--card-border)", color: "var(--text)" }} />
                    <Tap haptic="light" onClick={() => { setJoining(false); setJoinToken(""); }} className="w-8 h-8 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}><X size={14} /></Tap>
                  </div>
                  <Tap haptic="medium" disabled={!joinToken.trim() || busy === "join"} onClick={() => void submitJoin()} className="w-full py-2.5 rounded-2xl text-[13px] font-bold text-center text-white" style={{ background: "var(--grad)" }}>
                    {busy === "join" ? <Spinner size={14} /> : t("people.groups.join")}
                  </Tap>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {canCreateGroup && (
                    <Tap haptic="light" onClick={() => setCreating(true)} className="py-2.5 rounded-2xl text-[12.5px] font-bold text-center" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}>
                      {t("people.groups.newGroup")}
                    </Tap>
                  )}
                  <Tap haptic="light" onClick={() => setJoining(true)} className={`py-2.5 rounded-2xl text-[12.5px] font-bold text-center ${canCreateGroup ? "" : "col-span-2"}`} style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
                    {t("people.groups.joinWithLink")}
                  </Tap>
                </div>
              )}
            </>
          )}
        </motion.div>
      )}
    </section>
  );
}
