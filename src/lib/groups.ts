import { peopleHubApi } from "./peopleHub";
import type { SocialProfile } from "./types";

export type GroupMember = { uid: string; profile: SocialProfile; role: "owner" | "member" };
export type Group = { groupId: string; name: string; ownerUid: string; isOwner: boolean; createdAt: string; members: GroupMember[] };
export type GroupInvitePreview = { groupName: string; ownerName: string; memberCount: number; usesLeft: number; expiresAt: string };

export async function fetchMyGroups(): Promise<Group[]> {
  const res = await peopleHubApi<{ ok: true; groups: Group[] }>("/api/group/mine");
  return res.groups || [];
}

export async function createGroup(name: string): Promise<Group> {
  const res = await peopleHubApi<{ ok: true; group: Group }>("/api/group/create", { method: "POST", body: JSON.stringify({ name }) });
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

export async function leaveGroup(groupId: string): Promise<void> {
  await peopleHubApi("/api/group/leave", { method: "POST", body: JSON.stringify({ groupId }) });
}

export async function kickGroupMember(groupId: string, uid: string): Promise<void> {
  await peopleHubApi("/api/group/kick", { method: "POST", body: JSON.stringify({ groupId, uid }) });
}

export async function disbandGroup(groupId: string): Promise<void> {
  await peopleHubApi("/api/group/disband", { method: "POST", body: JSON.stringify({ groupId }) });
}

/** Extracts a `/g/<token>` group-invite token from a full URL or bare path, or null if not a group link. */
export function groupInviteTokenFromUrl(url: string): string | null {
  const match = url.match(/\/g\/([A-Za-z0-9_-]+)/);
  return match ? match[1] : null;
}
