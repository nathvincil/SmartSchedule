/**
 * Extensive edge-case matrix for People discovery, profile invites, and sharing integration.
 * Walks cross-feature journeys that unit tests alone can miss.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  socialProfileInviteFromUrl,
  socialProfileInviteQuery,
  socialProfileInviteUrl,
} from "../src/lib/socialProfileInvite.ts";
import { hashSocialContact, normalizeSocialContactEmail } from "../src/lib/social.ts";
import { socialProfileHandleForDisplay, socialProfileNameForDisplay } from "../src/lib/userFacingText.ts";
import type { SharingConfig } from "../src/lib/types.ts";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applyShareCreateInMemory,
  applyShareRespondInMemory,
  applySocialConnectInMemory,
  applySocialConnectionActionInMemory,
  applySocialContactOperationInMemory,
  claimShareLinkInMemory,
  createShareLinkMemoryState,
  createShareMemoryState,
  createSocialMemoryState,
  isPublicApiPath,
  listSharesMineInMemory,
  listSocialConnectionsInMemory,
  lookupSocialProfileInMemory,
  previewShareLinkInMemory,
  previewSocialProfileInviteInMemory,
  applyShareLinkCreateInMemory,
  socialContactEmailHash,
  socialInboxPendingRequestsInMemory,
  socialPairId,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: true, groups: true, proposals: true, plannerChat: true, icsFeed: true },
  limits: { maxRecipientsPerShare: 50, maxEventsPerShare: 2000, maxActiveSharesFree: 1 },
};

let passed = 0;
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepEqual(actual, expected, label);
  passed += 1;
}
function checkTruthy(label: string, value: unknown) {
  assert.ok(value, label);
  passed += 1;
}
function checkFalsy(label: string, value: unknown) {
  assert.ok(!value, label);
  passed += 1;
}

const social = createSocialMemoryState();
const shares = createShareMemoryState();
const links = createShareLinkMemoryState();

// Internal Firebase ids are valid routing keys but must never become labels.
const androidRequester = {
  uid: "ZPujVLWQOiUGiZK9tvSBGnFNvxW2",
  displayName: "getfasti.support",
};
check("android requester keeps its display name", socialProfileNameForDisplay(androidRequester), "getfasti.support");
check("missing username does not fall back to Firebase uid", socialProfileHandleForDisplay(androidRequester), "");
check(
  "opaque display name falls back to a neutral label",
  socialProfileNameForDisplay({ ...androidRequester, displayName: androidRequester.uid }),
  "Fasti user",
);
check(
  "explicit username is the only secondary identity",
  socialProfileHandleForDisplay({ ...androidRequester, handle: "getfasti_tester" }),
  "@getfasti_tester",
);

// ── 1. Profile setup & validation gates ─────────────────────────────────────
check("reserved handle admin rejected", upsertSocialProfileInMemory(social, "bad1", { handle: "admin" }).ok, false);
check("reserved handle fasti rejected", upsertSocialProfileInMemory(social, "bad2", { handle: "fasti" }).ok, false);
check("invalid handle chars rejected", upsertSocialProfileInMemory(social, "bad3", { handle: "no-dash" }).ok, false);
check("too-short handle rejected", upsertSocialProfileInMemory(social, "bad4", { handle: "ab" }).ok, false);
check(
  "email discovery requires verified email on server",
  upsertSocialProfileInMemory(social, "noemail", { discoverableByEmail: true }).ok,
  false,
);
check(
  "email discovery without email returns verified_email_required",
  upsertSocialProfileInMemory(social, "noemail", { discoverableByEmail: true }).error,
  "verified_email_required",
);

const alex = upsertSocialProfileInMemory(social, "uid_alex", {
  displayName: "Alex Rivera",
  handle: "alex_r",
  discoverableByEmail: true,
  discoverableByHandle: true,
}, { email: "alex@example.com" });
check("alex profile saves", alex.ok, true);
const blake = upsertSocialProfileInMemory(social, "uid_blake", {
  displayName: "Blake Kim",
  handle: "blake_k",
  discoverableByEmail: true,
  discoverableByHandle: true,
}, { email: "blake@example.com" });
check("blake profile saves", blake.ok, true);
const casey = upsertSocialProfileInMemory(social, "uid_casey", {
  displayName: "Casey NoHandle",
  discoverableByEmail: false,
}, { email: "casey@example.com" });
check("casey uid-only profile saves", casey.ok, true);

// ── 2. Client/server email hash parity ───────────────────────────────────────
const normalized = normalizeSocialContactEmail("Alex@Example.COM");
const clientHash = await hashSocialContact("Alex@Example.COM");
const serverHash = socialContactEmailHash("Alex@Example.COM");
const nodeHash = createHash("sha256").update(`email:${normalized}`).digest("hex");
check("client hash matches node sha256", clientHash, nodeHash);
check("server hash matches client hash", serverHash, clientHash);

// ── 3. Discovery matrix: who can find whom ───────────────────────────────────
checkFalsy("self email lookup hidden", lookupSocialProfileInMemory(social, "uid_alex", "alex@example.com", "alex@example.com"));
checkFalsy("self handle lookup hidden", lookupSocialProfileInMemory(social, "uid_alex", "alex_r", "alex@example.com"));
checkTruthy("self uid lookup allowed", lookupSocialProfileInMemory(social, "uid_alex", "uid_alex", "alex@example.com")?.uid);
checkTruthy("blake finds alex by email", lookupSocialProfileInMemory(social, "uid_blake", "alex@example.com", "blake@example.com")?.uid, "uid_alex");
checkTruthy("blake finds alex by handle", lookupSocialProfileInMemory(social, "uid_blake", "@alex_r", "blake@example.com")?.uid, "uid_alex");
checkTruthy("blake finds alex by uid", lookupSocialProfileInMemory(social, "uid_blake", "uid_alex", "blake@example.com")?.uid, "uid_alex");
checkFalsy("invalid email format not searched", lookupSocialProfileInMemory(social, "uid_blake", "not-an-email", "blake@example.com"));
checkFalsy("unknown email returns null", lookupSocialProfileInMemory(social, "uid_blake", "ghost@example.com", "blake@example.com"));

upsertSocialProfileInMemory(social, "uid_alex", { discoverableByEmail: false }, { email: "alex@example.com" });
checkFalsy("email opt-out hides alex", lookupSocialProfileInMemory(social, "uid_blake", "alex@example.com", "blake@example.com"));
checkTruthy("handle still works after email opt-out", lookupSocialProfileInMemory(social, "uid_blake", "alex_r", "blake@example.com")?.uid, "uid_alex");
upsertSocialProfileInMemory(social, "uid_alex", { discoverableByHandle: false });
checkFalsy("handle opt-out hides alex by handle", lookupSocialProfileInMemory(social, "uid_blake", "alex_r", "blake@example.com"));
checkTruthy("uid path still works when handle hidden", lookupSocialProfileInMemory(social, "uid_blake", "uid_alex", "blake@example.com")?.uid, "uid_alex");
upsertSocialProfileInMemory(social, "uid_alex", { discoverableByEmail: true, discoverableByHandle: true }, { email: "alex@example.com" });

checkTruthy("casey findable by uid invite path", lookupSocialProfileInMemory(social, "uid_blake", "uid_casey", "blake@example.com")?.uid, "uid_casey");
checkFalsy("casey not findable by email when opted out", lookupSocialProfileInMemory(social, "uid_blake", "casey@example.com", "blake@example.com"));
checkFalsy("casey not findable by missing handle", lookupSocialProfileInMemory(social, "uid_blake", "casey_nohandle", "blake@example.com"));

// ── 4. Block matrix: no status leaks ─────────────────────────────────────────
applySocialConnectInMemory(social, "uid_blake", "uid_alex");
applySocialConnectionActionInMemory(social, "uid_alex", socialPairId("uid_alex", "uid_blake"), "block");
checkFalsy("blocked email lookup returns null not 403", lookupSocialProfileInMemory(social, "uid_blake", "alex@example.com", "blake@example.com"));
checkFalsy("blocked handle lookup returns null", lookupSocialProfileInMemory(social, "uid_blake", "alex_r", "blake@example.com"));
checkFalsy("blocked uid lookup returns null", lookupSocialProfileInMemory(social, "uid_blake", "uid_alex", "blake@example.com"));
const blockedConnect = applySocialConnectInMemory(social, "uid_blake", "uid_alex");
check("blocked connect still 200-shaped", blockedConnect.httpStatus, 200);
check("blocked connect looks pending_out", blockedConnect.connection?.status, "pending_out");
check("blocked connect does not increment inbox", socialInboxPendingRequestsInMemory(social, "uid_alex"), 0);
applySocialConnectionActionInMemory(social, "uid_alex", socialPairId("uid_alex", "uid_blake"), "unblock");

// ── 5. Profile invite URL + preview matrix ───────────────────────────────────
const alexProfile = social.profiles.get("uid_alex")!;
check("invite url uses handle when discoverable", socialProfileInviteUrl(alexProfile), "https://getfasti.com/p/alex_r");
upsertSocialProfileInMemory(social, "uid_alex", { discoverableByHandle: false });
const alexHiddenHandle = social.profiles.get("uid_alex")!;
check("invite url falls back to uid when handle hidden", socialProfileInviteUrl(alexHiddenHandle), "https://getfasti.com/p/uid/uid_alex");
upsertSocialProfileInMemory(social, "uid_alex", { discoverableByHandle: true });

const inviteRef = socialProfileInviteFromUrl("https://getfasti.com/p/alex_r?utm=share");
check("invite parser kind", inviteRef?.kind, "handle");
check("invite parser value", inviteRef ? socialProfileInviteQuery(inviteRef) : null, "alex_r");
checkTruthy("public handle preview works", previewSocialProfileInviteInMemory(social, "handle", "alex_r")?.displayName);
checkTruthy("public uid preview works", previewSocialProfileInviteInMemory(social, "uid", "uid_casey")?.uid, "uid_casey");
upsertSocialProfileInMemory(social, "uid_alex", { discoverableByHandle: false });
checkFalsy("public handle preview respects opt-out", previewSocialProfileInviteInMemory(social, "handle", "alex_r"));
checkTruthy("uid invite preview still public after handle opt-out", previewSocialProfileInviteInMemory(social, "uid", "uid_alex")?.uid, "uid_alex");
upsertSocialProfileInMemory(social, "uid_alex", { discoverableByHandle: true });

check("uid path wins over handle named uid", socialProfileInviteFromUrl("https://getfasti.com/p/uid/uid_alex")?.kind, "uid");
checkFalsy("share schedule link not parsed as people invite", socialProfileInviteFromUrl("https://getfasti.com/s/abc123"));
checkFalsy("group invite link not parsed as people invite", socialProfileInviteFromUrl("https://getfasti.com/g/abc123"));
check("profile preview API is public", isPublicApiPath("GET", "/api/social/profile/preview/alex_r"), true);
check("profile lookup API stays protected", isPublicApiPath("GET", "/api/social/profile/alex_r"), false);

// ── 6. End-to-end: discover → connect → share → hub ──────────────────────────
// Fresh pair: Dana (discoverable) and Eli (searcher)
upsertSocialProfileInMemory(social, "uid_dana", { displayName: "Dana", handle: "dana_m", discoverableByEmail: true }, { email: "dana@example.com" });
upsertSocialProfileInMemory(social, "uid_eli", { displayName: "Eli", handle: "eli_t" }, { email: "eli@example.com" });

const foundViaEmail = lookupSocialProfileInMemory(social, "uid_eli", "dana@example.com", "eli@example.com");
checkTruthy("eli discovers dana by email", foundViaEmail?.uid, "uid_dana");
const connect1 = applySocialConnectInMemory(social, "uid_eli", "uid_dana");
check("eli connect request ok", connect1.httpStatus, 200);
check("dana sees pending_in", listSocialConnectionsInMemory(social, "uid_dana")[0]?.status, "pending_in");
const accept = applySocialConnectInMemory(social, "uid_dana", "uid_eli");
check("dana accept via reverse connect", accept.connection?.status, "accepted");

const shareCreate = applyShareCreateInMemory(shares, social, { uid: "uid_dana", tier: "plus" }, {
  audience: { uids: ["uid_eli"] },
  filter: { categories: ["work"] },
  permissions: { edit: false, del: false },
  autoSync: false,
}, config, { shareId: "dana-work" });
check("dana creates share for eli", shareCreate.status, 200);
const offer = applyShareRespondInMemory(shares, social, { uid: "uid_eli" }, { shareId: "dana-work", action: "accept" });
check("eli accepts share offer", offer.status, 200);

const danaHub = listSharesMineInMemory(shares, social, "uid_dana");
checkTruthy("dana hub has owned share", danaHub.owned.some((g) => g.shareId === "dana-work"));
const eliHub = listSharesMineInMemory(shares, social, "uid_eli");
checkTruthy("eli hub has received share", eliHub.received.some((g) => g.shareId === "dana-work" && g.ownerUid === "uid_dana"));

// ── 7. Invite-link journey: parse → preview → lookup → connect ───────────────
upsertSocialProfileInMemory(social, "uid_finn", { displayName: "Finn", handle: "finn_p", discoverableByHandle: true });
upsertSocialProfileInMemory(social, "uid_gia", { displayName: "Gia", handle: "gia_q" }, { email: "gia@example.com" });

const finnUrl = socialProfileInviteUrl(social.profiles.get("uid_finn")!);
const finnRef = socialProfileInviteFromUrl(finnUrl);
checkTruthy("finn invite url parses", finnRef);
checkTruthy("finn public preview from invite", previewSocialProfileInviteInMemory(social, finnRef!.kind, socialProfileInviteQuery(finnRef!))?.uid, "uid_finn");
const giaLookup = lookupSocialProfileInMemory(social, "uid_gia", socialProfileInviteQuery(finnRef!), "gia@example.com");
checkTruthy("gia authenticated lookup from invite query", giaLookup?.uid, "uid_finn");
const giaConnect = applySocialConnectInMemory(social, "uid_gia", "uid_finn");
check("gia connects from invite journey", giaConnect.httpStatus, 200);

// ── 8. Contact hash discovery + people search coexist ────────────────────────
const hash = socialContactEmailHash("dana@example.com");
applySocialContactOperationInMemory(social, "uid_dana", { registerHashes: [hash] });
const contactMatch = applySocialContactOperationInMemory(social, "uid_eli", { queryHashes: [hash] });
check("contact hash match finds dana", contactMatch.matches[0]?.uid, "uid_dana");
checkTruthy("email search still works alongside contact index", lookupSocialProfileInMemory(social, "uid_eli", "dana@example.com", "eli@example.com")?.uid, "uid_dana");

// ── 9. Share link claim also wires people hub ────────────────────────────────
upsertSocialProfileInMemory(social, "uid_hana", { displayName: "Hana", handle: "hana_s" });
upsertSocialProfileInMemory(social, "uid_ivan", { displayName: "Ivan", handle: "ivan_t" });
applySocialConnectInMemory(social, "uid_hana", "uid_ivan");
applySocialConnectInMemory(social, "uid_ivan", "uid_hana");
const hanaShare = applyShareCreateInMemory(shares, social, { uid: "uid_hana", tier: "plus" }, {
  audience: { uids: ["uid_ivan"] },
  filter: { categories: ["personal"] },
  permissions: { edit: true, del: false },
  autoSync: true,
}, config, { shareId: "hana-personal" });
check("hana share created", hanaShare.status, 200);
const hanaLink = applyShareLinkCreateInMemory(links, shares, { uid: "uid_hana", tier: "plus" }, { shareId: "hana-personal", kind: "invite" });
check("hana invite link created", hanaLink.status, 200);
const preview = previewShareLinkInMemory(links, shares, social, hanaLink.body.token);
check("share link preview public", preview.status, 200);
upsertSocialProfileInMemory(social, "uid_jules", { displayName: "Jules", handle: "jules_u" });
const claim = claimShareLinkInMemory(links, shares, social, { uid: "uid_jules", tier: "free" }, { tokenOrCode: hanaLink.body.claimCode });
check("jules claims share link", claim.status, 200);
checkTruthy("claim adds jules to share audience", shares.grants.get("hana-personal")?.audience.uids.includes("uid_jules"));
checkTruthy("claim creates social connection", social.connections.get(socialPairId("uid_hana", "uid_jules")));

// ── 10. Handle rename: old invite path dies, new works ───────────────────────
upsertSocialProfileInMemory(social, "uid_kira", { displayName: "Kira", handle: "kira_old" });
checkTruthy("old handle preview", previewSocialProfileInviteInMemory(social, "handle", "kira_old")?.uid, "uid_kira");
upsertSocialProfileInMemory(social, "uid_kira", { handle: "kira_new" });
checkFalsy("old handle preview revoked after rename", previewSocialProfileInviteInMemory(social, "handle", "kira_old"));
checkTruthy("new handle preview works", previewSocialProfileInviteInMemory(social, "handle", "kira_new")?.uid, "uid_kira");
check("invite url tracks rename", socialProfileInviteUrl(social.profiles.get("uid_kira")!), "https://getfasti.com/p/kira_new");

// ── 11. Duplicate handle race ────────────────────────────────────────────────
upsertSocialProfileInMemory(social, "uid_leo", { handle: "leo_unique" });
const taken = upsertSocialProfileInMemory(social, "uid_mia", { handle: "leo_unique" });
check("duplicate handle rejected", taken.ok, false);
check("duplicate handle conflict code", taken.status, 409);

// ── 12. Viewer without email cannot use email discovery search ───────────────
checkFalsy("viewer without email cannot email-search", lookupSocialProfileInMemory(social, "uid_gia", "dana@example.com", undefined));

console.log(`people-sharing matrix self-test passed (${passed} checks)`);
process.exit(0);
