import { collection, onSnapshot, query, where, type Unsubscribe } from "firebase/firestore";
import { peopleHubApi } from "./peopleHub";
import { authenticatedFirestoreSubscription, db } from "./firebase";
import { useStore } from "./store";
import { SHARE_BASE_FIELDS, SHARE_TOGGLE_FIELDS } from "./shareProjection";
import { sharedPlanIdForPlannerMessage, sharedPlanIdForProposal } from "./sharedEventIdentity";
import type { SchedEvent } from "./types";

export type ProposalTime = { date: string; start: string; end: string; allDay?: boolean; reminder?: boolean; endDate?: string };
export type ProposalStatus = "pending" | "accepted" | "declined" | "countered" | "expired" | "void";
export type ProposalDecision = "pending" | "accepted" | "declined";
export type ProposalAction = "accept" | "decline" | "finalize" | "cancel";
export type ProposalKind = "reschedule" | "delete" | "create" | "edit";
export type ProposalCard = {
  proposalId: string;
  kind?: ProposalKind;
  shareId: string;
  eventId: string;
  current: ProposalTime;
  proposed: ProposalTime;
  patch?: Partial<SchedEvent>;
  base?: Partial<SchedEvent>;
  newEvent?: Partial<SchedEvent> & { title: string; category: string };
  /** Sanitized shared projection captured when the proposal was created. */
  previewEvent?: Partial<SchedEvent>;
  eventTitle?: string;
  note?: string;
  status: ProposalStatus;
  fromUid: string;
  toUid: string;
  participantUids?: string[];
  masterUid?: string;
  responseByUid?: Record<string, ProposalDecision>;
  acceptedParticipantUids?: string[];
  appliedParticipantUids?: string[];
  finalizedAt?: string;
};

export async function proposeReschedule(input: {
  shareId: string;
  eventId: string;
  proposed: ProposalTime;
  note?: string;
  toUid?: string;
  counterOfPid?: string;
}): Promise<{ proposal: ProposalCard }> {
  const res = await peopleHubApi<{ ok: true; proposal: ProposalCard }>("/api/share/propose", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return { proposal: res.proposal };
}

const PROPOSAL_PATCH_FIELDS = new Set<string>([
  ...SHARE_BASE_FIELDS.filter((key) => key !== "id"),
  ...Object.keys(SHARE_TOGGLE_FIELDS),
]);

function proposalPatch(raw: unknown): Partial<SchedEvent> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (PROPOSAL_PATCH_FIELDS.has(key)) out[key] = value;
  }
  return out as Partial<SchedEvent>;
}

