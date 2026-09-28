import type { SchedEvent } from "./types";

// Fields rendered by dedicated UI, plus identity/sync/provenance plumbing that
// must never leak through the generic server-field fallback.
const RENDERED_OR_INTERNAL_EVENT_KEYS = new Set([
  "id", "title", "category", "date", "start", "end", "location", "room", "notes", "color",
  "allDay", "reminder", "origin", "done", "doneDates", "undoneDates", "tasks", "image",
  "cancelled", "exDates", "createdAt", "completedAt",
  "importJobId", "importLabel", "importCategory", "courseId", "courseItemId", "sourceId",
  "courseAutoLinkSuppressed", "courseComponent", "courseSection", "seriesKey", "recurrence",
  "recurrenceEnd", "recurrenceStepDays", "confidence", "payRate", "commission",
  "actualPayReceived", "workProfileId", "reminderLeadMinutes", "priority", "tags",
  "commuteMethod", "extId", "deviceSyncIds", "deviceDirty", "deviceLocalEditAt",
  "deviceLocalRevision", "deviceDeletePending", "deviceRemoteModifiedAt", "deviceSyncBaseline", "deviceObservedContent",
  "shareId", "shareOwnerUid", "shareOwnerName", "shareOwnerHandle", "shareRev",
  "sharePermissions", "shareSourceUid", "shareSourceEventId", "shareCapabilities",
  "sharedPlanId", "sourceProposalId", "calendarKeepSeparate", "importBaseline", "importLatestJobId", "importRevisionHistory", "combinationSource", "combinationNativeSource", "combinationMemberships", "combinedSources", "combinedGroupIds",
]);

/** Human-readable scalar fields introduced by the server that do not have dedicated UI yet. */
export function extraEventDetails(event: SchedEvent): Array<{ label: string; value: string }> {
  const out: Array<{ label: string; value: string }> = [];
  for (const [key, raw] of Object.entries(event as unknown as Record<string, unknown>)) {
    if (RENDERED_OR_INTERNAL_EVENT_KEYS.has(key)) continue;
    let value: string | null = null;
    if (typeof raw === "string" && raw.trim()) value = raw.trim();
    else if (typeof raw === "number" && Number.isFinite(raw)) value = String(raw);
    else if (typeof raw === "boolean") value = raw ? "Yes" : "No";
    else if (Array.isArray(raw) && raw.every((v) => typeof v === "string" || typeof v === "number")) value = raw.join(", ") || null;
    if (value == null) continue;
    const label = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase());
    out.push({ label, value: value.slice(0, 200) });
    if (out.length >= 12) break;
  }
  return out;
}
