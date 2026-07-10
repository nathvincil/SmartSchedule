import { peopleHubApi } from "./peopleHub";

export type ShareLinkKind = "invite" | "ics";
export type ShareLinkPreview = {
  ownerName: string;
  eventCount: number;
  events: Array<{ title: string; date: string; start: string; end: string; allDay: boolean }>;
  claimCode: string;
  expiresAt: string | null;
};

export async function createShareLink(shareId: string, kind: ShareLinkKind): Promise<{ url: string; webcalUrl?: string; token: string; claimCode: string }> {
  const res = await peopleHubApi<{ ok: true; url: string; webcalUrl?: string; token: string; claimCode: string }>("/api/share/link/create", {
    method: "POST",
    body: JSON.stringify({ shareId, kind }),
  });
  return res;
}

export async function previewShareLink(tokenOrCode: string): Promise<ShareLinkPreview> {
  const token = tokenOrCode.trim().split("/").filter(Boolean).pop() || tokenOrCode;
  const res = await peopleHubApi<{ ok: true } & ShareLinkPreview>(`/api/share/link/preview/${encodeURIComponent(token)}`);
  return res;
}

export async function claimShareLink(tokenOrCode: string): Promise<{ shareId: string }> {
  const res = await peopleHubApi<{ ok: true; shareId: string }>("/api/share/link/claim", {
    method: "POST",
    body: JSON.stringify({ tokenOrCode }),
  });
  return { shareId: res.shareId };
}

export async function revokeShareLink(token: string): Promise<void> {
  await peopleHubApi("/api/share/link/revoke", { method: "POST", body: JSON.stringify({ token }) });
}

/** Extracts a `/s/<token>` share-link token from a full URL or bare path, or null if not a share link. */
export function shareLinkTokenFromUrl(url: string): string | null {
  const match = url.match(/\/s\/([A-Za-z0-9_-]+)/);
  return match ? match[1] : null;
}
