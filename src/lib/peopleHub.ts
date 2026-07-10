import { API_BASE, fetchWithTimeout } from "./apiBase";
import { apiHeadersAsync } from "./ai";
import type { SchedEvent, ShareGrantSummary, SocialConnection, SocialProfile } from "./types";
import type { ShareFilter } from "./shareProjection";

export type PeopleHubShares = { ok: true; owned: ShareGrantSummary[]; received: ShareGrantSummary[] };
export type PeopleHubData = { connections: SocialConnection[]; shares: PeopleHubShares };
export type SocialAction = "accept" | "decline" | "block" | "unblock" | "remove";

type ConnectionsResponse = { ok: true; connections: SocialConnection[] };
type ProfileResponse = { ok: true; profile: SocialProfile };
type ContactMatchesResponse = { ok: true; registered: number; matches: Array<{ hash: string; uid: string; profile: SocialProfile }> };

let hubCache: { at: number; data: PeopleHubData } | null = null;

export async function peopleHubApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = await apiHeadersAsync({
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...(init.headers as Record<string, string> | undefined),
  });
  const res = await fetchWithTimeout(`${API_BASE}${path}`, { ...init, headers }, 20_000);
  if (!res.ok) {
    let data: any = null;
    try { data = await res.json(); } catch { /* non-json */ }
    throw new Error(data?.message || data?.error || `${path} ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export function cachedPeopleHubData(): PeopleHubData | null {
  return hubCache?.data || null;
}

export async function fetchPeopleHubData(): Promise<PeopleHubData> {
  const [connections, shares] = await Promise.all([
    peopleHubApi<ConnectionsResponse>("/api/social/connections").catch((): ConnectionsResponse => ({ ok: true, connections: [] })),
    peopleHubApi<PeopleHubShares>("/api/share/mine").catch((): PeopleHubShares => ({ ok: true, owned: [], received: [] })),
  ]);
  const data = {
    connections: connections.connections || [],
    shares: {
      ok: true as const,
      owned: shares.owned || [],
      received: shares.received || [],
    },
  };
  hubCache = { at: Date.now(), data };
  return data;
}

export async function lookupSocialProfile(handleOrUid: string): Promise<SocialProfile> {
  const clean = handleOrUid.trim().replace(/^@/, "");
  const res = await peopleHubApi<ProfileResponse>(`/api/social/profile/${encodeURIComponent(clean)}`);
  return res.profile;
}

export async function connectSocialProfile(profile: SocialProfile): Promise<void> {
  await peopleHubApi("/api/social/connect", { method: "POST", body: JSON.stringify({ toUid: profile.uid }) });
}

export async function respondSocialConnection(pairId: string, action: SocialAction): Promise<void> {
  await peopleHubApi("/api/social/respond", { method: "POST", body: JSON.stringify({ pairId, action }) });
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
}): Promise<void> {
  await peopleHubApi("/api/share/create", {
    method: "POST",
    body: JSON.stringify({
      audience: { uids: [input.targetUid] },
      filter: input.filter,
      permissions: input.permissions,
      autoSync: input.autoSync,
    }),
  });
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
}

export async function revokeShare(shareId: string): Promise<void> {
  await peopleHubApi("/api/share/revoke", { method: "POST", body: JSON.stringify({ shareId }) });
}

export async function leaveShare(shareId: string): Promise<void> {
  await peopleHubApi("/api/share/leave", { method: "POST", body: JSON.stringify({ shareId }) });
}

export async function respondShare(shareId: string, action: "accept" | "decline"): Promise<void> {
  await peopleHubApi("/api/share/respond", { method: "POST", body: JSON.stringify({ shareId, action }) });
}

export async function sendShareUpdate(shareId: string, events: SchedEvent[]): Promise<void> {
  await peopleHubApi("/api/share/reproject", { method: "POST", body: JSON.stringify({ shareId, events }) });
}

export const __peopleHubInternalsForTests = {
  clearCache: () => { hubCache = null; },
  primeCache: (data: PeopleHubData, at = Date.now()) => { hubCache = { at, data }; },
};
