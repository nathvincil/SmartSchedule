import assert from "node:assert/strict";
import type { Category, SchedEvent, SharingConfig, SocialProfile } from "../src/lib/types.ts";
import { groupInviteTokenFromUrl } from "../src/lib/groups.ts";
import { shareLinkTokenFromUrl } from "../src/lib/shareLink.ts";
import {
  socialProfileInviteFromUrl,
  socialProfileInvitePreviewPath,
  socialProfileInviteUrl,
} from "../src/lib/socialProfileInvite.ts";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  addDaysToISODate,
  applyChatPlannerResultInMemory,
  applyChatSendInMemory,
  applyGroupAddMemberInMemory,
  applyGroupCreateInMemory,
  applyGroupDisbandInMemory,
  applyGroupInviteInMemory,
  applyGroupJoinInMemory,
  applyGroupKickInMemory,
  applyGroupLeaveInMemory,
  applyGroupUpdateInMemory,
  applyShareCreateInMemory,
  applyShareLinkCreateInMemory,
  applyShareMutateInMemory,
  applyShareProposalRespondInMemory,
  applyShareProposeInMemory,
  applyShareReprojectInMemory,
  applyShareRespondInMemory,
  applySocialConnectInMemory,
  applySocialConnectionActionInMemory,
  buildShareIcs,
  buildPlannerChatConversationContents,
  claimShareLinkInMemory,
  createChatMemoryState,
  createGroupMemoryState,
  createProposalMemoryState,
  createShareLinkMemoryState,
  createShareMemoryState,
  createSocialMemoryState,
  eventBusyIntervals,
  findCommonFreeSlots,
  findPlannerOverlapConflict,
  listMyGroupsInMemory,
  plannerChatHistoryTurnsFromMessages,
  plannerMessageNeedsConversationContext,
  previewGroupInviteInMemory,
  previewShareLinkInMemory,
  previewSocialProfileInviteInMemory,
  revokeShareLinkInMemory,
  sharedEventsForPairInMemory,
  socialPairId,
  upsertSocialProfileInMemory,
  withPlannerCreateProposalBackfill,
} = await import("../server.ts");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: true, groups: true, proposals: true, plannerChat: true, icsFeed: true },
  limits: { maxRecipientsPerShare: 50, maxEventsPerShare: 250, maxActiveSharesFree: 1 },
};

const categories: Category[] = ["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"];
const recurrences: NonNullable<SchedEvent["recurrence"]>[] = ["none", "daily", "weekly", "biweekly", "monthly", "yearly"];

const counts = new Map<string, number>();

function count(bucket: string): void {
  counts.set(bucket, (counts.get(bucket) || 0) + 1);
}

function user(uid: string, tier: "free" | "plus" | "pro" = "pro") {
  return { uid, tier };
}

function expectStatus(result: any, status: number, label: string): any {
  assert.equal(result.status, status, `${label}: ${JSON.stringify(result.body || {})}`);
  return result;
}

// Anchored to the real current UTC date (captured once) rather than a hard-coded
// 2026-07-12 base. The suite creates group invites / proposals at iso(...) offsets and
// then previews, joins, or accepts them against the real clock (invite and proposal
// expiry both use Date.now()); a fixed base silently expired the 7-day group-invite TTL
// once wall-clock passed it. Floating the base keeps every offset fresh and drift-proof;
// dayOffset/hour/minute keep their original relative meaning, so cross-call ordering is
// unchanged.
const ISO_BASE_MS = (() => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return d.getTime(); })();
function iso(dayOffset = 0, hour = 12, minute = 0): string {
  return new Date(ISO_BASE_MS + dayOffset * 86_400_000 + hour * 3_600_000 + minute * 60_000).toISOString();
}

function time(hour: number, minute = 0): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function date(day: number): string {
  return `2026-07-${String(day).padStart(2, "0")}`;
}

function makeEvent(i: number, overrides: Partial<SchedEvent> = {}): SchedEvent {
  const startHour = 8 + (i % 8);
  const duration = 1 + (i % 3);
  const event: SchedEvent = {
    id: overrides.id || `event_${i}`,
    title: overrides.title || `Scenario ${i}`,
    category: overrides.category || categories[i % categories.length],
    date: overrides.date || date(13 + (i % 12)),
    start: overrides.start || time(startHour),
    end: overrides.end || time(Math.min(23, startHour + duration), i % 2 ? 30 : 0),
    recurrence: recurrences[i % recurrences.length],
    recurrenceEnd: date(20 + (i % 7)),
    exDates: i % 5 === 0 ? [date(14 + (i % 8))] : [],
    done: i % 7 === 0,
    cancelled: i % 11 === 0,
    allDay: i % 37 === 0,
    notes: i % 13 === 0 ? "private notes should not leak into public previews" : undefined,
  };
  return { ...event, ...overrides };
}

function profile(uid: string, handle = uid): Partial<SocialProfile> {
  return { displayName: uid, handle: handle.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 20), discoverableByHandle: true };
}

function connectBoth(social: any, uidA: string, uidB: string): void {
  upsertSocialProfileInMemory(social, uidA, profile(uidA));
  upsertSocialProfileInMemory(social, uidB, profile(uidB));
  applySocialConnectInMemory(social, uidA, uidB);
  applySocialConnectInMemory(social, uidB, uidA);
}

