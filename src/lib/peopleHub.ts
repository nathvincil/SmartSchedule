import { API_BASE, fetchWithTimeout } from "./apiBase";
import { apiHeadersAsync, currentFirebaseAuthToken } from "./ai";
import { retryUnauthorizedOnce, createAuthReadBackoff } from "./authRetry";
import { friendlyApiError } from "./apiErrors";
import { fetchShareMine, fetchSharedEventsFromApi, invalidateShareData } from "./shareSync";
import { auth } from "./firebase";
import { createAccountRefresh } from "./accountRefresh";
import { useStore } from "./store";
import type { SchedEvent, ShareGrantSummary, ShareOfferPreview, SocialConnection, SocialProfile } from "./types";
import type { ShareFilter } from "./shareProjection";

export type PeopleHubShares = { ok: true; owned: ShareGrantSummary[]; received: ShareGrantSummary[] };
export type BlockedSocialUser = { pairId: string; profile: SocialProfile };
export type PeopleHubData = { connections: SocialConnection[]; shares: PeopleHubShares; blocked?: BlockedSocialUser[] };
export type SocialAction = "accept" | "decline" | "block" | "unblock" | "remove";

type ConnectionsResponse = { ok: true; connections: SocialConnection[] };
type BlockedResponse = { ok: true; blocked: BlockedSocialUser[] };
type ProfileResponse = { ok: true; profile: SocialProfile };
type ContactMatchesResponse = { ok: true; registered: number; matches: Array<{ hash: string; uid: string; profile: SocialProfile }> };
const authReadBackoff = createAuthReadBackoff();

export function invalidatePeopleHubCache(): void {
  hubRefresh.invalidate();
  blockedRefresh.invalidate();
  invalidateShareData();
}

async function requestPeopleHub(path: string, init: RequestInit, timeoutMs: number, forceRefreshAuth: boolean): Promise<Response> {
  const headers = await apiHeadersAsync({
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...(init.headers as Record<string, string> | undefined),
  }, { forceRefreshAuth });
  return fetchWithTimeout(`${API_BASE}${path}`, { ...init, headers }, timeoutMs);
}

export async function peopleHubApi<T>(path: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<T> {
  const uid = auth?.currentUser?.uid;
  const isRead = !init.method || init.method === "GET";
  if (!uid || (isRead && !authReadBackoff.allows(uid))) {
    throw Object.assign(new Error("Sign in before refreshing People"), { code: "sign_in_required", status: 401 });
  }
  const res = await retryUnauthorizedOnce(
    (forceRefreshAuth) => requestPeopleHub(path, init, timeoutMs, forceRefreshAuth),
    refreshPeopleHubAuthToken,
  );
  if (!res.ok) {
    if (res.status === 401) authReadBackoff.failed(uid);
    let data: any = null;
    try { data = await res.json(); } catch { /* non-json */ }
    throw Object.assign(new Error(data?.message || data?.error || `${path} ${res.status}`), { code: data?.error || undefined, tier: data?.tier, status: res.status });
  }
  const data = await res.json() as T;
  if (uid !== auth?.currentUser?.uid) throw new Error("Account changed during Hub request");
  authReadBackoff.clear(uid);
  if (init.method && init.method !== "GET" && path !== "/api/social/contacts/match") invalidatePeopleHubCache();
  return data;
}

let authRefreshInFlight: Promise<boolean> | null = null;

/** Force Firebase to mint a current bearer token. Concurrent cold-start requests
 * share one refresh, and every caller retries at most once. */
export async function refreshPeopleHubAuthToken(): Promise<boolean> {
  if (authRefreshInFlight) return authRefreshInFlight;
  const refresh = currentFirebaseAuthToken(true).then(Boolean).catch(() => false);
  authRefreshInFlight = refresh;
  try {
    return await refresh;
  } finally {
    if (authRefreshInFlight === refresh) authRefreshInFlight = null;
  }
}

export function isPeopleHubAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: unknown; code?: unknown };
  return Number(candidate.status) === 401 || candidate.code === "sign_in_required";
}

