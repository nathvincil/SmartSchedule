import { useEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import type { User } from "firebase/auth";
import { AnimatePresence, motion } from "motion/react";
import { AtSign, Ban, Calendar, Check, ChevronDown, ChevronRight, Contact, LogIn, MessageCircle, RefreshCw, Search, Send, ShieldCheck, Sparkles, UserPlus, UsersRound, X, type LucideIcon } from "lucide-react";
import ChatScreen from "../components/ChatScreen";
import GroupsSection from "../components/GroupsSection";
import Portal from "../components/Portal";
import type { Group as ShareGroup } from "../lib/groups";
import { fetchMyGroups } from "../lib/groups";
import PersonSheet from "../components/PersonSheet";
import { MotionStack, PrimaryButton, Spinner, Tap, spring } from "../components/ui";
import { getDeviceContacts, type DeviceContact } from "../lib/contactMatch";
import { CONTACT_DIRECTORY_INITIAL_LIMIT, contactMatchesSearch, nextContactLimit } from "../lib/contactDirectory";
import { inviteContact } from "../lib/contactInvite";
import { fetchChatMessages, fetchChatThreads } from "../lib/chat";
import {
  PEOPLE_ACTIVITY_REFRESH_EVENT,
  buildPeopleChatActivityMaps,
  groupUnseenShareUpdatesByOwner,
  effectiveChatUnread,
  legacyReceivedSharesNeedingBaseline,
  requestPeopleActivityRefresh,
  type PeopleChatActivity,
  type PeopleShareActivity,
} from "../lib/peopleActivity";
import { haptics } from "../lib/haptics";
import {
  acknowledgePeopleActivity,
  acknowledgeShareActivity,
  cachedPeopleHubData,
  connectSocialProfile,
  fetchShareOfferPreview,
  fetchPeopleHubData,
  fetchBlockedPeople,
  bootstrapSocialProfile,
  isPeopleHubAuthError,
  lookupSocialProfile,
  matchSocialContacts,
  respondShare,
  respondSocialConnection,
  saveSocialProfile,
  socialHandleErrorMessage,
  type PeopleHubData,
} from "../lib/peopleHub";
import { authErrorMessage, signInWithApple, signInWithGoogle, watchCloudUser } from "../lib/cloudSync";
import { hydrateSignedInAccount } from "../lib/accountHydration";
import { fetchSharingConfig } from "../lib/sharingConfig";
import { hashSocialContact } from "../lib/social";
import { socialProfileInviteUrl } from "../lib/socialProfileInvite";
import { shareOwnerAccent } from "../lib/shareScope";
import { resolveEventColor } from "../lib/eventAppearance";
import { dedupePendingShareOffers } from "../lib/shareOfferDedupe";
import { socialProfileHandleForDisplay, socialProfileNameForDisplay, socialProfileNameForViewer } from "../lib/userFacingText";
import { useStore } from "../lib/store";
import type { ShareGrantSummary, ShareOfferPreview, SocialConnection, SocialProfile } from "../lib/types";
import { useT } from "../lib/useT";
import { useTour } from "../lib/tour/controller";
import AppleSignInButton from "../components/AppleSignInButton";
import { isMarketingDemo } from "../lib/marketingDemo";

type BusyKey = string | null;
type BlockedPerson = { pairId: string; profile: SocialProfile };
type ContactMatch = { contact: DeviceContact; profile: SocialProfile };

const EMPTY_HUB: PeopleHubData = { connections: [], shares: { ok: true, owned: [], received: [] }, blocked: [] };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HANDLE_RE = /^[a-z0-9_]{3,20}$/;
const CONNECTION_INITIAL_LIMIT = 8;
const CONNECTION_PAGE_SIZE = 12;

function normalizeSearchQuery(value: string): string {
  return value.trim().replace(/^@/, "");
}

function profileMatchesSearch(profile: SocialProfile, query: string): boolean {
  const needle = query
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase()
    .trim();
  if (!needle) return true;
  return [profile.displayName, profile.handle]
    .some((value) => String(value || "")
      .normalize("NFKD")
      .replace(/\p{Diacritic}/gu, "")
      .toLocaleLowerCase()
      .includes(needle));
}

export default function PeopleScreen({ embedded = false, keyboardOpen = false }: { embedded?: boolean; keyboardOpen?: boolean } = {}) {
  const t = useT();
  const marketingPeopleDemo = isMarketingDemo();
  const sharingConfig = useStore((s) => s.sharingConfig);
  const storeHub = useStore((s) => s.peopleHubData);
  const onboardingName = useStore((s) => s.userProfile.name);
  const peopleIntroSeen = useStore((s) => s.seenFlows["people-profile-setup"] === true);
  const markFlowSeen = useStore((s) => s.markFlowSeen);
  const contactNicknames = useStore((s) => s.contactNicknames);
  const hub = storeHub || EMPTY_HUB;
  const [loading, setLoading] = useState(!cachedPeopleHubData());
  const [busy, setBusy] = useState<BusyKey>(null);
  const [query, setQuery] = useState("");
  const [connectionQuery, setConnectionQuery] = useState("");
  const [visibleConnections, setVisibleConnections] = useState(CONNECTION_INITIAL_LIMIT);
  const [found, setFound] = useState<SocialProfile | null>(null);
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<SocialConnection | null>(null);
  const [contactMatches, setContactMatches] = useState<ContactMatch[]>([]);
  const [contactsToInvite, setContactsToInvite] = useState<DeviceContact[]>([]);
  const [contactsMessage, setContactsMessage] = useState("");
  const [contactsLoaded, setContactsLoaded] = useState(false);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [contactQuery, setContactQuery] = useState("");
  const [visibleContactMatches, setVisibleContactMatches] = useState(CONTACT_DIRECTORY_INITIAL_LIMIT);
  const [visibleContactInvites, setVisibleContactInvites] = useState(CONTACT_DIRECTORY_INITIAL_LIMIT);
  const [blockedOpen, setBlockedOpen] = useState(false);
  useEffect(() => {
    if (blockedOpen) void fetchPeopleHubData().then(() => fetchBlockedPeople()).catch(() => {});
  }, [blockedOpen]);
  const blocked = hub.blocked || [];
  const [chatWith, setChatWith] = useState<SocialProfile | null>(null);
  const [chatGroup, setChatGroup] = useState<ShareGroup | null>(null);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState<"apple" | "google" | null>(null);
  const [authMessage, setAuthMessage] = useState("");
  const [myProfile, setMyProfile] = useState<SocialProfile | null>(null);
  const [introHandle, setIntroHandle] = useState("");
  const [introSaving, setIntroSaving] = useState(false);
  const [introMessage, setIntroMessage] = useState("");
  const [shareOfferPreview, setShareOfferPreview] = useState<{ grant: ShareGrantSummary; preview: ShareOfferPreview } | null>(null);
  const [chatActivityByUid, setChatActivityByUid] = useState<Map<string, PeopleChatActivity>>(new Map());
  const [chatActivityByGroupId, setChatActivityByGroupId] = useState<Map<string, PeopleChatActivity>>(new Map());
  const [selectedActivityShareIds, setSelectedActivityShareIds] = useState<string[]>([]);
  const acknowledgedActivityUidRef = useRef("");
  const baselineShareKeysRef = useRef<Set<string>>(new Set());

  const sharingEnabled = sharingConfig?.sharing.enabled === true;
  const myUid = cloudUser?.uid || "";
  const myEmail = cloudUser?.email?.trim().toLowerCase() || "";
  const filteredContactMatches = useMemo(() => contactMatches.filter(({ contact, profile }) => contactMatchesSearch(contact, contactQuery, [
    profile.displayName,
    profile.handle,
  ])), [contactMatches, contactQuery]);
  const filteredContactsToInvite = useMemo(() => contactsToInvite.filter((contact) => contactMatchesSearch(contact, contactQuery)), [contactsToInvite, contactQuery]);
  const contactResultCount = filteredContactMatches.length + filteredContactsToInvite.length;
  const contactTotalCount = contactMatches.length + contactsToInvite.length;
  const contactMatchPage = filteredContactMatches.slice(0, visibleContactMatches);
  const contactInvitePage = filteredContactsToInvite.slice(0, visibleContactInvites);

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

  useEffect(() => {
    if (marketingPeopleDemo) {
      setCloudUser({ uid: "marketing-alex", email: "alex@example.test" } as User);
      setAuthReady(true);
      return;
    }
    return watchCloudUser((user) => {
      setCloudUser(user);
      setAuthReady(true);
    });
  }, [marketingPeopleDemo]);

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

  // Viewing People acknowledges the badge, but never resolves, hides, or
  // otherwise mutates the requests themselves.
  useEffect(() => {
    if (!sharingEnabled || !myUid || acknowledgedActivityUidRef.current === myUid) return;
    let cancelled = false;
    acknowledgedActivityUidRef.current = myUid;
    void acknowledgePeopleActivity()
      .then(() => {
        if (!cancelled) requestPeopleActivityRefresh();
      })
      .catch(() => {
        // Auth can still be settling on a cold start; permit a later visit to retry.
        if (!cancelled && acknowledgedActivityUidRef.current === myUid) acknowledgedActivityUidRef.current = "";
      });
    return () => { cancelled = true; };
  }, [sharingEnabled, myUid]);

  // Push/local notification taps carry the exact conversation when available.
  // Resolve it after People mounts so the user lands in the chat, rather than
  // only on the directory screen.
  useEffect(() => {
    const onOpenChat = (event: Event) => {
      const chatId = (event as CustomEvent<{ chatId?: string }>).detail?.chatId;
      if (!chatId) return;
      void fetchChatThreads().then((threads) => {
        const thread = threads.find((candidate) => candidate.chatId === chatId);
        if (!thread) return;
        if (thread.kind === "group") {
          void fetchMyGroups().then((groups) => {
            const group = groups.find((candidate) => `group_${candidate.groupId}` === chatId);
            if (group) {
              setChatWith(null);
              setChatGroup(group);
            }
          }).catch(() => {});
          return;
        }
        const target = thread.profiles[0];
        if (target) {
          setChatGroup(null);
          setChatWith(target);
        }
      }).catch(() => {});
    };
    window.addEventListener("fasti-open-chat", onOpenChat);
    return () => window.removeEventListener("fasti-open-chat", onOpenChat);
  }, []);

  // Resolve every unread thread to the person or group that owns it and retain
  // the latest message type so the row can say what is new rather than showing
  // an unexplained red dot.
  useEffect(() => {
    if (!sharingEnabled || !myUid) {
      setChatActivityByUid(new Map());
      setChatActivityByGroupId(new Map());
      return;
    }
    let disposed = false;
    const load = async () => {
      try {
        const threads = await fetchChatThreads();
        const unreadThreads = threads.filter((thread) => effectiveChatUnread(thread) > 0);
        const latestByChatId = new Map(await Promise.all(unreadThreads.map(async (thread) => {
          const latest = await fetchChatMessages(thread.chatId, { limit: 1 })
            .then((result) => result.messages[0] || null)
            .catch(() => null);
          return [thread.chatId, latest] as const;
        })));
        if (disposed) return;
        const activity = buildPeopleChatActivityMaps(threads, latestByChatId, myUid);
        setChatActivityByUid(activity.byUid);
        setChatActivityByGroupId(activity.byGroupId);
      } catch {
        /* best-effort — the badge is a nice-to-have, never blocks the list */
      }
    };
    void load();
    const onActivityRefresh = (event: Event) => {
      const detail = event instanceof CustomEvent
        ? event.detail as { chatRead?: { chatId?: string }; chatReadFailed?: string } | undefined
        : undefined;
      const chatId = detail?.chatRead?.chatId;
      if (chatId) {
        // Opening a conversation is enough to consider its current delivery seen.
        // Keep the row clear while the read request is in flight; ChatScreen emits a
        // plain refresh after success or chatReadFailed if the server rejects it.
        setChatActivityByUid((current) => new Map(
          [...current].filter(([, activity]) => activity.chatId !== chatId),
        ));
        setChatActivityByGroupId((current) => new Map(
          [...current].filter(([, activity]) => activity.chatId !== chatId),
        ));
        return;
      }
      void load();
    };
    window.addEventListener(PEOPLE_ACTIVITY_REFRESH_EVENT, onActivityRefresh);
    return () => {
      disposed = true;
      window.removeEventListener(PEOPLE_ACTIVITY_REFRESH_EVENT, onActivityRefresh);
    };
  }, [sharingEnabled, myUid]);

  useEffect(() => {
    if (!sharingEnabled || !myUid) {
      setMyProfile(null);
      return;
    }
    let alive = true;
    void bootstrapSocialProfile(onboardingName)
      .then((profile) => { if (alive) setMyProfile(profile); })
      .catch((error) => {
        if (!alive) return;
        setMyProfile(null);
        handlePeopleError(error, "people.profile.loadFailed");
      });
    return () => { alive = false; };
  }, [sharingEnabled, myUid, onboardingName]);

  useEffect(() => {
    if (!myProfile || peopleIntroSeen) return;
    setIntroHandle(myProfile.handle || "");
    setIntroMessage("");
  }, [myProfile?.uid, myProfile?.handle, peopleIntroSeen]);

  const pendingIn = hub.connections.filter((connection) => connection.status === "pending_in");
  const pendingOut = hub.connections.filter((connection) => connection.status === "pending_out");
  const accepted = hub.connections.filter((connection) => connection.status === "accepted");
  const filteredAccepted = useMemo(
    () => accepted.filter((connection) => profileMatchesSearch(connection.profile, connectionQuery)),
    [accepted, connectionQuery],
  );
  const visibleAccepted = filteredAccepted.slice(0, visibleConnections);
  const pendingShareOffers = useMemo(() => dedupePendingShareOffers(hub.shares.received), [hub.shares.received]);
  const shareActivityByUid = useMemo(
    () => groupUnseenShareUpdatesByOwner(hub.shares.received),
    [hub.shares.received],
  );

  const selectedProfile = selected?.profile || null;

  // Legacy shares predate recipient-specific cursors. Anchor them once at the
  // current revision so an old share cannot masquerade as a brand-new update.
  useEffect(() => {
    if (!sharingEnabled || !myUid) {
      baselineShareKeysRef.current.clear();
      return;
    }
    const legacy = legacyReceivedSharesNeedingBaseline(hub.shares.received)
      .filter((grant) => !baselineShareKeysRef.current.has(`${grant.shareId}:${grant.rev}`));
    if (!legacy.length) return;
    const keys = legacy.map((grant) => `${grant.shareId}:${grant.rev}`);
    keys.forEach((key) => baselineShareKeysRef.current.add(key));
    void acknowledgeShareActivity(legacy)
      .then(() => fetchPeopleHubData())
      .then(() => requestPeopleActivityRefresh())
      .catch(() => keys.forEach((key) => baselineShareKeysRef.current.delete(key)));
  }, [sharingEnabled, myUid, hub.shares.received]);

  const acknowledgeShareUpdates = async (activity: PeopleShareActivity) => {
    const targets = hub.shares.received.filter((grant) => activity.shareIds.includes(grant.shareId));
    if (!targets.length) return;
    const ids = new Set(targets.map((grant) => grant.shareId));
    const currentHub = useStore.getState().peopleHubData;
    if (currentHub) {
      useStore.getState().setPeopleHubData({
        ...currentHub,
        shares: {
          ...currentHub.shares,
          received: currentHub.shares.received.map((grant) =>
            ids.has(grant.shareId) ? { ...grant, seenRev: grant.rev } : grant,
          ),
        },
      });
    }
    requestPeopleActivityRefresh();
    try {
      await acknowledgeShareActivity(targets);
    } catch {
      await fetchPeopleHubData().catch(() => null);
      requestPeopleActivityRefresh();
    }
  };

  // Opening a connection must always show the person sheet first. An unread message
  // is one piece of activity, not a forced deep-link: the sheet is where people can
  // still choose Message, Share, Challenge, Report, or Block. ChatScreen owns the
  // read acknowledgement once the user explicitly opens Message.
  const openConnection = (connection: SocialConnection) => {
    const uid = connection.profile.uid;
    const shareActivity = shareActivityByUid.get(uid);
    setSelectedActivityShareIds(shareActivity?.shareIds || []);
    setSelected(connection);
    if (shareActivity) void acknowledgeShareUpdates(shareActivity);
  };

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
    return socialProfileHandleForDisplay(found);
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
      setShareOfferPreview(null);
      haptics.success();
      if (action === "accept") void import("../lib/referralPrompt").then((m) => m.maybeShowReferralPrompt("share_accepted"));
    } catch {
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const openShareOfferPreview = async (grant: ShareGrantSummary) => {
    setBusy(`preview:share:${grant.shareId}`);
    setMessage("");
    try {
      const preview = await fetchShareOfferPreview(grant.shareId);
      setShareOfferPreview({ grant, preview });
      haptics.selection();
    } catch (error) {
      handlePeopleError(error, "people.shareOffer.loadFailed");
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const findContacts = async () => {
    setBusy("contacts");
    setContactsOpen(true);
    setContactsMessage("");
    setContactQuery("");
    setVisibleContactMatches(CONTACT_DIRECTORY_INITIAL_LIMIT);
    setVisibleContactInvites(CONTACT_DIRECTORY_INITIAL_LIMIT);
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
      setContactsLoaded(true);
      setBusy(null);
    }
  };

  const toggleContacts = () => {
    if (!contactsLoaded) {
      void findContacts();
      return;
    }
    setContactsOpen((open) => !open);
  };

  const updateContactQuery = (value: string) => {
    setContactQuery(value);
    setVisibleContactMatches(CONTACT_DIRECTORY_INITIAL_LIMIT);
    setVisibleContactInvites(CONTACT_DIRECTORY_INITIAL_LIMIT);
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
      await refresh(false);
      await fetchBlockedPeople();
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
      const hydration = await hydrateSignedInAccount(user);
      if (hydration.cloudError) throw hydration.cloudError;
      setCloudUser(user);
      setAuthMessage(t("sync.signedIn"));
      haptics.success();
    } catch (error) {
      setAuthMessage(authErrorMessage(error, provider));
      haptics.error();
    } finally {
      setAuthBusy(null);
    }
  };

  const finishPeopleIntro = async () => {
    if (!myProfile || introSaving) return;
    const handle = normalizeSearchQuery(introHandle).toLowerCase();
    if (!HANDLE_RE.test(handle)) {
      setIntroMessage(t("people.profile.handleInvalid"));
      haptics.error();
      return;
    }
    setIntroSaving(true);
    setIntroMessage("");
    try {
      const next = await saveSocialProfile({
        displayName: onboardingName?.trim() || myProfile.displayName,
        handle,
        discoverableByHandle: true,
      });
      setMyProfile(next);
      markFlowSeen("people-profile-setup");
      haptics.success();
      window.setTimeout(() => useTour.getState().start("people-getting-started"), 160);
    } catch (error) {
      setIntroMessage(socialHandleErrorMessage(error, t));
      haptics.error();
    } finally {
      setIntroSaving(false);
    }
  };

  if (!sharingEnabled && !embedded) return null;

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
            <div className="text-[12.5px] mt-1" style={{ color: "var(--text-dim)" }}>{t("ui.peopleSignIn")}</div>
          </div>
          <div className="mx-auto grid w-full max-w-[420px] gap-2 text-left sm:grid-cols-3">
            {[
              { icon: Calendar, title: "Share the right scope", detail: "Choose which dates and details another person can see." },
              { icon: MessageCircle, title: "Plan together", detail: "Keep chats, groups, and schedule context in one place." },
              { icon: ShieldCheck, title: "Approve changes", detail: "Review proposals before anything changes on your calendar." },
            ].map(({ icon: Icon, title, detail }) => (
              <div key={title} className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                <Icon size={17} color="var(--accent-soft)" />
                <div className="mt-2 text-[12.5px] font-bold">{title}</div>
                <div className="mt-0.5 text-[11px] leading-snug" style={{ color: "var(--text-dim)" }}>{detail}</div>
              </div>
            ))}
          </div>
          <div className="mx-auto w-full max-w-[375px] space-y-2">
            {Capacitor.getPlatform() === "ios" && (
              <AppleSignInButton
                label={t("sync.signInApple")}
                disabled={!!authBusy}
                loading={authBusy === "apple"}
                onClick={() => void signIn("apple")}
              />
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
    <>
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
            <Tap onClick={() => void lookup()} disabled={busy === "search"} className="w-11 h-11 rounded-[13px] flex items-center justify-center shrink-0" style={{ background: "var(--accent-control)" }}>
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
                      <div className="text-[15px] font-medium truncate" style={{ letterSpacing: "-0.01em" }}>{socialProfileNameForViewer(profile, contactNicknames, t("people.profile.shareNameFallback"))}</div>
                    </div>
                    <div className="text-[12.5px] truncate mt-0.5" style={{ color: "var(--text-dim)" }}>{t("people.shareOffer.subtitle", { n: grant.eventCount })}</div>
                  </div>
                  <SmallButton
                    label={t("people.shareOffer.review")}
                    icon={Calendar}
                    busy={busy === `preview:share:${grant.shareId}`}
                    onClick={() => void openShareOfferPreview(grant)}
                  />
                </div>
              );
            })}
          </Section>
        )}

        <section className="space-y-2">
          <div className="flex items-center justify-between gap-3 px-1">
            <h2 className="text-[10.5px] uppercase tracking-[0.14em] font-semibold" style={{ color: "var(--text-dim)" }}>{t("people.connections")}</h2>
            {accepted.length > 0 && <span className="text-[11px] tabular-nums" style={{ color: "var(--text-dim)" }}>{filteredAccepted.length}</span>}
          </div>
          {accepted.length > 0 && (
            <div className="relative h-11">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" color="var(--text-dim)" />
              <input
                type="search"
                value={connectionQuery}
                onChange={(event) => {
                  setConnectionQuery(event.target.value);
                  setVisibleConnections(CONNECTION_INITIAL_LIMIT);
                }}
                placeholder={t("people.connections.search")}
                aria-label={t("people.connections.search")}
                autoCorrect="off"
                spellCheck={false}
                className="w-full h-11 rounded-[13px] pl-9 pr-10 text-[14px] outline-none"
                style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)", color: "var(--text)" }}
              />
              {connectionQuery && (
                <Tap onClick={() => { setConnectionQuery(""); setVisibleConnections(CONNECTION_INITIAL_LIMIT); }} aria-label={t("people.connections.clearSearch")} className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center">
                  <X size={15} color="var(--text-dim)" />
                </Tap>
              )}
            </div>
          )}
          {accepted.length ? (
            <>
              {visibleAccepted.length > 0 ? (
                <Group>
                  {visibleAccepted.map((connection) => {
                    const chatActivity = chatActivityByUid.get(connection.profile.uid);
                    const shareActivity = shareActivityByUid.get(connection.profile.uid);
                    return (
                      <Tap key={connection.pairId} haptic="selection" onClick={() => openConnection(connection)} className="w-full text-left block">
                        <ProfileRow
                          profile={connection.profile}
                          badges={[
                            ...peopleActivityBadges(chatActivity, shareActivity, t),
                            ...shareBadges(connection.profile, hub.shares.owned, hub.shares.received, t),
                          ]}
                          unread={(chatActivity?.unread || 0) + (shareActivity?.count || 0)}
                          right={<ChevronRight size={18} color="var(--text-dim)" />}
                        />
                      </Tap>
                    );
                  })}
                </Group>
              ) : (
                <EmptyState title={t("people.connections.noSearchResults")} body={t("people.connections.noSearchResultsSub")} />
              )}
              <ConnectionListControls
                total={filteredAccepted.length}
                visible={visibleConnections}
                onMore={() => setVisibleConnections((count) => Math.min(filteredAccepted.length, Math.max(CONNECTION_INITIAL_LIMIT, count) + CONNECTION_PAGE_SIZE))}
                onLess={() => setVisibleConnections(CONNECTION_INITIAL_LIMIT)}
              />
            </>
          ) : <EmptyState title={t("people.empty.title")} body={t("people.empty.body")} />}
          {pendingOut.length > 0 && (
            <Group>
              {pendingOut.map((connection) => (
                <ProfileRow
                  key={connection.pairId}
                  profile={connection.profile}
                  badges={[t("people.badge.requestSent")]}
                />
              ))}
            </Group>
          )}
        </section>

        <section className="space-y-2">
          <Tap onClick={toggleContacts} disabled={busy === "contacts"} aria-expanded={contactsOpen} className="w-full rounded-[16px] px-3.5 py-3 flex items-center gap-3 text-left" style={{ border: "1px solid var(--card-border)", background: "var(--bg-soft)" }}>
            <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)" }}>
              {busy === "contacts" ? <Spinner size={17} /> : <Contact size={18} color="var(--accent-soft)" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium">{t("people.contacts.title")}</div>
              <div className="text-[12.5px] mt-0.5 leading-snug truncate" style={{ color: "var(--text-dim)" }}>
                {contactsLoaded ? t("people.contacts.loaded", { n: contactTotalCount }) : t("people.contacts.sub")}
              </div>
            </div>
            {contactsLoaded && contactTotalCount > 0 && (
              <span className="min-w-7 h-7 px-2 rounded-full inline-flex items-center justify-center text-[11px] font-semibold shrink-0" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{contactTotalCount}</span>
            )}
            <ChevronDown size={18} color="var(--text-dim)" className="shrink-0" style={{ transform: contactsOpen ? "rotate(180deg)" : "none", transition: "transform 0.18s ease" }} />
          </Tap>
          {contactsOpen && contactsLoaded && (
            <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="space-y-3 pt-1">
              {contactTotalCount > 0 && (
                <div className="flex gap-2">
                  <div className="relative min-w-0 flex-1 h-11">
                    <Search size={16} color="var(--text-dim)" className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={contactQuery}
                      onChange={(event) => updateContactQuery(event.target.value)}
                      placeholder={t("people.contacts.search")}
                      aria-label={t("people.contacts.search")}
                      autoCorrect="off"
                      spellCheck={false}
                      className="w-full h-11 rounded-[13px] pl-9 pr-10 text-[14px] outline-none"
                      style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)", color: "var(--text)" }}
                    />
                    {contactQuery && (
                      <Tap onClick={() => updateContactQuery("")} aria-label={t("people.contacts.clearSearch")} className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center">
                        <X size={15} color="var(--text-dim)" />
                      </Tap>
                    )}
                  </div>
                  <Tap onClick={() => void findContacts()} disabled={busy === "contacts"} aria-label={t("people.contacts.refresh")} title={t("people.contacts.refresh")} className="w-11 h-11 rounded-[13px] flex items-center justify-center shrink-0" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
                    {busy === "contacts" ? <Spinner size={15} /> : <RefreshCw size={16} color="var(--text-dim)" />}
                  </Tap>
                </div>
              )}

              {contactsMessage && <div className="text-[12.5px] font-medium px-1" style={{ color: contactTotalCount ? "var(--accent-soft)" : "var(--text-dim)" }}>{contactsMessage}</div>}

              {contactQuery && contactResultCount === 0 && (
                <div className="rounded-[14px] px-4 py-5 text-center text-[13px]" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
                  {t("people.contacts.noSearchResults")}
                </div>
              )}

              {contactMatchPage.length > 0 && (
                <section>
                  <h2 className="text-[10.5px] uppercase tracking-[0.14em] font-semibold mb-2 px-1" style={{ color: "var(--text-dim)" }}>{t("people.contacts.onFastiTitle")}</h2>
                  <Group>
                    {contactMatchPage.map(({ contact, profile }) => (
                      <ProfileRow
                        key={profile.uid}
                        profile={profile}
                        subtitle={t("people.contacts.savedAs", { name: contact.displayName })}
                        right={<SmallButton label={t("common.add")} busy={busy === `connect:${profile.uid}`} onClick={() => void connect(profile)} />}
                      />
                    ))}
                  </Group>
                  <ContactListControls
                    total={filteredContactMatches.length}
                    visible={visibleContactMatches}
                    onMore={() => setVisibleContactMatches((count) => nextContactLimit(count, filteredContactMatches.length))}
                    onLess={() => setVisibleContactMatches(CONTACT_DIRECTORY_INITIAL_LIMIT)}
                  />
                </section>
              )}

              {contactInvitePage.length > 0 && (
                <section>
                  <div className="flex items-center justify-between gap-3 mb-2 px-1">
                    <h2 className="text-[10.5px] uppercase tracking-[0.14em] font-semibold" style={{ color: "var(--text-dim)" }}>{t("people.contacts.inviteTitle")}</h2>
                    <span className="text-[11px] tabular-nums" style={{ color: "var(--text-dim)" }}>{filteredContactsToInvite.length}</span>
                  </div>
                  <Group>
                    {contactInvitePage.map((contact) => (
                      <ContactRow
                        key={contact.id}
                        contact={contact}
                        right={<SmallButton icon={contact.phones[0] ? MessageCircle : Send} label={t("people.contacts.invite")} busy={busy === `invite:${contact.id}`} onClick={() => void invite(contact)} />}
                      />
                    ))}
                  </Group>
                  <ContactListControls
                    total={filteredContactsToInvite.length}
                    visible={visibleContactInvites}
                    onMore={() => setVisibleContactInvites((count) => nextContactLimit(count, filteredContactsToInvite.length))}
                    onLess={() => setVisibleContactInvites(CONTACT_DIRECTORY_INITIAL_LIMIT)}
                  />
                </section>
              )}
            </motion.div>
          )}
        </section>

        {sharingConfig?.sharing.groups && (
          <GroupsSection
            activityByGroupId={chatActivityByGroupId}
            onMessage={(group) => {
              setSelectedActivityShareIds([]);
              setChatWith(null);
              setChatGroup(group);
            }}
          />
        )}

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
        attentionShareIds={selectedActivityShareIds}
        onClose={() => {
          setSelected(null);
          setSelectedActivityShareIds([]);
        }}
        onChanged={async ({ dismiss = true } = {}) => {
          await refresh(false);
          if (dismiss) {
            setSelected(null);
            setSelectedActivityShareIds([]);
          }
        }}
        onBlocked={(profile, pairId) => {
          void profile;
          void pairId;
        }}
        onMessage={(profile) => {
          setSelected(null);
          setSelectedActivityShareIds([]);
          setChatGroup(null);
          setChatWith(profile);
        }}
        onReviewOffer={(grant) => {
          setSelected(null);
          setSelectedActivityShareIds([]);
          void openShareOfferPreview(grant);
        }}
      />

      {chatWith && <ChatScreen profile={chatWith} onClose={() => setChatWith(null)} />}
      {chatGroup && <ChatScreen group={chatGroup} onClose={() => setChatGroup(null)} />}
    </div>
    <AnimatePresence>
      {myProfile && !peopleIntroSeen && (
        <PeopleWelcomeDialog
          name={onboardingName?.trim() || myProfile.displayName}
          handle={introHandle}
          saving={introSaving}
          message={introMessage}
          onHandleChange={setIntroHandle}
          onContinue={() => void finishPeopleIntro()}
          t={t}
        />
      )}
      {shareOfferPreview && (
        <ShareOfferPreviewDialog
          grant={shareOfferPreview.grant}
          preview={shareOfferPreview.preview}
          busy={busy}
          onClose={() => setShareOfferPreview(null)}
          onRespond={(action) => void respondOffer(shareOfferPreview.grant, action)}
          t={t}
        />
      )}
    </AnimatePresence>
    </>
  );
}

