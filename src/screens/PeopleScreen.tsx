import { useEffect, useMemo, useState } from "react";
import { Capacitor } from "@capacitor/core";
import type { User } from "firebase/auth";
import { motion } from "motion/react";
import { Ban, Calendar, Check, ChevronDown, ChevronRight, Contact, LogIn, MessageCircle, RefreshCw, Search, Send, UserPlus, UsersRound, X } from "lucide-react";
import ChatScreen from "../components/ChatScreen";
import GroupsSection from "../components/GroupsSection";
import type { Group as ShareGroup } from "../lib/groups";
import PersonSheet from "../components/PersonSheet";
import { MotionStack, PrimaryButton, Spinner, Tap, spring } from "../components/ui";
import { getDeviceContacts, type DeviceContact } from "../lib/contactMatch";
import { inviteContact } from "../lib/contactInvite";
import { haptics } from "../lib/haptics";
import {
  cachedPeopleHubData,
  connectSocialProfile,
  fetchPeopleHubData,
  fetchMySocialProfile,
  isPeopleHubAuthError,
  lookupSocialProfile,
  matchSocialContacts,
  respondShare,
  respondSocialConnection,
  type PeopleHubData,
} from "../lib/peopleHub";
import { authErrorMessage, signInWithApple, signInWithGoogle, watchCloudUser } from "../lib/cloudSync";
import { fetchSharingConfig } from "../lib/sharingConfig";
import { hashSocialContact } from "../lib/social";
import { socialProfileInviteUrl } from "../lib/socialProfileInvite";
import { shareOwnerAccent } from "../lib/shareScope";
import { dedupePendingShareOffers } from "../lib/shareOfferDedupe";
import { useStore } from "../lib/store";
import type { ShareGrantSummary, SocialConnection, SocialProfile } from "../lib/types";
import { useT } from "../lib/useT";

type BusyKey = string | null;
type BlockedPerson = { pairId: string; profile: SocialProfile };
type ContactMatch = { contact: DeviceContact; profile: SocialProfile };

const EMPTY_HUB: PeopleHubData = { connections: [], shares: { ok: true, owned: [], received: [] } };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeSearchQuery(value: string): string {
  return value.trim().replace(/^@/, "");
}

