export const COMMUNITY_CONDUCT_VERSION = "2026-07-13";
export const MODERATION_CONTACT_EMAIL = "getfasti.support@gmail.com";
export const MAX_REPORT_DETAILS_LENGTH = 1000;
export const MODERATION_API_PATHS = {
  acceptConduct: "/api/moderation/conduct/accept",
  preflight: "/api/moderation/preflight",
  report: "/api/moderation/report",
  block: "/api/moderation/block",
} as const;

export const REPORT_REASON_OPTIONS = [
  { value: "harassment", label: "Harassment or bullying" },
  { value: "hate_or_threats", label: "Hate, threats, or violence" },
  { value: "sexual_content", label: "Sexual or exploitative content" },
  { value: "privacy_or_impersonation", label: "Privacy or impersonation" },
  { value: "spam_or_scam", label: "Spam or scam" },
  { value: "other", label: "Something else" },
] as const;

export type ModerationReportReason = (typeof REPORT_REASON_OPTIONS)[number]["value"];
export type ModerationReportTarget =
  | { type: "user"; userUid: string }
  | { type: "message"; messageId: string }
  | { type: "group"; groupId: string };
export type SocialPostSurface = "chat_message" | "chat_reaction" | "group_name" | "group_photo";

export type ModerationReportPayload = {
  targetType: ModerationReportTarget["type"];
  targetId: string;
  reason: ModerationReportReason;
  details?: string;
};

type StorageLike = Pick<Storage, "getItem" | "setItem">;

async function moderationApi<T>(path: string, init: RequestInit): Promise<T> {
  const { peopleHubApi } = await import("./peopleHub");
  return peopleHubApi<T>(path, init);
}

function availableStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function cleanId(value: string, field: string): string {
  const clean = String(value || "").trim();
  if (!clean || clean.length > 200) throw new Error(`invalid_${field}`);
  return clean;
}

export function communityConductStorageKey(uid: string): string {
  return `fasti.communityConduct.${COMMUNITY_CONDUCT_VERSION}.${encodeURIComponent(cleanId(uid, "uid"))}`;
}

export function hasAcceptedCommunityConduct(uid: string, storage: StorageLike | null = availableStorage()): boolean {
  if (!uid || !storage) return false;
  try {
    return storage.getItem(communityConductStorageKey(uid)) === "accepted";
  } catch {
    return false;
  }
}

export function rememberCommunityConductAcceptance(uid: string, storage: StorageLike | null = availableStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(communityConductStorageKey(uid), "accepted");
  } catch {
    /* Server acceptance remains authoritative when device storage is unavailable. */
  }
}

export function buildConductAcceptancePayload(): { version: string } {
  return { version: COMMUNITY_CONDUCT_VERSION };
}

export async function acceptCommunityConduct(uid: string): Promise<{ acceptedVersion: string; acceptedAt: string }> {
  cleanId(uid, "uid");
  const response = await moderationApi<{ ok: true; acceptedVersion: string; acceptedAt: string }>(MODERATION_API_PATHS.acceptConduct, {
    method: "POST",
    body: JSON.stringify(buildConductAcceptancePayload()),
  });
  if (response.acceptedVersion !== COMMUNITY_CONDUCT_VERSION) throw new Error("conduct_version_mismatch");
  rememberCommunityConductAcceptance(uid);
  return { acceptedVersion: response.acceptedVersion, acceptedAt: response.acceptedAt };
}

export function buildSocialPostPreflightPayload(input: { surface: SocialPostSurface; text: string }): { surface: SocialPostSurface; text: string } {
  const text = String(input.text || "").trim();
  if (!text || text.length > 4000) throw new Error("invalid_social_post");
  return { surface: input.surface, text };
}

export async function preflightSocialPost(input: { surface: SocialPostSurface; text: string }): Promise<{ allowed: boolean }> {
  if (!String(input.text || "").trim()) return { allowed: false };
  try {
    const response = await moderationApi<{ ok: true; allowed: boolean }>(MODERATION_API_PATHS.preflight, {
      method: "POST",
      body: JSON.stringify(buildSocialPostPreflightPayload(input)),
    });
    return { allowed: response.allowed === true };
  } catch (error) {
    // Older API revisions returned 422 for the same deterministic rejection.
    // Normalize that response while clients and servers roll out independently.
    const apiError = error as { code?: unknown; status?: unknown };
    if (apiError?.code === "content_not_allowed" || apiError?.status === 422) return { allowed: false };
    throw error;
  }
}

export function buildModerationReportPayload(
  target: ModerationReportTarget,
  reason: ModerationReportReason,
  details = "",
): ModerationReportPayload {
  if (!REPORT_REASON_OPTIONS.some((option) => option.value === reason)) throw new Error("invalid_report_reason");
  const targetId = target.type === "user"
    ? cleanId(target.userUid, "user_uid")
    : target.type === "message"
      ? cleanId(target.messageId, "message_id")
      : cleanId(target.groupId, "group_id");
  const cleanDetails = String(details || "").trim();
  if (cleanDetails.length > MAX_REPORT_DETAILS_LENGTH) throw new Error("report_details_too_long");
  return {
    targetType: target.type,
    targetId,
    reason,
    ...(cleanDetails ? { details: cleanDetails } : {}),
  };
}

export async function submitModerationReport(
  target: ModerationReportTarget,
  reason: ModerationReportReason,
  details = "",
): Promise<{ reportId: string; createdAt: string }> {
  const response = await moderationApi<{ ok: true; reportId: string; createdAt: string }>(MODERATION_API_PATHS.report, {
    method: "POST",
    body: JSON.stringify(buildModerationReportPayload(target, reason, details)),
  });
  return { reportId: response.reportId, createdAt: response.createdAt };
}

export function buildModerationBlockPayload(targetUid: string): { targetUid: string } {
  return { targetUid: cleanId(targetUid, "target_uid") };
}

export async function blockModerationUser(targetUid: string): Promise<{ pairId: string; blockedAt: string }> {
  const response = await moderationApi<{ ok: true; pairId: string; blockedAt: string }>(MODERATION_API_PATHS.block, {
    method: "POST",
    body: JSON.stringify(buildModerationBlockPayload(targetUid)),
  });
  return { pairId: response.pairId, blockedAt: response.blockedAt };
}

export function moderationContactHref(): string {
  return `mailto:${MODERATION_CONTACT_EMAIL}?subject=${encodeURIComponent("Fasti safety support")}`;
}