function ShareOfferPreviewDialog({
  grant,
  preview,
  busy,
  onClose,
  onRespond,
  t,
}: {
  grant: ShareGrantSummary;
  preview: ShareOfferPreview;
  busy: BusyKey;
  onClose: () => void;
  onRespond: (action: "accept" | "decline") => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  const contactNicknames = useStore((s) => s.contactNicknames);
  const owner = socialProfileNameForViewer(grant.ownerProfile, contactNicknames, t("people.profile.shareNameFallback"));
  const accepting = busy === `accept:share:${grant.shareId}`;
  const declining = busy === `decline:share:${grant.shareId}`;
  const responding = accepting || declining;
  const grouped = preview.events.reduce<Record<string, ShareOfferPreview["events"]>>((groups, event) => {
    (groups[event.date] ||= []).push(event);
    return groups;
  }, {});
  return (
    <Portal>
    <motion.div
      className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center overflow-y-auto overscroll-contain p-3 sm:p-5"
      style={{ paddingTop: "max(calc(var(--safe-top) + 12px), 12px)", paddingBottom: "max(calc(var(--safe-bottom) + 12px), 12px)" }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      aria-modal="true"
      role="dialog"
      aria-labelledby="share-offer-preview-title"
    >
      <button aria-label={t("common.cancel")} onClick={onClose} disabled={responding} className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" />
      <motion.section
        className="people-offer-card relative w-full max-w-[520px] max-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-24px)] overflow-y-auto overscroll-contain rounded-[22px] p-5 sm:p-6"
        initial={{ opacity: 0, y: 20, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20, scale: 0.985 }}
        transition={spring}
        style={{ background: "var(--card)", border: "1px solid var(--card-border)", boxShadow: "0 24px 64px rgba(0,0,0,.32)" }}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="share-offer-preview-title" className="text-[21px] font-semibold tracking-[-0.02em]">{t("people.shareOffer.reviewTitle")}</h2>
            <p className="text-[13px] leading-relaxed mt-1" style={{ color: "var(--text-dim)" }}>{t("people.shareOffer.reviewSub", { name: owner })}</p>
          </div>
          <Tap ariaLabel={t("common.cancel")} onClick={onClose} disabled={responding} className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
            <X size={18} />
          </Tap>
        </div>

        <div className="flex flex-wrap gap-2 mt-4">
          <OfferPill icon={Calendar} label={t("people.shareOffer.eventCount", { n: preview.eventCount })} />
          <OfferPill icon={RefreshCw} label={preview.autoSync ? t("people.shareOffer.autoSync") : t("people.shareOffer.snapshot")} />
          <OfferPill icon={preview.permissions.edit ? Check : ShieldCheck} label={preview.permissions.edit ? t("people.shareOffer.canEdit") : t("people.shareOffer.viewOnly")} />
        </div>

        <div className="mt-5 space-y-4">
          {Object.entries(grouped).map(([date, events]) => (
            <div key={date}>
              <div className="text-[11px] uppercase tracking-[0.12em] font-semibold mb-2" style={{ color: "var(--text-dim)" }}>{formatShareOfferDate(date)}</div>
              <div className="space-y-2">
                {events.map((event) => (
                  <div key={event.id} className="flex items-center gap-3 rounded-[13px] px-3 py-2.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                    <span className="w-1.5 self-stretch min-h-9 rounded-full shrink-0" style={{ background: resolveEventColor(event, "var(--accent)") }} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] font-semibold truncate">{event.title}</div>
                      <div className="text-[12px] mt-0.5" style={{ color: "var(--text-dim)" }}>
                        {event.reminder ? t("people.shareOffer.reminder") : event.allDay ? t("people.shareOffer.allDay") : `${event.start} - ${event.end}`}
                        {event.cancelled ? ` · ${t("people.shareOffer.cancelled")}` : ""}
                      </div>
                    </div>
                    {event.category && <span className="text-[11px] truncate max-w-24" style={{ color: "var(--text-dim)" }}>{event.category}</span>}
                  </div>
                ))}
              </div>
            </div>
          ))}
          {!preview.events.length && <p className="text-[13px] py-5 text-center" style={{ color: "var(--text-dim)" }}>{t("people.shareOffer.empty")}</p>}
          {preview.truncated && <p className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("people.shareOffer.truncated", { n: preview.events.length })}</p>}
        </div>

        <div className="grid grid-cols-2 gap-2 mt-6">
          <Tap onClick={() => onRespond("decline")} disabled={responding} className="h-12 rounded-[13px] flex items-center justify-center gap-2 text-[14px] font-semibold" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}>
            {declining ? <Spinner size={17} /> : <X size={17} />}
            {t("people.shareOffer.decline")}
          </Tap>
          <Tap onClick={() => onRespond("accept")} disabled={responding} className="h-12 rounded-[13px] flex items-center justify-center gap-2 text-[14px] font-semibold text-white" style={{ background: "var(--grad)" }}>
            {accepting ? <Spinner size={17} /> : <Check size={17} />}
            {t("people.shareOffer.accept")}
          </Tap>
        </div>
      </motion.section>
    </motion.div>
    </Portal>
  );
}

