import { peopleHubApi } from "./peopleHub";
import type { SocialProfile } from "./types";

export type GroupMember = { uid: string; profile: SocialProfile; role: "owner" | "member" };
export type Group = { groupId: string; name: string; photoRef?: string; ownerUid: string; isOwner: boolean; createdAt: string; members: GroupMember[] };
export type GroupInvitePreview = { groupName: string; ownerName: string; memberCount: number; usesLeft: number; expiresAt: string };

export async function fetchMyGroups(): Promise<Group[]> {
  const res = await peopleHubApi<{ ok: true; groups: Group[] }>("/api/group/mine");
  return res.groups || [];
}

export async function createGroup(name: string, photoRef?: string): Promise<Group> {
  const res = await peopleHubApi<{ ok: true; group: Group }>("/api/group/create", {
    method: "POST",
    body: JSON.stringify({ name, ...(photoRef ? { photoRef } : {}) }),
  });
  return res.group;
}

export async function updateGroup(groupId: string, patch: { name?: string; photoRef?: string | null }): Promise<Group> {
  const body: Record<string, unknown> = { groupId };
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.photoRef !== undefined) body.photoRef = patch.photoRef || "";
  const res = await peopleHubApi<{ ok: true; group: Group }>("/api/group/update", { method: "POST", body: JSON.stringify(body) });
  return res.group;
}

export async function createGroupInvite(groupId: string, maxUses = 25): Promise<{ url: string; expiresAt: string }> {
  const res = await peopleHubApi<{ ok: true; url: string; invite: { expiresAt: string } }>("/api/group/invite", {
    method: "POST",
    body: JSON.stringify({ groupId, maxUses }),
  });
  return { url: res.url, expiresAt: res.invite.expiresAt };
}

export async function previewGroupInvite(tokenOrUrl: string): Promise<GroupInvitePreview> {
  const token = tokenOrUrl.trim().split("/").filter(Boolean).pop() || tokenOrUrl;
  const res = await peopleHubApi<{ ok: true } & GroupInvitePreview>(`/api/group/invite/preview/${encodeURIComponent(token)}`);
  return res;
}

export async function joinGroup(tokenOrUrl: string): Promise<Group> {
  const res = await peopleHubApi<{ ok: true; group: Group }>("/api/group/join", { method: "POST", body: JSON.stringify({ token: tokenOrUrl }) });
  return res.group;
}

/** Adds an existing (mutually-accepted) connection straight into the group — no invite
 *  link round-trip needed for people already in your People hub. */
export async function addGroupMember(groupId: string, uid: string): Promise<Group> {
  const res = await peopleHubApi<{ ok: true; group: Group }>("/api/group/add", { method: "POST", body: JSON.stringify({ groupId, uid }) });
  return res.group;
}

export async function leaveGroup(groupId: string): Promise<void> {
  await peopleHubApi("/api/group/leave", { method: "POST", body: JSON.stringify({ groupId }) });
}

export async function kickGroupMember(groupId: string, uid: string): Promise<void> {
  await peopleHubApi("/api/group/kick", { method: "POST", body: JSON.stringify({ groupId, uid }) });
}

export async function disbandGroup(groupId: string): Promise<void> {
  await peopleHubApi("/api/group/disband", { method: "POST", body: JSON.stringify({ groupId }) });
}

/** Extracts a group-invite token from a `/g/<token>` web link or a `fasti://group/<token>`
 *  deep link (the format g.js's "Open in Fasti" button actually generates — these two
 *  patterns must stay in sync or a tap on that button silently loses the invite). */
export function groupInviteTokenFromUrl(url: string): string | null {
  const match = url.match(/\/g\/([A-Za-z0-9_-]+)/) || url.match(/fasti:\/\/group\/([A-Za-z0-9_-]+)/i);
  return match ? match[1] : null;
}
