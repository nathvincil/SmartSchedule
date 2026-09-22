import { collection, doc, onSnapshot, query, where, type DocumentData, type QueryDocumentSnapshot, type Unsubscribe } from "firebase/firestore";
import type { User } from "firebase/auth";
import { API_BASE, fetchWithTimeout } from "./apiBase";
import { apiHeadersAsync, currentFirebaseAuthToken } from "./ai";
import { retryUnauthorizedOnce } from "./authRetry";
import { createAccountRefresh } from "./accountRefresh";
import { startVisiblePolling } from "./visiblePolling";
import { reprojectContent, shareInboxContent, stableContent } from "./shareRefreshPolicy";
import { friendlyApiError } from "./apiErrors";
import { auth, authenticatedFirestoreSubscription, db } from "./firebase";
import { mergeSharedEventDeviceState, sharedEventStoreKey, useStore } from "./store";
import { isReceivedSharedProjection } from "./sharedEventIdentity";
import type { SchedEvent, ShareGrantSummary, SharedSchedEvent, SocialProfile } from "./types";

export type SharedEventMutationOp = "edit" | "delete";

type ShareMineResponse = {
  ok: true;
  owned: ShareGrantSummary[];
  received: ShareGrantSummary[];
};

type ShareEventDocInput =
  | QueryDocumentSnapshot<DocumentData>
  | ({ id?: string; data?: () => DocumentData } & Record<string, unknown>)
  | Record<string, unknown>;

let onShareOfferChanged: (() => void) | null = null;
/** Lets another module (peopleHub.ts) react to offer changes without shareSync.ts
 *  importing it back — avoids a module cycle since peopleHub.ts already imports shareSync.ts. */
export function setShareOfferChangeListener(listener: (() => void) | null): void {
  onShareOfferChanged = listener;
}

let mineCache: { uid: string; at: number; owned: ShareGrantSummary[]; received: ShareGrantSummary[] } | null = null;
const grantCache = new Map<string, ShareGrantSummary>();
const ownerProfileCache = new Map<string, SocialProfile>();
let reprojectTimer: ReturnType<typeof setTimeout> | null = null;
let reprojectRequest: Promise<void> | null = null;
let reprojectAgain: User | null = null;
let lastReproject: { uid: string; content: string } | null = null;
type SharedMutationSnapshot = { key: string; previous?: SharedSchedEvent };

function sharedCapabilitiesFromGrant(grant: ShareGrantSummary | undefined): SharedSchedEvent["shareCapabilities"] | undefined {
  if (!grant) return undefined;
  const filter = grant.filter && typeof grant.filter === "object"
    ? grant.filter as { includeTasks?: unknown }
    : {};
  return { tasks: filter.includeTasks === true };
}

function docData(doc: ShareEventDocInput): Record<string, unknown> {
  if (doc && typeof doc === "object" && typeof (doc as { data?: unknown }).data === "function") {
    return ((doc as { data: () => DocumentData }).data() || {}) as Record<string, unknown>;
  }
  return (doc || {}) as Record<string, unknown>;
}

function rememberMine(uid: string, data: ShareMineResponse): ShareMineResponse {
  mineCache = { uid, at: Date.now(), owned: data.owned || [], received: data.received || [] };
  grantCache.clear();
  ownerProfileCache.clear();
  for (const grant of [...mineCache.owned, ...mineCache.received]) {
    grantCache.set(grant.shareId, grant);
    if (grant.ownerProfile) ownerProfileCache.set(grant.ownerUid, grant.ownerProfile);
  }
  syncSharedEventPermissionsFromGrantCache();
  return data;
}

/** A permission-only grant edit (e.g. toggling edit/delete access) doesn't rewrite the
 *  underlying share_events docs, so already-materialized SharedSchedEvents in the store
 *  keep stale sharePermissions until this runs. Called whenever grantCache refreshes. */
