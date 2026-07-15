import type { SchedEvent, SharedSchedEvent } from "./types";

type EventIdentityFields = {
  title?: unknown;
  category?: unknown;
  date?: unknown;
  start?: unknown;
  end?: unknown;
};

function clean(value: unknown): string {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function fnv1a32(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36).padStart(7, "0");
}

export function sharedPlanEventFingerprint(event: EventIdentityFields): string {
  return [event.title, event.category, event.date, event.start, event.end].map(clean).join("|");
}

/** Stable across every participant copy produced by one planner message. */
export function sharedPlanIdForPlannerMessage(messageId: unknown, event: EventIdentityFields): string {
  const seed = `${clean(messageId)}|${sharedPlanEventFingerprint(event)}`;
  return `plan_${fnv1a32(seed)}_${fnv1a32(seed.split("").reverse().join(""))}`;
}

/** Manual create proposals still need replay-safe identity even without a planner card. */
export function sharedPlanIdForProposal(proposalId: unknown, event: EventIdentityFields): string {
  const seed = `${clean(proposalId)}|${sharedPlanEventFingerprint(event)}`;
  return `proposal_${fnv1a32(seed)}_${fnv1a32(seed.split("").reverse().join(""))}`;
}

export function isReceivedSharedProjection(event: Partial<SchedEvent> | null | undefined): event is SharedSchedEvent {
  const bag = event as Partial<SharedSchedEvent> | null | undefined;
  return !!bag?.id && !!bag.shareId && !!bag.shareOwnerUid;
}

export function sharedProjectionSourceKey(event: SharedSchedEvent): string {
  return `${event.shareOwnerUid}::${event.id}`;
}

/** Prefer the projection that grants more capabilities, then the newest revision. */
export function preferredSharedProjection(a: SharedSchedEvent, b: SharedSchedEvent): SharedSchedEvent {
  const score = (event: SharedSchedEvent) =>
    (event.sharePermissions?.del ? 4 : 0)
    + (event.sharePermissions?.edit ? 2 : 0)
    + (event.shareCapabilities?.tasks ? 1 : 0);
  const aScore = score(a);
  const bScore = score(b);
  if (aScore !== bScore) return aScore > bScore ? a : b;
  if ((a.shareRev || 0) !== (b.shareRev || 0)) return (a.shareRev || 0) > (b.shareRev || 0) ? a : b;
  return a.shareId.localeCompare(b.shareId) <= 0 ? a : b;
}