function seedPair(i: number, opts: {
  owner?: string;
  friend?: string;
  shareId?: string;
  autoSync?: boolean;
  permissions?: { edit?: boolean; del?: boolean };
  accepted?: boolean;
  withProjection?: boolean;
  event?: SchedEvent;
} = {}) {
  const owner = opts.owner || `owner_${i}`;
  const friend = opts.friend || `friend_${i}`;
  const shareId = opts.shareId || `share_${i}`;
  const social = createSocialMemoryState();
  const shares = createShareMemoryState();
  const proposals = createProposalMemoryState();
  const chat = createChatMemoryState();
  const groups = createGroupMemoryState();
  connectBoth(social, owner, friend);
  const event = opts.event || makeEvent(i, { id: `event_${i}` });
  const created = applyShareCreateInMemory(shares, social, user(owner, "pro"), {
    audience: { uids: [friend] },
    filter: { categories: [event.category] },
    permissions: { edit: opts.permissions?.edit === true, del: opts.permissions?.del === true },
    autoSync: opts.autoSync !== false,
  }, config, { shareId, now: iso(0, 8) });
  expectStatus(created, 200, "pair share create");
  if (opts.accepted !== false) expectStatus(applyShareRespondInMemory(shares, social, { uid: friend }, { shareId, action: "accept" }, { now: iso(0, 8, 1) }), 200, "pair share accept");
  shares.ownerEvents.set(owner, [event]);
  if (opts.withProjection !== false) {
    expectStatus(applyShareReprojectInMemory(shares, user(owner, "pro"), { shareId, events: [event] }, config, { skipDebounce: true, nowMs: i + 1, now: iso(0, 8, 2) }), 200, "pair reproject");
  }
  const sent = applyChatSendInMemory(social, chat, groups, user(friend, "pro"), { toUid: owner, text: "warm thread", clientMsgId: `warm_${i}` }, { now: iso(0, 8, 3) });
  const chatId = sent.status === 200 ? sent.body.thread.chatId : "";
  return { owner, friend, shareId, social, shares, proposals, chat, groups, event, chatId };
}

function seedGroup(i: number, opts: { members?: string[]; shareOwner?: string; event?: SchedEvent } = {}) {
  const owner = opts.shareOwner || `g_owner_${i}`;
  const members = opts.members || [`g_a_${i}`, `g_b_${i}`, `g_c_${i}`];
  const social = createSocialMemoryState();
  const shares = createShareMemoryState();
  const proposals = createProposalMemoryState();
  const chat = createChatMemoryState();
  const groups = createGroupMemoryState();
  upsertSocialProfileInMemory(social, owner, profile(owner));
  for (const member of members) connectBoth(social, owner, member);
  const created = expectStatus(applyGroupCreateInMemory(groups, user(owner, "pro"), { name: `Group ${i}` }, iso(0, 9)), 200, "group create");
  const groupId = created.body.group.groupId;
  for (const member of members) {
    expectStatus(applyGroupAddMemberInMemory(groups, shares, social, user(owner, "pro"), { groupId, uid: member }, iso(0, 9, 1)), 200, "group add member");
  }
  const event = opts.event || makeEvent(i, { id: `g_event_${i}`, category: categories[i % categories.length] });
  const shareId = `group_share_${i}`;
  expectStatus(applyShareCreateInMemory(shares, social, user(owner, "pro"), {
    audience: { type: "group", groupId, uids: members },
    filter: { categories: [event.category] },
    permissions: { edit: true, del: i % 2 === 0 },
    autoSync: true,
  }, config, { shareId, now: iso(0, 9, 2) }), 200, "group share create");
  shares.ownerEvents.set(owner, [event]);
  expectStatus(applyShareReprojectInMemory(shares, user(owner, "pro"), { shareId, events: [event] }, config, { skipDebounce: true, nowMs: i + 10_000, now: iso(0, 9, 3) }), 200, "group reproject");
  const gsend = expectStatus(applyChatSendInMemory(social, chat, groups, user(owner, "pro"), { groupId, text: "group warm", clientMsgId: `gwarm_${i}` }, { now: iso(0, 9, 4) }), 200, "group chat send");
  return { owner, members, social, shares, proposals, chat, groups, groupId, shareId, event, chatId: gsend.body.thread.chatId };
}

function proposedTimeFor(i: number) {
  const startHour = 6 + (i % 10);
  return { date: date(14 + (i % 10)), start: time(startHour), end: time(Math.min(23, startHour + 2), i % 2 ? 15 : 0) };
}

function buildEventLink(event: SchedEvent): string {
  const params = new URLSearchParams({ event: event.id, date: event.date });
  return `https://getfasti.com/app?${params.toString()}`;
}

function parseEventLink(raw: string): { eventId: string; date: string } | null {
  try {
    const parsed = new URL(raw);
    if (parsed.hostname !== "getfasti.com" || parsed.pathname !== "/app") return null;
    const eventId = parsed.searchParams.get("event") || "";
    const eventDate = parsed.searchParams.get("date") || "";
    return eventId && eventDate ? { eventId, date: eventDate } : null;
  } catch {
    return null;
  }
}

function buildGroupLink(groupId: string): string {
  return `https://getfasti.com/app?group=${encodeURIComponent(groupId)}`;
}

function parseGroupLink(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.hostname !== "getfasti.com" || parsed.pathname !== "/app") return null;
    return parsed.searchParams.get("group") || null;
  } catch {
    return null;
  }
}

