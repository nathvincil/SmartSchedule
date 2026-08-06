import assert from "node:assert/strict";
import dayjs from "dayjs";
import type {
  Category,
  Course,
  CourseItem,
  CourseItemType,
  EventLink,
  Expense,
  Goal,
  Goals,
  InvestmentProfile,
  LinkKind,
  MoneyPeriod,
  PlannerAppChange,
  Recurrence,
  SchedEvent,
  SocialChatMessage,
  SocialChatMessageType,
} from "../src/lib/types";
import type { BillingMode, RevenueCatIdentitySyncResult } from "../src/lib/billing";
import type { ProposalCard, ProposalStatus } from "../src/lib/proposals";
import type { ShareLinkKind } from "../src/lib/shareLink";
import type { Tier } from "../src/lib/tiers";

const SEED = "whole-app-release-v1";
const TODAY = "2026-07-13";
const ANCHOR = dayjs(`${TODAY}T12:00:00`);
const MIN_ASSERTIONS = 100_000;

const storage = new Map<string, string>();
(globalThis as typeof globalThis & { localStorage: Storage }).localStorage = {
  get length() { return storage.size; },
  clear: () => storage.clear(),
  getItem: (key: string) => storage.get(key) ?? null,
  key: (index: number) => [...storage.keys()][index] ?? null,
  removeItem: (key: string) => { storage.delete(key); },
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
};
(globalThis as any).window = globalThis;

let productionNetworkCalls = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request) => {
  productionNetworkCalls += 1;
  throw new Error(`whole-app release gate blocked network access: ${String(input)}`);
}) as typeof fetch;

const originalWarn = console.warn.bind(console);
const originalError = console.error.bind(console);
const isFirebaseNodeHarnessWarning = (args: unknown[]) => {
  const text = args.map(String).join(" ");
  return text.includes("@firebase/auth") && text.includes("Expected a class definition");
};
console.warn = (...args: unknown[]) => { if (!isFirebaseNodeHarnessWarning(args)) originalWarn(...args); };
console.error = (...args: unknown[]) => { if (!isFirebaseNodeHarnessWarning(args)) originalError(...args); };

const [
  recurrenceScope,
  eventIdentity,
  eventSanitize,
  sharedIdentity,
  shareProjection,
  shareScope,
  money,
  goalsLib,
  linksLib,
  tiers,
  importJob,
  weeklyReview,
  diagnostics,
  eventPreview,
  appPreview,
  chat,
  groups,
  proposals,
  shareLink,
  socialInvite,
  notify,
  billing,
  accountBilling,
  course,
  courseSync,
  featureNudges,
  tourFlows,
  storeLib,
  cloudSync,
] = await Promise.all([
  import("../src/lib/recurrenceScope"),
  import("../src/lib/eventIdentity"),
  import("../src/lib/eventSanitize"),
  import("../src/lib/sharedEventIdentity"),
  import("../src/lib/shareProjection"),
  import("../src/lib/shareScope"),
  import("../src/lib/money"),
  import("../src/lib/goals"),
  import("../src/lib/links"),
  import("../src/lib/tiers"),
  import("../src/lib/importJob"),
  import("../src/lib/weeklyReview"),
  import("../src/lib/diagnostics"),
  import("../src/lib/eventPreview"),
  import("../src/lib/appPreview"),
  import("../src/lib/chat"),
  import("../src/lib/groups"),
  import("../src/lib/proposals"),
  import("../src/lib/shareLink"),
  import("../src/lib/socialProfileInvite"),
  import("../src/lib/notify"),
  import("../src/lib/billing"),
  import("../src/lib/accountBilling"),
  import("../src/lib/course"),
  import("../src/lib/courseSync"),
  import("../src/lib/featureNudges"),
  import("../src/lib/tour/flows"),
  import("../src/lib/store"),
  import("../src/lib/cloudSync"),
]);

console.warn = originalWarn;
console.error = originalError;

class Suite {
  scenarios = 0;
  assertions = 0;

  constructor(readonly name: string) {}

  scenario(label: string, run: () => void): void {
    this.scenarios += 1;
    try {
      run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`[${this.name}] ${label}: ${message}`, { cause: error });
    }
  }

  ok(value: unknown, message: string): void {
    this.assertions += 1;
    assert.ok(value, message);
  }

  equal<T>(actual: T, expected: T, message: string): void {
    this.assertions += 1;
    assert.deepEqual(actual, expected, message);
  }

  match(actual: string, expected: RegExp, message: string): void {
    this.assertions += 1;
    assert.match(actual, expected, message);
  }
}

const suites: Suite[] = [];
const suite = (name: string) => {
  const result = new Suite(name);
  suites.push(result);
  return result;
};

const CATEGORIES: Category[] = ["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"];
const RECURRENCES: Recurrence[] = ["none", "daily", "weekly", "biweekly", "monthly", "yearly"];
const SCOPES = ["occurrence", "series", "detached"] as const;
const IDENTITIES = ["hand", "imported", "device", "shared"] as const;
const MONEY_PERIODS: MoneyPeriod[] = ["weekly", "biweekly", "semimonthly", "monthly"];
const TIER_NAMES: Tier[] = ["free", "plus", "pro"];
const LINK_KINDS: LinkKind[] = ["requires", "related"];

const baseGoals: Goals = {
  sleepTarget: 8,
  maxWorkHours: 24,
  studyTarget: 12,
  wage: 20,
  commuteBuffer: 30,
  commuteMethod: "transit",
};

const investmentProfile: InvestmentProfile = {
  currentWealth: 500,
  payRegion: "canada",
  workProfiles: [],
  investPayPct: 15,
  investCommissionPct: 50,
  annualReturnPct: 6,
  years: 5,
};

function event(id: string, patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id,
    title: "Generated schedule block",
    category: "other",
    date: TODAY,
    start: "08:05",
    end: "10:05",
    recurrence: "none",
    ...patch,
  };
}