export default function PeopleScreen() {
  const t = useT();
  const sharingConfig = useStore((s) => s.sharingConfig);
  const storeHub = useStore((s) => s.peopleHubData);
  const hub = storeHub || EMPTY_HUB;
  const [loading, setLoading] = useState(!cachedPeopleHubData());
  const [busy, setBusy] = useState<BusyKey>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<SocialProfile | null>(null);
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<SocialConnection | null>(null);
  const [contactMatches, setContactMatches] = useState<ContactMatch[]>([]);
  const [contactsToInvite, setContactsToInvite] = useState<DeviceContact[]>([]);
  const [contactsMessage, setContactsMessage] = useState("");
  const [blockedOpen, setBlockedOpen] = useState(false);
  const [blocked, setBlocked] = useState<BlockedPerson[]>([]);
  const [chatWith, setChatWith] = useState<SocialProfile | null>(null);
  const [chatGroup, setChatGroup] = useState<ShareGroup | null>(null);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState<"apple" | "google" | null>(null);
  const [authMessage, setAuthMessage] = useState("");
  const [myProfile, setMyProfile] = useState<SocialProfile | null>(null);

  const sharingEnabled = sharingConfig?.sharing.enabled === true;
  const myUid = cloudUser?.uid || "";
  const myEmail = cloudUser?.email?.trim().toLowerCase() || "";

  const handlePeopleError = (error: unknown, fallbackKey: string): boolean => {
    if (isPeopleHubAuthError(error)) {
      const authExpired = t("people.error.auth");
      setMessage(authExpired);
      setAuthMessage(authExpired);
      setCloudUser(null);
      return true;
    }
    setMessage(t(fallbackKey));
    return false;
  };

  const refresh = async (forceConfig = false) => {
    if (forceConfig) {
      const cfg = await fetchSharingConfig(true).catch(() => null);
      if (!cfg?.sharing.enabled) return;
    }
    setLoading(true);
    try {
      await fetchPeopleHubData();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const cached = cachedPeopleHubData();
    if (cached) useStore.getState().setPeopleHubData(cached);
    else setLoading(false);
  }, []);

  useEffect(() => watchCloudUser((user) => {
    setCloudUser(user);
    setAuthReady(true);
  }), []);

  useEffect(() => {
    if (!sharingEnabled || !myUid) {
      setLoading(false);
      return;
    }
    void refresh(false).catch((error) => {
      handlePeopleError(error, "people.error.action");
      setLoading(false);
    });
  }, [sharingEnabled, myUid]);

  useEffect(() => {
    if (!sharingEnabled || !myUid) {
      setMyProfile(null);
      return;
    }
    let alive = true;
    void fetchMySocialProfile()
      .then((profile) => { if (alive) setMyProfile(profile); })
      .catch((error) => {
        if (!alive) return;
        setMyProfile(null);
        handlePeopleError(error, "people.profile.loadFailed");
      });
    return () => { alive = false; };
  }, [sharingEnabled, myUid]);

  const pendingIn = hub.connections.filter((connection) => connection.status === "pending_in");
  const pendingOut = hub.connections.filter((connection) => connection.status === "pending_out");
  const accepted = hub.connections.filter((connection) => connection.status === "accepted");
  const pendingShareOffers = useMemo(() => dedupePendingShareOffers(hub.shares.received), [hub.shares.received]);

  const selectedProfile = selected?.profile || null;

  const lookup = async () => {
    const clean = normalizeSearchQuery(query);
    if (!clean) return;
    if (clean.includes("@")) {
      const email = clean.toLowerCase();
      if (!EMAIL_RE.test(email)) {
        setMessage(t("people.search.invalidEmail"));
        setFound(null);
        haptics.error();
        return;
      }
      if (myEmail && email === myEmail) {
        setFound(null);
        setMessage(t("people.search.self"));
        haptics.selection();
        return;
      }
    } else if (myUid && clean === myUid) {
      setFound(null);
      setMessage(t("people.search.self"));
      haptics.selection();
      return;
    } else if (myProfile?.handle && clean.toLowerCase() === myProfile.handle) {
      setFound(null);
      setMessage(t("people.search.self"));
      haptics.selection();
      return;
    }
    setBusy("search");
    setMessage("");
    setFound(null);
    try {
      const profile = await lookupSocialProfile(clean);
      if (profile.uid === myUid) {
        setMessage(t("people.search.self"));
        haptics.selection();
        return;
      }
      setFound(profile);
      haptics.selection();
    } catch (error) {
      handlePeopleError(error, "people.search.notFound");
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const foundSubtitle = useMemo(() => {
    if (!found) return "";
    if (found.handle) return `@${found.handle}`;
    return found.uid;
  }, [found]);

  const connect = async (profile: SocialProfile) => {
    setBusy(`connect:${profile.uid}`);
    setMessage("");
    try {
      await connectSocialProfile(profile);
      setFound(null);
      setContactMatches((matches) => matches.filter((match) => match.profile.uid !== profile.uid));
      setMessage(t("people.search.sent"));
      await refresh(false);
      haptics.success();
    } catch (error) {
      handlePeopleError(error, "people.error.connect");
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
      if (action === "accept") void import("../lib/review").then((m) => m.maybeRequestReviewAfterPositiveOutcome("share_accepted"));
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
      const result = await getDeviceContacts();
      if (result.status === "unavailable") {
        setContactMatches([]);
        setContactsToInvite([]);
        setContactsMessage(t("people.contacts.unavailable"));
        haptics.selection();
        return;
      }
      if (result.status === "denied") {
        setContactMatches([]);
        setContactsToInvite([]);
        setContactsMessage(t("people.contacts.permissionDenied"));
        haptics.selection();
        return;
      }
      const contacts = result.contacts;
      if (!contacts.length) {
        setContactMatches([]);
        setContactsToInvite([]);
        setContactsMessage(t("people.contacts.none"));
        haptics.selection();
        return;
      }
      const contactValues = contacts.flatMap((contact) => [...contact.emails, ...contact.phones].map((value) => ({ contact, value }))).slice(0, 500);
      const hashed = await Promise.all(contactValues.map(async ({ contact, value }) => ({ contact, hash: await hashSocialContact(value).catch(() => "") })));
      const contactsByHash = new Map<string, DeviceContact[]>();
      for (const entry of hashed) {
        if (!entry.hash) continue;
        const existing = contactsByHash.get(entry.hash) || [];
        if (!existing.some((contact) => contact.id === entry.contact.id)) existing.push(entry.contact);
        contactsByHash.set(entry.hash, existing);
      }
      const matches = await matchSocialContacts([...contactsByHash.keys()]);
      const found = new Map<string, ContactMatch>();
      const matchedContactIds = new Set<string>();
      for (const match of matches) {
        const contact = contactsByHash.get(match.hash)?.[0];
        if (!contact) continue;
        matchedContactIds.add(contact.id);
        if (!found.has(match.uid)) found.set(match.uid, { contact, profile: match.profile });
      }
      const profileMatches = [...found.values()];
      setContactMatches(profileMatches);
      setContactsToInvite(contacts.filter((contact) => !matchedContactIds.has(contact.id)));
      setContactsMessage(profileMatches.length ? t("people.contacts.matches", { n: profileMatches.length }) : t("people.contacts.noMatches"));
      haptics.selection();
    } catch {
      setContactsMessage(t("people.contacts.none"));
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const invite = async (contact: DeviceContact) => {
    setBusy(`invite:${contact.id}`);
    setContactsMessage("");
    try {
      const outcome = await inviteContact({
        phone: contact.phones[0],
        inviterName: myProfile?.displayName,
        inviteUrl: myProfile ? socialProfileInviteUrl(myProfile) : "https://getfasti.com/app",
      });
      if (outcome === "message") setContactsMessage(t("people.contacts.messageOpened", { name: contact.displayName }));
      if (outcome === "shared") setContactsMessage(t("people.contacts.shareOpened"));
      if (outcome === "copied") setContactsMessage(t("people.contacts.copied"));
      if (outcome !== "cancelled") haptics.success();
    } catch {
      setContactsMessage(t("people.contacts.inviteFailed"));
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

  const signIn = async (provider: "apple" | "google") => {
    if (authBusy) return;
    setAuthBusy(provider);
    setAuthMessage("");
    try {
      const user = provider === "apple" ? await signInWithApple() : await signInWithGoogle();
      setCloudUser(user);
      setAuthMessage(t("sync.signedIn"));
      haptics.success();
    } catch (error) {
      setAuthMessage(authErrorMessage(error));
      haptics.error();
    } finally {
      setAuthBusy(null);
    }
  };

  if (!sharingEnabled) return null;

  if (!authReady) {
    return (
      <div className="app-page app-page-wide min-h-[55dvh] flex items-center justify-center">
        <Spinner size={22} />
      </div>
    );
  }

  if (!cloudUser) {
    return (
      <div className="app-page app-page-wide">
        <div className="mb-6 min-w-0">
          <h1 className="text-[27px] font-semibold leading-none truncate">{t("people.title")}</h1>
          <p className="text-[13px] mt-1.5" style={{ color: "var(--text-dim)" }}>{t("people.subtitle")}</p>
        </div>
        <div className="glass rounded-3xl p-5 space-y-4 text-center">
          <div className="w-12 h-12 mx-auto rounded-2xl flex items-center justify-center" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
            <UsersRound size={22} color="var(--accent-soft)" />
          </div>
          <div>
            <div className="text-[16px] font-semibold">{t("sync.signedOut")}</div>
            <div className="text-[12.5px] mt-1" style={{ color: "var(--text-dim)" }}>{t("people.subtitle")}</div>
          </div>
          <div className="space-y-2">
            {Capacitor.getPlatform() === "ios" && (
              <PrimaryButton disabled={!!authBusy} loading={authBusy === "apple"} onClick={() => void signIn("apple")}>
                <span className="inline-flex items-center gap-2"><LogIn size={16} /> {t("sync.signInApple")}</span>
              </PrimaryButton>
            )}
            <Tap
              haptic="medium"
              disabled={!!authBusy}
              onClick={() => void signIn("google")}
              className="w-full py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-2"
              style={{ background: "var(--fill)", border: "1px solid var(--card-border)", opacity: authBusy ? 0.55 : 1 }}
            >
              {authBusy === "google" ? <Spinner size={16} /> : <LogIn size={16} />} {t("sync.signInGoogle")}
            </Tap>
          </div>
          {authMessage && <div className="text-[12px] font-medium" style={{ color: authMessage === t("sync.signedIn") ? "var(--accent-soft)" : "#ff8f9b" }}>{authMessage}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="app-page app-page-wide">
      <div className="mb-6 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[27px] font-semibold tracking-[-0.022em] leading-none truncate">{t("people.title")}</h1>
          <p className="text-[13px] mt-1.5 truncate" style={{ color: "var(--text-dim)" }}>{t("people.subtitle")}</p>
        </div>
        <Tap onClick={() => void refresh(true)} disabled={loading} className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ border: "1px solid var(--card-border)" }}>
          {loading ? <Spinner size={16} /> : <RefreshCw size={17} color="var(--text-dim)" />}
        </Tap>
      </div>

      <MotionStack className="space-y-6">
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2" color="var(--text-dim)" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") void lookup(); }}
                placeholder={t("people.search.placeholder")}
                className="w-full h-11 rounded-[13px] pl-10 pr-3 text-[14px] outline-none"
                style={{ background: "var(--fill)", color: "var(--text)" }}
              />
            </div>
            <Tap onClick={() => void lookup()} disabled={busy === "search"} className="w-11 h-11 rounded-[13px] flex items-center justify-center shrink-0" style={{ background: "var(--accent)" }}>
              {busy === "search" ? <Spinner size={16} /> : <UserPlus size={18} color="#fff" />}
            </Tap>
          </div>
          {found && (
            <Group>
              <ProfileRow
                profile={found}
                subtitle={foundSubtitle}
                right={<SmallButton label={t("common.add")} busy={busy === `connect:${found.uid}`} onClick={() => void connect(found)} />}
              />
            </Group>
          )}
          {message && <div className="text-[12.5px] font-medium px-1" style={{ color: message === t("people.search.sent") ? "var(--accent-soft)" : "#ff8f9b" }}>{message}</div>}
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
              return (
                <div key={grant.shareId} className="flex items-center gap-3 px-3.5 py-3 min-w-0">
                  <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)" }}>
                    <Calendar size={17} color="var(--accent-soft)" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: "#ffb454" }} />
                      <div className="text-[15px] font-medium truncate" style={{ letterSpacing: "-0.01em" }}>{profile.displayName}</div>
                    </div>
                    <div className="text-[12.5px] truncate mt-0.5" style={{ color: "var(--text-dim)" }}>{t("people.shareOffer.subtitle", { n: grant.eventCount })}</div>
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
            <Tap key={connection.pairId} haptic="selection" onClick={() => setSelected(connection)} className="w-full text-left block">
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

        <section className="space-y-3">
          <Tap onClick={() => void findContacts()} disabled={busy === "contacts"} className="w-full rounded-[16px] px-3.5 py-3 flex items-center gap-3 text-left" style={{ border: "1px solid var(--card-border)", background: "var(--bg-soft)" }}>
            <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)" }}>
              {busy === "contacts" ? <Spinner size={17} /> : <Contact size={18} color="var(--accent-soft)" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium">{t("people.contacts.title")}</div>
              <div className="text-[12.5px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{t("people.contacts.sub")}</div>
            </div>
          </Tap>
          {contactsMessage && <div className="text-[12.5px] font-medium px-1" style={{ color: contactMatches.length || contactsToInvite.length ? "var(--accent-soft)" : "var(--text-dim)" }}>{contactsMessage}</div>}
          {contactMatches.length > 0 && (
            <Group>
              {contactMatches.map(({ contact, profile }) => (
                <ProfileRow
                  key={profile.uid}
                  profile={profile}
                  subtitle={t("people.contacts.savedAs", { name: contact.displayName })}
                  right={<SmallButton label={t("common.add")} busy={busy === `connect:${profile.uid}`} onClick={() => void connect(profile)} />}
                />
              ))}
            </Group>
          )}
          {contactsToInvite.length > 0 && (
            <section>
              <h2 className="text-[10.5px] uppercase tracking-[0.14em] font-semibold mb-2 px-1" style={{ color: "var(--text-dim)" }}>{t("people.contacts.inviteTitle")}</h2>
              <Group>
                {contactsToInvite.map((contact) => (
                  <ContactRow
                    key={contact.id}
                    contact={contact}
                    right={<SmallButton icon={contact.phones[0] ? MessageCircle : Send} label={t("people.contacts.invite")} busy={busy === `invite:${contact.id}`} onClick={() => void invite(contact)} />}
                  />
                ))}
              </Group>
            </section>
          )}
        </section>

        {sharingConfig?.sharing.groups && <GroupsSection onMessage={(group) => { setChatWith(null); setChatGroup(group); }} />}

        <section>
          <Tap onClick={() => setBlockedOpen((open) => !open)} className="w-full rounded-[14px] px-3.5 py-2.5 flex items-center justify-between text-left" style={{ border: "1px solid var(--card-border)" }}>
            <div className="flex items-center gap-2 min-w-0">
              <Ban size={15} color="var(--text-dim)" />
              <span className="text-[13px] font-medium">{t("people.blocked.title")}</span>
              {blocked.length > 0 && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{blocked.length}</span>}
            </div>
            <ChevronDown size={17} color="var(--text-dim)" style={{ transform: blockedOpen ? "rotate(180deg)" : "none", transition: "transform 0.18s ease" }} />
          </Tap>
          {blockedOpen && (
            <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="mt-2">
              {blocked.length ? (
                <Group>
                  {blocked.map((entry) => (
                    <ProfileRow
                      key={entry.pairId}
                      profile={entry.profile}
                      subtitle={entry.profile.handle ? `@${entry.profile.handle}` : entry.profile.uid}
                      right={<SmallButton label={t("people.blocked.unblock")} busy={busy === `unblock:${entry.pairId}`} onClick={() => void unblock(entry)} />}
                    />
                  ))}
                </Group>
              ) : <EmptyState title={t("people.blocked.empty")} body={t("people.blocked.emptySub")} />}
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
          setChatGroup(null);
          setChatWith(profile);
        }}
      />

      {chatWith && <ChatScreen profile={chatWith} onClose={() => setChatWith(null)} />}
      {chatGroup && <ChatScreen group={chatGroup} onClose={() => setChatGroup(null)} />}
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
      <h2 className="text-[10.5px] uppercase tracking-[0.14em] font-semibold mb-2 px-1" style={{ color: "var(--text-dim)" }}>{title}</h2>
      <Group>{children}</Group>
    </section>
  );
}

/** Grouped list container — a single quiet hairline outline over a solid surface,
 *  with inset dividers between rows. The "drawer" primitive that replaces the old
 *  frosted-glass cards + per-row fills. */
function Group({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="rounded-[16px] overflow-hidden [&>*+*]:border-t [&>*+*]:border-[color:var(--card-border)]"
      style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}
    >
      {children}
    </div>
  );
}