function proposalValueKey(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(proposalValueKey).join(",")}]`;
  if (value && typeof value === "object") {
    const rec = value as Record<string, unknown>;
    return `{${Object.keys(rec).sort().map((key) => `${JSON.stringify(key)}:${proposalValueKey(rec[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function proposalBaseStillCurrent(event: SchedEvent, base: Partial<SchedEvent>): boolean {
  const current = event as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(base as Record<string, unknown>)) {
    if (proposalValueKey(current[key]) !== proposalValueKey(value)) return false;
  }
  return true;
}

export async function proposeSharedEventEdit(input: {
  shareId: string;
  eventId: string;
  patch: Partial<SchedEvent>;
  note?: string;
  toUid?: string;
}): Promise<{ proposal: ProposalCard }> {
  const patch = proposalPatch(input.patch);
  if (!Object.keys(patch).length) throw new Error("Change the proposal before sending it.");
  const res = await peopleHubApi<{ ok: true; proposal: ProposalCard }>("/api/share/propose", {
    method: "POST",
    body: JSON.stringify({ kind: "edit", shareId: input.shareId, eventId: input.eventId, patch, note: input.note, toUid: input.toUid }),
  });
  return { proposal: res.proposal };
}

export async function respondToProposal(pid: string, action: ProposalAction): Promise<{ proposal: ProposalCard; idempotent?: boolean }> {
  const res = await peopleHubApi<{ ok: true; proposal: ProposalCard; idempotent?: boolean }>("/api/share/proposal/respond", {
    method: "POST",
    body: JSON.stringify({ pid, action }),
  });
  return { proposal: res.proposal, ...(res.idempotent ? { idempotent: true } : {}) };
}

export function proposalDecisionForParticipant(proposal: ProposalCard, uid: string): ProposalDecision | null {
  if (!proposal.masterUid || !proposal.participantUids?.includes(uid)) return null;
  return proposal.responseByUid?.[uid] || "pending";
}

export function participantCanRespondToProposal(proposal: ProposalCard, uid: string): boolean {
  const decision = proposalDecisionForParticipant(proposal, uid);
  return proposal.status === "pending" && decision === "pending";
}

export function masterCanFinalizeProposal(proposal: ProposalCard, uid: string): boolean {
  return proposal.status === "pending" && proposal.masterUid === uid;
}

export function acceptedProposalAppliesToUid(data: Record<string, unknown>, uid: string): boolean {
  if (data.status !== "accepted" || !uid) return false;
  if (!data.masterUid) return data.ownerUid === uid;
  return Array.isArray(data.acceptedParticipantUids) && data.acceptedParticipantUids.map(String).includes(uid);
}

function queueAcceptedProposalSync(): void {
  void import("./shareSync")
    .then(({ pingReproject }) => pingReproject())
    .catch((err) => console.warn("[proposals] accepted proposal reproject failed", err));
}

function safeProposalTitle(value: unknown): string {
  const title = String(value || "").trim();
  if (!title) return "";
  const opaqueIdLike = /^[a-z0-9_-]{10,}$/i.test(title) && (/[0-9_-]/.test(title) || (title === title.toLowerCase() && (title.match(/[aeiou]/g) || []).length <= 2));
  return opaqueIdLike ? "" : title;
}

function sameProposalTime(event: Pick<SchedEvent, "date" | "start" | "end" | "allDay" | "reminder" | "endDate">, time: ProposalTime): boolean {
  return event.date === time.date
    && event.start === time.start
    && event.end === time.end
    && !!event.allDay === !!time.allDay
    && !!event.reminder === !!time.reminder
    && (event.endDate || "") === (time.endDate || "");
}

function findProposalTargetEvent(events: SchedEvent[], eventId: string, current: ProposalTime, title?: string, sharedPlanId?: string): SchedEvent | undefined {
  if (sharedPlanId) {
    const byPlan = events.find((event) => event.sharedPlanId === sharedPlanId && !event.cancelled);
    if (byPlan) return byPlan;
  }
  const byId = events.find((event) => event.id === eventId && !event.cancelled);
  if (byId) return byId;
  const safeTitle = safeProposalTitle(title);
  const exact = events.filter((event) =>
    !event.cancelled
    && sameProposalTime(event, current)
    && (!safeTitle || event.title === safeTitle));
  if (exact.length === 1) return exact[0];
  if (!safeTitle) {
    const timeOnly = events.filter((event) =>
      !event.cancelled
      && sameProposalTime(event, current));
    if (timeOnly.length === 1) return timeOnly[0];
  }
  return undefined;
}

/** Applies an accepted proposal to MY OWN event once — never touches anyone else's
 *  calendar. Guarded on the event still matching proposal.current, so this is both
 *  self-idempotent (re-fires safely on every snapshot) and never clobbers a newer
 *  local edit made after the proposal was accepted server-side. Delete removes the
 *  event outright; reschedule (the default) moves it to the proposed time; create
 *  adds a brand-new event — since there's no existing event to key off of, its
 *  idempotency guard is instead "does an identical event already exist". */
function applyAcceptedProposalLocally(data: Record<string, unknown>): void {
  const current = data.current as ProposalTime | undefined;
  if (!current?.date) return;
  const state = useStore.getState();
  if (data.kind === "create") {
    const newEvent = data.newEvent as (Partial<SchedEvent> & { title?: string; category?: string }) | undefined;
    if (!newEvent?.title) return;
    const proposalId = String(data.id || "");
    const identityEvent = { ...newEvent, ...current, category: newEvent.category as SchedEvent["category"] | undefined };
    const plannerMessageId = String(data.plannerMessageId || "");
    const sharedPlanId = plannerMessageId
      ? sharedPlanIdForPlannerMessage(plannerMessageId, identityEvent)
      : sharedPlanIdForProposal(proposalId, identityEvent);
    const alreadyExists = state.events.find((e) =>
      (!!proposalId && e.sourceProposalId === proposalId)
      || e.sharedPlanId === sharedPlanId
      || (e.title === newEvent.title && sameProposalTime(e, current)));
    if (alreadyExists) {
      if (alreadyExists.sharedPlanId !== sharedPlanId || (proposalId && alreadyExists.sourceProposalId !== proposalId)) {
        state.updateEvent(alreadyExists.id, {
          sharedPlanId,
          ...(proposalId ? { sourceProposalId: proposalId } : {}),
        });
        queueAcceptedProposalSync();
      }
      return;
    }
    const safeFields = proposalPatch(newEvent);
    state.addEvent({
      ...safeFields,
      title: newEvent.title,
      category: (newEvent.category as SchedEvent["category"]) || "other",
      date: current.date,
      start: current.start,
      end: current.end,
      allDay: current.allDay === true,
      reminder: current.reminder === true,
      endDate: current.endDate,
      sharedPlanId,
      ...(proposalId ? { sourceProposalId: proposalId } : {}),
    });
    queueAcceptedProposalSync();
    return;
  }
  const eventId = String(data.eventId || "");
  if (!eventId) return;
  const eventTitle = typeof data.eventTitle === "string"
    ? data.eventTitle
    : (data.newEvent as { title?: string } | undefined)?.title;
  const sharedPlanId = typeof (data.previewEvent as Record<string, unknown> | undefined)?.sharedPlanId === "string"
    ? String((data.previewEvent as Record<string, unknown>).sharedPlanId)
    : "";
  const event = findProposalTargetEvent(state.events, eventId, current, eventTitle, sharedPlanId);
  if (!event) return;
  if (!sameProposalTime(event, current)) return;
  if (data.kind === "delete") {
    state.deleteEvent(event.id);
    queueAcceptedProposalSync();
    return;
  }
  if (data.kind === "edit") {
    const base = proposalPatch(data.base);
    if (Object.keys(base).length && !proposalBaseStillCurrent(event, base)) return;
  }
  const proposed = data.proposed as ProposalTime | undefined;
  if (!proposed?.date || !proposed?.start || !proposed?.end) return;
  const patch = data.kind === "edit" ? proposalPatch(data.patch) : {};
  state.updateEvent(event.id, {
    ...patch,
    date: proposed.date,
    start: proposed.start,
    end: proposed.end,
    allDay: proposed.allDay === true,
    reminder: proposed.reminder === true,
    endDate: proposed.endDate,
  });
  queueAcceptedProposalSync();
}

/** Watches accepted proposals and applies only this user's authorized copy.
 * DM proposals retain ownerUid semantics; finalized group proposals use the
 * server-frozen acceptedParticipantUids snapshot, so decliners and former
 * participants never receive a local mutation. */
export function startProposalListeners(uid: string): Unsubscribe {
  const firestore = db;
  if (!firestore || !uid) return () => {};
  return authenticatedFirestoreSubscription(uid, () => {
    const q = query(collection(firestore, "share_proposals"), where("participantUids", "array-contains", uid));
    return onSnapshot(q, (snap) => {
      for (const doc of snap.docs) {
        const data = { ...doc.data(), id: doc.id } as Record<string, unknown>;
        if (!acceptedProposalAppliesToUid(data, uid)) continue;
        applyAcceptedProposalLocally(data);
      }
    }, (err) => {
      console.warn("[proposals] listener error", err);
    });
  });
}

export const __proposalInternalsForTests = { applyAcceptedProposalLocally };