function syncSharedEventPermissionsFromGrantCache(): void {
  const current = useStore.getState().sharedEvents;
  const patched: SharedSchedEvent[] = [];
  for (const event of Object.values(current)) {
    const grant = grantCache.get(event.shareId);
    if (!grant || grant.status !== "active" || (grant.ownerUid !== mineCache?.uid && grant.offerStatus !== "accepted")) {
      useStore.getState().removeSharedEvents([sharedEventStoreKey(event.shareId, event.id)]);
      continue;
    }
    const shareCapabilities = sharedCapabilitiesFromGrant(grant);
    if (
      JSON.stringify(grant.permissions) !== JSON.stringify(event.sharePermissions)
      || JSON.stringify(shareCapabilities) !== JSON.stringify(event.shareCapabilities)
    ) {
      patched.push({ ...event, sharePermissions: grant.permissions, ...(shareCapabilities ? { shareCapabilities } : {}) });
    }
  }
  if (patched.length) useStore.getState().setSharedEvents(patched);
}

const mineRefresh = createAccountRefresh<ShareMineResponse>(() => auth?.currentUser?.uid || "", async () => {
  const res = await retryUnauthorizedOnce(async (forceRefreshAuth) => fetchWithTimeout(`${API_BASE}/api/share/mine`, {
    headers: await apiHeadersAsync({}, { forceRefreshAuth }),
  }, 20_000), () => currentFirebaseAuthToken(true).then(Boolean).catch(() => false));
  if (!res.ok) throw Object.assign(new Error(`share mine ${res.status}`), { status: res.status });
  return await res.json() as ShareMineResponse;
}, (data, uid) => { rememberMine(uid, data); });

/** Supersede reads already in flight, including projections fetched under old permissions. */
export function invalidateShareData(): void {
  mineCache = null;
  mineRefresh.invalidate();
  eventsRefresh.invalidate();
}

export function fetchShareMine(user: User | null = auth?.currentUser || null): Promise<ShareMineResponse> {
  if (!user || user.uid !== auth?.currentUser?.uid) return Promise.reject(new Error("Sign in before loading shares"));
  return mineRefresh.get();
}

async function ensureShareMine(user: User): Promise<ShareMineResponse> {
  if (mineCache?.uid === user.uid && Date.now() - mineCache.at < 60_000) {
    return { ok: true, owned: mineCache.owned, received: mineCache.received };
  }
  return fetchShareMine(user);
}

function ownerName(shareId: string, ownerUid: string, raw: Record<string, unknown>): { name: string; handle?: string } {
  const grant = grantCache.get(shareId);
  const profile = grant?.ownerProfile || ownerProfileCache.get(ownerUid);
  const rawName = typeof raw.shareOwnerName === "string" ? raw.shareOwnerName.trim() : "";
  return {
    name: profile?.displayName || rawName || "Shared calendar",
    ...(profile?.handle ? { handle: profile.handle } : {}),
  };
}

function sharedEventFromDoc(doc: ShareEventDocInput): SharedSchedEvent | null {
  const raw = docData(doc);
  const eventRaw = raw.event && typeof raw.event === "object" ? raw.event as Partial<SchedEvent> : null;
  const eventBag = (eventRaw || {}) as Partial<SchedEvent> & Record<string, unknown>;
  const shareId = typeof raw.shareId === "string" ? raw.shareId : typeof eventBag.shareId === "string" ? eventBag.shareId : "";
  const ownerUid = typeof raw.ownerUid === "string" ? raw.ownerUid : typeof eventBag.shareOwnerUid === "string" ? eventBag.shareOwnerUid : "";
  if (!eventRaw?.id || !shareId || !ownerUid) return null;
  const owner = ownerName(shareId, ownerUid, raw);
  const grant = grantCache.get(shareId);
  const reminder = eventRaw.reminder === true;
  const allDay = eventRaw.allDay === true && !reminder;
  const start = typeof eventRaw.start === "string" && eventRaw.start ? eventRaw.start : (allDay || reminder ? "00:00" : "09:00");
  const end = typeof eventRaw.end === "string" && eventRaw.end ? eventRaw.end : (allDay ? "23:59" : reminder ? start : "10:00");
  return {
    ...(eventRaw as SchedEvent),
    date: String(eventRaw.date || ""),
    start,
    end,
    allDay,
    reminder,
    shareId,
    shareOwnerUid: ownerUid,
    shareOwnerName: owner.name,
    ...(owner.handle ? { shareOwnerHandle: owner.handle } : {}),
    ...(grant?.groupName ? { shareGroupName: grant.groupName } : {}),
    ...(typeof raw.rev === "number" ? { shareRev: raw.rev } : {}),
    ...(grant?.permissions ? { sharePermissions: grant.permissions } : {}),
    ...(sharedCapabilitiesFromGrant(grant) ? { shareCapabilities: sharedCapabilitiesFromGrant(grant) } : {}),
  };
}

