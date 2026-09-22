import type { SchedEvent, SharedSchedEvent } from "./types";
import { combineOccurrences } from "./eventCombinations";

/** A local source identifier for the Today tab. It never leaves the device or
 * changes share visibility; it decides which already-visible events the Today
 * widgets should show. */
export const UP_NEXT_ME_SOURCE = "me";

export type UpNextSource = {
  id: string;
  name: string;
  handle?: string;
};

export type UpNextSourceSelection = readonly string[] | null;

function sourceIdForOwner(uid: string): string {
  return `owner:${uid}`;
}

function sharedFields(event: SchedEvent): Partial<SharedSchedEvent> {
  return event as Partial<SharedSchedEvent>;
}

export function upNextSourceId(event: SchedEvent): string {
  const shared = sharedFields(event);
  return shared.shareId && shared.shareOwnerUid
    ? sourceIdForOwner(shared.shareOwnerUid)
    : UP_NEXT_ME_SOURCE;
}

/** Unique, human-readable owners represented in the supplied events. Raw user
 * ids are deliberately never used as a label, even if an old projection is
 * missing a profile name. */
export function upNextSources(events: readonly SchedEvent[]): UpNextSource[] {
  const owners = new Map<string, UpNextSource>();
  for (const event of events) {
    const shared = sharedFields(event);
    if (!shared.shareId || !shared.shareOwnerUid || owners.has(shared.shareOwnerUid)) continue;
    const name = shared.shareOwnerName?.trim() || shared.shareOwnerHandle?.trim() || "Shared calendar";
    owners.set(shared.shareOwnerUid, {
      id: sourceIdForOwner(shared.shareOwnerUid),
      name,
      ...(shared.shareOwnerHandle?.trim() ? { handle: shared.shareOwnerHandle.trim() } : {}),
    });
  }
  return [...owners.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function upNextSourceIds(sources: readonly UpNextSource[]): string[] {
  return [UP_NEXT_ME_SOURCE, ...sources.map((source) => source.id)];
}

/** `null` means every current source is selected. Explicit selections are
 * pruned when a share disappears and collapse back to null once all sources
 * are selected, so the All control stays truthful. */
export function normalizeUpNextSelection(
  selection: UpNextSourceSelection,
  availableSourceIds: readonly string[],
): UpNextSourceSelection {
  if (selection === null) return null;
  const available = new Set(availableSourceIds);
  const next = [...new Set(selection)].filter((id) => available.has(id));
  return next.length === availableSourceIds.length ? null : next;
}

export function toggleUpNextSource(
  selection: UpNextSourceSelection,
  sourceId: string,
  availableSourceIds: readonly string[],
): UpNextSourceSelection {
  if (!availableSourceIds.includes(sourceId)) return normalizeUpNextSelection(selection, availableSourceIds);
  const current = new Set(selection ?? availableSourceIds);
  if (current.has(sourceId)) current.delete(sourceId);
  else current.add(sourceId);
  return normalizeUpNextSelection([...current], availableSourceIds);
}

export function isUpNextSourceSelected(
  selection: UpNextSourceSelection,
  sourceId: string,
): boolean {
  return selection === null || selection.includes(sourceId);
}

export function filterUpNextEvents(
  events: readonly SchedEvent[],
  selection: UpNextSourceSelection,
): SchedEvent[] {
  if (selection === null) return [...events];
  const selected = new Set(selection);
  // Filter originals before re-projecting: a combined card can contain both
  // “Me” and a friend's event. Its primary source must not override this choice.
  return combineOccurrences(events.flatMap((event) =>
    (event.combinedSources || [event]).filter((source) => selected.has(upNextSourceId(source)))));
}
