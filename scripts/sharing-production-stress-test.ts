import assert from "node:assert/strict";
import type { Category, SchedEvent, SharingConfig } from "../src/lib/types.ts";
import {
  SHARE_PRIVATE_FIELDS,
  advanceSeriesTo,
  diffProjection,
  projectEventForShare,
  projectEventsForShare,
  type ShareFilter,
} from "../src/lib/shareProjection.ts";
import {
  detachRecurringOccurrencePatch,
  detachedRecurringOccurrenceDraft,
  recurringOccurrenceDone,
  recurringOccurrenceDonePatch,
  recurringSeriesDonePatch,
} from "../src/lib/recurrenceScope.ts";
import { calendarSyncWorkSignature } from "../src/lib/calendarSync.ts";
import { isDuplicateLikeEvent, mergeDuplicateEventPair } from "../src/lib/eventIdentity.ts";
import { isReceivedSharedProjection } from "../src/lib/sharedEventIdentity.ts";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applyChatDeleteInMemory,
  applyChatPlannerResultInMemory,
  applyChatReactInMemory,
  applyChatReadInMemory,
  applyChatSendInMemory,
  applyGroupAddMemberInMemory,
  applyGroupCreateInMemory,
  applyGroupDisbandInMemory,
  applyGroupKickInMemory,
  applyGroupLeaveInMemory,
  applyShareCreateInMemory,
  applyShareLeaveInMemory,
  applyShareLinkCreateInMemory,
  applyShareMutateInMemory,
  applyShareProposalRespondInMemory,
  applyShareProposeInMemory,
  applyShareReprojectInMemory,
  applyShareRespondInMemory,
  applyShareRevokeInMemory,
  applyShareUpdateInMemory,
  applySocialConnectInMemory,
  applySocialConnectionActionInMemory,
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
  listChatMessagesInMemory,
  listChatThreadsInMemory,
  listSharedEventsForRecipientInMemory,
  plannerChatHistoryTurnsFromMessages,
  plannerSharedReviewText,
  previewShareLinkInMemory,
  privacySafeChatMessage,
  revokeShareLinkInMemory,
  shouldDeliverPush,
  socialPairId,
  syncGroupChatMembershipInMemory,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: true, groups: true, proposals: true, plannerChat: true, icsFeed: true },
  limits: { maxRecipientsPerShare: 20, maxEventsPerShare: 300, maxActiveSharesFree: 1 },
};

const categories: Category[] = ["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"];
const bucketCounts = new Map<string, number>();
let scenarios = 0;
const STRESS_STARTED_AT = Date.now();

function stressTime(secondOffset = 0): string {
  return new Date(STRESS_STARTED_AT + secondOffset * 1_000).toISOString();
}

function pass(bucket: string): void {
  scenarios += 1;
  bucketCounts.set(bucket, (bucketCounts.get(bucket) || 0) + 1);
}