function normalizeSharedEventPayload(raw: unknown): SharedSchedEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const bag = raw as Partial<SharedSchedEvent> & Record<string, unknown>;
  if (!bag.id || !bag.shareId || !bag.shareOwnerUid) return null;
  const reminder = bag.reminder === true;
  const allDay = bag.allDay === true && !reminder;
  const start = typeof bag.start === "string" && bag.start ? bag.start : (allDay || reminder ? "00:00" : "09:00");
  const end = typeof bag.end === "string" && bag.end ? bag.end : (allDay ? "23:59" : reminder ? start : "10:00");
  const shareOwnerName = typeof bag.shareOwnerName === "string" && bag.shareOwnerName.trim()
    ? bag.shareOwnerName.trim()
    : "Shared calendar";
  return {
    ...(bag as SchedEvent),
    id: String(bag.id),
    title: String(bag.title || "Event"),
    date: String(bag.date || ""),
    start,
    end,
    allDay,
    reminder,
    shareId: String(bag.shareId),
    shareOwnerUid: String(bag.shareOwnerUid),
    shareOwnerName,
    ...(typeof bag.shareOwnerHandle === "string" && bag.shareOwnerHandle ? { shareOwnerHandle: bag.shareOwnerHandle } : {}),
    ...(typeof bag.shareGroupName === "string" && bag.shareGroupName.trim() ? { shareGroupName: bag.shareGroupName.trim() } : {}),
    ...(typeof bag.shareRev === "number" ? { shareRev: bag.shareRev } : {}),
    ...(bag.sharePermissions ? { sharePermissions: bag.sharePermissions } : {}),
    ...(bag.shareCapabilities ? { shareCapabilities: bag.shareCapabilities } : {}),
  };
}

/** Repairs data written by older builds that flattened received projections into
 * the owner's event array. Shared projections stay separate, but any existing native
 * linkage is adopted so upgrading cannot duplicate the device-calendar entry. */
export function repairLeakedSharedEvents(): number {
  const state = useStore.getState();
  const leaked = state.events.filter((event): event is SharedSchedEvent =>
    isReceivedSharedProjection(event) && !event.deviceDeletePending);
  if (!leaked.length) return 0;
  const leakedSet = new Set(leaked);
  const sharedEvents = { ...state.sharedEvents };
  for (const event of leaked) {
    const normalized = normalizeSharedEventPayload({
      ...event,
      shareOwnerName: event.shareOwnerName || "Shared calendar",
    });
    if (normalized) {
      const key = sharedEventStoreKey(normalized.shareId, normalized.id);
      sharedEvents[key] = mergeSharedEventDeviceState(normalized, event);
    }
  }
  const events = state.events.filter((event) => !leakedSet.has(event as SharedSchedEvent));
  useStore.setState({ events, sharedEvents });
  return leaked.length;
}

export function applySharedEventsPayload(events: unknown[]): SharedSchedEvent[] {
  repairLeakedSharedEvents();
  const incoming: SharedSchedEvent[] = [];
  const incomingKeys = new Set<string>();
  for (const raw of events) {
    const event = normalizeSharedEventPayload(raw);
    if (!event) continue;
    incoming.push(event);
    incomingKeys.add(sharedEventStoreKey(event.shareId, event.id));
  }
  const staleKeys = Object.keys(useStore.getState().sharedEvents).filter((key) => !incomingKeys.has(key));
  if (staleKeys.length) useStore.getState().removeSharedEvents(staleKeys);
  if (incoming.length) useStore.getState().setSharedEvents(incoming);
  const current = useStore.getState().sharedEvents;
  return [...incomingKeys].map((key) => current[key]).filter((event): event is SharedSchedEvent => !!event);
}

/** Merge Firestore snapshot updates without wiping when the query is temporarily empty. */
export function syncSharedEventsFromSnapshot(docs: ShareEventDocInput[]): SharedSchedEvent[] {
  if (!docs.length) return Object.values(useStore.getState().sharedEvents);
  return mergeSharedEvents(docs);
}

export function mergeSharedEvents(docs: ShareEventDocInput[]): SharedSchedEvent[] {
  const merged: SharedSchedEvent[] = [];
  for (const doc of docs) {
    const event = sharedEventFromDoc(doc);
    if (event) merged.push(event);
  }
  if (merged.length) useStore.getState().setSharedEvents(merged);
  return merged;
}