function runNormalPlannerAwareness1500(): void {
  for (let i = 0; i < 1500; i++) {
    const autoSync = i % 4 !== 0;
    const withProjection = autoSync || i % 3 !== 0;
    const accepted = i % 10 !== 0;
    const seed = seedPair(i, { autoSync, accepted, withProjection });
    const visible = sharedEventsForPairInMemory(seed.shares, seed.owner, seed.friend);
    if (accepted && withProjection && !seed.event.allDay) assert.ok(visible.length >= 1, "accepted projected share is planner-visible");
    if (!accepted || !withProjection) assert.equal(visible.length, 0, "unaccepted or unprojected share is not planner-visible");

    const busy = eventBusyIntervals([
      seed.event,
      makeEvent(10_000 + i, { date: seed.event.date, start: "18:00", end: "19:00", allDay: false }),
      makeEvent(20_000 + i, { date: seed.event.date, start: "10:00", end: "09:00" }),
    ]);
    const slots = findCommonFreeSlots(busy, { fromDate: seed.event.date, days: 2, workStart: "07:00", workEnd: "22:00", minDurationMin: 30, maxSlots: 5 });
    assert.ok(slots.every((slot: any) => slot.end > slot.start), "free slots are positive duration");

    const initialProposals = i % 7 === 0 ? [{ kind: "create", shareId: seed.shareId, toUid: seed.owner, event: makeEvent(30_000 + i, { title: "Shared candidate" }) }] : [];
    const backfilled = withPlannerCreateProposalBackfill({
      userUid: seed.friend,
      message: i % 9 === 0 ? "put this only on my calendar" : "create this with the other person",
      threadMemberUids: [seed.owner, seed.friend],
      grants: [{ shareId: seed.shareId, ownerUid: seed.owner, audienceUids: [seed.friend] }],
      selfActions: [{ kind: "create", event: makeEvent(30_000 + i, { title: "Shared candidate" }) }],
      proposals: initialProposals,
    });
    if (i % 9 === 0) assert.equal(backfilled.length, initialProposals.length, "self-scoped create is not backfilled");
    else assert.ok(backfilled.length >= 1, "shared create is confirm-gated for the counterparty");
    count("normal_ai_planner_awareness");
  }
}

function runPlannerConversationAwareness700(): void {
  const titleReplies = [
    "bell", "Bell", "BELL", " bell ", "study", "dentist", "gym", "math quiz", "work shift", "coffee",
    "appel", "révision", "cours", "dentiste", "gimnasio", "clase", "tarea", "trabalho", "aula", "termin",
  ];
  const initialRequests = [
    "add us an event from 2pm to 4pm today",
    "schedule this for both of us tomorrow from 9 to 10",
    "put an event on both calendars Friday 3-5",
    "ajoute un evenement pour nous demain de 14h a 16h",
    "agrega un evento para ambos manana de 2 a 4",
    "adiciona um evento para nos das 14 as 16",
    "buche einen termin fur uns morgen von 14 bis 16",
  ];
  const assistantQuestions = [
    "What should we call this event?",
    "What title should I use?",
    "Comment dois-je appeler cet evenement?",
    "Como se llama este evento?",
    "Como devo chamar esse evento?",
    "Wie soll ich diesen Termin nennen?",
  ];
  const overlapOverrides = [
    "add it anyway",
    "do it anyway",
    "still add it",
    "no put it still",
    "ok double book it",
    "allow the overlap",
    "the conflict is fine",
    "oui fais-le quand meme",
    "vas-y mets le quand meme",
    "si agregalo igual",
    "dale ponlo igual",
    "hazlo de todas formas",
    "sim adiciona mesmo assim",
    "coloca ainda assim",
    "ja mach das trotzdem",
    "buch es trotzdem",
  ];
  const overlapDenials = [
    "do not add it",
    "don't add it",
    "never schedule it",
    "no add it",
    "no agregalo",
    "nao adiciona",
    "nicht buchen",
  ];
  const normalFollowups = [
    "it", "that", "same", "same time", "again", "instead", "actually tomorrow", "move it", "delete that", "keep it",
    "oui", "ouais", "fais le", "mets le quand meme", "si", "agregalo", "ponlo igual", "sim", "adiciona", "ja", "mach das",
  ];
  const nonFollowups = [
    "what do I have today",
    "show my calendar",
    "when am I free",
    "list this week",
    "can I make rent",
    "how many classes tomorrow",
  ];

  for (let i = 0; i < 700; i++) {
    const chatId = `stress_chat_${i}`;
    const requester = `requester_${i}`;
    const other = `other_${i}`;
    const title = titleReplies[i % titleReplies.length];
    const request = initialRequests[i % initialRequests.length];
    const question = assistantQuestions[i % assistantQuestions.length];
    const baseMessages = [
      { id: `m_${i}_0`, chatId, memberUids: [requester, other], senderUid: requester, type: "text", text: request, ts: `2026-07-13T12:00:${String(i % 60).padStart(2, "0")}.000Z` },
      { id: `m_${i}_1`, chatId, memberUids: [requester, other], senderUid: requester, type: "planner", text: question, ts: `2026-07-13T12:01:${String(i % 60).padStart(2, "0")}.000Z` },
      { id: `m_${i}_2`, chatId, memberUids: [requester, other], senderUid: requester, type: "text", text: title, ts: `2026-07-13T12:02:${String(i % 60).padStart(2, "0")}.000Z` },
    ];
    const variant = i % 7;

    if (variant === 0 || variant === 1) {
      const turns = plannerChatHistoryTurnsFromMessages(baseMessages as any, requester);
      assert.equal(turns[1].role, "assistant", "planner prompt question stays an assistant/model turn");
      const contents = buildPlannerChatConversationContents(turns, i % 2 === 0 ? title.toUpperCase() : title);
      const text = contents.map((c: any) => c.parts[0].text).join("\n");
      assert.match(text, new RegExp(request.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), "prior event request is retained");
      assert.match(text, new RegExp(question.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), "assistant clarifier is retained");
      assert.equal((text.match(new RegExp(`You: ${title.trim() || title}`, "gi")) || []).length <= 1, true, "current title reply is not duplicated");
      assert.equal(plannerMessageNeedsConversationContext(title), true, "short title answer uses conversation context");
    } else if (variant === 2 || variant === 3) {
      const override = overlapOverrides[i % overlapOverrides.length];
      const conflict = findPlannerOverlapConflict({
        message: override,
        userUid: requester,
        selfActions: [{ kind: "create", event: { title: "bell", category: "social", date: "2026-07-14", start: "14:00", end: "16:00" } }],
        proposals: [{ kind: "create", shareId: `share_${i}`, toUid: other, event: { title: "bell", category: "social", date: "2026-07-14", start: "14:00", end: "16:00" } }],
        myEvents: [{ eventId: `busy_me_${i}`, ownerUid: requester, title: "BX286", date: "2026-07-14", start: "13:30", end: "16:30" }],
        sharedEvents: [{ shareId: `share_${i}`, eventId: `busy_other_${i}`, ownerUid: other, ownerName: "Other", title: "Lab", date: "2026-07-14", start: "13:00", end: "17:00" }],
        defaultCreateToUid: other,
      });
      assert.equal(conflict, null, `override phrase should allow overlap: ${override}`);
      assert.equal(plannerMessageNeedsConversationContext(override), true, "override follow-up uses conversation context");
    } else if (variant === 4) {
      const denial = overlapDenials[i % overlapDenials.length];
      const conflict = findPlannerOverlapConflict({
        message: denial,
        userUid: requester,
        selfActions: [{ kind: "create", event: { title: "bell", category: "social", date: "2026-07-14", start: "14:00", end: "16:00" } }],
        proposals: [],
        myEvents: [{ eventId: `busy_me_${i}`, ownerUid: requester, title: "BX286", date: "2026-07-14", start: "13:30", end: "16:30" }],
        sharedEvents: [],
      });
      assert.ok(conflict, `denial phrase should not override overlap guard: ${denial}`);
    } else if (variant === 5) {
      const followup = normalFollowups[i % normalFollowups.length];
      assert.equal(plannerMessageNeedsConversationContext(followup), true, `follow-up detected: ${followup}`);
      const readOnly = nonFollowups[i % nonFollowups.length];
      assert.equal(plannerMessageNeedsConversationContext(readOnly), false, `read-only query not forced into mutation follow-up mode: ${readOnly}`);
    } else {
      const messages = [
        { id: `m_${i}_a`, chatId, memberUids: [requester, other], senderUid: other, type: "text", text: "Can you add that for us?", ts: "2026-07-13T12:00:00.000Z" },
        { id: `m_${i}_b`, chatId, memberUids: [requester, other], senderUid: requester, type: "planner", text: "I found a conflict. Add it anyway?", ts: "2026-07-13T12:01:00.000Z", card: { proposals: [{ kind: "create", newEvent: { title: "bell" }, proposed: { date: "2026-07-14", start: "14:00", end: "16:00" } }] } },
        { id: `m_${i}_c`, chatId, memberUids: [requester, other], senderUid: requester, type: "text", text: "deleted local echo", deletedForUids: [requester], ts: "2026-07-13T12:02:00.000Z" },
        { id: `m_${i}_d`, chatId, memberUids: [requester, other], senderUid: requester, type: "text", text: "add it anyway", ts: "2026-07-13T12:03:00.000Z" },
      ];
      const turns = plannerChatHistoryTurnsFromMessages(messages as any, requester, new Map([[other, { uid: other, displayName: "Sam", handle: "sam" } as any]]));
      assert.equal(turns.some((turn: any) => /deleted local echo/.test(turn.text)), false, "deleted-for-me chat message is excluded from planner context");
      assert.ok(turns.some((turn: any) => turn.speaker === "Sam"), "other participant is labeled by profile");
      assert.ok(turns.some((turn: any) => /Calendar context from card/.test(turn.text)), "planner card summary is included for follow-up resolution");
      const contents = buildPlannerChatConversationContents(turns, "add it anyway");
      const text = contents.map((c: any) => c.parts[0].text).join("\n");
      assert.equal((text.match(/You: add it anyway/g) || []).length, 1, "current override is de-duplicated after local echo");
    }
    count("planner_conversation_awareness");
  }
}