function dateAt(i: number): string {
  return new Date(Date.UTC(2026, 6, 13 + (i % 150))).toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function clock(hour: number, minute = 0): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function eventAt(i: number, overrides: Partial<SchedEvent> = {}): SchedEvent {
  const startHour = 7 + (i % 12);
  return {
    id: `event_${i}`,
    title: `Scenario ${i}`,
    category: categories[i % categories.length],
    date: dateAt(i),
    start: clock(startHour, i % 2 ? 30 : 0),
    end: clock(Math.min(23, startHour + 1), i % 2 ? 30 : 0),
    recurrence: "none",
    priority: "normal",
    notes: `private-note-${i}`,
    location: `private-location-${i}`,
    tasks: [{ id: `task_${i}`, text: `Private task ${i}`, done: false }],
    payRate: 99,
    importJobId: `import_${i}`,
    courseId: `course_${i}`,
    extId: `native_${i}`,
    deviceSyncIds: { [dateAt(i)]: `native_${i}` },
    ...overrides,
  };
}

function connectPair(social: ReturnType<typeof createSocialMemoryState>, a: string, b: string): void {
  upsertSocialProfileInMemory(social, a, { displayName: a, handle: a.replace(/[^a-z0-9_]/gi, "_").toLowerCase().slice(0, 28) });
  upsertSocialProfileInMemory(social, b, { displayName: b, handle: b.replace(/[^a-z0-9_]/gi, "_").toLowerCase().slice(0, 28) });
  applySocialConnectInMemory(social, a, b);
  applySocialConnectInMemory(social, b, a);
}

function pairFixture(i: number, options: {
  filter?: ShareFilter;
  permissions?: { edit?: boolean; del?: boolean };
  event?: SchedEvent;
} = {}) {
  const owner = `owner_${i}`;
  const friend = `friend_${i}`;
  const shareId = `share_${i}`;
  const social = createSocialMemoryState();
  const shares = createShareMemoryState();
  const proposals = createProposalMemoryState();
  const chat = createChatMemoryState();
  const groups = createGroupMemoryState();
  connectPair(social, owner, friend);
  const baseEvent = options.event || eventAt(i, { id: `shared_${i}`, category: "work", notes: `owner-secret-${i}` });
  const filter = options.filter || { categories: [baseEvent.category] };
  const created = applyShareCreateInMemory(shares, social, { uid: owner, tier: "pro" }, {
    audience: { uids: [friend] },
    filter,
    permissions: { edit: options.permissions?.edit === true, del: options.permissions?.del === true },
    autoSync: true,
  }, config, { shareId, now: stressTime(0) });
  assert.equal(created.status, 200);
  assert.equal(applyShareRespondInMemory(shares, social, { uid: friend }, { shareId, action: "accept" }, { now: stressTime(1) }).status, 200);
  shares.ownerEvents.set(owner, [baseEvent]);
  assert.equal(applyShareReprojectInMemory(shares, { uid: owner, tier: "pro" }, { shareId, events: [baseEvent] }, config, {
    skipDebounce: true,
    nowMs: i + 1,
    now: stressTime(2),
  }).status, 200);
  return { owner, friend, shareId, social, shares, proposals, chat, groups, event: baseEvent };
}

// 1. Projection/privacy: allowlist behavior, toggle scopes, recurrence clamping,
// no re-sharing received events, stable diffs, and no mutation of owner data.
for (let i = 0; i < 10_000; i++) {
  const includeNotes = (i & 1) !== 0;
  const includeTasks = (i & 2) !== 0;
  const includeCompletion = (i & 4) !== 0;
  const includeLocation = (i & 8) !== 0;
  const device = i % 17 === 0;
  const sharedIn = i % 19 === 0;
  const excluded = i % 23 === 0;
  const recurrence = i % 5 === 0 ? "weekly" as const : "none" as const;
  const source = eventAt(i, {
    origin: device ? "device" : undefined,
    recurrence,
    recurrenceEnd: recurrence === "weekly" ? addDays(dateAt(i), 100) : undefined,
    done: true,
    doneDates: [dateAt(i)],
    undoneDates: [addDays(dateAt(i), 1)],
    ...(sharedIn ? { shareId: `upstream_${i}`, shareOwnerUid: `other_${i}` } as Partial<SchedEvent> : {}),
  });
  const before = JSON.stringify(source);
  const filter: ShareFilter = {
    categories: [source.category],
    includeNotes,
    includeTasks,
    includeCompletion,
    includeLocation,
    includeDeviceEvents: i % 2 === 0,
    dateFrom: dateAt(i),
    dateTo: addDays(source.date, 30),
    excludeEventIds: excluded ? [source.id] : [],
  };
  const projected = projectEventForShare(source, filter);
  const shouldBeNull = sharedIn || excluded || (device && !filter.includeDeviceEvents);
  assert.equal(projected === null, shouldBeNull);
  assert.equal(JSON.stringify(source), before, "projection is pure");
  if (projected) {
    assert.equal(projected.notes !== undefined, includeNotes);
    assert.equal(projected.tasks !== undefined, includeTasks);
    assert.equal(projected.done !== undefined, includeCompletion);
    assert.equal(projected.location !== undefined, includeLocation);
    for (const field of SHARE_PRIVATE_FIELDS) {
      const toggleAllowed = (field === "notes" && includeNotes)
        || (field === "tasks" && includeTasks)
        || (["done", "doneDates", "undoneDates"].includes(field) && includeCompletion)
        || (field === "location" && includeLocation);
      if (!toggleAllowed) assert.equal(Object.hasOwn(projected, field), false, `private field leaked: ${field}`);
    }
    const changed = { ...projected, title: `${projected.title} updated` };
    const diff = diffProjection([projected], [changed]);
    assert.deepEqual([diff.adds.length, diff.edits.length, diff.deleteIds.length], [0, 1, 0]);
    const bounded = projectEventsForShare([source, { ...source, id: `${source.id}_2` }], filter, { maxEvents: 1 });
    assert.equal(bounded.events.length, 1);
    assert.equal(bounded.truncated, true);
  }
  pass("projection_privacy");
}

// 2. Recurrence: per-occurrence completion, detach semantics, sync identity
// stripping, series completion reset, and date advancement across every cadence.
const recurrenceKinds: NonNullable<SchedEvent["recurrence"]>[] = ["daily", "weekly", "biweekly", "monthly", "yearly"];
for (let i = 0; i < 7_500; i++) {
  const baseDate = dateAt(i);
  const occurrence = addDays(baseDate, 7);
  const series = eventAt(20_000 + i, {
    date: baseDate,
    recurrence: recurrenceKinds[i % recurrenceKinds.length],
    recurrenceEnd: addDays(baseDate, 140),
    done: i % 2 === 0,
    doneDates: [addDays(baseDate, 2), occurrence],
    undoneDates: [addDays(baseDate, 3)],
    exDates: [addDays(baseDate, 4)],
    origin: "device",
    extId: `series-native-${i}`,
    deviceDirty: true,
  });
  const targetDone = !recurringOccurrenceDone(series, occurrence);
  const patch = recurringOccurrenceDonePatch(series, occurrence, targetDone);
  const next = { ...series, ...patch };
  assert.equal(recurringOccurrenceDone(next, occurrence), targetDone);
  assert.equal(new Set(patch.doneDates).size, patch.doneDates?.length || 0);
  assert.equal(new Set(patch.undoneDates).size, patch.undoneDates?.length || 0);
  const detachedPatch = detachRecurringOccurrencePatch(next, occurrence);
  assert.equal(detachedPatch.exDates?.filter((value) => value === occurrence).length, 1);
  assert.equal(detachedPatch.doneDates?.includes(occurrence), false);
  assert.equal(detachedPatch.undoneDates?.includes(occurrence), false);
  const detached = detachedRecurringOccurrenceDraft(next, { date: occurrence, title: `Detached ${i}` });
  assert.equal(detached.recurrence, "none");
  for (const field of ["extId", "deviceSyncIds", "deviceDirty", "deviceDeletePending", "origin", "exDates", "doneDates", "undoneDates"]) {
    assert.equal(Object.hasOwn(detached, field), false, `detached occurrence retained sync/series field ${field}`);
  }
  assert.deepEqual(recurringSeriesDonePatch(true), { done: true, doneDates: [], undoneDates: [] });
  const advanced = advanceSeriesTo(series, occurrence);
  assert.ok(advanced === null || advanced >= occurrence);
  if (advanced) assert.ok(!series.recurrenceEnd || advanced <= series.recurrenceEnd);
  pass("recurrence_integrity");
}

// 3. Device sync: accepted projections create managed device work, local mirrors remain
// identity-safe, true twins merge without losing tasks/notes, and distinct native ids do not.
for (let i = 0; i < 7_500; i++) {
  const local = eventAt(30_000 + i, {
    id: `local_${i}`,
    category: "work",
    notes: `local-note-${i}`,
    tasks: [{ id: `local-task-${i}`, text: "Prepare", done: false }],
    extId: undefined,
    deviceSyncIds: undefined,
  });
  const device = eventAt(30_000 + i, {
    id: `device_${i}`,
    title: local.title,
    date: local.date,
    start: local.start,
    end: local.end,
    category: local.category,
    origin: "device",
    extId: `native:${i}`,
    deviceSyncIds: { [local.date]: `v2:native:${i}` },
    notes: `device-note-${i}`,
    tasks: [{ id: `device-task-${i}`, text: "Prepare", done: true }],
  });
  const received = { ...local, id: `received_${i}`, shareId: `share_${i}`, shareOwnerUid: `owner_${i}`, shareOwnerName: "Owner", deviceDirty: true } as SchedEvent;
  assert.equal(isReceivedSharedProjection(received), true);
  assert.notEqual(calendarSyncWorkSignature([received]), "", "accepted share schedules its managed device projection");
  const linkedProjection = { ...received, extId: `leaked-native-${i}`, deviceDirty: false };
  assert.notEqual(calendarSyncWorkSignature([linkedProjection]), "", "linked shared identity remains observable for approved updates and revocation");
  assert.notEqual(calendarSyncWorkSignature([local, received]), calendarSyncWorkSignature([local]), "shared device work participates without replacing owned work");
  assert.equal(calendarSyncWorkSignature([{ ...device, deviceDirty: false, deviceDeletePending: false }]), "");
  assert.notEqual(calendarSyncWorkSignature([{ ...device, deviceDirty: true }]), "");
  assert.equal(isDuplicateLikeEvent(local, device), true, "fresh device mirror matches its local twin");
  const merged = mergeDuplicateEventPair(local, device).event;
  assert.match(merged.notes || "", /local-note/);
  assert.match(merged.notes || "", /device-note/);
  assert.equal(merged.tasks?.find((task) => task.text === "Prepare")?.done, true);
  const distinctDevice = { ...device, id: `device_other_${i}`, extId: `other-native:${i}`, deviceSyncIds: { [device.date]: `other-native:${i}` } };
  assert.equal(isDuplicateLikeEvent(device, distinctDevice), false, "separate native entries never collapse by fuzzy content");
  pass("device_sync_identity");
}

// 4. Real-time share lifecycle: accept, reproject, scope changes, leave/revoke,
// recipient capability metadata, monotonic revisions, and no duplicate rows.
for (let i = 0; i < 7_500; i++) {
  const includeTasks = i % 2 === 0;
  const seed = pairFixture(40_000 + i, { filter: { categories: ["work"], includeTasks }, permissions: { edit: true, del: true } });
  const first = listSharedEventsForRecipientInMemory(seed.shares, seed.social, seed.friend);
  assert.equal(first.length, 1);
  assert.equal((first[0] as any).shareCapabilities?.tasks, includeTasks);
  const previousRev = Number((first[0] as any).shareRev);
  const updatedEvent = { ...seed.event, title: `Live update ${i}`, tasks: [{ id: `task_${i}`, text: `Task ${i}`, done: i % 3 === 0 }] };
  seed.shares.ownerEvents.set(seed.owner, [updatedEvent]);
  assert.equal(applyShareReprojectInMemory(seed.shares, { uid: seed.owner, tier: "pro" }, { shareId: seed.shareId, events: [updatedEvent] }, config, { skipDebounce: true, nowMs: 90_000 + i }).status, 200);
  const live = listSharedEventsForRecipientInMemory(seed.shares, seed.social, seed.friend);
  assert.equal(live.length, 1);
  assert.equal(live[0].title, `Live update ${i}`);
  assert.ok(Number((live[0] as any).shareRev) > previousRev);
  assert.equal(new Set(live.map((item: any) => `${item.shareId}:${item.id}`)).size, live.length);
  const variant = i % 4;
  if (variant === 0) {
    const narrowed = applyShareUpdateInMemory(seed.shares, { uid: seed.owner, tier: "pro" }, { shareId: seed.shareId, filter: { categories: ["school"] }, events: [updatedEvent] }, config, { nowMs: 100_000 + i });
    assert.equal(narrowed.status, 200);
    assert.equal(listSharedEventsForRecipientInMemory(seed.shares, seed.social, seed.friend).length, 0);
  } else if (variant === 1) {
    assert.equal(applyShareLeaveInMemory(seed.shares, seed.social, { uid: seed.friend }, { shareId: seed.shareId }).status, 200);
    assert.equal(listSharedEventsForRecipientInMemory(seed.shares, seed.social, seed.friend).length, 0);
  } else if (variant === 2) {
    assert.equal(applyShareRevokeInMemory(seed.shares, seed.social, { uid: seed.owner }, { shareId: seed.shareId }).status, 200);
    assert.equal(listSharedEventsForRecipientInMemory(seed.shares, seed.social, seed.friend).length, 0);
  } else {
    const stableCount = seed.shares.events.size;
    applyShareReprojectInMemory(seed.shares, { uid: seed.owner, tier: "pro" }, { shareId: seed.shareId, events: [updatedEvent] }, config, { skipDebounce: true, nowMs: 110_000 + i });
    assert.equal(seed.shares.events.size, stableCount, "idempotent reproject cannot duplicate materialized events");
  }
  pass("share_realtime_lifecycle");
}

// 5. Proposals and tasks: direct writes are impossible, task scope is opt-in,
// accept is atomic, decline is inert, stale bases void, and repeated responses do not reapply.
for (let i = 0; i < 10_000; i++) {
  const tasksShared = i % 3 !== 0;
  const seed = pairFixture(50_000 + i, {
    filter: { categories: ["work"], includeTasks: tasksShared, includeNotes: i % 5 === 0, includeCompletion: i % 7 === 0 },
    permissions: { edit: true, del: true },
    event: eventAt(50_000 + i, { id: `task_event_${i}`, category: "work", tasks: [{ id: "t1", text: "Draft", done: false }] }),
  });
  const direct = applyShareMutateInMemory(seed.shares, seed.social, { uid: seed.friend }, { shareId: seed.shareId, eventId: seed.event.id, op: "edit", patch: { tasks: [{ id: "t1", text: "Draft", done: true }] } }, config);
  assert.equal(direct.status, 409);
  assert.equal(direct.body.error, "proposal_required");
  assert.equal(seed.shares.ownerEvents.get(seed.owner)?.[0].tasks?.[0].done, false);
  const proposed = applyShareProposeInMemory(seed.shares, seed.social, seed.proposals, seed.chat, { uid: seed.friend, tier: "pro" }, {
    kind: "edit",
    shareId: seed.shareId,
    eventId: seed.event.id,
    patch: { tasks: [{ id: "t1", text: "Draft", done: true }] },
    note: `Task completion ${i}`,
  }, { now: stressTime(60) });
  if (!tasksShared) {
    assert.notEqual(proposed.status, 200, "task proposal is unavailable when task sharing is off");
    assert.equal(seed.shares.ownerEvents.get(seed.owner)?.[0].tasks?.[0].done, false);
  } else {
    assert.equal(proposed.status, 200);
    assert.equal(seed.shares.ownerEvents.get(seed.owner)?.[0].tasks?.[0].done, false, "proposal cannot mutate before owner response");
    const proposal = proposed.body.proposal;
    if (i % 5 === 0) {
      const declined = applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, { uid: seed.owner, tier: "pro" }, { pid: proposal.id, action: "decline" }, config, { now: stressTime(61) });
      assert.equal(declined.status, 200);
      assert.equal(seed.shares.ownerEvents.get(seed.owner)?.[0].tasks?.[0].done, false);
    } else if (i % 5 === 1) {
      seed.shares.ownerEvents.set(seed.owner, [{ ...seed.event, tasks: [{ id: "t1", text: "Owner changed it", done: false }] }]);
      const stale = applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, { uid: seed.owner, tier: "pro" }, { pid: proposal.id, action: "accept" }, config, { now: stressTime(61) });
      assert.equal(stale.status, 409);
      assert.equal(stale.body.proposal?.status, "void");
      assert.equal(seed.shares.ownerEvents.get(seed.owner)?.[0].tasks?.[0].text, "Owner changed it");
    } else {
      const accepted = applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, { uid: seed.owner, tier: "pro" }, { pid: proposal.id, action: "accept" }, config, { now: stressTime(61) });
      assert.equal(accepted.status, 200);
      assert.equal(seed.shares.ownerEvents.get(seed.owner)?.[0].tasks?.[0].done, true);
      const snapshot = JSON.stringify(seed.shares.ownerEvents.get(seed.owner));
      const repeat = applyShareProposalRespondInMemory(seed.shares, seed.social, seed.proposals, seed.chat, { uid: seed.owner, tier: "pro" }, { pid: proposal.id, action: "accept" }, config, { now: stressTime(62) });
      assert.equal(repeat.status, 409);
      assert.equal(JSON.stringify(seed.shares.ownerEvents.get(seed.owner)), snapshot, "repeat accept cannot apply twice");
    }
  }
  pass("proposal_task_confirmation");
}

