import assert from "node:assert/strict";
import type { SchedEvent, SharingConfig } from "../src/lib/types";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applyShareCreateInMemory,
  applyShareLinkCreateInMemory,
  applyShareReprojectInMemory,
  applyShareRespondInMemory,
  applySocialConnectInMemory,
  applySocialConnectionActionInMemory,
  buildShareIcs,
  claimShareLinkInMemory,
  createShareLinkMemoryState,
  createShareMemoryState,
  createSocialMemoryState,
  isPublicApiPath,
  previewShareLinkInMemory,
  revokeShareLinkInMemory,
  socialPairId,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: false, groups: false, proposals: false, plannerChat: false, icsFeed: true },
  limits: { maxRecipientsPerShare: 10, maxEventsPerShare: 20, maxActiveSharesFree: 1 },
};

const social = createSocialMemoryState();
const shares = createShareMemoryState();
const links = createShareLinkMemoryState();
for (const uid of ["owner", "friend", "newbie"]) upsertSocialProfileInMemory(social, uid, { displayName: uid === "owner" ? "Owner Person" : uid, handle: uid });
applySocialConnectInMemory(social, "owner", "friend");
applySocialConnectInMemory(social, "friend", "owner");

const event: SchedEvent = {
  id: "e1",
  title: "Long shared shift, with punctuation",
  category: "work",
  date: "2026-07-10",
  start: "09:00",
  end: "17:00",
  notes: "private",
  recurrence: "weekly",
  recurrenceEnd: "2026-08-01",
  exDates: ["2026-07-17"],
};
assert.equal(applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, { audience: { uids: ["friend"] }, filter: { categories: ["work"] }, permissions: { edit: false, del: false }, autoSync: true }, config, { shareId: "s1" }).status, 200);
assert.equal(applyShareRespondInMemory(shares, social, { uid: "friend" }, { shareId: "s1", action: "accept" }).status, 200);
shares.ownerEvents.set("owner", [event]);
applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, { shareId: "s1", events: [event] }, config, { skipDebounce: true, nowMs: 1 });

const invite = applyShareLinkCreateInMemory(links, shares, { uid: "owner", tier: "plus" }, { shareId: "s1", kind: "invite" });
assert.equal(invite.status, 200);
assert.match(invite.body.url, /getfasti\.com\/s\//);
const preview = previewShareLinkInMemory(links, shares, social, invite.body.token);
assert.equal(preview.status, 200);
assert.deepEqual(Object.keys(preview.body.events[0]).sort(), ["allDay", "date", "end", "start", "title"].sort(), "preview exposes only minimal event fields");
assert.match(preview.body.claimCode, /^[A-Z0-9]{6}$/, "preview exposes fallback claim code for fresh installs");

const claimed = claimShareLinkInMemory(links, shares, social, { uid: "newbie", tier: "free" }, { tokenOrCode: invite.body.claimCode });
assert.equal(claimed.status, 200);
assert.ok(shares.grants.get("s1")?.audience.uids.includes("newbie"), "claim adds user to share audience");
assert.ok(shares.events.get("s1__e1")?.recipientUids.includes("newbie"), "claim backfills materialized projection");

assert.equal(applyShareLinkCreateInMemory(links, shares, { uid: "owner", tier: "plus" }, { shareId: "s1", kind: "ics" }).body.error, "upgrade_required", "ICS is Pro-only");
const icsLink = applyShareLinkCreateInMemory(links, shares, { uid: "owner", tier: "pro" }, { shareId: "s1", kind: "ics" });
assert.equal(icsLink.status, 200);
assert.match(icsLink.body.webcalUrl, /^webcal:\/\//);

const ics = buildShareIcs([shares.events.get("s1__e1")!.event], { calendarName: "Shared" });
assert.ok(ics.endsWith("\r\n"), "ICS uses CRLF ending");
assert.match(ics, /BEGIN:VCALENDAR\r\n/);
assert.match(ics, /UID:e1@getfasti\.com/);
assert.match(ics, /RRULE:FREQ=WEEKLY;UNTIL=20260801T235959/);
assert.match(ics, /EXDATE;VALUE=DATE:20260717/);
for (const line of ics.split("\r\n").filter(Boolean)) assert.ok(line.length <= 76, "ICS lines are folded");

assert.equal(revokeShareLinkInMemory(links, { uid: "owner", tier: "pro" }, { token: invite.body.token }).status, 200);
assert.equal(previewShareLinkInMemory(links, shares, social, invite.body.token).status, 410, "revoked link is unavailable");
assert.equal(isPublicApiPath("GET", "/api/share/link/preview/token"), true, "share previews are public");
assert.equal(isPublicApiPath("GET", "/api/share/ics/token.ics"), true, "ICS feeds are public");
assert.equal(isPublicApiPath("GET", "/api/group/invite/preview/token"), true, "group invite previews are public");
assert.equal(isPublicApiPath("POST", "/api/share/link/claim"), false, "claims stay protected");
assert.equal(isPublicApiPath("POST", "/api/share/link/preview/token"), false, "public preview allowlist is method-scoped");

// Regression: an old claim link/code must never be a backdoor around a block.
applySocialConnectionActionInMemory(social, "owner", socialPairId("owner", "newbie"), "block");
const reclaim = claimShareLinkInMemory(links, shares, social, { uid: "newbie", tier: "free" }, { tokenOrCode: invite.body.claimCode });
assert.equal(reclaim.status, 410, "claiming a link cannot resurrect a connection the owner has since blocked");
assert.equal(reclaim.body.error, "link_unavailable", "block-blocked claim reads identically to any other unavailable link");

// Regression: s.js's "Open in Fasti" button generates a `fasti://claim/<token>` deep
// link — the app's own parser must recognize it, or tapping that button silently loses
// the invite (this was broken: the parser only matched the /s/<token> web link form).
{
  const { shareLinkTokenFromUrl } = await import("../src/lib/shareLink.ts");
  assert.equal(shareLinkTokenFromUrl("https://getfasti.com/s/abcXYZ123"), "abcXYZ123", "web link form still parses");
  assert.equal(shareLinkTokenFromUrl("fasti://claim/abcXYZ123"), "abcXYZ123", "deep link form s.js actually generates now parses");
  assert.equal(shareLinkTokenFromUrl("fasti://planner"), null, "unrelated deep links are not misparsed as share tokens");
}

console.log("share link self-test passed");
process.exit(0);
