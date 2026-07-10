import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { Ban, Calendar, Check, ChevronDown, ChevronRight, Contact, RefreshCw, Search, UserPlus, UsersRound, X } from "lucide-react";
import ChatScreen from "../components/ChatScreen";
import GroupsSection from "../components/GroupsSection";
import PersonSheet from "../components/PersonSheet";
import { MotionStack, Spinner, Tap, spring } from "../components/ui";
import { getContactEmails } from "../lib/contactMatch";
import { haptics } from "../lib/haptics";
import {
  cachedPeopleHubData,
  connectSocialProfile,
  fetchPeopleHubData,
  lookupSocialProfile,
  matchSocialContacts,
  respondShare,
  respondSocialConnection,
  type PeopleHubData,
} from "../lib/peopleHub";
import { fetchSharingConfig } from "../lib/sharingConfig";
import { hashSocialContact } from "../lib/social";
import { shareOwnerAccent } from "../lib/shareScope";
import { useStore } from "../lib/store";
import type { ShareGrantSummary, SocialConnection, SocialProfile } from "../lib/types";
import { useT } from "../lib/useT";

type BusyKey = string | null;
type BlockedPerson = { pairId: string; profile: SocialProfile };

const EMPTY_HUB: PeopleHubData = { connections: [], shares: { ok: true, owned: [], received: [] } };