// 6. Chat: client-message idempotency, exact unread counts, read/react/delete,
// outsider denial, and requester-private planner actions absent from both peers' history.
for (let i = 0; i < 7_500; i++) {
  const social = createSocialMemoryState();
  const chat = createChatMemoryState();
  const groups = createGroupMemoryState();
  const shares = createShareMemoryState();
  const proposals = createProposalMemoryState();
  const a = `chat_a_${i}`;
  const b = `chat_b_${i}`;
  connectPair(social, a, b);
  const now = new Date().toISOString();
  const first = applyChatSendInMemory(social, chat, groups, { uid: a, tier: "pro" }, { toUid: b, text: `hello ${i}`, clientMsgId: `client_${i}` }, { now });
  const duplicate = applyChatSendInMemory(social, chat, groups, { uid: a, tier: "pro" }, { toUid: b, text: `hello duplicate ${i}`, clientMsgId: `client_${i}` }, { now });
  assert.equal(first.body.message.id, duplicate.body.message.id);
  const chatId = first.body.thread.chatId;
  assert.equal(social.inbox.get(b)?.unreadByChat?.[chatId], 1, "idempotent send increments unread once");
  assert.equal(applyChatReactInMemory(chat, { uid: b, tier: "free" }, { messageId: first.body.message.id, emoji: "👍" }).status, 200);
  assert.equal(applyChatReadInMemory(social, chat, { uid: b, tier: "free" }, { chatId }).status, 200);
  assert.equal(social.inbox.get(b)?.unreadByChat?.[chatId], undefined);
  const planner = applyChatPlannerResultInMemory(shares, social, proposals, chat, { uid: a, tier: "pro" }, {
    chatId,
    reply: `Added secret ${i}`,
    proposals: [],
    selfActions: [{ kind: "create", event: { title: `Secret ${i}`, category: "health", date: dateAt(i), start: "14:00", end: "15:00", notes: `diagnosis-${i}`, location: `clinic-${i}` } }],
  }, { now });
  assert.equal(planner.status, 200);
  assert.equal((planner.body.message.card as any).selfActions, undefined);
  const peerRead = listChatMessagesInMemory(chat, { uid: b, tier: "free" }, { chatId }, groups);
  assert.equal(peerRead.status, 200);
  const peerPlanner = peerRead.body.messages.find((message: any) => message.id === planner.body.message.id);
  const peerJson = JSON.stringify(peerPlanner);
  for (const secret of [`Secret ${i}`, `diagnosis-${i}`, `clinic-${i}`, `"date":"${dateAt(i)}"`, `"start":"14:00"`, `"end":"15:00"`]) assert.equal(peerJson.includes(secret), false);
  assert.equal(listChatMessagesInMemory(chat, { uid: `outsider_${i}`, tier: "pro" }, { chatId }, groups).status, 404);
  assert.equal(applyChatDeleteInMemory(chat, { uid: b, tier: "free" }, { messageId: first.body.message.id, scope: "me" }, now).status, 200);
  assert.equal(listChatMessagesInMemory(chat, { uid: b, tier: "free" }, { chatId }, groups).body.messages.some((message: any) => message.id === first.body.message.id), false);
  pass("chat_realtime_privacy");
}