function runConversationPlanner2000(): void {
  for (let i = 0; i < 1000; i++) {
    const seed = seedPair(40_000 + i, { permissions: { edit: false, del: false } });
    const proposalPayload = {
      shareId: seed.shareId,
      eventId: seed.event.id,
      proposed: proposedTimeFor(i),
      note: i % 4 === 0 ? "DM planner option" : undefined,
    };
    if (i % 11 === 0) applySocialConnectionActionInMemory(seed.social, seed.owner, socialPairId(seed.owner, seed.friend), "block");
    const routed = applyChatPlannerResultInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(seed.friend, "pro"), {
      chatId: seed.chatId,
      reply: "Here is the coordinated option.",
      proposals: [proposalPayload, { shareId: seed.shareId, eventId: "missing", proposed: proposedTimeFor(i + 1) }],
    }, { now: iso(1, 10) });
    expectStatus(routed, 200, "dm planner route");
    if (i % 11 === 0) assert.equal(routed.body.proposals.length, 0, "blocked DM planner creates no proposals");
    else assert.equal(routed.body.proposals.length, 1, "DM planner creates one valid proposal");
    count("conversation_ai_planner_dm_group_initial");
  }

  for (let i = 0; i < 1000; i++) {
    const seed = seedGroup(50_000 + i);
    const result = applyChatPlannerResultInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(seed.owner, "pro"), {
      chatId: seed.chatId,
      reply: "group plan",
      proposals: [{ shareId: seed.shareId, eventId: seed.event.id, proposed: proposedTimeFor(i) }],
    }, { now: iso(1, 11) });
    expectStatus(result, 200, "group planner route");
    assert.equal(result.body.proposals.length, 1, "group planner creates one shared proposal");
    assert.equal(result.body.proposals[0].masterUid, seed.owner, "group planner requester is proposal master");
    assert.equal(result.body.requesterIsMaster, true, "group planner holds changes for master finalization");
    const backfilled = withPlannerCreateProposalBackfill({
      userUid: seed.owner,
      message: "create this for the group",
      threadMemberUids: [seed.owner, ...seed.members],
      grants: [{ shareId: seed.shareId, ownerUid: seed.owner, audienceUids: seed.members }],
      selfActions: [{ kind: "create", event: makeEvent(60_000 + i, { title: "Group hangout" }) }],
      proposals: [],
      groupId: seed.groupId,
    }) as any[];
    assert.equal(backfilled.length, 1, "group create planner backfills one shared proposal");
    assert.equal(backfilled[0].shareId, `group:${seed.groupId}`, "group create uses a synthetic group scope");
    assert.equal(backfilled[0].toUid, undefined, "group create does not fan out recipient-specific proposals");
    count("conversation_ai_planner_dm_group_initial");
  }
}