function OfferPill({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full text-[11.5px] font-medium" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
      <Icon size={14} />
      {label}
    </span>
  );
}

function formatShareOfferDate(value: string): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : null;
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(date)
    : value || "";
}

function PeopleWelcomeDialog({
  name,
  handle,
  saving,
  message,
  onHandleChange,
  onContinue,
  t,
}: {
  name: string;
  handle: string;
  saving: boolean;
  message: string;
  onHandleChange: (value: string) => void;
  onContinue: () => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  return (
    <Portal>
    <motion.div
      className="people-welcome-dialog fixed inset-0 z-[110] flex items-start sm:items-center justify-center overflow-y-auto overscroll-contain p-3 sm:p-5"
      style={{ paddingTop: "max(calc(var(--safe-top) + 12px), 12px)", paddingBottom: "max(calc(var(--safe-bottom) + 12px), 12px)" }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      aria-modal="true"
      role="dialog"
      aria-labelledby="people-welcome-title"
    >
      <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px]" />
      <motion.section
        className="people-welcome-card relative w-full max-w-[460px] max-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-24px)] overflow-y-auto overscroll-contain rounded-[22px] p-5 sm:p-6"
        initial={{ opacity: 0, y: 20, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20, scale: 0.985 }}
        transition={spring}
        style={{ background: "var(--card)", border: "1px solid var(--card-border)", boxShadow: "0 24px 64px rgba(0,0,0,.32)" }}
      >
        <div className="w-11 h-11 rounded-[15px] flex items-center justify-center mb-4" style={{ background: "var(--grad)" }}>
          <UsersRound size={22} color="#fff" />
        </div>
        <h2 id="people-welcome-title" className="text-[22px] font-semibold tracking-[-0.02em]">{t("people.intro.title")}</h2>
        <p className="text-[13px] leading-relaxed mt-2" style={{ color: "var(--text-dim)" }}>{t("people.intro.sub")}</p>

        <label className="block mt-5">
          <span className="text-[12px] font-semibold">{t("people.profile.username")}</span>
          <span className="block text-[11.5px] leading-snug mt-1" style={{ color: "var(--text-dim)" }}>{t("people.intro.usernameHint", { name: name || t("people.profile.shareNameFallback") })}</span>
          <div className="relative mt-2">
            <AtSign size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2" color="var(--text-dim)" />
            <input
              value={handle}
              onChange={(event) => onHandleChange(normalizeSearchQuery(event.target.value).toLowerCase())}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={20}
              aria-label={t("people.profile.username")}
              className="w-full h-12 rounded-[13px] pl-10 pr-3 text-[15px] outline-none"
              style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
            />
          </div>
        </label>

        <div className="grid gap-2 mt-5">
          <PeopleIntroFeature icon={Calendar} title={t("people.intro.shareTitle")} body={t("people.intro.shareBody")} />
          <PeopleIntroFeature icon={Sparkles} title={t("people.intro.coordinateTitle")} body={t("people.intro.coordinateBody")} />
          <PeopleIntroFeature icon={ShieldCheck} title={t("people.intro.privateTitle")} body={t("people.intro.privateBody")} />
        </div>

        {message && <p role="alert" className="text-[12px] font-medium mt-3" style={{ color: "#ff8f9b" }}>{message}</p>}
        <div className="sticky bottom-0 pt-3 -mx-1 px-1" style={{ background: "var(--card)" }}>
          <PrimaryButton onClick={onContinue} loading={saving} className="w-full h-12 text-[14px]">
            {t("people.intro.continue")}
          </PrimaryButton>
        </div>
      </motion.section>
    </motion.div>
    </Portal>
  );
}

function PeopleIntroFeature({ icon: Icon, title, body }: { icon: typeof Calendar; title: string; body: string }) {
  return (
    <div className="flex gap-3 p-3 rounded-[14px]" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
      <div className="w-8 h-8 rounded-[10px] shrink-0 flex items-center justify-center" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)" }}>
        <Icon size={16} color="var(--accent-soft)" />
      </div>
      <div className="min-w-0">
        <div className="text-[12.5px] font-semibold">{title}</div>
        <div className="text-[11.5px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{body}</div>
      </div>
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

function peopleActivityBadges(
  chat: PeopleChatActivity | undefined,
  share: PeopleShareActivity | undefined,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string[] {
  const badges: string[] = [];
  if (chat?.kind === "proposal") badges.push(t("people.activity.proposal"));
  else if (chat?.kind === "planner") badges.push(t("people.activity.planner"));
  else if (chat) badges.push(chat.unread === 1 ? t("people.activity.message") : t("people.activity.messages", { n: chat.unread }));
  if (share) badges.push(share.count === 1 ? t("people.activity.share") : t("people.activity.shares", { n: share.count }));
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

function ConnectionListControls({ total, visible, onMore, onLess }: { total: number; visible: number; onMore: () => void; onLess: () => void }) {
  const t = useT();
  const remaining = Math.max(0, total - visible);
  const nextCount = Math.min(remaining, CONNECTION_PAGE_SIZE);
  if (total <= CONNECTION_INITIAL_LIMIT) return null;
  return (
    <div className="flex items-center justify-center gap-2 mt-2">
      {remaining > 0 && (
        <Tap onClick={onMore} className="min-h-9 px-3 rounded-[11px] text-[12px] font-semibold" style={{ background: "var(--fill)", color: "var(--text)" }}>
          {t("people.connections.showMore", { n: nextCount })}
        </Tap>
      )}
      {visible > CONNECTION_INITIAL_LIMIT && (
        <Tap onClick={onLess} className="min-h-9 px-3 rounded-[11px] text-[12px] font-semibold" style={{ color: "var(--text-dim)" }}>
          {t("people.connections.showLess")}
        </Tap>
      )}
    </div>
  );
}

function ContactListControls({ total, visible, onMore, onLess }: { total: number; visible: number; onMore: () => void; onLess: () => void }) {
  const t = useT();
  const remaining = Math.max(0, total - visible);
  const nextCount = Math.min(remaining, Math.max(0, nextContactLimit(visible, total) - visible));
  if (total <= CONTACT_DIRECTORY_INITIAL_LIMIT) return null;
  return (
    <div className="flex items-center justify-center gap-2 mt-2">
      {remaining > 0 && (
        <Tap onClick={onMore} className="min-h-9 px-3 rounded-[11px] text-[12px] font-semibold" style={{ background: "var(--fill)", color: "var(--text)" }}>
          {t("people.contacts.showMore", { n: nextCount })}
        </Tap>
      )}
      {visible > CONTACT_DIRECTORY_INITIAL_LIMIT && (
        <Tap onClick={onLess} className="min-h-9 px-3 rounded-[11px] text-[12px] font-semibold" style={{ color: "var(--text-dim)" }}>
          {t("people.contacts.showLess")}
        </Tap>
      )}
    </div>
  );
}

function ProfileRow({ profile, subtitle, badges = [], right, unread = 0 }: { profile: SocialProfile; subtitle?: string; badges?: string[]; right?: React.ReactNode; unread?: number }) {
  const t = useT();
  const contactNicknames = useStore((s) => s.contactNicknames);
  const displayName = socialProfileNameForViewer(profile, contactNicknames, t("people.profile.shareNameFallback"));
  const visibleSubtitle = subtitle?.trim() || socialProfileHandleForDisplay(profile);
  return (
    <div className="flex items-center gap-3 px-3.5 py-3 min-w-0">
      <Avatar profile={profile} unread={unread} />
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-medium truncate" style={{ letterSpacing: "-0.01em" }}>{displayName}</div>
        {visibleSubtitle && <div className="text-[12.5px] truncate mt-0.5" style={{ color: "var(--text-dim)" }}>{visibleSubtitle}</div>}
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

function Avatar({ profile, unread = 0 }: { profile: SocialProfile; unread?: number }) {
  const contactNicknames = useStore((s) => s.contactNicknames);
  const initial = socialProfileNameForViewer(profile, contactNicknames, "F").trim().charAt(0).toUpperCase() || "F";
  return (
    <div className="relative shrink-0">
      <div
        className="w-10 h-10 rounded-full flex items-center justify-center text-[14px] font-semibold overflow-hidden"
        style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)" }}
      >
        {profile.photoRef ? <img src={profile.photoRef} alt="" className="w-full h-full object-cover" /> : initial}
      </div>
      {unread > 0 && (
        <span
          className="absolute top-0 right-0 w-2.5 h-2.5 rounded-full"
          style={{ background: "#ff5c5c", border: "1.5px solid var(--bg-soft)" }}
          aria-hidden="true"
        />
      )}
    </div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="px-2 py-0.5 rounded-md text-[10.5px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{children}</span>;
}

function IconButton({ icon: Icon, onClick, busy, danger }: { icon: typeof Check; onClick: () => void; busy?: boolean; danger?: boolean }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0" style={{ border: "1px solid var(--card-border)" }}>
      {busy ? <Spinner size={15} /> : <Icon size={16} color={danger ? "#ff8f9b" : "var(--accent-soft)"} />}
    </Tap>
  );
}

function SmallButton({ label, onClick, busy, icon: Icon = UserPlus }: { label: string; onClick: () => void; busy?: boolean; icon?: typeof UserPlus }) {
  return (
    <Tap onClick={onClick} disabled={busy} className="h-9 px-3.5 rounded-[11px] flex items-center gap-1.5 text-[12.5px] font-semibold text-white shrink-0" style={{ background: "var(--accent-control)" }}>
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