// 7. Notification gates: every combination of global/sharing/chat/mute and
// proposal-vs-non-chat traffic, including unrelated-thread behavior.
for (let i = 0; i < 5_000; i++) {
  const notificationsEnabled = (i & 1) === 0;
  const sharingEnabled = (i & 2) === 0;
  const chatNotificationsEnabled = (i & 4) === 0;
  const muted = (i & 8) !== 0;
  const chatId = `notify_chat_${i % 41}`;
  const record = { notificationsEnabled, sharingEnabled, chatNotificationsEnabled, mutedChatIds: muted ? [chatId] : [`other_${chatId}`] };
  const data = { kind: i % 3 === 0 ? "sharing:proposal" : "sharing:chat_message", chatId };
  const expected = notificationsEnabled && sharingEnabled && chatNotificationsEnabled && !muted;
  assert.equal(shouldDeliverPush(record, data), expected);
  const connectionExpected = notificationsEnabled && sharingEnabled;
  assert.equal(shouldDeliverPush(record, { kind: "sharing:connect_request" }), connectionExpected, "chat mute cannot suppress connection lifecycle alerts");
  assert.equal(shouldDeliverPush({ ...record, mutedChatIds: [chatId] }, { ...data, chatId: `other_${chatId}` }), notificationsEnabled && sharingEnabled && chatNotificationsEnabled);
  pass("notification_delivery_gates");
}

