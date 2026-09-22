import { projectEventsForShare, type ShareFilter } from "./shareProjection";
import type { SchedEvent, ShareGrantSummary } from "./types";

export function stableContent(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableContent).join(",")}]`;
  if (value && typeof value === "object") {
    const raw = value as Record<string, unknown>;
    return `{${Object.keys(raw).filter((key) => raw[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${stableContent(raw[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** updatedAt also changes on chat delivery/read; it is not a share signal. */
export function shareInboxContent(raw: Record<string, unknown> = {}): string {
  return stableContent([raw.pendingShareOffers ?? 0, raw.shareUpdates ?? 0]);
}

export function peopleInboxContent(raw: Record<string, unknown> = {}): string {
  return stableContent([
    shareInboxContent(raw),
    raw.pendingRequests ?? 0,
    raw.pendingProposals ?? 0,
    raw.activityUpdatedAt ?? null,
    raw.activitySeenAt ?? null,
    // Chat delivery/read changes are part of the People projection. Without
    // this field, person rows stayed stale while the aggregate badge changed.
    raw.unreadByChat ?? {},
  ]);
}

/** Hash the exact projection per active grant. Device bookkeeping, excluded
 * events and private fields cannot trigger a write; scope and access changes can. */
export function reprojectContent(uid: string, grants: ShareGrantSummary[], events: SchedEvent[]): string {
  return stableContent([uid, grants.filter((grant) => grant.status === "active" && grant.autoSync)
    .map((grant) => ({
      shareId: grant.shareId,
      audience: grant.audience,
      filter: grant.filter,
      permissions: grant.permissions,
      events: projectEventsForShare(events, (grant.filter || {}) as ShareFilter).events.sort((a, b) => a.id.localeCompare(b.id)),
    })).sort((a, b) => a.shareId.localeCompare(b.shareId))]);
}

export function typingPollDelay(active: boolean, lastActivityAt: number, now = Date.now()): number {
  return active || now - lastActivityAt < 15_000 ? 1_500 : 8_000;
}

export function balancePollDelay(purchaseAt: number, now = Date.now()): number {
  return purchaseAt > 0 && now - purchaseAt < 60_000 ? 5_000 : 120_000;
}