function ProfileRow({ profile, subtitle, badges = [], right }: { profile: SocialProfile; subtitle?: string; badges?: string[]; right?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-3.5 py-3 min-w-0">
      <Avatar profile={profile} />
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-medium truncate" style={{ letterSpacing: "-0.01em" }}>{profile.displayName}</div>
        <div className="text-[12.5px] truncate mt-0.5" style={{ color: "var(--text-dim)" }}>{subtitle || profile.uid}</div>
        {badges.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {badges.map((badge) => <Badge key={badge}>{badge}</Badge>)}
          </div>
        )}
      </div>
      {right}
    </div>
  );
}

function ContactRow({ contact, right }: { contact: DeviceContact; right?: React.ReactNode }) {
  const detail = contact.phones[0] || contact.emails[0] || "";
  const initial = contact.displayName.trim().charAt(0).toUpperCase() || "C";
  return (
    <div className="flex items-center gap-3 px-3.5 py-3 min-w-0">
      <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-[14px] font-semibold" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)" }}>
        {initial}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-medium truncate" style={{ letterSpacing: "-0.01em" }}>{contact.displayName}</div>
        <div className="text-[12.5px] truncate mt-0.5" style={{ color: "var(--text-dim)" }}>{detail}</div>
      </div>
      {right}
    </div>
  );
}

