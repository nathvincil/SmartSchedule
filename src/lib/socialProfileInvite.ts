import type { SocialProfile } from "./types";

export type SocialProfileInviteRef = { kind: "handle"; value: string } | { kind: "uid"; value: string };

const HANDLE_RE = /^[a-z0-9_]{3,20}$/i;

/** Public invite URL for this profile — handle when discoverable, otherwise uid path. */
export function socialProfileInviteUrl(profile: SocialProfile): string {
  if (profile.handle && profile.discoverableByHandle !== false) {
    return `https://getfasti.com/p/${profile.handle}`;
  }
  return `https://getfasti.com/p/uid/${encodeURIComponent(profile.uid)}`;
}

export function socialProfileInviteQuery(ref: SocialProfileInviteRef): string {
  return ref.value;
}

/** Parse `/p/<handle>`, `/p/uid/<uid>`, or `fasti://people/...` links. */
export function socialProfileInviteFromUrl(url: string): SocialProfileInviteRef | null {
  const raw = String(url || "").trim();
  if (!raw) return null;

  const uidMatch = raw.match(/\/p\/uid\/([^/?#]+)/i) || raw.match(/fasti:\/\/people\/uid\/([^/?#]+)/i);
  if (uidMatch?.[1]) {
    const value = decodeURIComponent(uidMatch[1]).trim();
    return value ? { kind: "uid", value } : null;
  }

  const handleMatch = raw.match(/\/p\/([a-z0-9_]{3,20})/i) || raw.match(/fasti:\/\/people\/([a-z0-9_]{3,20})/i);
  if (handleMatch?.[1]) {
    const value = handleMatch[1].toLowerCase();
    return HANDLE_RE.test(value) ? { kind: "handle", value } : null;
  }

  return null;
}

export function socialProfileInvitePreviewPath(ref: SocialProfileInviteRef): string {
  return ref.kind === "uid"
    ? `/api/social/profile/preview/uid/${encodeURIComponent(ref.value)}`
    : `/api/social/profile/preview/${encodeURIComponent(ref.value)}`;
}