export function removeSharedEventsForTombstones(docs: ShareEventDocInput[]): string[] {
  const keys: string[] = [];
  for (const doc of docs) {
    const raw = docData(doc);
    const shareId = typeof raw.shareId === "string" ? raw.shareId : "";
    const eventId = typeof raw.eventId === "string" ? raw.eventId : "";
    if (shareId && eventId) keys.push(sharedEventStoreKey(shareId, eventId));
  }
  if (keys.length) useStore.getState().removeSharedEvents(keys);
  return keys;
}

export function isSharedEvent(event: Partial<SchedEvent> | null | undefined): event is SharedSchedEvent {
  return isReceivedSharedProjection(event);
}

/** True when either side of an overlapping pair is a shared event — this pair
 * gets the graceful proportional blend instead of the "Fix" warning, since the
 * user can't unilaterally move an event they don't own. */
export function overlapInvolvesShared(a: Partial<SchedEvent> | null | undefined, b: Partial<SchedEvent> | null | undefined): boolean {
  return isSharedEvent(a) || isSharedEvent(b);
}

export function canEditShared(event: Partial<SchedEvent> | null | undefined): event is SharedSchedEvent {
  return isSharedEvent(event) && event.sharePermissions?.edit === true;
}

export function canDeleteShared(event: Partial<SchedEvent> | null | undefined): event is SharedSchedEvent {
  return isSharedEvent(event) && event.sharePermissions?.del === true;
}

function sharedKeysForShare(shareId: string): string[] {
  return Object.entries(useStore.getState().sharedEvents)
    .filter(([, event]) => event.shareId === shareId)
    .map(([key]) => key);
}

function shareMutationMessage(error: string, status: number): string {
  if (!error) return `Share update failed (${status}).`;
  return friendlyApiError(Object.assign(new Error(error), { code: error, status }), (key) => key);
}

async function shareMutationError(res: Response): Promise<Error & { status?: number; code?: string }> {
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* non-json */
  }
  const code = String(data?.error || "");
  const err = new Error(shareMutationMessage(code, res.status)) as Error & { status?: number; code?: string };
  err.status = res.status;
  err.code = code;
  return err;
}

function optimisticSharedMutation(shareId: string, eventId: string, op: SharedEventMutationOp, patch: Partial<SchedEvent> = {}): SharedMutationSnapshot {
  const key = sharedEventStoreKey(shareId, eventId);
  const previous = useStore.getState().sharedEvents[key];
  if (!previous) return { key };
  if (op === "delete") useStore.getState().removeSharedEvents([key]);
  else {
    useStore.getState().setSharedEvents([{
      ...previous,
      ...patch,
      id: previous.id,
      shareId: previous.shareId,
      shareOwnerUid: previous.shareOwnerUid,
      shareOwnerName: previous.shareOwnerName,
      shareOwnerHandle: previous.shareOwnerHandle,
      shareGroupName: previous.shareGroupName,
      shareRev: previous.shareRev,
      sharePermissions: previous.sharePermissions,
    }]);
  }
  return { key, previous };
}

function rollbackSharedMutation(snapshot: SharedMutationSnapshot): void {
  if (snapshot.previous) useStore.getState().setSharedEvents([snapshot.previous]);
  else useStore.getState().removeSharedEvents([snapshot.key]);
}

function removeShareLocally(shareId: string): void {
  const keys = sharedKeysForShare(shareId);
  if (keys.length) useStore.getState().removeSharedEvents(keys);
}

export async function mutateSharedEvent(
  shareId: string,
  eventId: string,
  op: SharedEventMutationOp,
  patch: Partial<SchedEvent> = {},
): Promise<{ ok: true; [key: string]: unknown }> {
  const previous = useStore.getState().sharedEvents[sharedEventStoreKey(shareId, eventId)];
  if (!previous) throw new Error("Shared event is no longer available.");
  if (op === "edit" && !canEditShared(previous)) throw new Error("This shared event is view-only.");
  if (op === "delete" && !canDeleteShared(previous)) throw new Error("This shared event cannot be deleted.");
  const snapshot = optimisticSharedMutation(shareId, eventId, op, patch);
  try {
    const res = await fetchWithTimeout(`${API_BASE}/api/share/mutate`, {
      method: "POST",
      headers: await apiHeadersAsync({ "Content-Type": "application/json" }),
      body: JSON.stringify({ shareId, eventId, op, ...(op === "edit" ? { patch } : {}) }),
    }, 20_000);
    if (!res.ok) throw await shareMutationError(res);
    return await res.json() as { ok: true; [key: string]: unknown };
  } catch (err: any) {
    if (err?.status === 410 || err?.code === "share_revoked") removeShareLocally(shareId);
    else rollbackSharedMutation(snapshot);
    throw err;
  }
}