function Avatar({ profile }: { profile: SocialProfile }) {
  const initial = (profile.displayName || profile.handle || "F").trim().charAt(0).toUpperCase() || "F";
  return (
    <div
      className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-[14px] font-semibold overflow-hidden"
      style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)" }}
    >
      {profile.photoRef ? <img src={profile.photoRef} alt="" className="w-full h-full object-cover" /> : initial}
    </div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="px-2 py-0.5 rounded-md text-[10.5px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{children}</span>;
}

function IconButton({ icon: Icon, onClick, busy, danger }: { icon: typeof Check; onClick: () => void; busy?: boolean; danger?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0" style={{ border: "1px solid var(--card-border)" }}>
      {busy ? <Spinner size={15} /> : <Icon size={16} color={danger ? "#ff8f9b" : "var(--accent)"} />}
    </Tap>
  );
}

function SmallButton({ label, onClick, busy, icon: Icon = UserPlus }: { label: string; onClick: () => void; busy?: boolean; icon?: typeof UserPlus }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="h-9 px-3.5 rounded-[11px] flex items-center gap-1.5 text-[12.5px] font-semibold text-white shrink-0" style={{ background: "var(--accent)" }}>
      {busy ? <Spinner size={14} /> : <Icon size={14} />} {label}
    </Tap>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="text-center px-4 py-8" style={{ color: "var(--text-dim)" }}>
      <div className="font-semibold text-[14px]" style={{ color: "var(--text)" }}>{title}</div>
      <div className="text-[12.5px] mt-1 leading-snug">{body}</div>
    </div>
  );
}