export function cachedPeopleHubData(): PeopleHubData | null {
  return hubRefresh.peek();
}

const hubRefresh = createAccountRefresh<PeopleHubData>(() => auth?.currentUser?.uid || "", async () => {
  const [connections, shares] = await Promise.all([
    peopleHubApi<ConnectionsResponse>("/api/social/connections"),
    fetchShareMine(),
  ]);
  const data = {
    connections: connections.connections || [],
    shares: {
      ok: true as const,
      owned: shares.owned || [],
      received: shares.received || [],
    },
    blocked: blockedRefresh.peek() || [],
  };
  return data;
}, (data) => useStore.getState().setPeopleHubData(data), 15_000);

// Blocked-user details have no role in badge delivery or calendar sync.
const blockedRefresh = createAccountRefresh<BlockedSocialUser[]>(() => auth?.currentUser?.uid || "", async () => {
  const result = await peopleHubApi<BlockedResponse>("/api/social/blocked");
  return result.blocked || [];
}, (blocked) => {
  const hub = hubRefresh.peek();
  if (hub) {
    const updated = { ...hub, blocked };
    hubRefresh.prime(updated);
    useStore.getState().setPeopleHubData(updated);
  }
}, 5 * 60_000);

export function fetchBlockedPeople(): Promise<BlockedSocialUser[]> { return blockedRefresh.get(); }

export function fetchPeopleHubData(): Promise<PeopleHubData> {
  return hubRefresh.get();
}

/** Re-fetches in the background and pushes the result into the reactive store,
 *  so real-time listeners can refresh already-mounted screens without a manual pull. */
export function refreshPeopleHubDataInBackground(): void {
  hubRefresh.invalidate();
  void fetchPeopleHubData().catch(() => {});
}

export async function lookupSocialProfile(handleOrUid: string): Promise<SocialProfile> {
  const clean = handleOrUid.trim().replace(/^@/, "");
  const res = await peopleHubApi<ProfileResponse>(`/api/social/profile/${encodeURIComponent(clean)}`);
  return res.profile;
}

export async function fetchMySocialProfile(): Promise<SocialProfile> {
  const res = await peopleHubApi<ProfileResponse>("/api/social/me");
  return res.profile;
}

/**
 * Creates or repairs the People profile using the name chosen during Fasti
 * onboarding. The server claims any default username atomically so two people
 * named Alex never race into the same handle.
 */
export async function bootstrapSocialProfile(onboardingName?: string): Promise<SocialProfile> {
  const cleanName = onboardingName?.trim();
  const res = await peopleHubApi<ProfileResponse>("/api/social/profile", {
    method: "POST",
    body: JSON.stringify({
      ...(cleanName ? { onboardingName: cleanName } : {}),
      ensureDefaultHandle: true,
    }),
  });
  return res.profile;
}