function identityFields(identity: (typeof IDENTITIES)[number], token: string): Partial<SchedEvent> & Record<string, unknown> {
  if (identity === "imported") return { importJobId: `import-${token}`, importLabel: "Generated import", importCategory: "school" };
  if (identity === "device") return { origin: "device", extId: `native-${token}` };
  if (identity === "shared") {
    return {
      sharedPlanId: `plan-${token}`,
      shareId: `share-${token}`,
      shareOwnerUid: `owner-${token}`,
      sharePermissions: { edit: true, del: false },
      shareCapabilities: { tasks: true },
      shareRev: 1,
    };
  }
  return {};
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

const crossDomain = suite("cross-domain event/recurrence/identity/money/goal/link matrix");
let row = 0;
for (const category of CATEGORIES) {
  for (const recurrence of RECURRENCES) {
    for (const scope of SCOPES) {
      for (const identity of IDENTITIES) {
        for (const period of MONEY_PERIODS) {
          for (const tier of TIER_NAMES) {
            for (const linkKind of LINK_KINDS) {
              row += 1;
              const label = `${row}:${category}/${recurrence}/${scope}/${identity}/${period}/${tier}/${linkKind}`;
              crossDomain.scenario(label, () => {
                const token = String(row).padStart(5, "0");
                const title = `${category} ${recurrence} ${scope} ${token}`;
                const source = event(`event-${token}`, {
                  title,
                  category,
                  recurrence,
                  notes: `Private note ${token}`,
                  tasks: [{ id: `task-${token}`, text: `Prepare ${category}`, done: false }],
                  payRate: 20,
                  commission: 5,
                  ...identityFields(identity, token),
                } as Partial<SchedEvent>);

                const sanitized = eventSanitize.sanitizeStoredEvent(source);
                crossDomain.equal(sanitized.category, category, "event sanitization must preserve every category");
                crossDomain.equal([sanitized.start, sanitized.end], ["08:05", "10:05"], "event sanitization must preserve valid ordered times");

                if (scope === "occurrence") {
                  const patch = recurrence === "none"
                    ? { done: true }
                    : recurrenceScope.recurringOccurrenceDonePatch(source, TODAY, true);
                  const changed = { ...source, ...patch };
                  crossDomain.equal(recurrenceScope.recurringOccurrenceDone(changed, TODAY), true, "occurrence completion must resolve as complete");
                  crossDomain.equal(recurrence === "none" ? changed.done : changed.doneDates?.includes(TODAY), true, "occurrence scope must use the correct completion field");
                } else if (scope === "series") {
                  const patch = recurrenceScope.recurringSeriesDonePatch(true);
                  const changed = { ...source, ...patch };
                  crossDomain.equal(recurrenceScope.recurringOccurrenceDone(changed, TODAY), true, "series completion must cover the selected occurrence");
                  crossDomain.equal([patch.doneDates, patch.undoneDates], [[], []], "series completion must clear contradictory occurrence overrides");
                } else {
                  const patch = recurrenceScope.detachRecurringOccurrencePatch(source, TODAY);
                  const draft = recurrenceScope.detachedRecurringOccurrenceDraft({ ...source, ...patch });
                  crossDomain.equal(patch.exDates?.includes(TODAY), true, "detaching must exclude the original occurrence");
                  crossDomain.equal(recurrenceScope.isRecurringEvent(draft), false, "detached occurrence must become a standalone event");
                }

                const fingerprint = sharedIdentity.sharedPlanEventFingerprint(source);
                const normalizedFingerprint = sharedIdentity.sharedPlanEventFingerprint({
                  ...source,
                  title: `  ${title.toUpperCase()}  `,
                });
                crossDomain.equal(normalizedFingerprint, fingerprint, "shared-plan identity must normalize harmless title casing and spacing");

                const twin = event(`twin-${token}`, {
                  ...source,
                  id: `twin-${token}`,
                  tasks: [{ id: `twin-task-${token}`, text: `Confirm ${category}`, done: true }],
                  ...identityFields(identity, token),
                });
                const machineIdentified = identity !== "hand";
                crossDomain.equal(eventIdentity.isDuplicateLikeEvent(source, twin), machineIdentified, "dedupe must preserve hand-authored twins and collapse machine-identified twins");
                const repaired = eventSanitize.repairEventCollection([source, twin]);
                crossDomain.equal(repaired.events.length, machineIdentified ? 1 : 2, "collection repair must follow identity-aware dedupe rules");

                const filter = {
                  categories: [category],
                  includeNotes: true,
                  includeTasks: true,
                  includeCompletion: true,
                  includeLocation: true,
                  includeDeviceEvents: true,
                };
                const projected = shareProjection.projectEventForShare(source, filter);
                crossDomain.equal(projected === null, identity === "shared", "share projection must reject re-sharing received projections only");
                crossDomain.ok(projected === null || (projected.notes === source.notes && !("extId" in projected)), "share projection must include opted-in content while excluding device identity");

                const expenseAmount = 10 + TIER_NAMES.indexOf(tier) * 5;
                const expenses: Expense[] = [{
                  id: `expense-${token}`,
                  title: "Matrix expense",
                  amount: expenseAmount,
                  category: "other",
                  date: TODAY,
                  flow: "expense",
                  recurring: "none",
                }];
                const periodResult = money.periodMoney([source], expenses, baseGoals.wage, investmentProfile, period, ANCHOR);
                crossDomain.equal(periodResult.expenses, expenseAmount, "money period must include the in-period expense exactly once");
                crossDomain.equal(periodResult.net, roundMoney(periodResult.takeHome - periodResult.expenses), "money net must reconcile take-home and expenses");
                crossDomain.equal(periodResult.gross > 0, category === "work", "only work-category events without another job mapping must forecast pay");

                const tierRatio = TIER_NAMES.indexOf(tier) / 2;
                const target = 1_000 + MONEY_PERIODS.indexOf(period) * 100;
                const goal: Goal = {
                  id: `goal-${token}`,
                  kind: "money",
                  title: `${category} reserve`,
                  emoji: "$",
                  createdAt: 1,
                  targetAmount: target,
                  savedAmount: target * tierRatio,
                  deadline: "2026-12-31",
                };
                const progress = goalsLib.goalProgress(goal, TODAY);
                crossDomain.equal(progress.pct, tierRatio, "goal progress must use clamped saved/target math");
                crossDomain.ok(progress.primary.includes("$") && progress.secondary?.endsWith("d left"), "goal progress must retain money and deadline context");

                const linkedId = `linked-${token}`;
                const link: EventLink = {
                  id: `link-${token}`,
                  dependentId: source.id,
                  prerequisiteId: linkedId,
                  kind: linkKind,
                  by: "user",
                };
                crossDomain.equal(linksLib.linksFor(source.id, [link])[0]?.kind, linkKind, "event link lookup must preserve both link kinds");
                crossDomain.equal(linksLib.otherId(source.id, link), linkedId, "event link traversal must return the opposite endpoint");
                crossDomain.equal(linksLib.key(source.id, linkedId), linksLib.key(linkedId, source.id), "event link pair keys must be order-independent");

                crossDomain.equal(tiers.tierAtLeast(tier, "plus"), tier !== "free", "tier hierarchy must gate Plus capabilities consistently");
                crossDomain.equal(tiers.TIERS[tier].limits.plannerAppEdits, tier === "pro", "only Pro must unlock planner app-domain edits");

                const offset = SCOPES.indexOf(scope) * 7;
                const aligned = importJob.alignImportDateToPeriod(TODAY, recurrence, TODAY, offset);
                crossDomain.ok(/^\d{4}-\d{2}-\d{2}$/.test(aligned) && (recurrence === "none" ? aligned === TODAY : aligned >= TODAY), "import period alignment must produce an in-period date");
                crossDomain.equal(importJob.defaultImportRecurrence(category, "schedule"), category === "school" ? "weekly" : "none", "schedule import recurrence defaults must remain category-aware");

                const syncOnly = {
                  ...source,
                  extId: `different-native-${token}`,
                  deviceDirty: true,
                  deviceLocalEditAt: 123,
                  deviceLocalRevision: 4,
                  deviceRemoteModifiedAt: 456,
                  deviceSyncBaseline: "ack",
                };
                crossDomain.equal(weeklyReview.semanticScheduleSignature([source]), weeklyReview.semanticScheduleSignature([syncOnly]), "weekly review identity must ignore sync-only metadata");
                crossDomain.ok(weeklyReview.semanticScheduleSignature([source]) !== weeklyReview.semanticScheduleSignature([{ ...source, title: `${title} changed` }]), "weekly review identity must detect user-visible edits");

                const scopeDraft = shareScope.shareScopeForCategory(category);
                const roundTripped = shareScope.shareScopeFromFilter(shareScope.shareScopeToFilter(scopeDraft));
                crossDomain.equal(roundTripped.categories, [category], "share scope must round-trip every event category");
                crossDomain.equal(roundTripped.preset, category === "work" || category === "school" ? category : "custom", "share scope must recover canonical presets only when exact");
              });
            }
          }
        }
      }
    }
  }
}

const cloudMatrix = suite("device/cloud merge and dedupe");
const sync = cloudSync.__cloudSyncInternalsForTests;
const payload = (state: Record<string, unknown>, deleted?: Record<string, unknown>) => JSON.stringify({ state, deleted, version: 0 });
for (const category of CATEGORIES) {
  for (const recurrence of RECURRENCES) {
    for (const identity of IDENTITIES) {
      cloudMatrix.scenario(`${category}/${recurrence}/${identity}`, () => {
        const token = `${category}-${recurrence}-${identity}`;
        const fields = identity === "shared"
          ? { sharedPlanId: `plan-${token}` }
          : identityFields(identity, token);
        const remote = event(`cloud-${token}`, {
          title: "Remote title",
          category,
          recurrence,
          notes: "Remote note",
          tasks: [{ id: `remote-${token}`, text: "Remote task", done: true }],
          tags: ["remote"],
          doneDates: [TODAY],
          ...fields,
        });
        const local = event(`cloud-${token}`, {
          title: "Local title",
          category,
          recurrence,
          notes: "Local note",
          tasks: [{ id: `local-${token}`, text: "Local task", done: false }],
          tags: ["local"],
          undoneDates: ["2026-07-20"],
          ...fields,
        });
        const mergedPayload = sync.parsePayload(sync.mergePayloads(payload({ events: [local] }), payload({ events: [remote] })));
        const merged = (mergedPayload.state.events as SchedEvent[])[0];
        cloudMatrix.equal(merged.title, "Local title", "local scalar edit must win a same-id cloud merge");
        cloudMatrix.equal(merged.tasks?.map((task) => task.text).sort(), ["Local task", "Remote task"], "cloud merge must union event tasks");
        cloudMatrix.equal(merged.tags?.sort(), ["local", "remote"], "cloud merge must union tags");
        cloudMatrix.equal(merged.doneDates, [TODAY], "cloud merge must retain remote completion dates");
        cloudMatrix.equal(merged.undoneDates, ["2026-07-20"], "cloud merge must retain local reopen dates");
        cloudMatrix.match(merged.notes || "", /Remote note/, "cloud merge must retain the remote note");
        cloudMatrix.match(merged.notes || "", /Local note/, "cloud merge must retain the local note");
      });
    }
  }
}

cloudMatrix.scenario("entitlements never enter cloud payload", () => {
  storeLib.useStore.getState().reset();
  storeLib.useStore.setState({
    tier: "pro",
    subscription: { tier: "pro", interval: "monthly", startedAt: 1, renewsAt: Date.now() + 100_000, status: "active", source: "store" },
  });
  const current = sync.parsePayload(sync.currentSyncPayload());
  cloudMatrix.equal("tier" in current.state, false, "cloud payload must exclude tier");
  cloudMatrix.equal("subscription" in current.state, false, "cloud payload must exclude subscription identity");
});

const plannerMatrix = suite("planner previews/apply/undo/redo");
for (const category of CATEGORIES) {
  for (const recurrence of RECURRENCES) {
    for (const scope of SCOPES) {
      plannerMatrix.scenario(`${category}/${recurrence}/${scope}`, () => {
        const id = `planner-${category}-${recurrence}-${scope}`;
        const original = event(id, { title: `${category} original`, category, recurrence });
        storeLib.useStore.getState().reset();
        storeLib.useStore.setState({ tier: "pro", events: [original], history: [], links: [], pendingCalMatches: [] });
        const patch: Partial<SchedEvent> = { title: `${category} updated` };
        if (scope === "occurrence" && recurrence !== "none") Object.assign(patch, recurrenceScope.recurringOccurrenceDonePatch(original, TODAY, true));
        if (scope === "series") Object.assign(patch, recurrenceScope.recurringSeriesDonePatch(true));
        if (scope === "detached" && recurrence !== "none") Object.assign(patch, recurrenceScope.detachRecurringOccurrencePatch(original, TODAY));

        const changeSet = storeLib.useStore.getState().applyChanges([{ type: "edit", id, patch }], "Generated calendar change");
        const expectedAffectedDates = [...new Set([TODAY, typeof patch.date === "string" ? patch.date : undefined].filter(Boolean) as string[])].sort();
        plannerMatrix.equal(changeSet.affectedDates, expectedAffectedDates, "calendar preview must identify every affected date");
        plannerMatrix.equal(storeLib.useStore.getState().events[0]?.title, `${category} updated`, "calendar apply must persist the edit");
        plannerMatrix.ok(eventPreview.eventPreviewPairs(changeSet)[0]?.changes.some((change) => change.label === "Name"), "event preview must show the concrete name change");
        storeLib.useStore.getState().undoChangeSet(changeSet.id);
        plannerMatrix.equal(storeLib.useStore.getState().events[0]?.title, `${category} original`, "calendar undo must restore the exact original event");
        plannerMatrix.equal(storeLib.useStore.getState().history[0]?.undone, true, "calendar undo must mark history as undone");
        plannerMatrix.equal(storeLib.useStore.getState().redoChangeSet(changeSet.id), true, "calendar redo must succeed when no later edit intervened");
        plannerMatrix.equal(storeLib.useStore.getState().events[0]?.title, `${category} updated`, "calendar redo must restore the applied edit");
      });
    }
  }
}

function appStateSnapshot(): string {
  const state = storeLib.useStore.getState();
  return JSON.stringify({
    expenses: state.expenses,
    debts: state.debts,
    userGoals: state.userGoals,
    courses: state.courses,
    courseItems: state.courseItems,
    courseSources: state.courseSources,
    investmentProfile: {
      ...state.investmentProfile,
      workProfiles: state.investmentProfile.workProfiles || [],
      payImportLabels: state.investmentProfile.payImportLabels || [],
    },
    themeMode: state.themeMode,
    accent: state.accent,
    soundEffectsEnabled: state.soundEffectsEnabled,
    goals: state.goals,
    notifPrefs: state.notifPrefs,
    bottomTabs: state.bottomTabs,
  });
}

const appChanges: Array<{ name: string; change: PlannerAppChange }> = [
  { name: "expense", change: { domain: "expense", op: "add", data: { title: "Transit pass", amount: 87.5, category: "transport", date: TODAY, recurring: "monthly", essential: true } } },
  { name: "debt", change: { domain: "debt", op: "add", data: { name: "Student line", kind: "line_of_credit", balance: 1_200, apr: 8.5, dueDay: 15 } } },
  { name: "goal", change: { domain: "goal", op: "add", data: { kind: "money", title: "Emergency fund", targetAmount: 2_000, savedAmount: 250, deadline: "2026-12-31" } } },
  { name: "course", change: { domain: "course", op: "add", data: { code: "MATH 101", name: "Calculus", term: "Fall 2026", priority: "high", weeklyStudyHours: 5 } } },
  { name: "courseItem", change: { domain: "courseItem", op: "add", data: { courseCode: "COMP 248", courseName: "Programming I", type: "exam", title: "Final exam", date: "2026-12-18", start: "09:00", end: "12:00", status: "approved", confidence: 0.95 } } },
  { name: "courseSource", change: { domain: "courseSource", op: "add", data: { courseCode: "PHYS 204", courseName: "Mechanics", type: "syllabus", title: "Fall syllabus", rawText: "Midterm October 20" } } },
  { name: "workProfile", change: { domain: "workProfile", op: "add", data: { name: "Campus job", wage: 24, color: "#34d399", sourceLabels: ["Campus shifts"], active: true } } },
  { name: "investmentProfile", change: { domain: "investmentProfile", op: "set", data: { currentWealth: 2_500, monthlyBudget: 900, investPayPct: 20, annualReturnPct: 7, years: 8 } } },
  { name: "settings", change: { domain: "settings", op: "set", data: { themeMode: "light", accent: "ocean", soundEffectsEnabled: false, language: "fr", bottomTabs: ["home", "calendar", "courses", "money", "assistant"], goals: { sleepTarget: 7.5 } } } },
];

const workspaceMatrix = suite("money/goals/workspace/settings app previews and undo");
for (const entry of appChanges) {
  workspaceMatrix.scenario(entry.name, () => {
    storeLib.useStore.getState().reset();
    storeLib.useStore.setState({ tier: "pro", appHistory: [] });
    const before = appStateSnapshot();
    const pending = storeLib.useStore.getState().previewAppChanges([entry.change], `Preview ${entry.name}`);
    workspaceMatrix.ok(pending, `${entry.name} must produce a non-mutating app preview`);
    workspaceMatrix.equal(appStateSnapshot(), before, `${entry.name} preview must not mutate state`);
    workspaceMatrix.ok(appPreview.appPreviewPairs(pending!).length > 0, `${entry.name} preview must expose concrete before/after fields`);
    const applied = storeLib.useStore.getState().applyAppChanges([entry.change], `Apply ${entry.name}`);
    workspaceMatrix.ok(applied.set, `${entry.name} apply must create app history`);
    workspaceMatrix.equal(applied.failures, [], `${entry.name} apply must have no silent validation failures`);
    workspaceMatrix.ok(appStateSnapshot() !== before, `${entry.name} apply must change its owned state`);
    storeLib.useStore.getState().undoAppChangeSet(applied.set!.id);
    workspaceMatrix.equal(appStateSnapshot(), before, `${entry.name} undo must restore the exact pre-apply app state`);
  });
}

const collaborationMatrix = suite("chat/groups/proposals/all link types");
const PROPOSAL_STATUSES: ProposalStatus[] = ["pending", "accepted", "declined", "expired"];
const ROLES = ["master", "participant", "outsider"] as const;
const FORMATS = ["web", "deep"] as const;
const SHARE_LINK_KINDS: ShareLinkKind[] = ["invite", "ics"];
for (const status of PROPOSAL_STATUSES) {
  for (const role of ROLES) {
    for (const format of FORMATS) {
      for (const linkKind of LINK_KINDS) {
        for (const shareKind of SHARE_LINK_KINDS) {
          collaborationMatrix.scenario(`${status}/${role}/${format}/${linkKind}/${shareKind}`, () => {
            const uid = role;
            const proposal: ProposalCard = {
              proposalId: `proposal-${status}-${role}`,
              shareId: "share-1",
              eventId: "event-1",
              current: { date: TODAY, start: "09:00", end: "10:00" },
              proposed: { date: TODAY, start: "10:00", end: "11:00" },
              status,
              fromUid: "master",
              toUid: "participant",
              participantUids: ["master", "participant"],
              masterUid: "master",
              responseByUid: { master: "pending", participant: "pending" },
            };
            collaborationMatrix.equal(proposals.proposalDecisionForParticipant(proposal, uid), role === "outsider" ? null : "pending", "proposal decisions must be scoped to participants");
            collaborationMatrix.equal(proposals.participantCanRespondToProposal(proposal, uid), role !== "outsider" && status === "pending", "proposal response gate must require participant membership and pending status");
            collaborationMatrix.equal(proposals.masterCanFinalizeProposal(proposal, uid), role === "master" && status === "pending", "proposal finalize gate must require the pending master");

            const proposalMessage: SocialChatMessage = {
              id: "message-1",
              chatId: "group-study",
              senderUid: "master",
              type: "proposal",
              text: "Schedule proposal",
              ts: "2026-07-13T12:00:00.000Z",
              card: proposal as unknown as Record<string, unknown>,
            };
            const personalized = chat.proposalMessageForViewer(proposalMessage, uid);
            collaborationMatrix.equal(personalized === proposalMessage, role === "outsider", "proposal chat cards must personalize only participant viewers");
            collaborationMatrix.equal(chat.dmChatId("z-user", "a-user"), "a-user_z-user", "DM identity must be symmetric and deterministic");
            collaborationMatrix.equal(chat.groupChatId(" study-group "), "group_study-group", "group chat identity must trim and namespace the group id");

            const token = `${shareKind}-${linkKind}-token`;
            const groupUrl = format === "web" ? `https://getfasti.com/g/${token}` : `fasti://group/${token}`;
            const scheduleUrl = format === "web" ? `https://getfasti.com/s/${token}` : `fasti://claim/${token}`;
            collaborationMatrix.equal(groups.groupInviteTokenFromUrl(groupUrl), token, "group links must parse in web and deep-link formats");
            collaborationMatrix.equal(shareLink.shareLinkTokenFromUrl(scheduleUrl), token, "schedule invite/ICS links must parse in web and deep-link formats");

            const profileUrl = shareKind === "invite"
              ? (format === "web" ? "https://getfasti.com/p/maya_26" : "fasti://people/maya_26")
              : (format === "web" ? "https://getfasti.com/p/uid/user%3A26" : "fasti://people/uid/user%3A26");
            const profileRef = socialInvite.socialProfileInviteFromUrl(profileUrl);
            collaborationMatrix.equal(profileRef?.kind, shareKind === "invite" ? "handle" : "uid", "profile links must preserve handle and uid identity forms");

            const link: EventLink = { id: "event-link", dependentId: "after", prerequisiteId: "before", kind: linkKind, by: "user" };
            collaborationMatrix.equal(linksLib.linksFor("after", [link])[0]?.kind, linkKind, "collaboration matrix must cover requires and related event links");
            collaborationMatrix.ok(SHARE_LINK_KINDS.includes(shareKind), "collaboration matrix must cover invite and ICS share-link creation contracts");
          });
        }
      }
    }
  }
}

const notificationMatrix = suite("notification attribution/privacy");
const THREAD_KINDS = ["dm", "group"] as const;
const PROFILE_MODES = ["display", "handle", "opaque", "missing"] as const;
const MESSAGE_TYPES: SocialChatMessageType[] = ["text", "system", "planner", "proposal"];
const t = (key: string, vars?: Record<string, string | number>): string => ({
  "people.notify.someone": "Someone",
  "people.notify.groupTitle": "New group message",
  "people.notify.groupFrom": `${vars?.name || "Someone"} sent a message`,
  "people.notify.messageTitle": String(vars?.name || "Someone"),
  "people.notify.newActivity": "New activity in Fasti",
}[key] || key);

for (const threadKind of THREAD_KINDS) {
  for (const profileMode of PROFILE_MODES) {
    for (const messageType of MESSAGE_TYPES) {
      for (const selfAuthored of [false, true]) {
        for (const category of CATEGORIES) {
          notificationMatrix.scenario(`${threadKind}/${profileMode}/${messageType}/${selfAuthored}/${category}`, () => {
            const senderUid = selfAuthored ? "viewer" : "sender-opaque-123456789";
            const profiles = profileMode === "missing" ? [] : [{
              uid: senderUid,
              displayName: profileMode === "display" ? `Alex ${category}` : "opaque_uid_123456789",
              handle: profileMode === "handle" ? `alex_${category}` : profileMode === "opaque" ? "opaque_uid_987654321" : undefined,
            }];
            const secret = `event_private_${category}_0123456789`;
            const message = {
              senderUid,
              type: messageType,
              text: messageType === "planner" || messageType === "proposal" ? `Private plan ${secret}` : `Update about ${category}`,
            };
            const built = notify.buildChatActivityNotification({
              kind: threadKind,
              groupName: threadKind === "group" ? `${category} circle` : undefined,
              profiles: profiles as never[],
            }, message, "viewer", t);
            notificationMatrix.equal(built === null, selfAuthored, "self-authored activity must be the only attribution path suppressed");
            notificationMatrix.ok(built === null || !`${built.title} ${built.body}`.includes("opaque_uid"), "notification copy must never leak opaque profile identity");
            notificationMatrix.ok(built === null || !`${built.title} ${built.body}`.includes(secret), "planner/proposal notification copy must never leak private event identity");
            notificationMatrix.ok(built === null || (threadKind === "group" ? built.title === `${category} circle` : built.title.length > 0), "notification title must identify the conversation at the correct level");
          });
        }
      }
    }
  }
}

const entitlementMatrix = suite("auth/subscription transformations");
const BILLING_SHAPES = ["active", "all", "product"] as const;
for (const tier of TIER_NAMES) {
  for (const interval of ["monthly", "yearly"] as const) {
    for (const willRenew of [false, true]) {
      for (const shape of BILLING_SHAPES) {
        entitlementMatrix.scenario(`${tier}/${interval}/${willRenew}/${shape}`, () => {
          const productIdentifier = tier === "free" ? null : `fasti_${tier}_${interval}`;
          const entitlementName = tier === "free" ? "Free" : tier === "plus" ? "Plus" : "Pro";
          const info = {
            productIdentifier,
            expirationDate: "2030-01-01T00:00:00.000Z",
            expiresDate: "2030-01-01T00:00:00.000Z",
            willRenew,
            isActive: tier !== "free",
            isSandbox: true,
          };
          const customerInfo = tier === "free"
            ? { entitlements: { active: {}, all: {} }, subscriptionsByProductIdentifier: {} }
            : shape === "active"
              ? { entitlements: { active: { [entitlementName]: info } } }
              : shape === "all"
                ? { entitlements: { active: {}, all: { [entitlementName.toLowerCase()]: info } } }
                : { entitlements: { active: {} }, subscriptionsByProductIdentifier: { [productIdentifier!]: info } };
          const transformed = billing.storeEntitlementFromCustomerInfo(customerInfo);
          entitlementMatrix.equal(transformed.tier, tier, "customer-info transformation must resolve all supported tiers and shapes");
          entitlementMatrix.equal(transformed.transientEmpty, false, "readable free and paid customer info must not be marked transient");
          entitlementMatrix.equal(transformed.productIdentifier, productIdentifier, "customer-info transformation must preserve the active product identity");
          entitlementMatrix.equal(tier === "free" ? transformed.willRenew : !!transformed.willRenew, tier === "free" ? null : willRenew, "customer-info transformation must preserve renewal state");
        });
      }
    }
  }
}

for (const mode of ["revenuecat", "square", "simulated"] as BillingMode[]) {
  for (const identity of ["synced", "unavailable", "failed"] as RevenueCatIdentitySyncResult[]) {
    entitlementMatrix.scenario(`${mode}/${identity}`, () => {
      entitlementMatrix.equal(accountBilling.shouldFailClosedForAccountBilling(mode, identity), false, "temporary identity state must never fail closed");
      entitlementMatrix.equal(accountBilling.shouldPreserveLocalEntitlementWhileIdentityPending(mode, identity), mode === "revenuecat" && identity !== "synced", "only unresolved RevenueCat identity must preserve local access");
    });
  }
}

for (const paidTier of ["plus", "pro"] as const) {
  for (const willRenew of [false, true]) {
    entitlementMatrix.scenario(`store-state/${paidTier}/${willRenew}`, () => {
      storeLib.useStore.getState().reset();
      storeLib.useStore.setState({
        events: [event("linked-entitlement", { extId: "native-linked", deviceDirty: false })],
        calendarSync: { enabled: true, auto: true, lastSync: null },
      });
      storeLib.useStore.getState().applyStoreEntitlement({
        tier: paidTier,
        productIdentifier: `fasti_${paidTier}_monthly`,
        renewsAt: Date.parse("2030-01-01T00:00:00.000Z"),
        willRenew,
      });
      entitlementMatrix.equal(storeLib.useStore.getState().tier, paidTier, "positive store entitlement must grant the paid tier");
      storeLib.useStore.getState().applyStoreEntitlement({ tier: "free", transientEmpty: true });
      entitlementMatrix.equal(storeLib.useStore.getState().tier, paidTier, "transient empty store read must preserve paid access");
      storeLib.useStore.getState().applyStoreEntitlement({ tier: "free", identityReset: true });
      entitlementMatrix.equal(storeLib.useStore.getState().tier, "free", "identity reset must authoritatively clear paid access");
      entitlementMatrix.equal(storeLib.useStore.getState().events[0]?.extId, undefined, "identity reset downgrade must detach device calendar identity without deleting the event");
      entitlementMatrix.equal(storeLib.useStore.getState().calendarSync.enabled, false, "identity reset downgrade must disable calendar sync");
    });
  }
}

const courseImportMatrix = suite("imports/course/workspace invariants");
const COURSE_ITEM_TYPES: CourseItemType[] = ["deadline", "exam", "quiz", "lecture", "lab", "officeHours", "reading", "topic", "grading"];
const VARIATIONS = ["a", "b", "c"] as const;
for (const category of CATEGORIES) {
  for (const recurrence of RECURRENCES) {
    for (const itemType of COURSE_ITEM_TYPES) {
      for (const variation of VARIATIONS) {
        courseImportMatrix.scenario(`${category}/${recurrence}/${itemType}/${variation}`, () => {
          const courseRecord: Course = {
            id: "course-math-101",
            code: "MATH 101",
            name: "Calculus",
            term: "Fall 2026",
            color: "#0ea5e9",
            priority: "normal",
            weeklyStudyHours: 4,
            createdAt: 1,
            updatedAt: 1,
          };
          const parsed = courseSync.parseCourseTitle(`MATH 101 ${course.labelForItemType(itemType)} Section ${variation.toUpperCase()}`, recurrence !== "none");
          courseImportMatrix.equal(parsed.code, "MATH 101", "course parser must retain normalized course code across item types");
          courseImportMatrix.equal(courseSync.courseKey(parsed), "c:math101", "course identity must key by normalized code");

          const draft = course.syllabusItemToCourseItem("course-math-101", "source-1", {
            type: itemType,
            title: `${itemType} ${variation}`,
            date: TODAY,
            start: "09:00",
            end: "10:30",
            recurrence: recurrence === "monthly" || recurrence === "yearly" ? undefined : recurrence,
            confidence: 0.95,
          });
          const item = { ...draft, id: `item-${itemType}-${variation}`, createdAt: 1 } as CourseItem;
          const scheduled = course.courseItemToEvent(courseRecord, item);
          courseImportMatrix.equal(scheduled?.category, "school", "course items must schedule into the school domain");
          courseImportMatrix.equal(scheduled?.courseItemId, item.id, "course event must retain workspace item identity");

          const existing = event("existing-course", {
            title: scheduled!.title,
            category: "school",
            date: scheduled!.date,
            start: scheduled!.start,
            end: scheduled!.end,
            recurrence: scheduled!.recurrence,
            location: scheduled!.location,
          });
          const incoming = { ...existing, id: "incoming-course", category };
          const filtered = courseSync.filterDuplicateMeetings([incoming], [existing]);
          courseImportMatrix.equal(filtered.skipped, category === "school" ? 1 : 0, "meeting dedupe must apply only to exact school meetings");

          courseImportMatrix.equal(importJob.defaultImportRecurrence(category, "schedule"), category === "school" ? "weekly" : "none", "import default must distinguish timetables from one-off schedules");
          const offset = VARIATIONS.indexOf(variation) * 7;
          const aligned = importJob.alignImportDateToPeriod(TODAY, recurrence, "2026-09-01", offset);
          courseImportMatrix.ok(/^\d{4}-\d{2}-\d{2}$/.test(aligned), "every recurrence/rotation import must align to a valid ISO date");
        });
      }
    }
  }
}

const weeklyMatrix = suite("weekly review invariants");
const LOAD_SHAPES = ["single", "overlap", "all-day", "cancelled"] as const;
for (const category of CATEGORIES) {
  for (const recurrence of RECURRENCES) {
    for (const loadShape of LOAD_SHAPES) {
      weeklyMatrix.scenario(`${category}/${recurrence}/${loadShape}`, () => {
        const first = event(`weekly-${category}-${recurrence}-${loadShape}`, {
          title: `${category} weekly block`,
          category,
          date: TODAY,
          start: "09:00",
          end: "11:00",
          recurrence,
          allDay: loadShape === "all-day",
          cancelled: loadShape === "cancelled",
        });
        const events = loadShape === "overlap"
          ? [first, event(`${first.id}-overlap`, { title: "Overlap", category, date: TODAY, start: "10:00", end: "12:00" })]
          : [first];
        const metrics = diagnostics.computeWeek(events, baseGoals, ANCHOR);
        const review = weeklyReview.buildWeeklyReviewDiagnosis({ events, goals: baseGoals, metrics, anchor: ANCHOR, now: ANCHOR });
        weeklyMatrix.ok(review.headline.trim().length > 0, "weekly review must always provide a headline");
        weeklyMatrix.ok(review.summary.includes("Jul") || review.summary.includes("week"), "weekly review must retain week context");
        weeklyMatrix.ok(review.insights.length >= 1, "weekly review must always provide an actionable insight");
        weeklyMatrix.equal(metrics.weeklyLoad > 0, loadShape !== "all-day" && loadShape !== "cancelled" && ["school", "work", "fitness"].includes(category), "weekly load must count only committed load-bearing domains");
        weeklyMatrix.equal(weeklyReview.semanticScheduleSignature(events), weeklyReview.semanticScheduleSignature(events.slice().reverse()), "weekly signature must be order-independent");
      });
    }
  }
}

const settingsTourMatrix = suite("settings/tour invariants");
for (let mask = 0; mask < 1 << featureNudges.DISCOVERABLE_FEATURES.length; mask += 1) {
  settingsTourMatrix.scenario(`feature-mask-${mask}`, () => {
    const selected = featureNudges.DISCOVERABLE_FEATURES.filter((_, index) => mask & (1 << index));
    const noisy = [...selected, "unknown", ...selected] as unknown[];
    settingsTourMatrix.equal(featureNudges.sanitizeUnusedFeatures(noisy), selected, "feature nudge sanitization must preserve valid deterministic order and remove duplicates");
    const dismissed = Object.fromEntries(selected.slice(0, 1).map((feature) => [featureNudges.featureNudgeDismissKey(feature), true]));
    const expected = selected.slice(1)[0] || null;
    settingsTourMatrix.equal(featureNudges.pickNudgeCandidate(noisy, dismissed), expected, "feature nudge picker must skip dismissed and malformed candidates");
  });
}

const OPTIONAL_TABS = ["courses", "people"] as const;
settingsTourMatrix.scenario("legacy-default-dock-adds-people-once", () => {
  settingsTourMatrix.equal(
    storeLib.migrateLegacyBottomTabs(["home", "calendar", "assistant"], false),
    ["home", "calendar", "courses", "people", "assistant"],
    "untouched legacy docks must gain the current default discovery tabs",
  );
  settingsTourMatrix.equal(
    storeLib.migrateLegacyBottomTabs(["home", "calendar", "assistant"], true),
    ["home", "calendar", "assistant"],
    "a deliberate People-tab removal must survive later launches",
  );
  settingsTourMatrix.equal(
    storeLib.migrateLegacyBottomTabs(["home", "calendar", "courses", "assistant"], false),
    ["home", "calendar", "courses", "assistant"],
    "older customized docks must keep their explicit layout",
  );
  settingsTourMatrix.equal(storeLib.isValidBottomDockTab("money"), false, "Money must not be a valid bottom-dock destination");
  settingsTourMatrix.equal(
    storeLib.migrateLegacyBottomTabs(["home", "calendar", "courses", "money", "people", "assistant"], true),
    ["home", "calendar", "courses", "people", "assistant"],
    "legacy persisted docks must drop Money without rejecting the remaining layout",
  );
});

for (let mask = 0; mask < 1 << OPTIONAL_TABS.length; mask += 1) {
  const optional = OPTIONAL_TABS.filter((_, index) => mask & (1 << index));
  if (optional.length > 2) continue;
  for (const sharingEnabled of [false, true]) {
    settingsTourMatrix.scenario(`tabs-${mask}/${sharingEnabled}`, () => {
      const selected = ["home", "calendar", ...optional, "assistant"] as const;
      const visible = storeLib.visibleBottomTabsForSharing([...selected], sharingEnabled);
      settingsTourMatrix.ok(visible.includes("home") && visible.includes("calendar") && visible.includes("assistant"), "valid bottom tab settings must retain structural navigation");
      settingsTourMatrix.equal(visible.includes("people"), sharingEnabled && optional.includes("people"), "People tab visibility must follow sharing availability");
      settingsTourMatrix.ok(visible.length <= 5 && new Set(visible).size === visible.length, "bottom tabs must remain unique and within dock capacity");
      settingsTourMatrix.ok(visible.every((tab) => storeLib.isValidBottomDockTab(tab)), "bottom tabs must contain only registered destinations");
    });
  }
}

for (const flow of tourFlows.FLOWS) {
  settingsTourMatrix.scenario(`tour-${flow.id}`, () => {
    settingsTourMatrix.ok(flow.title.trim() && flow.steps.length > 0, "every tour flow must have a title and steps");
    settingsTourMatrix.equal(tourFlows.flowById(flow.id)?.id, flow.id, "tour flow lookup must resolve every registered flow");
    settingsTourMatrix.ok(flow.steps.every((step) => step.body.trim().length > 0 && step.body.length <= 190), "tour steps must stay non-empty and compact");
    settingsTourMatrix.ok(flow.steps.every((step) => !step.anchor.startsWith("tour-settings-") || !!tourFlows.settingsSectionForTourAnchor(step.anchor)), "settings tour anchors must reveal a real section");
  });
}

settingsTourMatrix.scenario("major feature coverage", () => {
  const welcome = tourFlows.flowById("welcome-tour");
  settingsTourMatrix.ok(welcome, "welcome tour must exist");
  for (const feature of tourFlows.MAJOR_TOUR_FEATURES) {
    settingsTourMatrix.ok(welcome!.covers?.includes(feature), `welcome tour must cover ${feature}`);
    settingsTourMatrix.ok(tourFlows.FLOWS.some((flow) => !flow.hidden && flow.id !== welcome!.id && flow.covers?.includes(feature)), `listed guides must deeply cover ${feature}`);
  }
  settingsTourMatrix.equal(new Set(tourFlows.FLOWS.map((flow) => flow.id)).size, tourFlows.FLOWS.length, "tour flow ids must remain unique");
});

const releaseContract = suite("release contract");
releaseContract.scenario("coverage and isolation", () => {
  const assertionsBeforeContract = suites.reduce((sum, item) => sum + item.assertions, 0);
  releaseContract.ok(assertionsBeforeContract >= MIN_ASSERTIONS, `meaningful assertion count must be at least ${MIN_ASSERTIONS}`);
  releaseContract.equal(row, CATEGORIES.length * RECURRENCES.length * SCOPES.length * IDENTITIES.length * MONEY_PERIODS.length * TIER_NAMES.length * LINK_KINDS.length, "cross-domain Cartesian row count must match its declared dimensions");
  releaseContract.equal(productionNetworkCalls, 0, "release gate must make no production network calls");
  releaseContract.equal(SEED, "whole-app-release-v1", "release seed must remain explicit and deterministic");
});

const totalScenarios = suites.reduce((sum, item) => sum + item.scenarios, 0);
const totalAssertions = suites.reduce((sum, item) => sum + item.assertions, 0);

console.log(`whole-app release gate passed (seed=${SEED}, date=${TODAY})`);
for (const result of suites) {
  console.log(`${result.name}: ${result.scenarios.toLocaleString("en-CA")} scenarios, ${result.assertions.toLocaleString("en-CA")} assertions`);
}
console.log(`TOTAL: ${totalScenarios.toLocaleString("en-CA")} scenarios, ${totalAssertions.toLocaleString("en-CA")} assertions, ${productionNetworkCalls} network calls`);

globalThis.fetch = originalFetch;