// 8. Planner collision/context: private conflict labels never appear, explicit
// multilingual overrides work, free slots are positive/non-overlapping, and legacy cards scrub.
const overrides = ["add it anyway", "no put it still", "allow the overlap", "oui fais-le quand meme", "si agregalo igual", "sim adiciona mesmo assim", "buch es trotzdem"];
for (let i = 0; i < 5_000; i++) {
  const date = dateAt(i);
  const secretTitle = `Private BX ${i}`;
  const input = {
    userUid: `planner_${i}`,
    selfActions: [{ kind: "create", event: { title: "Study", category: "school", date, start: "10:00", end: "12:00" } }],
    proposals: [{ kind: "create", shareId: `s_${i}`, toUid: `other_${i}`, event: { title: "Study", category: "school", date, start: "10:00", end: "12:00" } }],
    myEvents: [],
    sharedEvents: [{ shareId: `s_${i}`, eventId: `e_${i}`, ownerUid: `other_${i}`, ownerName: `Private Name ${i}`, title: secretTitle, date, start: "11:00", end: "13:00" }],
  };
  const blocked = findPlannerOverlapConflict({ ...input, message: "schedule study" });
  assert.ok(blocked);
  const blockedJson = JSON.stringify(blocked);
  for (const secret of [secretTitle, `Private Name ${i}`, date, "11:00", "13:00"]) assert.equal(blockedJson.includes(secret), false, `conflict leaked ${secret}`);
  assert.equal(findPlannerOverlapConflict({ ...input, message: overrides[i % overrides.length] }), null);
  const busy = eventBusyIntervals([{ date, start: "09:00", end: "10:30" }, { date, start: "10:00", end: "11:30" }]);
  const slots = findCommonFreeSlots(busy, { fromDate: date, days: 1, workStart: "08:00", workEnd: "18:00", minDurationMin: 30, maxSlots: 10 });
  assert.ok(slots.every((slot: any) => slot.start < slot.end));
  const legacy = privacySafeChatMessage({
    id: `legacy_${i}`, chatId: `chat_${i}`, memberUids: ["a", "b"], senderUid: "a", type: "planner",
    text: `I've edited ${secretTitle} at 11:00.`, ts: "2026-07-13T12:00:00.000Z",
    card: { kind: "planner", selfActions: [{ kind: "edit", title: secretTitle, date, start: "11:00", end: "13:00", eventId: `private_${i}` }], proposals: [] },
  });
  assert.equal(JSON.stringify(legacy).includes(secretTitle), false);
  const turns = plannerChatHistoryTurnsFromMessages([legacy], "a");
  assert.equal(JSON.stringify(turns).includes(secretTitle), false, "legacy private action is absent from later AI context");
  pass("planner_collision_context");
}

