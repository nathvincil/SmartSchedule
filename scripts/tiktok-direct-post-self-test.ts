import assert from "node:assert/strict";
import { buildTikTokDirectPostPayload, mp4DurationSeconds, normalizeTikTokCreatorInfo } from "../src/server/tiktokDirectPost";

const creator = normalizeTikTokCreatorInfo({
  creator_username: "@getfasti",
  creator_nickname: "Get Fasti",
  privacy_level_options: ["SELF_ONLY", "PUBLIC_TO_EVERYONE", "UNRECOGNIZED"],
  comment_disabled: false,
  duet_disabled: true,
  stitch_disabled: false,
  max_video_post_duration_sec: 300,
  spam_risk_too_many_posts: false,
});
assert.deepEqual(creator.privacyLevelOptions, ["SELF_ONLY", "PUBLIC_TO_EVERYONE"]);
assert.equal(creator.username, "getfasti");
assert.equal(creator.nickname, "Get Fasti");
assert.equal(creator.canPost, true);

const payload = buildTikTokDirectPostPayload({
  caption: "Review before posting",
  privacyLevel: "SELF_ONLY",
  creatorInfo: creator,
  allowComments: false,
  allowDuet: true,
  allowStitch: true,
  promoteOwnBusiness: true,
  promoteThirdParty: false,
  consent: true,
  videoDurationSec: 20,
  sourceUrl: "https://getfasti.com/social-media/demo.mp4",
});
assert.deepEqual(payload.post_info, {
  title: "Review before posting",
  privacy_level: "SELF_ONLY",
  brand_organic_toggle: true,
  brand_content_toggle: false,
  disable_comment: true,
  disable_duet: true,
  disable_stitch: false,
});
assert.deepEqual(payload.source_info, {
  source: "PULL_FROM_URL",
  video_url: "https://getfasti.com/social-media/demo.mp4",
});
assert.throws(() => buildTikTokDirectPostPayload({
  caption: "x",
  privacyLevel: "PUBLIC_TO_EVERYONE",
  creatorInfo: { ...creator, privacyLevelOptions: ["SELF_ONLY"] },
  allowComments: true,
  allowDuet: true,
  allowStitch: true,
  promoteOwnBusiness: false,
  promoteThirdParty: false,
  consent: true,
  videoDurationSec: 20,
  sourceUrl: "https://getfasti.com/social-media/demo.mp4",
}), /Choose a visibility option/);
assert.throws(() => buildTikTokDirectPostPayload({
  caption: "x", privacyLevel: "SELF_ONLY", creatorInfo: creator,
  allowComments: true, allowDuet: true, allowStitch: true,
  promoteOwnBusiness: false, promoteThirdParty: false, consent: false,
  videoDurationSec: 20, sourceUrl: "https://getfasti.com/social-media/demo.mp4",
}), /consent is required/);
assert.throws(() => buildTikTokDirectPostPayload({
  caption: "x", privacyLevel: "SELF_ONLY", creatorInfo: creator,
  allowComments: true, allowDuet: true, allowStitch: true,
  promoteOwnBusiness: false, promoteThirdParty: false, consent: true,
  videoDurationSec: 301, sourceUrl: "https://getfasti.com/social-media/demo.mp4",
}), /longer than the maximum/);
assert.throws(() => buildTikTokDirectPostPayload({
  caption: "x", privacyLevel: "SELF_ONLY", creatorInfo: creator,
  allowComments: true, allowDuet: true, allowStitch: true,
  promoteOwnBusiness: false, promoteThirdParty: true, consent: true,
  videoDurationSec: 20, sourceUrl: "https://getfasti.com/social-media/demo.mp4",
}), /cannot be posted with Only me/);
const mp4 = new Uint8Array(40);
const view = new DataView(mp4.buffer);
view.setUint32(0, 40); mp4.set([109, 111, 111, 118], 4);
view.setUint32(8, 32); mp4.set([109, 118, 104, 100], 12);
mp4[16] = 0; view.setUint32(28, 1000); view.setUint32(32, 45);
assert.equal(mp4DurationSeconds(mp4), 0.045);
assert.equal(mp4DurationSeconds(new Uint8Array([1, 2, 3])), null);
assert.throws(() => normalizeTikTokCreatorInfo({ privacy_level_options: [] }), /privacy settings/);
console.log("TikTok Direct Post settings: 13 assertions passed; no network requests made.");
