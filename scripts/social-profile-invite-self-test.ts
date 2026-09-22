import assert from "node:assert/strict";
import {
  socialProfileInviteFromUrl,
  socialProfileInvitePreviewPath,
  socialProfileInviteQuery,
  socialProfileInviteUrl,
} from "../src/lib/socialProfileInvite.ts";
import type { SocialProfile } from "../src/lib/types.ts";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  createSocialMemoryState,
  isPublicApiPath,
  lookupSocialProfileInMemory,
  previewSocialProfileInviteInMemory,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

function profile(overrides: Partial<SocialProfile> = {}): SocialProfile {
  return {
    uid: "user_alice",
    displayName: "Alice",
    handle: "alice",
    discoverableByHandle: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

assert.equal(socialProfileInviteUrl(profile()), "https://getfasti.com/p/alice", "discoverable handle uses short link");
assert.equal(
  socialProfileInviteUrl(profile({ handle: "alice", discoverableByHandle: false })),
  "https://getfasti.com/p/uid/user_alice",
  "non-discoverable handle falls back to uid link",
);
assert.equal(
  socialProfileInviteUrl(profile({ handle: undefined })),
  "https://getfasti.com/p/uid/user_alice",
  "missing handle uses uid link",
);

const handleRef = socialProfileInviteFromUrl("https://getfasti.com/p/alice");
assert.deepEqual(handleRef, { kind: "handle", value: "alice" }, "parses https handle link");
const uidRef = socialProfileInviteFromUrl("https://getfasti.com/p/uid/user_alice_99");
assert.deepEqual(uidRef, { kind: "uid", value: "user_alice_99" }, "parses https uid link");
assert.deepEqual(
  socialProfileInviteFromUrl("fasti://people/alice"),
  { kind: "handle", value: "alice" },
  "parses custom scheme handle link",
);
assert.deepEqual(
  socialProfileInviteFromUrl("fasti://people/uid/user_bob"),
  { kind: "uid", value: "user_bob" },
  "parses custom scheme uid link",
);
assert.equal(socialProfileInviteFromUrl("https://getfasti.com/s/token123"), null, "ignores share schedule links");
assert.equal(socialProfileInviteFromUrl("https://getfasti.com/p/"), null, "rejects empty path");
assert.equal(socialProfileInviteFromUrl("https://getfasti.com/p/no"), null, "rejects too-short handle");
assert.deepEqual(
  socialProfileInviteFromUrl("https://getfasti.com/p/alice/extra"),
  { kind: "handle", value: "alice" },
  "ignores trailing path noise after handle",
);

assert.equal(socialProfileInviteQuery({ kind: "handle", value: "alice" }), "alice");
assert.equal(
  socialProfileInvitePreviewPath({ kind: "uid", value: "user_x" }),
  "/api/social/profile/preview/uid/user_x",
);
assert.equal(
  socialProfileInvitePreviewPath({ kind: "handle", value: "alice" }),
  "/api/social/profile/preview/alice",
);

const state = createSocialMemoryState();
upsertSocialProfileInMemory(state, "sender_1", { displayName: "Sender", handle: "sender_1" });
assert.equal(previewSocialProfileInviteInMemory(state, "handle", "sender_1")?.displayName, "Sender");
assert.equal(previewSocialProfileInviteInMemory(state, "uid", "sender_1")?.uid, "sender_1");
assert.equal(previewSocialProfileInviteInMemory(state, "handle", "missing"), null, "missing handle preview is null");
assert.equal(previewSocialProfileInviteInMemory(state, "uid", "missing"), null, "missing uid preview is null");
upsertSocialProfileInMemory(state, "sender_1", { discoverableByHandle: false });
assert.equal(previewSocialProfileInviteInMemory(state, "handle", "sender_1"), null, "private handle preview is null");
assert.equal(previewSocialProfileInviteInMemory(state, "uid", "sender_1")?.uid, "sender_1", "uid invite still previews when handle hidden");

// A restored/legacy profile may retain its handle while the denormalized
// in-memory lookup index is missing. The resolver should still find the
// authoritative profile, matching the Firestore fallback used in production.
state.handles.delete("sender_1");
upsertSocialProfileInMemory(state, "sender_1", { discoverableByHandle: true });
state.handles.delete("sender_1");
assert.equal(previewSocialProfileInviteInMemory(state, "handle", "sender_1")?.uid, "sender_1", "profile preview survives a missing handle index");

upsertSocialProfileInMemory(state, "viewer", { displayName: "Viewer", handle: "viewer" });
assert.equal(
  lookupSocialProfileInMemory(state, "viewer", "sender_1", "viewer@test.com")?.uid,
  "sender_1",
  "uid lookup works for authenticated viewer via direct uid path",
);

assert.equal(isPublicApiPath("GET", "/api/social/profile/preview/alice"), true, "handle preview is public");
assert.equal(isPublicApiPath("GET", "/api/social/profile/preview/uid/user_x"), true, "uid preview is public");
assert.equal(isPublicApiPath("GET", "/api/social/profile/alice"), false, "authenticated lookup stays protected");

console.log("social profile invite self-test passed");
process.exit(0);
