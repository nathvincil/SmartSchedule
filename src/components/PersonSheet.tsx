import { useMemo, useState } from "react";
import { Ban, Check, Eye, EyeOff, Link2, MessageCircle, RefreshCw, Share2, SlidersHorizontal, Trash2, UserMinus, X } from "lucide-react";
import { formatShareFilterSummary, shareOwnerAccent } from "../lib/shareScope";
import { leaveShare, respondShare, respondSocialConnection, revokeShare, sendShareUpdate } from "../lib/peopleHub";
import { createShareLink } from "../lib/shareLink";
import { useStore } from "../lib/store";
import type { ShareGrantSummary, SharingConfig, SocialConnection, SocialProfile } from "../lib/types";
import type { ShareFilter } from "../lib/shareProjection";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import { Sheet, Tap, Spinner, spring } from "./ui";
import ShareScopeSheet from "./ShareScopeSheet";
import { motion } from "motion/react";

type BusyKey = string | null;

function initials(profile: SocialProfile): string {
  const source = profile.displayName || profile.handle || "F";
  return source.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "F";
}

function permissionLabel(grant: ShareGrantSummary, t: (key: string) => string): string {
  if (grant.permissions.del) return t("people.badge.editDelete");
  if (grant.permissions.edit) return t("people.badge.edit");
  return t("people.badge.view");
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
}) {
  const t = useT();
  const importJobs = useStore((s) => s.importJobs);
  const events = useStore((s) => s.events);
  const shareView = useStore((s) => s.shareView);
  const toggleShareHidden = useStore((s) => s.toggleShareHidden);
  const tier = useStore((s) => s.tier);
  const [shareOpen, setShareOpen] = useState(false);
  const [editingGrant, setEditingGrant] = useState<ShareGrantSummary | null>(null);
  const [busy, setBusy] = useState<BusyKey>(null);
  const [toast, setToast] = useState("");
  const [confirmBlock, setConfirmBlock] = useState(false);

  const outgoing = useMemo(
    () => profile ? shares.owned.filter((grant) => grant.status === "active" && grant.audience.uids.includes(profile.uid)) : [],
    [profile, shares.owned],
  );
  const incoming = useMemo(
    () => profile ? shares.received.filter((grant) => grant.status === "active" && grant.ownerUid === profile.uid) : [],
    [profile, shares.received],
  );

  if (!profile) return <Sheet open={false} onClose={onClose} title=""><div /></Sheet>;
  const accent = shareOwnerAccent(profile.uid);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setToast("");
    try {
      await fn();
      await onChanged();
      haptics.success();
    } catch (err) {
      setToast(err instanceof Error ? err.message : t("people.error.action"));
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
    if (!connection) return;
    if (!confirmBlock) {
      setConfirmBlock(true);
      haptics.warning();
      return;
    }
    void run("block", async () => {
      await respondSocialConnection(connection.pairId, "block");
      onBlocked?.(profile, connection.pairId);
    });
  };

  const copyLink = async (shareId: string, kind: "invite" | "ics") => {
    setBusy(`link:${shareId}:${kind}`);
    setToast("");
    try {
      const res = await createShareLink(shareId, kind);
      const copyText = kind === "ics" ? res.webcalUrl || res.url : res.url;
      await navigator.clipboard?.writeText(copyText).catch(() => {});
      setToast(kind === "ics" ? t("people.share.icsCopied") : t("people.share.linkCopied"));
      haptics.success();
    } catch (err) {
      setToast(err instanceof Error ? err.message : t("people.error.action"));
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
            <div className="w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 text-[18px] font-black text-white" style={{ background: `linear-gradient(135deg, ${accent.border}, var(--accent))` }}>
              {initials(profile)}
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-[22px] font-bold leading-tight truncate">{profile.displayName}</h2>
              <div className="text-[13px] mt-1 truncate" style={{ color: "var(--text-dim)" }}>{profile.handle ? `@${profile.handle}` : profile.uid}</div>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2">
            <ActionButton icon={MessageCircle} label={t("people.action.message")} onClick={message} />
            <ActionButton icon={Share2} label={t("people.action.share")} onClick={() => { setEditingGrant(null); setShareOpen(true); }} />
            <ActionButton icon={UserMinus} label={t("people.action.remove")} onClick={remove} busy={busy === "remove"} />
            <ActionButton icon={Ban} label={t("people.action.block")} onClick={block} busy={busy === "block"} danger />
          </div>

          {confirmBlock && (
            <div className="rounded-[20px] p-3 flex items-center gap-2" style={{ background: "rgba(255,80,80,0.10)", border: "1px solid rgba(255,80,80,0.28)" }}>
              <div className="min-w-0 flex-1 text-[12px] font-semibold" style={{ color: "#ff9aa5" }}>{t("people.block.confirm")}</div>
              <Tap haptic="light" onClick={() => setConfirmBlock(false)} className="px-3 py-2 rounded-2xl text-[12px] font-bold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{t("common.cancel")}</Tap>
              <Tap haptic="heavy" onClick={block} className="px-3 py-2 rounded-2xl text-[12px] font-bold" style={{ background: "rgba(255,80,80,0.18)", color: "#ff7b8a" }}>{t("people.action.block")}</Tap>
            </div>
          )}

          {toast && <div className="text-[12px] font-semibold text-center" style={{ color: [t("people.chat.comingSoon"), t("people.share.linkCopied"), t("people.share.icsCopied")].includes(toast) ? "var(--accent-soft)" : "#ff8f9b" }}>{toast}</div>}

          <GrantSection title={t("people.sheet.outgoing")} empty={t("people.sheet.outgoingEmpty")}>
            {outgoing.map((grant) => (
              <GrantCard key={grant.shareId} grant={grant} title={profile.displayName} summary={formatShareFilterSummary((grant.filter || {}) as ShareFilter, importJobs, t)}>
                <Badge>{grant.autoSync ? t("people.badge.autoSync") : t("people.badge.snapshot")}</Badge>
                <Badge>{permissionLabel(grant, t)}</Badge>
                <Badge>{t("people.badge.events", { n: grant.eventCount })}</Badge>
                <div className="grid grid-cols-2 gap-2 mt-3">
                  <MiniButton icon={SlidersHorizontal} label={t("people.share.editScope")} onClick={() => { setEditingGrant(grant); setShareOpen(true); }} />
                  {!grant.autoSync && <MiniButton icon={RefreshCw} label={t("people.share.sendUpdate")} busy={busy === `send:${grant.shareId}`} onClick={() => void run(`send:${grant.shareId}`, () => sendShareUpdate(grant.shareId, events))} />}
                  <MiniButton icon={Link2} label={t("people.share.copyLink")} busy={busy === `link:${grant.shareId}:invite`} onClick={() => void copyLink(grant.shareId, "invite")} />
                  {tier === "pro" && <MiniButton icon={Link2} label={t("people.share.copyIcs")} busy={busy === `link:${grant.shareId}:ics`} onClick={() => void copyLink(grant.shareId, "ics")} />}
                  <MiniButton icon={Trash2} label={t("people.share.revoke")} busy={busy === `revoke:${grant.shareId}`} onClick={() => void run(`revoke:${grant.shareId}`, () => revokeShare(grant.shareId))} danger />
                </div>
              </GrantCard>
            ))}
          </GrantSection>

          <GrantSection title={t("people.sheet.incoming")} empty={t("people.sheet.incomingEmpty")}>
            {incoming.map((grant) => {
              const hidden = shareView.hiddenShareIds.includes(grant.shareId);
              const pending = grant.offerStatus === "pending";
              return (
                <GrantCard key={grant.shareId} grant={grant} title={grant.ownerProfile?.displayName || profile.displayName} summary={formatShareFilterSummary((grant.filter || {}) as ShareFilter, importJobs, t)}>
                  {pending && <Badge>{t("people.shareOffer.pending")}</Badge>}
                  {!pending && <Badge>{permissionLabel(grant, t)}</Badge>}
                  <Badge>{t("people.badge.events", { n: grant.eventCount })}</Badge>
                  <div className="grid grid-cols-2 gap-2 mt-3">
                    {pending ? (
                      <>
                        <MiniButton icon={Check} label={t("people.shareOffer.accept")} busy={busy === `accept:${grant.shareId}`} onClick={() => void run(`accept:${grant.shareId}`, () => respondShare(grant.shareId, "accept"))} />
                        <MiniButton icon={X} label={t("people.shareOffer.decline")} busy={busy === `decline:${grant.shareId}`} onClick={() => void run(`decline:${grant.shareId}`, () => respondShare(grant.shareId, "decline"))} danger />
                      </>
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
    </>
  );
}

function ActionButton({ icon: Icon, label, onClick, busy, danger }: { icon: typeof Share2; label: string; onClick: () => void; busy?: boolean; danger?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="min-h-[58px] rounded-[20px] p-2 flex flex-col items-center justify-center gap-1 text-[10.5px] font-bold text-center" style={{ background: danger ? "rgba(255,80,80,0.11)" : "var(--fill)", color: danger ? "#ff7b8a" : "var(--text)", border: "1px solid var(--card-border)" }}>
      {busy ? <Spinner size={16} /> : <Icon size={17} color={danger ? "#ff7b8a" : "var(--accent-soft)"} />}
      <span className="leading-tight">{label}</span>
    </Tap>
  );
}

function GrantSection({ title, empty, children }: { title: string; empty: string; children: React.ReactNode }) {
  const list = Array.isArray(children) ? children.filter(Boolean) : children;
  const hasChildren = Array.isArray(list) ? list.length > 0 : !!list;
  return (
    <section>
      <h3 className="text-[11px] uppercase tracking-[0.13em] font-bold mb-2 px-1" style={{ color: "var(--text-dim)" }}>{title}</h3>
      <div className="space-y-2">
        {hasChildren ? list : <div className="rounded-[20px] p-4 text-center text-[12px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{empty}</div>}
      </div>
    </section>
  );
}

function GrantCard({ grant, title, summary, children }: { grant: ShareGrantSummary; title: string; summary: string; children: React.ReactNode }) {
  const accent = shareOwnerAccent(grant.ownerUid);
  return (
    <motion.div layout transition={spring} className="rounded-[20px] p-3" style={{ background: "var(--fill)", borderLeft: `4px solid ${accent.border}` }}>
      <div className="text-[14px] font-bold truncate">{title}</div>
      <div className="text-[12px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>{summary}</div>
      <div className="flex flex-wrap gap-1.5 mt-2">{children}</div>
    </motion.div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="px-2 py-1 rounded-full text-[10.5px] font-bold" style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)", color: "var(--accent-soft)" }}>{children}</span>;
}

function MiniButton({ icon: Icon, label, onClick, busy, danger }: { icon: typeof RefreshCw; label: string; onClick: () => void; busy?: boolean; danger?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="min-h-10 px-3 py-2 rounded-2xl flex items-center justify-center gap-1.5 text-[12px] font-bold" style={{ background: danger ? "rgba(255,80,80,0.12)" : "var(--fill-2)", color: danger ? "#ff7b8a" : "var(--text)", border: "1px solid var(--card-border)" }}>
      {busy ? <Spinner size={14} /> : <Icon size={14} color={danger ? "#ff7b8a" : "var(--accent-soft)"} />}
      <span className="truncate">{label}</span>
    </Tap>
  );
}