function runFullConversation3500(): void {
  for (let i = 0; i < 3500; i++) {
    if (i % 2 === 0) {
      const seed = seedPair(70_000 + i);
      const routed = applyChatPlannerResultInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(seed.friend, "pro"), {
        chatId: seed.chatId,
        reply: "propose this change",
        proposals: [{ shareId: seed.shareId, eventId: seed.event.id, proposed: proposedTimeFor(i) }],
      }, { now: iso(2, 9) });
      expectStatus(routed, 200, "full conversation planner route");
      const proposal = routed.body.proposals[0];
      assert.ok(proposal, "conversation planner produced actionable proposal");
      if (i % 8 === 0) {
        const declined = applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(seed.owner, "pro"), { pid: proposal.id, action: "decline" }, config, { now: iso(2, 9, 1) });
        expectStatus(declined, 200, "conversation decline");
        assert.equal(seed.shares.ownerEvents.get(seed.owner)?.[0].date, seed.event.date, "decline leaves owner event unchanged");
      } else if (i % 8 === 2) {
        seed.shares.ownerEvents.set(seed.owner, [{ ...seed.event, start: "05:00" }]);
        const stale = applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(seed.owner, "pro"), { pid: proposal.id, action: "accept" }, config, { now: iso(2, 9, 2) });
        assert.equal(stale.status, 409, "stale conversation proposal is voided");
      } else {
        const accepted = applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(seed.owner, "pro"), { pid: proposal.id, action: "accept" }, config, { now: iso(2, 9, 3) });
        expectStatus(accepted, 200, "conversation accept");
        assert.equal(seed.shares.ownerEvents.get(seed.owner)?.[0].date, proposal.proposed.date, "accept applies proposed date");
      }
    } else {
      const seed = seedGroup(80_000 + i);
      const toUid = seed.members[i % seed.members.length];
      const made = applyShareProposeInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(seed.owner, "pro"), {
        shareId: seed.shareId,
        eventId: seed.event.id,
        toUid,
        proposed: proposedTimeFor(i),
        note: "send proposal to selected group member",
      }, { now: iso(2, 10) });
      expectStatus(made, 200, "group-targeted proposal");
      if (i % 6 === 1) {
        expectStatus(applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(toUid, "free"), { pid: made.body.proposal.id, action: "decline" }, config, { now: iso(2, 10, 1) }), 200, "group-targeted decline");
      } else {
        expectStatus(applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(toUid, "free"), { pid: made.body.proposal.id, action: "accept" }, config, { now: iso(2, 10, 2) }), 200, "group-targeted accept");
        assert.equal(seed.shares.ownerEvents.get(seed.owner)?.[0].date, made.body.proposal.proposed.date, "group-targeted accept mutates owner event once accepted");
      }
    }
    count("full_conversation_ai_planner");
  }
}

function runFullBasePlanner3500(): void {
  for (let i = 0; i < 3500; i++) {
    const groupMode = i % 5 === 0;
    if (!groupMode) {
      const seed = seedPair(90_000 + i, { permissions: { edit: i % 3 === 0, del: i % 4 === 0 } });
      const actor = i % 2 === 0 ? seed.friend : seed.owner;
      const target = actor === seed.friend ? seed.owner : seed.friend;
      const made = applyShareProposeInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(actor, "pro"), {
        shareId: seed.shareId,
        eventId: seed.event.id,
        toUid: target,
        proposed: proposedTimeFor(i),
        note: "base planner proposal",
      }, { now: iso(3, 8) });
      expectStatus(made, 200, "base planner propose");
      const variant = i % 7;
      let blockedForEdit = false;
      if (variant === 0) {
        const declined = applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(target, "pro"), { pid: made.body.proposal.id, action: "decline" }, config, { now: iso(3, 8, 1) });
        expectStatus(declined, 200, "base planner reject");
      } else if (variant === 1) {
        const counter = applyShareProposeInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(target, "pro"), {
          shareId: seed.shareId,
          eventId: seed.event.id,
          toUid: actor,
          counterOfPid: made.body.proposal.id,
          proposed: proposedTimeFor(i + 2),
        }, { now: iso(3, 8, 2) });
        expectStatus(counter, 200, "base planner counter");
        assert.equal(seed.proposals.proposals.get(made.body.proposal.id)?.status, "countered", "counter marks parent proposal countered");
      } else if (variant === 2 && target === seed.friend) {
        applySocialConnectionActionInMemory(seed.social, seed.friend, socialPairId(seed.owner, seed.friend), "block");
        blockedForEdit = true;
        const blocked = applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(target, "pro"), { pid: made.body.proposal.id, action: "accept" }, config, { now: iso(3, 8, 3) });
        assert.equal(blocked.status, 409, "blocked base proposal is voided");
      } else {
        const accepted = applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(target, "pro"), { pid: made.body.proposal.id, action: "accept" }, config, { now: iso(3, 8, 4) });
        expectStatus(accepted, 200, "base planner accept");
      }
      if (seed.shares.grants.get(seed.shareId)?.permissions.edit) {
        const beforeDirectEdit = seed.shares.ownerEvents.get(seed.owner)?.[0]?.title;
        const edited = applyShareMutateInMemory(seed.shares, seed.social, user(seed.friend, "pro"), {
          shareId: seed.shareId,
          eventId: seed.event.id,
          op: "edit",
          patch: { title: `Edited ${i}`, cancelled: i % 2 === 0 },
        }, config, { now: iso(3, 8, 5) });
        if (blockedForEdit) assert.equal(edited.status, 410, "blocked shared edit stays revoked");
        else {
          expectStatus(edited, 409, "base planner direct shared edit uses proposal gate");
          assert.equal(edited.body.error, "proposal_required");
          assert.equal(seed.shares.ownerEvents.get(seed.owner)?.[0]?.title, beforeDirectEdit, "direct edit cannot bypass proposal acceptance");
        }
      }
    } else {
      const seed = seedGroup(100_000 + i);
      const targets = withPlannerCreateProposalBackfill({
        userUid: seed.owner,
        message: "add this for the group",
        threadMemberUids: [seed.owner, ...seed.members],
        grants: [{ shareId: seed.shareId, ownerUid: seed.owner, audienceUids: seed.members }],
        selfActions: [{ kind: "create", event: makeEvent(110_000 + i, { title: "Base group create" }) }],
        proposals: [],
      }) as any[];
      assert.equal(targets.length, seed.members.length, "base group planner targets every other member");
      const toUid = targets[i % targets.length].toUid;
      const made = applyShareProposeInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(seed.owner, "pro"), {
        shareId: seed.shareId,
        eventId: seed.event.id,
        toUid,
        proposed: proposedTimeFor(i),
      }, { now: iso(3, 9) });
      expectStatus(made, 200, "base group selected proposal");
    }
    count("full_base_ai_planner");
  }
}

