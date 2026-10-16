export const TIKTOK_PRIVACY_LEVELS = [
  "PUBLIC_TO_EVERYONE",
  "MUTUAL_FOLLOW_FRIENDS",
  "FOLLOWER_OF_CREATOR",
  "SELF_ONLY",
] as const;

export type TikTokPrivacyLevel = (typeof TIKTOK_PRIVACY_LEVELS)[number];

export type TikTokCreatorInfo = {
  username: string;
  nickname: string;
  privacyLevelOptions: TikTokPrivacyLevel[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoPostDurationSec: number | null;
  canPost: boolean;
};

export function normalizeTikTokCreatorInfo(data: unknown): TikTokCreatorInfo {
  if (!data || typeof data !== "object") throw new Error("TikTok creator information is unavailable.");
  const raw = data as Record<string, unknown>;
  const options = Array.isArray(raw.privacy_level_options)
    ? raw.privacy_level_options.filter((value): value is TikTokPrivacyLevel =>
      typeof value === "string" && (TIKTOK_PRIVACY_LEVELS as readonly string[]).includes(value))
    : [];
  if (!options.length) throw new Error("TikTok did not return available privacy settings.");
  const duration = Number(raw.max_video_post_duration_sec);
  return {
    username: String(raw.creator_username || "").replace(/^@/, "").slice(0, 80),
    nickname: String(raw.creator_nickname || raw.creator_username || "").slice(0, 120),
    privacyLevelOptions: [...new Set(options)],
    commentDisabled: raw.comment_disabled === true,
    duetDisabled: raw.duet_disabled === true,
    stitchDisabled: raw.stitch_disabled === true,
    maxVideoPostDurationSec: Number.isFinite(duration) && duration > 0 ? duration : null,
    canPost: raw.spam_risk_user_banned_from_posting !== true && raw.spam_risk_too_many_posts !== true,
  };
}

export function mp4DurationSeconds(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readBox = (start: number, limit: number) => {
    if (start + 8 > limit) return null;
    let size = view.getUint32(start);
    const type = String.fromCharCode(bytes[start + 4], bytes[start + 5], bytes[start + 6], bytes[start + 7]);
    let header = 8;
    if (size === 1) {
      if (start + 16 > limit) return null;
      const large = view.getBigUint64(start + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(large);
      header = 16;
    } else if (size === 0) size = limit - start;
    if (size < header || start + size > limit) return null;
    return { type, data: start + header, end: start + size };
  };
  let moov: ReturnType<typeof readBox> = null;
  for (let offset = 0; offset < bytes.length;) {
    const box = readBox(offset, bytes.length);
    if (!box) return null;
    if (box.type === "moov") { moov = box; break; }
    offset = box.end;
  }
  if (!moov) return null;
  for (let offset = moov.data; offset < moov.end;) {
    const box = readBox(offset, moov.end);
    if (!box) return null;
    if (box.type === "mvhd") {
      const version = bytes[box.data];
      const timescaleOffset = box.data + (version === 1 ? 20 : 12);
      const durationOffset = box.data + (version === 1 ? 24 : 16);
      if (timescaleOffset + 4 > box.end) return null;
      const timescale = view.getUint32(timescaleOffset);
      if (!timescale) return null;
      if (version === 1) {
        if (durationOffset + 8 > box.end) return null;
        const seconds = Number(view.getBigUint64(durationOffset)) / timescale;
        return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
      }
      if (durationOffset + 4 > box.end) return null;
      const seconds = view.getUint32(durationOffset) / timescale;
      return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
    }
    offset = box.end;
  }
  return null;
}

export function buildTikTokDirectPostPayload(input: {
  caption: string;
  privacyLevel: string;
  creatorInfo: TikTokCreatorInfo;
  allowComments: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  promoteOwnBusiness: boolean;
  promoteThirdParty: boolean;
  consent: boolean;
  videoDurationSec: number;
  sourceUrl: string;
}) {
  if (!input.creatorInfo.privacyLevelOptions.includes(input.privacyLevel as TikTokPrivacyLevel)) {
    throw new Error("Choose a visibility option currently allowed by this TikTok account.");
  }
  if (!input.consent) throw new Error("TikTok posting consent is required.");
  if (input.promoteThirdParty && input.privacyLevel === "SELF_ONLY") {
    throw new Error("Branded content cannot be posted with Only me visibility.");
  }
  if (input.creatorInfo.maxVideoPostDurationSec && input.videoDurationSec > input.creatorInfo.maxVideoPostDurationSec) {
    throw new Error("This video is longer than the maximum duration allowed by this TikTok account.");
  }
  return {
    post_info: {
      title: input.caption,
      privacy_level: input.privacyLevel,
      brand_organic_toggle: input.promoteOwnBusiness,
      brand_content_toggle: input.promoteThirdParty,
      disable_comment: input.creatorInfo.commentDisabled || !input.allowComments,
      disable_duet: input.creatorInfo.duetDisabled || !input.allowDuet,
      disable_stitch: input.creatorInfo.stitchDisabled || !input.allowStitch,
    },
    source_info: { source: "PULL_FROM_URL" as const, video_url: input.sourceUrl },
  };
}