// 9. Groups: membership changes update chat and shared projections immediately;
// departed users lose history/unread access while current members keep it.
for (let i = 0; i < 5_000; i++) {
  const social = createSocialMemoryState();
  const shares = createShareMemoryState();
  const chat = createChatMemoryState();
  const groups = createGroupMemoryState();
  const owner = `group_owner_${i}`;
  const a = `group_a_${i}`;
  const b = `group_b_${i}`;
  const c = `group_c_${i}`;
  for (const member of [a, b, c]) connectPair(social, owner, member);
  const made = applyGroupCreateInMemory(groups, { uid: owner, tier: "pro" }, { name: `Study group ${i}` });
  assert.equal(made.status, 200);
  const groupId = made.body.group.groupId;
  for (const member of [a, b]) assert.equal(applyGroupAddMemberInMemory(groups, shares, social, { uid: owner, tier: "pro" }, { groupId, uid: member }).status, 200);
  const groupEvent = eventAt(70_000 + i, { id: `group_event_${i}`, category: "school" });
  const shareId = `group_share_${i}`;
  assert.equal(applyShareCreateInMemory(shares, social, { uid: owner, tier: "pro" }, {
    audience: { type: "group", groupId, uids: [a, b] }, filter: { categories: ["school"] }, permissions: { edit: true, del: false }, autoSync: true,
  }, config, { shareId }).status, 200);
  shares.ownerEvents.set(owner, [groupEvent]);
  applyShareReprojectInMemory(shares, { uid: owner, tier: "pro" }, { shareId, events: [groupEvent] }, config, { skipDebounce: true, nowMs: i + 200_000 });
  const sent = applyChatSendInMemory(social, chat, groups, { uid: owner, tier: "pro" }, { groupId, text: `Group hello ${i}`, clientMsgId: `group_msg_${i}` });
  assert.equal(sent.status, 200);
  const chatId = sent.body.thread.chatId;
  assert.equal(listChatMessagesInMemory(chat, { uid: a, tier: "free" }, { chatId }, groups).status, 200);
  assert.equal(social.inbox.get(a)?.unreadByChat?.[chatId], 1, "a group message increments each recipient once");
  assert.equal(applyChatReadInMemory(social, chat, { uid: a, tier: "free" }, { chatId }, "2026-07-18T12:00:00.000Z", groups).status, 200);
  assert.equal(social.inbox.get(a)?.unreadByChat?.[chatId], undefined, "reading a group chat clears only that member's unread marker");
  const groupReadUpdatedAt = chat.threads.get(chatId)?.updatedAt;
  const repeatedGroupRead = applyChatReadInMemory(social, chat, { uid: a, tier: "free" }, { chatId }, "2026-07-18T12:01:00.000Z", groups);
  assert.equal(repeatedGroupRead.status, 200);
  assert.equal(repeatedGroupRead.body.idempotent, true, "a repeated group read must not write thread or inbox state");
  assert.equal(chat.threads.get(chatId)?.updatedAt, groupReadUpdatedAt, "a repeated group read leaves the thread untouched");
  const variant = i % 4;
  if (variant === 0) {
    assert.equal(applyGroupKickInMemory(groups, shares, { uid: owner, tier: "pro" }, { groupId, uid: a }).status, 200);
    // Authorization consults the group itself, so a stale thread cannot grant a
    // kicked member even one extra read/reaction/delete while cleanup catches up.
    assert.equal(listChatMessagesInMemory(chat, { uid: a, tier: "free" }, { chatId }, groups, social).status, 404);
    assert.equal(listChatThreadsInMemory(social, chat, a, groups).threads.length, 0);
    assert.equal(applyChatReactInMemory(chat, { uid: a, tier: "free" }, { messageId: sent.body.message.id, emoji: "👍" }, undefined, groups, social).status, 404);
    assert.equal(applyChatDeleteInMemory(chat, { uid: a, tier: "free" }, { messageId: sent.body.message.id, scope: "me" }, undefined, groups, social).status, 404);
    assert.equal(applyChatReadInMemory(social, chat, { uid: a, tier: "free" }, { chatId }, undefined, groups).status, 404);
    syncGroupChatMembershipInMemory(groups, chat, social, groupId);
    assert.equal(listSharedEventsForRecipientInMemory(shares, social, a).length, 0);
    assert.equal(social.inbox.get(a)?.unreadByChat?.[chatId], undefined);
  } else if (variant === 1) {
    assert.equal(applyGroupLeaveInMemory(groups, shares, { uid: b, tier: "free" }, { groupId }).status, 200);
    assert.equal(listChatMessagesInMemory(chat, { uid: b, tier: "free" }, { chatId }, groups, social).status, 404);
    assert.equal(applyChatReactInMemory(chat, { uid: b, tier: "free" }, { messageId: sent.body.message.id, emoji: "👍" }, undefined, groups, social).status, 404);
    syncGroupChatMembershipInMemory(groups, chat, social, groupId);
    assert.equal(listSharedEventsForRecipientInMemory(shares, social, b).length, 0);
  } else if (variant === 2) {
    assert.equal(applyGroupAddMemberInMemory(groups, shares, social, { uid: owner, tier: "pro" }, { groupId, uid: c }).status, 200);
    syncGroupChatMembershipInMemory(groups, chat, social, groupId);
    assert.equal(listChatMessagesInMemory(chat, { uid: c, tier: "free" }, { chatId }, groups).status, 200);
    assert.equal(listSharedEventsForRecipientInMemory(shares, social, c).length, 1);
  } else {
    assert.equal(applyGroupDisbandInMemory(groups, shares, social, { uid: owner, tier: "pro" }, { groupId }).status, 200);
    for (const member of [owner, a, b]) assert.equal(listChatMessagesInMemory(chat, { uid: member, tier: "pro" }, { chatId }, groups, social).status, 404);
    syncGroupChatMembershipInMemory(groups, chat, social, groupId);
    assert.equal(listChatThreadsInMemory(social, chat, a, groups).threads.length, 0);
  }
  pass("group_membership_realtime");
}

