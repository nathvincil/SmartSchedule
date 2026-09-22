import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { applicationDefault, deleteApp, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

const PROJECT_ID = "ai-studio-applet-webapp-b5618";
const REGION = "us-central1";
const SERVICE = "smartschedule-api";
const DEFAULT_API_BASE = "https://smartschedule-api-896231089376.us-central1.run.app";
const COMMUNITY_CONDUCT_VERSION = "2026-07-13";

function serviceConfig() {
  const output = execFileSync("gcloud", [
    "run", "services", "describe", SERVICE,
    "--region", REGION,
    "--project", PROJECT_ID,
    "--format=json",
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const service = JSON.parse(output);
  const env = Object.fromEntries((service?.spec?.template?.spec?.containers?.[0]?.env || [])
    .filter((item) => typeof item?.name === "string" && typeof item?.value === "string")
    .map((item) => [item.name, item.value]));
  return {
    apiBase: String(process.env.FASTI_PRODUCTION_API_BASE || env.SERVICE_URL || DEFAULT_API_BASE).replace(/\/$/, ""),
    appKey: String(process.env.FASTI_PRODUCTION_APP_KEY || env.APP_API_KEY || ""),
    revision: String(service?.status?.latestReadyRevisionName || ""),
    traffic: service?.status?.traffic || [],
  };
}

async function responseBody(response) {
  const text = await response.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

async function fetchChecked(url, init = {}, label = url) {
  const { timeoutMs = 30_000, ...requestInit } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...requestInit, signal: requestInit.signal || controller.signal });
    const body = await responseBody(response);
    if (!response.ok) {
      const detail = typeof body === "string" ? body.slice(0, 300) : JSON.stringify(body);
      throw new Error(`${label} failed (${response.status}): ${detail}`);
    }
    return { response, body };
  } finally {
    clearTimeout(timer);
  }
}

async function verifyWebHosts() {
  const expectedAsset = /\/app\/assets\/index-[A-Za-z0-9_-]+\.js/;
  const results = [];
  for (const host of ["https://getfasti.com/app", "https://www.getfasti.com/app"]) {
    const { response, body } = await fetchChecked(host, { redirect: "follow" }, host);
    assert.equal(typeof body, "string", `${host} should return HTML`);
    assert.match(body, expectedAsset, `${host} should reference the current hashed app bundle`);
    assert.match(body, /canonical-host\.js/, `${host} should load canonical-host protection`);
    assert.match(String(response.headers.get("content-security-policy") || ""), /appleid\.apple\.com/, `${host} CSP should permit Apple sign-in`);
    assert.match(String(response.headers.get("content-security-policy") || ""), /accounts\.google\.com/, `${host} CSP should permit Google sign-in`);
    results.push({ host, finalUrl: response.url, asset: body.match(expectedAsset)?.[0] || "" });
  }
  assert.equal(results[0].asset, results[1].asset, "www and apex must serve the same app build");
  return results;
}

async function signInDisposableUser(email, password, apiKey) {
  const { body } = await fetchChecked(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
    "Firebase disposable-user sign-in",
  );
  assert.equal(typeof body?.idToken, "string");
  return body.idToken;
}

function syncPayload(events) {
  return JSON.stringify({
    state: {
      events,
      links: [],
      goals: [],
      workspaces: [],
      budgets: [],
      income: [],
      expenses: [],
    },
    deleted: {},
    version: 0,
  });
}

async function main() {
  const firebaseConfig = JSON.parse(await readFile(new URL("../firebase-applet-config.json", import.meta.url), "utf8"));
  assert.equal(firebaseConfig.projectId, PROJECT_ID);
  assert.ok(firebaseConfig.apiKey, "Firebase web API key is required for disposable sign-in");

  const service = serviceConfig();
  assert.ok(service.appKey, "Cloud Run APP_API_KEY is required");
  assert.ok(service.revision, "Cloud Run latest ready revision is required");
  const fullTraffic = service.traffic.some((entry) => entry.revisionName === service.revision && Number(entry.percent) === 100);
  assert.equal(fullTraffic, true, "latest ready revision must receive 100% of traffic");

  const app = initializeApp({ credential: applicationDefault(), projectId: PROJECT_ID }, `fasti-production-smoke-${Date.now()}`);
  const auth = getAuth(app);
  const firestore = getFirestore(app, "smartschedule");
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const users = ["alpha", "beta", "gamma", "delta"].map((role, index) => ({
    role,
    uid: `qa_release_${stamp}_${role}`,
    email: `qa.release.${stamp}.${role}@example.com`,
    displayName: `QA ${role[0].toUpperCase()}${role.slice(1)} ${stamp}`,
    handle: `qa${stamp}${index}`.slice(0, 30),
    password: `Fasti-QA-${stamp}-${role}-9!`,
    token: "",
    staleToken: "",
  }));
  const [alpha, beta, gamma, delta] = users;
  const eventDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const sharedPlanId = `qa_plan_${stamp}`;
  const seededEvents = new Map(users.slice(0, 3).map((user) => [user.uid, [{
    id: `qa_event_${user.role}_${stamp}`,
    title: `QA release event ${stamp}`,
    category: "work",
    date: eventDate,
    start: "10:00",
    end: "11:00",
    sharedPlanId,
    done: false,
    cancelled: false,
    tags: ["before"],
    tasks: [{ id: `qa_task_${stamp}`, text: "Verify release", done: false }],
  }]]));
  const cleanupErrors = [];

  const api = async (user, path, { method = "GET", body, publicPath = false, token, timeoutMs } = {}) => {
    const headers = {};
    if (!publicPath) {
      headers.Authorization = `Bearer ${token || user.token}`;
      headers["x-ss-key"] = service.appKey;
    }
    if (body !== undefined) headers["Content-Type"] = "application/json";
    return (await fetchChecked(`${service.apiBase}${path}`, {
      method,
      headers,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }, `${user?.role || "public"} ${method} ${path}`)).body;
  };

  try {
    const hostResults = await verifyWebHosts();
    console.log(`web hosts: ${hostResults.map((item) => item.host).join(", ")} -> ${hostResults[0].asset}`);

    for (const user of users) {
      await auth.createUser({ uid: user.uid, email: user.email, emailVerified: true, displayName: user.displayName, password: user.password });
      // Keep a pre-grant token to verify the server resolves newly written claims
      // even when a mobile WebView still holds an older Firebase ID token.
      user.staleToken = await signInDisposableUser(user.email, user.password, firebaseConfig.apiKey);
      await auth.setCustomUserClaims(user.uid, { tier: "pro", qaRelease: true });
      user.token = await signInDisposableUser(user.email, user.password, firebaseConfig.apiKey);
      const accepted = await api(user, "/api/moderation/conduct/accept", { method: "POST", body: { version: COMMUNITY_CONDUCT_VERSION } });
      assert.equal(accepted.acceptedVersion, COMMUNITY_CONDUCT_VERSION);
      const saved = await api(user, "/api/social/profile", {
        method: "POST",
        body: { displayName: user.displayName, handle: user.handle, discoverableByHandle: true, discoverableByEmail: false },
      });
      assert.equal(saved.profile.uid, user.uid);
    }
    console.log("identity/conduct/profile: 4 disposable Pro accounts ready");

    const allowedPreflight = await api(alpha, "/api/moderation/preflight", {
      method: "POST",
      body: { surface: "chat_message", text: "QA moderation check" },
    });
    assert.equal(allowedPreflight.allowed, true);
    const rejectedPreflight = await api(alpha, "/api/moderation/preflight", {
      method: "POST",
      body: { surface: "chat_message", text: "kys" },
    });
    assert.equal(rejectedPreflight.allowed, false, "unsafe content should be a policy rejection, not a transport error");
    const sharedNetworkBurst = await Promise.all([alpha, beta].flatMap((user) => Array.from({ length: 32 }, (_, index) => api(user, "/api/moderation/preflight", {
      method: "POST",
      body: { surface: "chat_message", text: `QA shared-network preflight ${user.role} ${index}` },
    }))));
    assert.equal(sharedNetworkBurst.every((result) => result.allowed === true), true, "one signed-in user must not exhaust another user's preflight budget on a shared network");
    console.log("moderation preflight: allowed/rejected contract and 64-request shared-network burst passed");

    const config = await api(alpha, "/api/config");
    for (const flag of ["enabled", "chat", "groups", "proposals", "plannerChat", "icsFeed"]) assert.equal(config.sharing[flag], true, `${flag} must be enabled`);

    const connect = await api(alpha, "/api/social/connect", { method: "POST", body: { toUid: beta.uid } });
    assert.equal(connect.connection.status, "pending_out");
    const acceptedConnection = await api(beta, "/api/social/respond", { method: "POST", body: { pairId: connect.connection.pairId, action: "accept" } });
    assert.equal(acceptedConnection.connection.status, "accepted");
    assert.equal((await api(alpha, "/api/social/connections")).connections.some((item) => item.otherUid === beta.uid && item.status === "accepted"), true);
    console.log("connections: request/accept/list passed");

    // The Android/iOS share listeners can refresh at the same time on a shared
    // home or school network. Their authenticated budgets must remain separate.
    const sharedNetworkShareReads = await Promise.all([alpha, beta].flatMap((user) =>
      Array.from({ length: 40 }, () => api(user, "/api/share/mine")),
    ));
    assert.equal(sharedNetworkShareReads.length, 80, "two accounts should complete concurrent share refreshes on one network");
    console.log("share refresh rate isolation: 80 cross-account reads on one network passed");

    const groupResult = await api(alpha, "/api/group/create", { method: "POST", body: { name: `QA release group ${stamp}` } });
    const groupId = groupResult.group.groupId;
    const inviteResult = await api(alpha, "/api/group/invite", { method: "POST", body: { groupId, maxUses: 5 } });
    const inviteToken = inviteResult.invite.token;
    const invitePreview = await api(null, `/api/group/invite/preview/${encodeURIComponent(inviteToken)}`, { publicPath: true });
    assert.equal(invitePreview.groupName, `QA release group ${stamp}`);
    await api(beta, "/api/group/join", { method: "POST", body: { token: inviteToken } });
    await api(gamma, "/api/group/join", { method: "POST", body: { token: inviteToken } });
    for (const user of [alpha, beta, gamma]) {
      const mine = await api(user, "/api/group/mine");
      const group = mine.groups.find((item) => item.groupId === groupId);
      assert.equal(group.members.length, 3, `${user.role} must see all group members`);
      assert.deepEqual(new Set(group.members.map((member) => member.profile.displayName)), new Set([alpha.displayName, beta.displayName, gamma.displayName]));
    }
    console.log("group invite/preview/join/member usernames: passed");

    const messages = [];
    for (const user of [alpha, beta, gamma]) {
      const sent = await api(user, "/api/chat/send", {
        method: "POST",
        body: { groupId, text: `${user.displayName} live release message`, clientMsgId: `qa:${stamp}:${user.role}` },
      });
      assert.equal(sent.message.senderUid, user.uid);
      messages.push(sent.message);
    }
    const chatId = `group_${groupId}`;
    const fetched = await api(beta, `/api/chat/messages?chatId=${encodeURIComponent(chatId)}&limit=50`);
    const liveMessages = fetched.messages.filter((message) => messages.some((sent) => sent.id === message.id));
    assert.deepEqual(new Set(liveMessages.map((message) => message.senderUid)), new Set([alpha.uid, beta.uid, gamma.uid]));
    await api(beta, "/api/chat/react", { method: "POST", body: { messageId: messages[0].id, emoji: "👍" } });
    const edited = await api(beta, "/api/chat/edit", { method: "POST", body: { messageId: messages[1].id, text: `${beta.displayName} edited release message` } });
    assert.match(edited.message.text, /edited release message/);
    await api(gamma, "/api/moderation/report", { method: "POST", body: { targetType: "message", targetId: messages[0].id, reason: "other", details: "Automated production release verification" } });
    console.log("group chat sender identity/reaction/edit/report: passed");

    for (const user of [alpha, beta, gamma]) {
      await firestore.collection("apps").doc("smartschedule").collection("users").doc(user.uid).collection("sync").doc("state").set({
        payload: syncPayload(seededEvents.get(user.uid)),
        revision: `qa_${stamp}_${user.role}`,
        deviceId: `qa:${stamp}`,
        clientUpdatedAt: Date.now(),
      });
    }

    const groupShare = await api(alpha, "/api/share/create", {
      method: "POST",
      body: {
        audience: { type: "group", groupId, uids: [beta.uid, gamma.uid] },
        filter: { categories: ["work"], includeTasks: true, includeCompletion: true, includeTags: true },
        permissions: { edit: true, del: true },
        autoSync: true,
        events: seededEvents.get(alpha.uid),
      },
    });
    assert.equal(groupShare.eventCount, 1);
    for (const user of [beta, gamma]) {
      const sharedEvents = await api(user, "/api/share/events");
      assert.equal(sharedEvents.events.some((event) => event.shareId === groupShare.shareId && event.title === seededEvents.get(alpha.uid)[0].title), true);
    }

    const staleClaimPlanner = await api(alpha, "/api/chat/planner", {
      method: "POST",
      token: alpha.staleToken,
      body: {
        chatId,
        message: "Give the group one short planning tip without changing any calendars.",
        today: eventDate,
        myEvents: seededEvents.get(alpha.uid),
      },
    });
    assert.equal(typeof staleClaimPlanner.reply, "string", "a pre-grant token must still reach the in-chat planner after Pro is granted");
    assert.ok(staleClaimPlanner.message?.id, "planner response should be written to the conversation");
    console.log("in-chat planner: stale Firebase-claim entitlement recovery passed");

    const proposed = await api(alpha, "/api/share/propose", {
      method: "POST",
      body: {
        kind: "edit",
        groupId,
        shareId: groupShare.shareId,
        eventId: seededEvents.get(alpha.uid)[0].id,
        patch: { done: true, tags: ["after", "accepted"], tasks: [{ ...seededEvents.get(alpha.uid)[0].tasks[0], done: true }] },
        note: "QA group edit request",
      },
    });
    const proposalId = proposed.proposal.id;
    assert.equal(proposed.proposal.masterUid, alpha.uid);
    assert.equal(proposed.proposal.responseByUid[alpha.uid], "accepted");
    const betaDecision = await api(beta, "/api/share/proposal/respond", { method: "POST", body: { pid: proposalId, action: "accept" } });
    assert.equal(betaDecision.proposal.status, "pending");
    const gammaDecision = await api(gamma, "/api/share/proposal/respond", { method: "POST", body: { pid: proposalId, action: "decline" } });
    assert.equal(gammaDecision.proposal.status, "pending");
    const forbiddenFinalize = await fetch(`${service.apiBase}/api/share/proposal/respond`, {
      method: "POST",
      headers: { Authorization: `Bearer ${beta.token}`, "x-ss-key": service.appKey, "Content-Type": "application/json" },
      body: JSON.stringify({ pid: proposalId, action: "finalize" }),
    });
    assert.equal(forbiddenFinalize.status, 403, "non-master finalization must be forbidden");
    await forbiddenFinalize.arrayBuffer();
    const finalized = await api(alpha, "/api/share/proposal/respond", { method: "POST", body: { pid: proposalId, action: "finalize" } });
    assert.equal(finalized.proposal.status, "accepted");
    assert.deepEqual(new Set(finalized.proposal.acceptedParticipantUids), new Set([alpha.uid, beta.uid]));
    assert.deepEqual(new Set(finalized.proposal.appliedParticipantUids), new Set([alpha.uid, beta.uid]));
    assert.equal(finalized.proposal.acceptedParticipantUids.includes(gamma.uid), false);
    const finalizedAgain = await api(alpha, "/api/share/proposal/respond", { method: "POST", body: { pid: proposalId, action: "finalize" } });
    assert.equal(finalizedAgain.idempotent, true);
    for (const user of [alpha, beta, gamma]) {
      const sync = await firestore.collection("apps").doc("smartschedule").collection("users").doc(user.uid).collection("sync").doc("state").get();
      const state = JSON.parse(sync.data().payload).state;
      const event = state.events.find((item) => item.sharedPlanId === sharedPlanId);
      if (user.uid === gamma.uid) {
        assert.equal(event.done, false, "decliner calendar must stay unchanged");
      } else {
        assert.equal(event.done, true, `${user.role} accepted calendar should update`);
        assert.equal(event.tasks[0].done, true);
      }
    }
    const proposalMessages = (await api(gamma, `/api/chat/messages?chatId=${encodeURIComponent(chatId)}&limit=100`)).messages
      .filter((message) => message.type === "proposal" && message.card?.proposalId === proposalId);
    assert.equal(proposalMessages.length, 1, "one group request should produce one shared proposal card");
    assert.equal(proposalMessages[0].card.status, "accepted");
    console.log("group share/proposal/mixed decisions/master finalization/idempotence: passed");

    const directShare = await api(alpha, "/api/share/create", {
      method: "POST",
      body: {
        audience: { uids: [beta.uid] },
        filter: { categories: ["work"] },
        permissions: { edit: false, del: false },
        autoSync: true,
        events: seededEvents.get(alpha.uid),
      },
    });
    const directAccepted = await api(beta, "/api/share/respond", {
      method: "POST",
      body: { shareId: directShare.shareId, action: "accept" },
    });
    assert.equal(directAccepted.grant.shareId, directShare.shareId);
    const directAcceptedEvents = await api(beta, "/api/share/events");
    assert.equal(directAcceptedEvents.events.some((event) => event.shareId === directShare.shareId), true, "accepted direct shares must materialize for the recipient");
    const inviteLink = await api(alpha, "/api/share/link/create", { method: "POST", body: { shareId: directShare.shareId, kind: "invite" } });
    const linkPreview = await api(null, `/api/share/link/preview/${encodeURIComponent(inviteLink.token)}`, { publicPath: true });
    assert.equal(linkPreview.eventCount, 1);
    assert.equal(linkPreview.events[0].title, seededEvents.get(alpha.uid)[0].title);
    const claimed = await api(delta, "/api/share/link/claim", { method: "POST", body: { tokenOrCode: inviteLink.claimCode } });
    assert.equal(claimed.shareId, directShare.shareId);
    const claimedEvents = await api(delta, "/api/share/events");
    assert.equal(claimedEvents.events.some((event) => event.shareId === directShare.shareId), true);
    const icsLink = await api(alpha, "/api/share/link/create", { method: "POST", body: { shareId: directShare.shareId, kind: "ics" } });
    const ics = await fetchChecked(`${service.apiBase}/api/share/ics/${encodeURIComponent(icsLink.token)}.ics`, {}, "ICS feed");
    assert.match(String(ics.response.headers.get("content-type") || ""), /text\/calendar/);
    assert.match(ics.body, /BEGIN:VCALENDAR/);
    assert.match(ics.body, new RegExp(seededEvents.get(alpha.uid)[0].title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    await api(alpha, "/api/share/link/revoke", { method: "POST", body: { token: inviteLink.token } });
    const revokedPreview = await fetch(`${service.apiBase}/api/share/link/preview/${encodeURIComponent(inviteLink.token)}`);
    assert.equal(revokedPreview.status, 410);
    await revokedPreview.arrayBuffer();
    await api(alpha, "/api/share/link/revoke", { method: "POST", body: { token: icsLink.token } });
    console.log("share invite/code claim/preview/revoke and ICS feed: passed");

    const blocked = await api(delta, "/api/moderation/block", { method: "POST", body: { targetUid: alpha.uid } });
    assert.ok(blocked.pairId);
    assert.equal((await api(delta, "/api/social/connections")).connections.some((item) => item.otherUid === alpha.uid), false);
    console.log("moderation block/sever: passed");

    await api(alpha, "/api/group/disband", { method: "POST", body: { groupId } });
    await api(alpha, "/api/share/revoke", { method: "POST", body: { shareId: groupShare.shareId } });
    await api(alpha, "/api/share/revoke", { method: "POST", body: { shareId: directShare.shareId } });
    console.log(`production API smoke passed on ${service.revision}`);
  } finally {
    for (const user of [...users].reverse()) {
      if (user.token) {
        try {
          const first = await api(user, "/api/account/delete-data", { method: "POST", body: { confirmUid: user.uid }, timeoutMs: 120_000 });
          assert.equal(first.ok, true);
          const second = await api(user, "/api/account/delete-data", { method: "POST", body: { confirmUid: user.uid }, timeoutMs: 120_000 });
          assert.equal(second.ok, true, "account-data deletion must be idempotent");
        } catch (error) {
          cleanupErrors.push(`${user.role} data cleanup: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      try { await auth.deleteUser(user.uid); } catch (error) {
        if (!String(error?.code || error).includes("user-not-found")) cleanupErrors.push(`${user.role} auth cleanup: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    await deleteApp(app);
    if (cleanupErrors.length) throw new Error(`Production smoke cleanup failed:\n${cleanupErrors.join("\n")}`);
    console.log("disposable production data: deleted and idempotence verified");
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : error);
  process.exitCode = 1;
});
