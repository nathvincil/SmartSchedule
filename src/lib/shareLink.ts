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

/** Extracts a share-link token from a `/s/<token>` web link or a `fasti://claim/<token>`
 *  deep link (the format s.js's "Open in Fasti" button actually generates — these two
 *  patterns must stay in sync or a tap on that button silently loses the invite). */
export function shareLinkTokenFromUrl(url: string): string | null {
  const match = url.match(/\/s\/([A-Za-z0-9_-]+)/) || url.match(/fasti:\/\/claim\/([A-Za-z0-9_-]+)/i);
  return match ? match[1] : null;
}
