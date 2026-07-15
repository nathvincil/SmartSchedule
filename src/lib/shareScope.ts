import type { ImportJob } from "./importJob";
import type { Category, SchedEvent } from "./types";
import { projectEventsForShare, type ProjectedEvent, type ShareFilter } from "./shareProjection";

export type ShareScopePreset = "everything" | "work" | "school" | "custom";

export interface ShareScopeDraft {
  preset: ShareScopePreset;
  categories: Category[];
  importJobIds: string[];
  onlyEventIds: string[];
  dateFrom: string;
  dateTo: string;
  timeFrom: string;
  timeTo: string;
  includeNotes: boolean;
  includeTasks: boolean;
  includeCompletion: boolean;
  includeLocation: boolean;
  includeDeviceEvents: boolean;
}

const VALID_CATEGORIES = new Set<Category>([
  "school", "work", "fitness", "personal", "health", "social", "family", "project", "other",
]);

function uniqStrings(values: unknown[]): string[] {
  return Array.from(new Set(values.filter((value): value is string => typeof value === "string" && value.trim().length > 0).map((value) => value.trim())));
}

function cleanCategories(values: unknown[]): Category[] {
  return uniqStrings(values).filter((value): value is Category => VALID_CATEGORIES.has(value as Category));
}

function isoDate(value: unknown): string {
  const text = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

function timeValue(value: unknown): string {
  const text = String(value || "").trim();
  return /^\d{2}:\d{2}$/.test(text) ? text : "";
}

function fnv1a32(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export const EMPTY_SHARE_SCOPE: ShareScopeDraft = {
  preset: "work",
  categories: ["work"],
  importJobIds: [],
  onlyEventIds: [],
  dateFrom: "",
  dateTo: "",
  timeFrom: "",
  timeTo: "",
  includeNotes: false,
  includeTasks: false,
  includeCompletion: false,
  includeLocation: false,
  includeDeviceEvents: false,
};

export function shareScopeForImport(importJobId: string): ShareScopeDraft {
  return { ...shareScopeFromPreset("custom"), importJobIds: [importJobId] };
}

export function shareScopeForEvent(eventId: string): ShareScopeDraft {
  return { ...shareScopeFromPreset("custom"), onlyEventIds: [eventId] };
}

export function shareScopeForCategory(category: Category): ShareScopeDraft {
  return { ...shareScopeFromPreset("custom"), categories: [category] };
}

export function shareScopeFromPreset(preset: ShareScopePreset): ShareScopeDraft {
  if (preset === "everything") return { ...EMPTY_SHARE_SCOPE, preset, categories: [] };
  if (preset === "school") return { ...EMPTY_SHARE_SCOPE, preset, categories: ["school"] };
  if (preset === "custom") return { ...EMPTY_SHARE_SCOPE, preset, categories: [] };
  return { ...EMPTY_SHARE_SCOPE, preset: "work", categories: ["work"] };
}

export function shareScopeToFilter(scope: ShareScopeDraft): ShareFilter {
  const filter: ShareFilter = {};
  const categories = cleanCategories(scope.categories as unknown[]);
  const importJobIds = uniqStrings(scope.importJobIds as unknown[]);
  const onlyEventIds = uniqStrings(scope.onlyEventIds as unknown[]);
  const dateFrom = isoDate(scope.dateFrom);
  const dateTo = isoDate(scope.dateTo);
  const timeFrom = timeValue(scope.timeFrom);
  const timeTo = timeValue(scope.timeTo);
  if (categories.length) filter.categories = categories;
  if (importJobIds.length) filter.importJobIds = importJobIds;
  if (onlyEventIds.length) filter.onlyEventIds = onlyEventIds;
  if (dateFrom) filter.dateFrom = dateFrom;
  if (dateTo) filter.dateTo = dateTo;
  if (timeFrom) filter.timeFrom = timeFrom;
  if (timeTo) filter.timeTo = timeTo;
  if (scope.includeNotes) filter.includeNotes = true;
  if (scope.includeTasks) filter.includeTasks = true;
  if (scope.includeCompletion) filter.includeCompletion = true;
  if (scope.includeLocation) filter.includeLocation = true;
  if (scope.includeDeviceEvents) filter.includeDeviceEvents = true;
  return filter;
}

export function shareScopeFromFilter(filter: ShareFilter | null | undefined): ShareScopeDraft {
  const categories = cleanCategories((filter?.categories || []) as unknown[]);
  const importJobIds = uniqStrings((filter?.importJobIds || []) as unknown[]);
  const onlyEventIds = uniqStrings((filter?.onlyEventIds || []) as unknown[]);
  let preset: ShareScopePreset = "custom";
  if (!categories.length && !importJobIds.length && !onlyEventIds.length && !filter?.dateFrom && !filter?.dateTo && !filter?.timeFrom && !filter?.timeTo) preset = "everything";
  else if (categories.length === 1 && categories[0] === "work" && !importJobIds.length && !onlyEventIds.length) preset = "work";
  else if (categories.length === 1 && categories[0] === "school" && !importJobIds.length && !onlyEventIds.length) preset = "school";
  return {
    preset,
    categories,
    importJobIds,
    onlyEventIds,
    dateFrom: isoDate(filter?.dateFrom),
    dateTo: isoDate(filter?.dateTo),
    timeFrom: timeValue(filter?.timeFrom),
    timeTo: timeValue(filter?.timeTo),
    includeNotes: filter?.includeNotes === true,
    includeTasks: filter?.includeTasks === true,
    includeCompletion: filter?.includeCompletion === true,
    includeLocation: filter?.includeLocation === true,
    includeDeviceEvents: filter?.includeDeviceEvents === true,
  };
}

export function summarizeShareFilter(filter: ShareFilter, imports: ImportJob[] = []): string {
  const bits: string[] = [];
  if (filter.categories?.length) bits.push(filter.categories.map((c) => c[0].toUpperCase() + c.slice(1)).join(", "));
  else if (filter.onlyEventIds?.length) bits.push(`${filter.onlyEventIds.length} selected event${filter.onlyEventIds.length === 1 ? "" : "s"}`);
  else bits.push("Everything");
  if (filter.importJobIds?.length) {
    const labels = filter.importJobIds
      .map((id) => imports.find((job) => job.id === id)?.label || id)
      .slice(0, 2);
    bits.push(labels.join(", ") + (filter.importJobIds.length > 2 ? ` +${filter.importJobIds.length - 2}` : ""));
  }
  if (filter.dateFrom || filter.dateTo) bits.push(`${filter.dateFrom || "Anytime"} - ${filter.dateTo || "Future"}`);
  if (filter.timeFrom || filter.timeTo) bits.push(`${filter.timeFrom || "00:00"}-${filter.timeTo || "23:59"}`);
  const extras = [
    filter.includeNotes ? "notes" : "",
    filter.includeTasks ? "tasks" : "",
    filter.includeCompletion ? "completion" : "",
    filter.includeLocation ? "location" : "",
  ].filter(Boolean);
  if (extras.length) bits.push(extras.join(", "));
  return bits.join(" · ");
}

export function formatShareFilterSummary(
  filter: ShareFilter,
  imports: ImportJob[] = [],
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  const bits: string[] = [];
  if (filter.categories?.length) bits.push(filter.categories.map((c) => t(`area.${c}`)).join(", "));
  else if (filter.onlyEventIds?.length) bits.push(t("people.badge.events", { n: filter.onlyEventIds.length }));
  else bits.push(t("people.scope.everything"));
  if (filter.importJobIds?.length) {
    const labels = filter.importJobIds
      .map((id) => imports.find((job) => job.id === id)?.label || id)
      .slice(0, 2);
    bits.push(labels.join(", ") + (filter.importJobIds.length > 2 ? ` +${filter.importJobIds.length - 2}` : ""));
  }
  if (filter.dateFrom || filter.dateTo) {
    bits.push(`${filter.dateFrom || t("people.scope.anytime")} - ${filter.dateTo || t("people.scope.future")}`);
  }
  if (filter.timeFrom || filter.timeTo) bits.push(`${filter.timeFrom || "00:00"}-${filter.timeTo || "23:59"}`);
  const extras = [
    filter.includeNotes ? t("people.scope.extra.notes") : "",
    filter.includeTasks ? t("people.scope.extra.tasks") : "",
    filter.includeCompletion ? t("people.scope.extra.completion") : "",
    filter.includeLocation ? t("people.scope.extra.location") : "",
  ].filter(Boolean);
  if (extras.length) bits.push(extras.join(", "));
  return bits.join(" · ");
}

export function eventCategoryCounts(events: SchedEvent[]): Partial<Record<Category, number>> {
  const counts: Partial<Record<Category, number>> = {};
  for (const event of events) counts[event.category] = (counts[event.category] || 0) + 1;
  return counts;
}

export function ownerHueForShare(ownerUid: string): number {
  const seed = String(ownerUid || "shared-calendar");
  return fnv1a32(seed) % 360;
}

export function shareOwnerAccent(ownerUid: string): { hue: number; border: string; background: string; text: string } {
  const hue = ownerHueForShare(ownerUid);
  return {
    hue,
    border: `hsl(${hue} 78% 58%)`,
    background: `hsl(${hue} 88% 58% / 0.16)`,
    text: `hsl(${hue} 85% 72%)`,
  };
}

export function previewShareScope(events: SchedEvent[], scope: ShareScopeDraft, maxPreview = 5): { total: number; events: ProjectedEvent[]; truncated: boolean } {
  const result = projectEventsForShare(events, shareScopeToFilter(scope));
  return {
    total: result.events.length,
    events: result.events.slice(0, Math.max(0, maxPreview)),
    truncated: result.truncated || result.events.length > Math.max(0, maxPreview),
  };
}
