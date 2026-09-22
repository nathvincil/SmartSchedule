import type { EventCombination, SchedEvent } from "./types";

export function sanitizeEventCombinations(value: unknown): EventCombination[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((group) => {
    if (!group || typeof group.id !== "string" || !Array.isArray(group.members)) return [];
    const members = group.members.filter((member: EventCombination["members"][number]) => member && typeof member.eventId === "string"
      && (member.shareId === undefined || typeof member.shareId === "string")
      && (member.date === undefined || (typeof member.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(member.date))));
    return members.length > 1 ? [{ id: group.id, members }] : [];
  });
}

export function sourceKey(event: Pick<SchedEvent, "id"> & { shareId?: string }): string {
  return JSON.stringify([event.shareId || "", event.id]);
}

export function annotateCombinations(events: SchedEvent[], groups: EventCombination[] = []): SchedEvent[] {
  if (!groups.length) return events;
  const memberships = new Map<string, { groupId: string; date?: string }[]>();
  for (const group of sanitizeEventCombinations(groups)) for (const member of group.members) {
    const key = sourceKey({ id: member.eventId, shareId: member.shareId });
    memberships.set(key, [...(memberships.get(key) || []), { groupId: group.id, date: member.date }]);
  }
  return events.map((event) => memberships.has(sourceKey(event))
    ? { ...event, combinationMemberships: memberships.get(sourceKey(event)) } : event);
}

/** Coalesce only view occurrences. Stored source records and sync work are untouched. */
export function combineOccurrences(events: SchedEvent[]): SchedEvent[] {
  if (!events.some((event) => event.combinationMemberships?.length)) return events;
  const parent = events.map((_, i) => i);
  const root = (i: number): number => parent[i] === i ? i : (parent[i] = root(parent[i]));
  const minute = (value: string) => Number(value.split(":")[0]) * 60 + Number(value.split(":")[1]);
  const endMinute = (event: SchedEvent) => {
    const start = minute(event.start), end = minute(event.end);
    return end < start ? end + 1440 : end;
  };
  const overlaps = (a: SchedEvent, b: SchedEvent) => a.allDay || Math.max(minute(a.start), minute(b.start)) <= Math.min(endMinute(a), endMinute(b));
  const seen = new Map<string, number[]>();
  events.forEach((event, i) => {
    if (event.cancelled) return;
    for (const member of event.combinationMemberships || []) {
      if (member.date && member.date !== event.date) continue;
      // Never invent a time spanning different days or combine a cancelled source.
      const key = JSON.stringify([member.groupId, event.date, !!event.allDay, !!event.reminder]);
      const previous = seen.get(key) || [];
      for (const other of previous) if (overlaps(event, events[other])) parent[root(i)] = root(other);
      seen.set(key, [...previous, i]);
    }
  });
  const buckets = new Map<number, SchedEvent[]>();
  events.forEach((event, i) => buckets.set(root(i), [...(buckets.get(root(i)) || []), event]));
  return [...buckets.values()].map((sources) => {
    if (sources.length === 1) return sources[0];
    const ordered = [...sources].sort((a, b) => sourceKey(a).localeCompare(sourceKey(b)));
    const rich = (event: SchedEvent) => Number(!!event.courseId) + Number(event.payRate != null) + Number(!!event.workProfileId) + Number(!!event.tasks?.length);
    const first = [...ordered].sort((a, b) => rich(b) - rich(a))[0];
    const endOwner = [...ordered].sort((a, b) => endMinute(b) - endMinute(a))[0];
    return {
      ...first,
      title: [...new Set(ordered.map((event) => event.title))].filter((title, _, titles) => {
        const norm = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
        return !titles.some((other) => other.length > title.length && norm(other).includes(norm(title)));
      }).join(" + "),
      start: [...ordered].map((event) => event.start).sort()[0],
      end: endOwner.end,
      done: ordered.every((event) => event.done),
      notes: [...new Set(ordered.map((event) => event.notes).filter(Boolean))].join("\n\n") || undefined,
      combinedSources: ordered,
      combinedGroupIds: [...new Set(ordered.flatMap((event) => (event.combinationMemberships || [])
        .filter((member) => !member.date || member.date === event.date).map((member) => member.groupId)))],
    };
  });
}

export function areCombined(groups: EventCombination[] | undefined, a: SchedEvent, b: SchedEvent, date = a.date): boolean {
  return !!groups?.some((group) => [a, b].every((event) => group.members.some((member) =>
    sourceKey({ id: member.eventId, shareId: member.shareId }) === sourceKey(event) && (!member.date || member.date === date))));
}