function runProposalShare300(): void {
  for (let i = 0; i < 300; i++) {
    const seed = seedPair(120_000 + i, { permissions: { edit: true, del: true } });
    const made = applyShareProposeInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(seed.friend, "free"), {
      shareId: seed.shareId,
      eventId: seed.event.id,
      proposed: proposedTimeFor(i),
      note: i % 2 === 0 ? "proposal share alone" : undefined,
    }, { now: iso(4, 8) });
    expectStatus(made, 200, "proposal share alone create");
    if (i % 6 === 0) {
      const unchanged = applyShareProposeInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(seed.friend, "free"), {
        shareId: seed.shareId,
        eventId: seed.event.id,
        proposed: { date: seed.event.date, start: seed.event.start, end: seed.event.end },
      }, { now: iso(4, 8, 1) });
      assert.equal(unchanged.status, 400, "unchanged proposal rejected");
    } else if (i % 6 === 1) {
      const counter = applyShareProposeInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(seed.owner, "pro"), {
        shareId: seed.shareId,
        eventId: seed.event.id,
        toUid: seed.friend,
        counterOfPid: made.body.proposal.id,
        proposed: proposedTimeFor(i + 1),
      }, { now: iso(4, 8, 2) });
      expectStatus(counter, 200, "proposal share counter");
    } else {
      const action = i % 2 === 0 ? "decline" : "accept";
      expectStatus(applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, user(seed.owner, "pro"), { pid: made.body.proposal.id, action }, config, { now: iso(4, 8, 3) }), 200, `proposal share ${action}`);
    }
    count("proposal_share_alone");
  }
}