// 10. Links: preview/claim/revoke/self/block/duplicate claim behavior and Pro-only ICS.
for (let i = 0; i < 5_000; i++) {
  const seed = pairFixture(80_000 + i);
  const links = createShareLinkMemoryState();
  const made = applyShareLinkCreateInMemory(links, seed.shares, { uid: seed.owner, tier: "pro" }, { shareId: seed.shareId, kind: "invite" });
  assert.equal(made.status, 200);
  assert.equal(previewShareLinkInMemory(links, seed.shares, seed.social, made.body.claimCode).status, 200);
  const newcomer = `newcomer_${i}`;
  upsertSocialProfileInMemory(seed.social, newcomer, { displayName: newcomer, handle: newcomer });
  const variant = i % 5;
  if (variant === 0) {
    assert.equal(revokeShareLinkInMemory(links, { uid: seed.owner, tier: "pro" }, { token: made.body.token }).status, 200);
    assert.equal(claimShareLinkInMemory(links, seed.shares, seed.social, { uid: newcomer, tier: "free" }, { token: made.body.token }).status, 410);
  } else if (variant === 1) {
    assert.equal(claimShareLinkInMemory(links, seed.shares, seed.social, { uid: seed.owner, tier: "pro" }, { token: made.body.token }).status, 400);
  } else if (variant === 2) {
    applySocialConnectInMemory(seed.social, seed.owner, newcomer);
    applySocialConnectionActionInMemory(seed.social, seed.owner, socialPairId(seed.owner, newcomer), "block");
    assert.equal(claimShareLinkInMemory(links, seed.shares, seed.social, { uid: newcomer, tier: "free" }, { token: made.body.token }).status, 410);
  } else {
    assert.equal(claimShareLinkInMemory(links, seed.shares, seed.social, { uid: newcomer, tier: "free" }, { token: made.body.token }).status, 200);
    assert.equal(claimShareLinkInMemory(links, seed.shares, seed.social, { uid: newcomer, tier: "free" }, { token: made.body.token }).status, 200);
    const uids = seed.shares.grants.get(seed.shareId)?.audience.uids || [];
    assert.equal(uids.filter((uid: string) => uid === newcomer).length, 1, "repeat claim cannot duplicate audience membership");
  }
  assert.equal(applyShareLinkCreateInMemory(links, seed.shares, { uid: seed.owner, tier: "plus" }, { shareId: seed.shareId, kind: "ics" }).status, 403);
  assert.equal(applyShareLinkCreateInMemory(links, seed.shares, { uid: seed.owner, tier: "pro" }, { shareId: seed.shareId, kind: "ics" }).status, 200);
  pass("share_link_security");
}