export function startShareListeners(uid: string): Unsubscribe {
  repairLeakedSharedEvents();
  const firestore = db;
  if (!firestore || !uid) return () => {};
  let disposed = false;
  const current = () => !disposed && auth?.currentUser?.uid === uid;
  const poll = startVisiblePolling(async () => {
    if (!current()) return;
    // A fallback must also repair permission-only edits if realtime was lost.
    invalidateShareData();
    await fetchSharedEventsFromApi();
  }, { minMs: 60_000, maxMs: 5 * 60_000 });
  const stopRealtime = authenticatedFirestoreSubscription(uid, () => {
    const inboxRef = doc(firestore, "social_inbox", uid);
    const tombstonesQuery = query(collection(firestore, "share_tombstones"), where("recipientUids", "array-contains", uid));
    const offersQuery = query(collection(firestore, "share_offers"), where("recipientUid", "==", uid));
    // Grants revoked with zero materialized events write no tombstone, so watch grant status
    // directly too — otherwise a zero-event revoke would only surface after a manual refresh.
    const grantsAsRecipientQuery = query(collection(firestore, "share_grants"), where("audience.uids", "array-contains", uid));
    const grantsAsOwnerQuery = query(collection(firestore, "share_grants"), where("ownerUid", "==", uid));
    // share_events reads intentionally require a current grant. Firestore cannot
    // authorize that cross-document check for a broad collection query, so the
    // server bumps this private per-user document whenever a projection changes.
    // The API then performs the authoritative grant/offer checks before returning
    // events. This keeps revocation immediate without weakening Firestore rules.
    let inboxContent: string | null = null;
    const unsubInbox = onSnapshot(inboxRef, (snapshot) => {
      if (!current()) return;
      const next = shareInboxContent(snapshot.data());
      if (next === inboxContent) return;
      inboxContent = next;
      invalidateShareData();
      void fetchSharedEventsFromApi().catch(() => {});
      onShareOfferChanged?.();
    }, (err) => {
      console.warn("[shareSync] social_inbox listener error", err);
    });
    const unsubTombstones = onSnapshot(tombstonesQuery, (snap) => {
      if (!current()) return;
      // Prevent an older API response from resurrecting deleted projections.
      eventsRefresh.invalidate();
      removeSharedEventsForTombstones(snap.docs);
    }, (err) => {
      console.warn("[shareSync] share_tombstones listener error", err);
    });
    let offerContent: string | null = null;
    const unsubOffers = onSnapshot(offersQuery, (snap) => {
      if (!current()) return;
      const next = stableContent(snap.docs.map((entry) => [entry.id, entry.data()]));
      if (next === offerContent) return;
      offerContent = next;
      invalidateShareData();
      void fetchSharedEventsFromApi().catch(() => {});
      onShareOfferChanged?.();
    }, (err) => {
      console.warn("[shareSync] share_offers listener error", err);
    });
    const onGrantChange = (recipient: boolean) => {
      let content: string | null = null;
      return (snap: import("firebase/firestore").QuerySnapshot) => {
        if (!current()) return;
        const next = stableContent(snap.docs.map((entry) => [entry.id, entry.data()]));
        if (next === content) return;
        content = next;
        invalidateShareData();
        for (const change of snap.docChanges()) {
          const raw = change.doc.data();
          const shareId = String(raw.shareId || change.doc.id);
          if (raw.status === "revoked" || (recipient && change.type === "removed")) {
            grantCache.delete(shareId);
            removeShareLocally(shareId);
          } else {
            const previous = grantCache.get(shareId);
            if (previous) grantCache.set(shareId, { ...previous, permissions: raw.permissions || { edit: false, del: false }, filter: raw.filter || {} });
          }
        }
        // Apply permission reductions synchronously; authoritative API refresh below
        // handles acceptance, removal, and updates that have no event tombstones.
        for (const event of Object.values(useStore.getState().sharedEvents)) {
          const grant = grantCache.get(event.shareId);
          if (grant) useStore.getState().setSharedEvents([{ ...event, sharePermissions: grant.permissions, shareCapabilities: sharedCapabilitiesFromGrant(grant) }]);
        }
        void fetchSharedEventsFromApi().catch(() => {});
        onShareOfferChanged?.();
        pingReproject();
      };
    };
    const unsubGrantsRecipient = onSnapshot(grantsAsRecipientQuery, onGrantChange(true), (err) => {
      console.warn("[shareSync] share_grants(recipient) listener error", err);
    });
    const unsubGrantsOwner = onSnapshot(grantsAsOwnerQuery, onGrantChange(false), (err) => {
      console.warn("[shareSync] share_grants(owner) listener error", err);
    });
    return () => {
      unsubInbox();
      unsubTombstones();
      unsubOffers();
      unsubGrantsRecipient();
      unsubGrantsOwner();
    };
  });
  return () => {
    disposed = true;
    poll.stop();
    invalidateShareData();
    grantCache.clear();
    ownerProfileCache.clear();
    lastReproject = null;
    if (reprojectTimer) clearTimeout(reprojectTimer);
    reprojectAgain = null;
    stopRealtime();
  };
}