function runShareLink300(): void {
  for (let i = 0; i < 300; i++) {
    const seed = seedPair(130_000 + i, { event: makeEvent(130_000 + i, { id: `share_link_event_${i}`, recurrence: "weekly", exDates: [date(17)] }) });
    const links = createShareLinkMemoryState();
    const invite = expectStatus(applyShareLinkCreateInMemory(links, seed.shares, user(seed.owner, "pro"), { shareId: seed.shareId, kind: "invite" }, iso(5, 8)), 200, "share invite link create");
    assert.equal(shareLinkTokenFromUrl(invite.body.url), invite.body.token, "share invite web URL parses");
    assert.equal(shareLinkTokenFromUrl(`fasti://claim/${invite.body.token}`), invite.body.token, "share invite deep link parses");
    const preview = expectStatus(previewShareLinkInMemory(links, seed.shares, seed.social, invite.body.claimCode), 200, "share invite preview");
    assert.equal(preview.body.eventCount, 1, "share invite preview sees event");
    if (i % 4 === 0) {
      const newbie = `newbie_${i}`;
      upsertSocialProfileInMemory(seed.social, newbie, profile(newbie));
      expectStatus(claimShareLinkInMemory(links, seed.shares, seed.social, user(newbie, "free"), { tokenOrCode: invite.body.token }, iso(5, 8, 1)), 200, "share invite claim");
    } else if (i % 4 === 1) {
      expectStatus(revokeShareLinkInMemory(links, user(seed.owner, "pro"), { token: invite.body.token }, iso(5, 8, 2)), 200, "share invite revoke");
      assert.equal(previewShareLinkInMemory(links, seed.shares, seed.social, invite.body.token).status, 410, "revoked share invite unavailable");
    } else {
      const ics = expectStatus(applyShareLinkCreateInMemory(links, seed.shares, user(seed.owner, "pro"), { shareId: seed.shareId, kind: "ics" }, iso(5, 8, 3)), 200, "share ics create");
      assert.match(ics.body.webcalUrl, /^webcal:\/\//, "ICS has webcal link");
      assert.match(buildShareIcs([seed.shares.events.get(`${seed.shareId}__${seed.event.id}`)!.event]), /BEGIN:VCALENDAR/, "ICS body builds");
    }
    assert.equal(groupInviteTokenFromUrl(invite.body.url), null, "share URL is not parsed as group invite");
    count("share_link");
  }
}

function runInviteLink300(): void {
  for (let i = 0; i < 300; i++) {
    const social = createSocialMemoryState();
    const uid = `profile_${i}`;
    upsertSocialProfileInMemory(social, uid, { displayName: `Profile ${i}`, handle: `profile_${i}`, discoverableByHandle: i % 3 !== 0 });
    const resolved = previewSocialProfileInviteInMemory(social, i % 3 === 0 ? "uid" : "handle", i % 3 === 0 ? uid : `profile_${i}`);
    assert.ok(resolved, "profile invite preview resolves expected target");
    const inviteUrl = socialProfileInviteUrl({ uid, displayName: `Profile ${i}`, handle: `profile_${i}`, discoverableByHandle: i % 3 !== 0, createdAt: iso(0), updatedAt: iso(0) });
    const parsed = socialProfileInviteFromUrl(inviteUrl);
    assert.ok(parsed, "profile invite URL parses");
    assert.match(socialProfileInvitePreviewPath(parsed!), /^\/api\/social\/profile\/preview\//, "profile invite preview path is public preview route");
    assert.deepEqual(socialProfileInviteFromUrl(`fasti://people/${i % 3 === 0 ? `uid/${uid}` : `profile_${i}`}`), parsed, "profile deep link parses same target");
    assert.equal(shareLinkTokenFromUrl(inviteUrl), null, "profile invite is not share link");
    assert.equal(groupInviteTokenFromUrl(inviteUrl), null, "profile invite is not group invite");
    count("invite_link");
  }
}

function runGroupInviteLink300(): void {
  for (let i = 0; i < 300; i++) {
    const scenarioStartedAt = Date.now();
    const scenarioTime = (minuteOffset: number) => new Date(scenarioStartedAt + minuteOffset * 60_000).toISOString();
    const social = createSocialMemoryState();
    const shares = createShareMemoryState();
    const groups = createGroupMemoryState();
    const owner = `gil_owner_${i}`;
    const joiner = `gil_joiner_${i}`;
    upsertSocialProfileInMemory(social, owner, profile(owner));
    upsertSocialProfileInMemory(social, joiner, profile(joiner));
    const created = expectStatus(applyGroupCreateInMemory(groups, user(owner, "plus"), { name: `Invite ${i}` }, scenarioTime(0)), 200, "group invite group create");
    const invite = expectStatus(applyGroupInviteInMemory(groups, user(owner, "plus"), { groupId: created.body.group.groupId, maxUses: i % 2 === 0 ? 1 : 3 }, scenarioTime(1)), 200, "group invite create");
    assert.equal(groupInviteTokenFromUrl(invite.body.url), invite.body.invite.token, "group invite web URL parses");
    assert.equal(groupInviteTokenFromUrl(`fasti://group/${invite.body.invite.token}`), invite.body.invite.token, "group invite deep link parses");
    expectStatus(previewGroupInviteInMemory(groups, social, invite.body.url, { now: scenarioTime(1) }), 200, "group invite preview");
    expectStatus(applyGroupJoinInMemory(groups, shares, social, user(joiner, "free"), { token: invite.body.invite.token }, scenarioTime(2)), 200, "group invite join");
    if (i % 2 === 0) {
      assert.equal(applyGroupJoinInMemory(groups, shares, social, user(`late_${i}`, "free"), { token: invite.body.invite.token }, scenarioTime(3)).status, 410, "max-use group invite closes");
    }
    assert.equal(shareLinkTokenFromUrl(invite.body.url), null, "group invite is not share link");
    count("group_invite_link");
  }
}

function runCopyEventLink300(): void {
  for (let i = 0; i < 300; i++) {
    const event = makeEvent(140_000 + i, { id: `event link ${i}`, title: `Copy Link ${i}` });
    const link = buildEventLink(event);
    const parsed = parseEventLink(link);
    assert.deepEqual(parsed, { eventId: event.id, date: event.date }, "copy event link round-trips event/date");
    assert.equal(shareLinkTokenFromUrl(link), null, "copy event link is not a share invite");
    assert.equal(groupInviteTokenFromUrl(link), null, "copy event link is not a group invite");
    assert.equal(socialProfileInviteFromUrl(link), null, "copy event link is not a people invite");
    count("copy_event_link");
  }
}

// Multi-day spans through the shared/group overlap surface. A span is a single
// allDay event whose date range covers several days, but every conflict/free-busy
// path in this file (findPlannerOverlapConflict, eventBusyIntervals,
// findCommonFreeSlots) filters on allDay alone, never on endDate — so a trip
// spanning a week must never look like it blocks a normal timed request landing
// on one of its interior days, in either a DM share or a group's shared plan.
function runMultiDaySharedNoOverlap200(): void {
  for (let i = 0; i < 200; i++) {
    const spanDays = 2 + (i % 6); // 2..7 day trips
    const startDate = date(13 + (i % 10));
    const endDateVal = addDaysToISODate(startDate, spanDays);
    const middleDate = addDaysToISODate(startDate, Math.min(1, spanDays - 1));
    const owner = `md_owner_${i}`;
    const friend = `md_friend_${i}`;
    const span: SchedEvent = {
      id: `md_span_${i}`, title: "Trip to Miami", category: "personal",
      date: startDate, endDate: endDateVal, start: "00:00", end: "23:59", allDay: true,
    };

    // A brand-new timed proposal landing on a day inside the trip's range must
    // never be rejected as overlapping the trip itself.
    const dmConflict = findPlannerOverlapConflict({
      message: "add a dentist appointment",
      userUid: friend,
      selfActions: [],
      proposals: [{ kind: "create", shareId: `md_share_${i}`, toUid: owner, event: { title: "Dentist", category: "health", date: middleDate, start: "14:00", end: "15:00" } }],
      myEvents: [],
      sharedEvents: [{ shareId: `md_share_${i}`, eventId: span.id, ownerUid: owner, ownerName: "Owner", title: span.title, date: span.date, start: span.start, end: span.end, allDay: true }],
      defaultCreateToUid: owner,
    });
    assert.equal(dmConflict, null, `multi-day span must never block a timed create landing inside its date range (i=${i})`);

    // Reschedule proposals get the same treatment: moving an unrelated timed
    // event onto a day the span covers is not a conflict with the span.
    const rescheduleConflict = findPlannerOverlapConflict({
      message: "move it to that day instead",
      userUid: friend,
      selfActions: [],
      proposals: [{ kind: "reschedule", shareId: `md_share_${i}`, eventId: "unrelated", proposed: { date: middleDate, start: "10:00", end: "11:00" } }],
      myEvents: [],
      sharedEvents: [{ shareId: `md_share_${i}`, eventId: span.id, ownerUid: owner, ownerName: "Owner", title: span.title, date: span.date, start: span.start, end: span.end, allDay: true }],
    });
    assert.equal(rescheduleConflict, null, `rescheduling onto a day the span covers is not a conflict with the span (i=${i})`);

    // Free/busy engine (group "when are we free"): the span contributes zero
    // busy minutes on any of its days, even though it's a multi-day event.
    const busy = eventBusyIntervals([span, { date: middleDate, start: "09:00", end: "10:00", allDay: false }]);
    assert.equal(busy.length, 1, `the all-day span itself contributes no busy interval (i=${i})`);
    assert.equal(busy[0].date, middleDate);

    const slots = findCommonFreeSlots(busy, { fromDate: startDate, days: spanDays + 1, workStart: "07:00", workEnd: "22:00", minDurationMin: 30, maxSlots: 20 });
    const middleDaySlots = slots.filter((slot: any) => slot.date === middleDate);
    assert.ok(middleDaySlots.some((slot: any) => slot.start === "07:00"), `a day inside the trip still opens free at the work day start, proving the span itself isn't read as busy (i=${i})`);
    assert.ok(middleDaySlots.every((slot: any) => !(slot.start < "10:00" && slot.end > "09:00")), `free slots still correctly route around the one real timed event, proving the engine isn't just ignoring the whole day (i=${i})`);
    const firstAndLastDaySlots = slots.filter((slot: any) => slot.date === startDate || slot.date === endDateVal);
    assert.ok(firstAndLastDaySlots.some((slot: any) => slot.start === "07:00" && slot.end === "22:00"), `the span's own start/end days are fully free — the span never marks them busy (i=${i})`);

    count("multi_day_shared_no_overlap");
  }
}

function runGroupLink300(): void {
  for (let i = 0; i < 300; i++) {
    const seed = seedGroup(150_000 + i, { members: [`gl_a_${i}`, `gl_b_${i}`] });
    const link = buildGroupLink(seed.groupId);
    assert.equal(parseGroupLink(link), seed.groupId, "group link round-trips group id");
    assert.equal(groupInviteTokenFromUrl(link), null, "private group link is not parsed as public invite");
    expectStatus(applyGroupUpdateInMemory(seed.groups, user(seed.owner, "pro"), { groupId: seed.groupId, name: `Renamed ${i}`, photoRef: i % 2 === 0 ? `photo_${i}` : "" }, iso(7, 8)), 200, "group link update surface");
    assert.equal(listMyGroupsInMemory(seed.groups, seed.social, seed.members[0]).body.groups.length, 1, "member sees linked group");
    if (i % 4 === 0) {
      expectStatus(applyGroupKickInMemory(seed.groups, seed.shares, user(seed.owner, "pro"), { groupId: seed.groupId, uid: seed.members[1] }, iso(7, 8, 1)), 200, "group link kick updates shares");
    } else if (i % 4 === 1) {
      const temp = `gl_temp_${i}`;
      connectBoth(seed.social, seed.owner, temp);
      expectStatus(applyGroupAddMemberInMemory(seed.groups, seed.shares, seed.social, user(seed.owner, "pro"), { groupId: seed.groupId, uid: temp }, iso(7, 8, 2)), 200, "group link add member updates shares");
    } else if (i % 4 === 2) {
      expectStatus(applyGroupLeaveInMemory(seed.groups, seed.shares, user(seed.members[0], "free"), { groupId: seed.groupId }, iso(7, 8, 3)), 200, "group link leave updates shares");
    } else {
      expectStatus(applyGroupDisbandInMemory(seed.groups, seed.shares, seed.social, user(seed.owner, "pro"), { groupId: seed.groupId }, iso(7, 8, 4)), 200, "group link disband revokes group shares");
    }
    count("group_link");
  }
}

runNormalPlannerAwareness1500();
runPlannerConversationAwareness700();
runConversationPlanner2000();
runFullConversation3500();
runFullBasePlanner3500();
runProposalShare300();
runCopyEventLink300();
runGroupLink300();
runShareLink300();
runInviteLink300();
runGroupInviteLink300();
runMultiDaySharedNoOverlap200();

const expected: Record<string, number> = {
  normal_ai_planner_awareness: 1500,
  planner_conversation_awareness: 700,
  conversation_ai_planner_dm_group_initial: 2000,
  full_conversation_ai_planner: 3500,
  full_base_ai_planner: 3500,
  proposal_share_alone: 300,
  copy_event_link: 300,
  group_link: 300,
  share_link: 300,
  invite_link: 300,
  group_invite_link: 300,
  multi_day_shared_no_overlap: 200,
};

for (const [bucket, amount] of Object.entries(expected)) {
  assert.equal(counts.get(bucket), amount, `${bucket} count`);
}

const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
assert.equal(total, 13_200, "total scenario count");

console.log("planner/share/link edge stress passed");
console.log(JSON.stringify({ total, counts: Object.fromEntries([...counts.entries()].sort()) }, null, 2));
process.exit(0);