export async function saveSocialProfile(input: {
  displayName?: string;
  handle?: string | null;
  photoRef?: string | null;
  discoverableByEmail?: boolean;
  discoverableByHandle?: boolean;
}): Promise<SocialProfile> {
  const body: Record<string, unknown> = {};
  if (input.displayName !== undefined) body.displayName = input.displayName;
  if (input.handle !== undefined) body.handle = input.handle;
  if (input.photoRef !== undefined) body.photoRef = input.photoRef || "";
  if (input.discoverableByEmail !== undefined) body.discoverableByEmail = input.discoverableByEmail;
  if (input.discoverableByHandle !== undefined) body.discoverableByHandle = input.discoverableByHandle;
  const res = await peopleHubApi<ProfileResponse>("/api/social/profile", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return res.profile;
}

export function socialHandleErrorMessage(error: unknown, t: (key: string, vars?: Record<string, string | number>) => string): string {
  return friendlyApiError(error, t);
}

export async function connectSocialProfile(profile: SocialProfile): Promise<void> {
  await peopleHubApi("/api/social/connect", { method: "POST", body: JSON.stringify({ toUid: profile.uid }) });
}

export async function respondSocialConnection(pairId: string, action: SocialAction): Promise<void> {
  await peopleHubApi("/api/social/respond", { method: "POST", body: JSON.stringify({ pairId, action }) });
}

/** Marks People activity as seen without accepting, declining, hiding, or
 * otherwise mutating the request itself. */
export async function acknowledgePeopleActivity(): Promise<void> {
  await peopleHubApi("/api/social/activity/read", { method: "POST" });
}

export async function acknowledgeShareActivity(
  shares: Array<Pick<ShareGrantSummary, "shareId" | "rev">>,
): Promise<void> {
  const normalized = shares
    .filter((share) => share.shareId && Number.isFinite(share.rev))
    .map((share) => ({ shareId: share.shareId, rev: Math.max(0, Math.trunc(share.rev)) }));
  if (!normalized.length) return;
  await peopleHubApi("/api/share/activity/read", {
    method: "POST",
    body: JSON.stringify({ shares: normalized }),
  });
  invalidatePeopleHubCache();
}

export async function matchSocialContacts(queryHashes: string[]): Promise<ContactMatchesResponse["matches"]> {
  if (!queryHashes.length) return [];
  const res = await peopleHubApi<ContactMatchesResponse>("/api/social/contacts/match", {
    method: "POST",
    body: JSON.stringify({ queryHashes }),
  });
  return res.matches || [];
}

export async function createShareForPerson(input: {
  targetUid: string;
  filter: ShareFilter;
  permissions: { edit: boolean; del: boolean };
  autoSync: boolean;
  events: SchedEvent[];
}): Promise<{ shareId: string; eventCount: number }> {
  const res = await peopleHubApi<{ ok: true; shareId: string; eventCount?: number }>("/api/share/create", {
    method: "POST",
    body: JSON.stringify({
      audience: { uids: [input.targetUid] },
      filter: input.filter,
      permissions: input.permissions,
      autoSync: input.autoSync,
      events: input.events,
    }),
  });
  invalidatePeopleHubCache();
  return { shareId: res.shareId, eventCount: res.eventCount ?? 0 };
}

export async function updateShareScope(input: {
  shareId: string;
  filter: ShareFilter;
  permissions: { edit: boolean; del: boolean };
  autoSync: boolean;
  events: SchedEvent[];
}): Promise<void> {
  await peopleHubApi("/api/share/update", {
    method: "POST",
    body: JSON.stringify({
      shareId: input.shareId,
      filter: input.filter,
      permissions: input.permissions,
      autoSync: input.autoSync,
      events: input.events,
    }),
  });
  invalidatePeopleHubCache();
}

export async function revokeShare(shareId: string): Promise<void> {
  await peopleHubApi("/api/share/revoke", { method: "POST", body: JSON.stringify({ shareId }) });
  invalidatePeopleHubCache();
}

export async function leaveShare(shareId: string): Promise<void> {
  await peopleHubApi("/api/share/leave", { method: "POST", body: JSON.stringify({ shareId }) });
  invalidatePeopleHubCache();
}

export async function respondShare(shareId: string, action: "accept" | "decline"): Promise<void> {
  await peopleHubApi("/api/share/respond", { method: "POST", body: JSON.stringify({ shareId, action }) });
  invalidatePeopleHubCache();
  if (action === "accept") await fetchSharedEventsFromApi().catch(() => {});
}

export async function fetchShareOfferPreview(shareId: string): Promise<ShareOfferPreview> {
  const clean = shareId.trim();
  if (!clean) throw new Error("share_not_found");
  const res = await peopleHubApi<{ ok: true; preview: ShareOfferPreview }>(`/api/share/${encodeURIComponent(clean)}/preview`);
  return res.preview;
}

export async function sendShareUpdate(shareId: string, events: SchedEvent[]): Promise<void> {
  await peopleHubApi("/api/share/reproject", { method: "POST", body: JSON.stringify({ shareId, events }) });
}

export const __peopleHubInternalsForTests = {
  clearCache: () => hubRefresh.invalidate(),
  primeCache: (data: PeopleHubData, at = Date.now()) => hubRefresh.prime(data, at),
};