const eventsRefresh = createAccountRefresh<unknown[]>(() => auth?.currentUser?.uid || "", async (uid) => {
    const user = auth?.currentUser;
    if (!user || user.uid !== uid) throw new Error("Account changed during share refresh");
    await ensureShareMine(user);
    if (auth?.currentUser?.uid !== uid) throw new Error("Account changed during share refresh");
    const res = await fetchWithTimeout(`${API_BASE}/api/share/events`, {
      headers: await apiHeadersAsync(),
    }, 25_000);
    if (!res.ok) throw new Error(`share events ${res.status}`);
    const data = await res.json() as { ok?: boolean; events?: unknown[] };
    return Array.isArray(data.events) ? data.events : [];
}, (events) => { applySharedEventsPayload(events); });

export async function fetchSharedEventsFromApi(): Promise<number> {
  return (await eventsRefresh.get()).length;
}

export async function refreshSharedEventsNow(uid?: string): Promise<number> {
  if (uid && auth?.currentUser?.uid && uid !== auth.currentUser.uid) return fetchSharedEventsFromApi();
  return fetchSharedEventsFromApi();
}

async function runReproject(user: User): Promise<void> {
  if (user.uid !== auth?.currentUser?.uid) return;
  if (reprojectRequest) { reprojectAgain = user; return; }
  const request = (async () => {
  const mine = await ensureShareMine(user).catch(() => null);
  if (user.uid !== auth?.currentUser?.uid) return;
  if (!mine?.owned?.some((grant) => grant.status === "active" && grant.autoSync)) return;
  const events = useStore.getState().events;
  const content = reprojectContent(user.uid, mine.owned, events);
  if (lastReproject?.uid === user.uid && lastReproject.content === content) return;
  const headers = await apiHeadersAsync({ "Content-Type": "application/json" });
  if (user.uid !== auth?.currentUser?.uid) return;
  const response = await fetchWithTimeout(`${API_BASE}/api/share/reproject`, {
    method: "POST",
    headers,
    body: JSON.stringify({ all: true, events }),
  }, 30_000);
  if (response.ok && user.uid === auth?.currentUser?.uid) lastReproject = { uid: user.uid, content };
  })();
  reprojectRequest = request;
  try { await request; } catch { /* Leave unsuccessful content retryable. */ }
  finally {
    reprojectRequest = null;
    const again = reprojectAgain;
    reprojectAgain = null;
    if (again) void runReproject(again);
  }
}

export function pingReproject(user: User | null = auth?.currentUser || null): void {
  if (!user || user.uid !== auth?.currentUser?.uid) return;
  if (reprojectTimer) clearTimeout(reprojectTimer);
  reprojectTimer = setTimeout(() => {
    reprojectTimer = null;
    void runReproject(user);
  }, 2000);
}

export const __shareSyncInternalsForTests = {
  grantCache,
  ownerProfileCache,
  optimisticSharedMutation,
  rememberMine,
  removeShareLocally,
  rollbackSharedMutation,
};