// 11. Malformed and adversarial operations: unauthorized actors, forged owner
// arrays, invalid proposal times, duplicate creates, blocks, and bounded chat text.
for (let i = 0; i < 5_000; i++) {
  const seed = pairFixture(90_000 + i, { permissions: { edit: true, del: true } });
  const before = JSON.stringify(seed.shares.ownerEvents.get(seed.owner));
  const forged = applyShareMutateInMemory(seed.shares, seed.social, { uid: seed.friend }, {
    shareId: seed.shareId,
    eventId: seed.event.id,
    op: "edit",
    patch: { title: `Hijack ${i}`, payRate: 1_000_000, shareOwnerUid: seed.friend },
    ownerEvents: [eventAt(i, { id: `planted_${i}`, title: "Planted" })],
  }, config);
  assert.equal(forged.status, 409);
  assert.equal(forged.body.error, "proposal_required");
  assert.equal(JSON.stringify(seed.shares.ownerEvents.get(seed.owner)), before);
  const malformed = applyShareProposeInMemory(seed.shares, seed.social, seed.proposals, seed.chat, { uid: seed.friend, tier: "pro" }, {
    shareId: seed.shareId,
    eventId: seed.event.id,
    proposed: i % 2 === 0
      ? { date: "not-a-date", start: "99:99", end: "00:00" }
      : { date: seed.event.date, start: seed.event.start, end: seed.event.end },
  });
  assert.equal(malformed.status, 400);
  const duplicateShare = applyShareCreateInMemory(seed.shares, seed.social, { uid: seed.owner, tier: "pro" }, {
    audience: { uids: [seed.friend] }, filter: { categories: [seed.event.category] }, permissions: { edit: true, del: true }, autoSync: true,
  }, config);
  assert.equal(duplicateShare.status, 200);
  assert.equal(duplicateShare.body.idempotent, true);
  applySocialConnectionActionInMemory(seed.social, seed.friend, socialPairId(seed.owner, seed.friend), "block");
  const blocked = applyChatSendInMemory(seed.social, seed.chat, seed.groups, { uid: seed.owner, tier: "pro" }, { toUid: seed.friend, text: "must not arrive", clientMsgId: `blocked_${i}` });
  assert.equal(blocked.body.skipped, true);
  assert.equal(seed.chat.messages.size, 0);
  const neutral = plannerSharedReviewText(`private ${i}`, 0, 1);
  assert.equal(neutral.includes(`private ${i}`), false);
  pass("adversarial_corruption_guards");
}

const expectedBuckets: Record<string, number> = {
  projection_privacy: 10_000,
  recurrence_integrity: 7_500,
  device_sync_identity: 7_500,
  share_realtime_lifecycle: 7_500,
  proposal_task_confirmation: 10_000,
  chat_realtime_privacy: 7_500,
  notification_delivery_gates: 5_000,
  planner_collision_context: 5_000,
  group_membership_realtime: 5_000,
  share_link_security: 5_000,
  adversarial_corruption_guards: 5_000,
};

assert.equal(scenarios, 75_000, `expected exactly 75,000 scenarios, ran ${scenarios}`);
for (const [bucket, expected] of Object.entries(expectedBuckets)) assert.equal(bucketCounts.get(bucket), expected, `${bucket} scenario count`);

console.log(`sharing production stress test passed: ${scenarios.toLocaleString("en-US")} scenarios`);
for (const [bucket, count] of bucketCounts) console.log(`  ${bucket}: ${count.toLocaleString("en-US")}`);
process.exit(0);