export default function PeopleScreen() {
  const t = useT();
  const sharingConfig = useStore((s) => s.sharingConfig);
  const [hub, setHub] = useState<PeopleHubData>(() => cachedPeopleHubData() || EMPTY_HUB);
  const [loading, setLoading] = useState(!cachedPeopleHubData());
  const [busy, setBusy] = useState<BusyKey>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<SocialProfile | null>(null);
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<SocialConnection | null>(null);
  const [contactMatches, setContactMatches] = useState<SocialProfile[]>([]);
  const [contactsMessage, setContactsMessage] = useState("");
  const [blockedOpen, setBlockedOpen] = useState(false);
  const [blocked, setBlocked] = useState<BlockedPerson[]>([]);
  const [chatWith, setChatWith] = useState<SocialProfile | null>(null);

  const sharingEnabled = sharingConfig?.sharing.enabled === true;

  const refresh = async (forceConfig = false) => {
    if (forceConfig) {
      const cfg = await fetchSharingConfig(true).catch(() => null);
      if (!cfg?.sharing.enabled) return;
    }
    setLoading(true);
    try {
      setHub(await fetchPeopleHubData());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const cached = cachedPeopleHubData();
    if (cached) setHub(cached);
    void refresh(false).catch(() => setLoading(false));
  }, []);

  const pendingIn = hub.connections.filter((connection) => connection.status === "pending_in");
  const pendingOut = hub.connections.filter((connection) => connection.status === "pending_out");
  const accepted = hub.connections.filter((connection) => connection.status === "accepted");
  const pendingShareOffers = hub.shares.received.filter((grant) => grant.status === "active" && grant.offerStatus === "pending");

  const selectedProfile = selected?.profile || null;

  const lookup = async () => {
    const clean = query.trim().replace(/^@/, "");
    if (!clean) return;
    setBusy("search");
    setMessage("");
    setFound(null);
    try {
      setFound(await lookupSocialProfile(clean));
      haptics.selection();
    } catch {
      setMessage(t("people.search.notFound"));
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const connect = async (profile: SocialProfile) => {
    setBusy(`connect:${profile.uid}`);
    setMessage("");
    try {
      await connectSocialProfile(profile);
      setFound(null);
      setContactMatches((matches) => matches.filter((match) => match.uid !== profile.uid));
      setMessage(t("people.search.sent"));
      await refresh(false);
      haptics.success();
    } catch {
      setMessage(t("people.error.connect"));
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const respond = async (connection: SocialConnection, action: "accept" | "decline") => {
    setBusy(`${action}:${connection.pairId}`);
    try {
      await respondSocialConnection(connection.pairId, action);
      await refresh(false);
      haptics.success();
    } catch {
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const respondOffer = async (grant: ShareGrantSummary, action: "accept" | "decline") => {
    setBusy(`${action}:share:${grant.shareId}`);
    try {
      await respondShare(grant.shareId, action);
      await refresh(false);
      haptics.success();
    } catch {
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const findContacts = async () => {
    setBusy("contacts");
    setContactsMessage("");
    try {
      const emails = await getContactEmails();
      if (!emails.length) {
        setContactMatches([]);
        setContactsMessage(t("people.contacts.none"));
        haptics.selection();
        return;
      }
      const hashes = (await Promise.all(emails.map((email) => hashSocialContact(email).catch(() => "")))).filter(Boolean);
      const matches = await matchSocialContacts(hashes);
      const profiles = matches.map((match) => match.profile);
      setContactMatches(profiles);
      setContactsMessage(profiles.length ? t("people.contacts.matches", { n: profiles.length }) : t("people.contacts.noMatches"));
      haptics.selection();
    } catch {
      setContactsMessage(t("people.contacts.none"));
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const unblock = async (entry: BlockedPerson) => {
    setBusy(`unblock:${entry.pairId}`);
    try {
      await respondSocialConnection(entry.pairId, "unblock");
      setBlocked((items) => items.filter((item) => item.pairId !== entry.pairId));
      await refresh(false);
      haptics.success();
    } catch {
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  if (!sharingEnabled) return null;

  return (
    <div className="app-page app-page-wide">
      <div className="mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-14 h-14 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--grad)" }}>
            <UsersRound size={24} color="#fff" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[28px] font-bold tracking-tight leading-none truncate">{t("people.title")}</h1>
            <p className="text-[13px] mt-1 truncate" style={{ color: "var(--text-dim)" }}>{t("people.subtitle")}</p>
          </div>
        </div>
        <Tap onClick={() => void refresh(true)} disabled={loading} className="w-11 h-11 rounded-2xl flex items-center justify-center" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          {loading ? <Spinner size={16} /> : <RefreshCw size={18} color="var(--accent-soft)" />}
        </Tap>
      </div>

      <MotionStack className="space-y-5">
        <section className="glass rounded-[24px] p-3 space-y-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2" color="var(--text-dim)" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") void lookup(); }}
                placeholder={t("people.search.placeholder")}
                className="w-full h-12 rounded-2xl pl-9 pr-3 text-[14px] font-semibold outline-none"
                style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
              />
            </div>
            <Tap onClick={() => void lookup()} disabled={busy === "search"} className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: "var(--grad)" }}>
              {busy === "search" ? <Spinner size={16} /> : <UserPlus size={18} color="#fff" />}
            </Tap>
          </div>
          {found && (
            <ProfileRow
              profile={found}
              subtitle={found.handle ? `@${found.handle}` : found.uid}
              right={<SmallButton label={t("common.add")} busy={busy === `connect:${found.uid}`} onClick={() => void connect(found)} />}
            />
          )}
          {message && <div className="text-[12px] font-semibold px-2" style={{ color: message === t("people.search.sent") ? "var(--accent-soft)" : "#ff8f9b" }}>{message}</div>}
        </section>

        {pendingIn.length > 0 && (
          <Section title={t("people.requests")}>
            {pendingIn.map((connection) => (
              <ProfileRow
                key={connection.pairId}
                profile={connection.profile}
                subtitle={connection.profile.handle ? `@${connection.profile.handle}` : connection.profile.uid}
                right={
                  <div className="flex gap-2">
                    <IconButton icon={Check} busy={busy === `accept:${connection.pairId}`} onClick={() => void respond(connection, "accept")} />
                    <IconButton icon={X} busy={busy === `decline:${connection.pairId}`} onClick={() => void respond(connection, "decline")} danger />
                  </div>
                }
              />
            ))}
          </Section>
        )}

        {pendingShareOffers.length > 0 && (
          <Section title={t("people.shareOffers")}>
            {pendingShareOffers.map((grant) => {
              const profile = grant.ownerProfile;
              if (!profile) return null;
              const accent = shareOwnerAccent(profile.uid);
              return (
                <div
                  key={grant.shareId}
                  className="rounded-[20px] p-3 flex items-center gap-3 min-w-0"
                  style={{
                    background: `linear-gradient(135deg, color-mix(in srgb, ${accent.border} 14%, var(--fill)), var(--fill))`,
                    border: `1px solid color-mix(in srgb, ${accent.border} 35%, var(--card-border))`,
                  }}
                >
                  <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: `linear-gradient(135deg, ${accent.border}, var(--accent))` }}>
                    <Calendar size={18} color="#fff" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-bold truncate">{profile.displayName}</div>
                    <div className="text-[12px] truncate" style={{ color: "var(--text-dim)" }}>{t("people.shareOffer.subtitle", { n: grant.eventCount })}</div>
                    <div className="mt-2"><Badge>{t("people.shareOffer.pending")}</Badge></div>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <IconButton icon={Check} busy={busy === `accept:share:${grant.shareId}`} onClick={() => void respondOffer(grant, "accept")} />
                    <IconButton icon={X} busy={busy === `decline:share:${grant.shareId}`} onClick={() => void respondOffer(grant, "decline")} danger />
                  </div>
                </div>
              );
            })}
          </Section>
        )}

        <Section title={t("people.connections")}>
          {accepted.length ? accepted.map((connection) => (
            <Tap key={connection.pairId} haptic="selection" onClick={() => setSelected(connection)} className="w-full text-left">
              <ProfileRow
                profile={connection.profile}
                subtitle={connection.profile.handle ? `@${connection.profile.handle}` : connection.profile.uid}
                badges={shareBadges(connection.profile, hub.shares.owned, hub.shares.received, t)}
                right={<ChevronRight size={18} color="var(--text-dim)" />}
              />
            </Tap>
          )) : <EmptyState title={t("people.empty.title")} body={t("people.empty.body")} />}
          {pendingOut.map((connection) => (
            <ProfileRow
              key={connection.pairId}
              profile={connection.profile}
              subtitle={connection.profile.handle ? `@${connection.profile.handle}` : connection.profile.uid}
              badges={[t("people.badge.requestSent")]}
            />
          ))}
        </Section>

        <section className="glass rounded-[24px] p-3 space-y-3">
          <Tap onClick={() => void findContacts()} disabled={busy === "contacts"} className="w-full rounded-[20px] p-3 flex items-center gap-3 text-left" style={{ background: "var(--fill)" }}>
            <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
              {busy === "contacts" ? <Spinner size={17} /> : <Contact size={19} color="var(--accent-soft)" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-bold">{t("people.contacts.title")}</div>
              <div className="text-[12px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{t("people.contacts.sub")}</div>
            </div>
          </Tap>
          {contactsMessage && <div className="text-[12px] font-semibold px-2" style={{ color: contactMatches.length ? "var(--accent-soft)" : "var(--text-dim)" }}>{contactsMessage}</div>}
          {contactMatches.map((profile) => (
            <ProfileRow
              key={profile.uid}
              profile={profile}
              subtitle={profile.handle ? `@${profile.handle}` : profile.uid}
              right={<SmallButton label={t("common.add")} busy={busy === `connect:${profile.uid}`} onClick={() => void connect(profile)} />}
            />
          ))}
        </section>

        {sharingConfig?.sharing.groups && <GroupsSection />}

        <section>
          <Tap onClick={() => setBlockedOpen((open) => !open)} className="w-full rounded-[20px] p-3 flex items-center justify-between text-left" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="flex items-center gap-2 min-w-0">
              <Ban size={16} color="var(--text-dim)" />
              <span className="text-[13px] font-bold">{t("people.blocked.title")}</span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>{blocked.length}</span>
            </div>
            <ChevronDown size={17} color="var(--text-dim)" style={{ transform: blockedOpen ? "rotate(180deg)" : "none", transition: "transform 0.18s ease" }} />
          </Tap>
          {blockedOpen && (
            <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="mt-2 glass rounded-[22px] p-2 space-y-2">
              {blocked.length ? blocked.map((entry) => (
                <ProfileRow
                  key={entry.pairId}
                  profile={entry.profile}
                  subtitle={entry.profile.handle ? `@${entry.profile.handle}` : entry.profile.uid}
                  right={<SmallButton label={t("people.blocked.unblock")} busy={busy === `unblock:${entry.pairId}`} onClick={() => void unblock(entry)} />}
                />
              )) : <EmptyState title={t("people.blocked.empty")} body={t("people.blocked.emptySub")} />}
            </motion.div>
          )}
        </section>
      </MotionStack>

      <PersonSheet
        open={!!selectedProfile}
        profile={selectedProfile}
        connection={selected}
        shares={hub.shares}
        sharingConfig={sharingConfig}
        onClose={() => setSelected(null)}
        onChanged={async () => {
          await refresh(false);
          setSelected(null);
        }}
        onBlocked={(profile, pairId) => {
          setBlocked((items) => items.some((item) => item.pairId === pairId) ? items : [{ pairId, profile }, ...items]);
        }}
        onMessage={(profile) => {
          setSelected(null);
          setChatWith(profile);
        }}
      />

      {chatWith && <ChatScreen profile={chatWith} onClose={() => setChatWith(null)} />}
    </div>
  );
}

function shareBadges(profile: SocialProfile, owned: ShareGrantSummary[], received: ShareGrantSummary[], t: (key: string, vars?: Record<string, string | number>) => string): string[] {
  const outCount = owned.filter((grant) => grant.status === "active" && grant.audience.uids.includes(profile.uid)).length;
  const inCount = received.filter((grant) => grant.status === "active" && grant.ownerUid === profile.uid).length;
  const badges: string[] = [];
  if (outCount) badges.push(t("people.badge.sharingWithThem", { n: outCount }));
  if (inCount) badges.push(t("people.badge.sharingWithYou", { n: inCount }));
  return badges;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-[13px] uppercase tracking-[0.13em] font-bold mb-2 px-1" style={{ color: "var(--text-dim)" }}>{title}</h2>
      <div className="glass rounded-[24px] p-2 space-y-2">{children}</div>
    </section>
  );
}

function ProfileRow({ profile, subtitle, badges = [], right }: { profile: SocialProfile; subtitle?: string; badges?: string[]; right?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-[20px] p-3 min-w-0" style={{ background: "var(--fill)" }}>
      <Avatar profile={profile} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 min-w-0">
          <div className="text-[15px] font-bold truncate">{profile.displayName}</div>
          <span className="w-2 h-2 rounded-full shrink-0 hidden" style={{ background: "var(--accent-soft)" }} />
        </div>
        <div className="text-[12px] truncate" style={{ color: "var(--text-dim)" }}>{subtitle || profile.uid}</div>
        {badges.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {badges.map((badge) => <Badge key={badge}>{badge}</Badge>)}
          </div>
        )}
      </div>
      {right}
    </div>
  );
}

function Avatar({ profile }: { profile: SocialProfile }) {
  const initial = (profile.displayName || profile.handle || "F").trim().charAt(0).toUpperCase() || "F";
  const accent = shareOwnerAccent(profile.uid);
  return (
    <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 text-[16px] font-black text-white" style={{ background: `linear-gradient(135deg, ${accent.border}, var(--accent))` }}>
      {initial}
    </div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="px-2 py-1 rounded-full text-[10.5px] font-bold" style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)", color: "var(--accent-soft)" }}>{children}</span>;
}

function IconButton({ icon: Icon, onClick, busy, danger }: { icon: typeof Check; onClick: () => void; busy?: boolean; danger?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: danger ? "rgba(255,80,80,0.12)" : "var(--fill-2)", border: "1px solid var(--card-border)" }}>
      {busy ? <Spinner size={15} /> : <Icon size={17} color={danger ? "#ff7b8a" : "var(--accent-soft)"} />}
    </Tap>
  );
}

function SmallButton({ label, onClick, busy }: { label: string; onClick: () => void; busy?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="h-10 px-3 rounded-2xl flex items-center gap-1.5 text-[12px] font-bold text-white shrink-0" style={{ background: "var(--grad)" }}>
      {busy ? <Spinner size={14} /> : <UserPlus size={14} />} {label}
    </Tap>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-[20px] text-center p-4" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
      <div className="font-bold text-[14px]" style={{ color: "var(--text)" }}>{title}</div>
      <div className="text-[12px] mt-1">{body}</div>
    </div>
  );
}
