import dayjs from "dayjs";
import { cleanEventRoom, roomFromDeviceNotes } from "./eventRoom";
import { sharedEventStoreKey, useStore } from "./store";
import { TIERS } from "./tiers";
import { inferCategory } from "./links";
import { expandEvents, fmtTime } from "./date";
import {
  calendarPlatformSupported,
  hasCalendarAccess,
  requestCalendarAccess,
  listDeviceEvents,
  createDeviceEvent,
  modifyDeviceEvent,
  deleteDeviceEvent,
  commitCalendarChanges,
} from "./deviceCalendar";
import type { DeviceEvent } from "./deviceCalendar";
import type { CalMatch, CalendarSyncPrefs, Recurrence, SchedEvent, SharedSchedEvent } from "./types";
import { looksLikeAllDayRange } from "./eventSanitize";
import { isCrossDeviceCalendarTwin, isDuplicateLikeEvent, normalizeEventTitleForMatch } from "./eventIdentity";
import { isReceivedSharedProjection, preferredSharedProjection, sharedProjectionSourceKey } from "./sharedEventIdentity";
import { syncLog } from "./syncDebug";
import { runSyncTransaction } from "./syncCoordinator";
import { categoryMeta } from "./theme";
import { sharedSourceNameForViewer } from "./userFacingText";
import { taskProgress } from "./taskProgress";
import { trackAnalyticsEvent } from "./analytics";
import { completeUpgradeIntent } from "./upgradeOutcome";
import { translate } from "./i18n";
import { areCombined } from "./eventCombinations";
import { readCalendarSyncStatus, reportCalendarSyncStatus } from "./calendarSyncStatus";
import { calendarIdentityVersion, mergeCalendarHistory, matchesCalendarHistory, reconcileCalendarText } from "./calendarReconciliation";
import { trackCalendarSyncEvent, type CalendarSyncScope, type CalendarSyncSource } from "./calendarSyncAnalytics";

function trackCalendarAnalytics(name: string, meta: Record<string, string | number | boolean> = {}) {
  // Sync helpers are also exercised in Node self-tests, where the browser
  // analytics queue is not available.
  if (typeof window === "undefined") return;
  trackAnalyticsEvent({ name, category: "feature", feature: "calendar", screen: "calendar_sync", meta });
}

type CalendarDeviceAdapter = {
  calendarPlatformSupported: typeof calendarPlatformSupported;
  hasCalendarAccess: typeof hasCalendarAccess;
  requestCalendarAccess: typeof requestCalendarAccess;
  listDeviceEvents: typeof listDeviceEvents;
  createDeviceEvent: typeof createDeviceEvent;
  modifyDeviceEvent: typeof modifyDeviceEvent;
  deleteDeviceEvent: typeof deleteDeviceEvent;
  commitCalendarChanges: typeof commitCalendarChanges;
};

const productionCalendarDevice: CalendarDeviceAdapter = {
  calendarPlatformSupported,
  hasCalendarAccess,
  requestCalendarAccess,
  listDeviceEvents,
  createDeviceEvent,
  modifyDeviceEvent,
  deleteDeviceEvent,
  commitCalendarChanges,
};

let calendarDevice = productionCalendarDevice;

export function __setCalendarSyncDeviceForTests(adapter?: Partial<CalendarDeviceAdapter>): void {
  calendarDevice = adapter ? { ...productionCalendarDevice, ...adapter } : productionCalendarDevice;
  _running = false;
  _runStartedAt = 0;
  _lastRunAt = 0;
}

async function ensureCalendarSyncAccess(source: CalendarSyncSource, scope: CalendarSyncScope): Promise<boolean> {
  if (await calendarDevice.hasCalendarAccess()) return true;
  trackCalendarSyncEvent("calendar_sync_permission_requested", source, { scope });
  try {
    const granted = await calendarDevice.requestCalendarAccess();
    trackCalendarSyncEvent("calendar_sync_permission_result", source, { scope, outcome: granted ? "granted" : "denied" });
    return granted;
  } catch (error) {
    trackCalendarSyncEvent("calendar_sync_permission_result", source, { scope, outcome: "error" });
    throw error;
  }
}

export function requestCalendarSyncAccess(source: CalendarSyncSource, scope: CalendarSyncScope): Promise<boolean> {
  return ensureCalendarSyncAccess(source, scope);
}

/*
 * ── Calendar sync, rebuilt on identity ──────────────────────────────────────────────────
 *
 * The old sync tried to be clever: infer recurrence from spacing, rebuild series, dedup by a
 * content fingerprint over one window while a separate pass removed content-dups over ANOTHER
 * window. Those passes disagreed and ping-ponged the event list forever.
 *
 * This version has ONE rule: every device occurrence has a stable encoded identity
 *   key = "v2:" + encodeURIComponent(nativeId) + ":" + date + "T" + start
 * (iOS/Android give every occurrence its own start, so this is unique and stable per run).
 * We mirror each occurrence 1:1 by that key. Adds are additionally gated so we never mirror a
 * device event whose content the app already shows; removes happen ONLY when a mirror's key is
 * gone from the device. There is no content-based REMOVE anywhere, so add/remove can't fight —
 * the reconcile is idempotent: run it twice on the same inputs and the second run changes
 * nothing. That is the whole fix.
 */

const PULL_BACK_DAYS = 7;
const PULL_FWD_DAYS = 45;
const MISSING_LINK_LOOKUP_BACK_DAYS = 730;
const MISSING_LINK_LOOKUP_FWD_DAYS = 1825;
const MAX_PUSH_PER_RUN = 40;
// Hard wall-clock budget for a single run, so the UI spinner can never hang for minutes.
const RUN_BUDGET_MS = 20000;
// Auto (non-forced) sync can't fire more often than this — a foreground-storm guard. Forced
// syncs (manual button / a real user event edit) are allowed through because the reconcile is
// idempotent: an extra run is a harmless no-op, so there's nothing to protect against.
const MIN_AUTO_GAP_MS = 8000;
const ROUND_TRIP_LEDGER_KEY = "fasti-calendar-roundtrip-v1";
const ROUND_TRIP_TTL_MS = 21 * 24 * 60 * 60 * 1000;
// EventKit/iCloud can briefly return an event after a successful committed delete. Keep a
// short native-id tombstone so that stale read cannot recreate the event in Fasti.
const DELETED_NATIVE_TTL_MS = 10 * 60 * 1000;
const ROUND_TRIP_MAX = 600;

let _running = false;
let _runStartedAt = 0;
let _lastRunAt = 0;

type RoundTripAction = "pulled" | "adopted" | "pushed" | "updated" | "skipped" | "deleted";
interface RoundTripClaim {
  sig: string;
  nativeId?: string;
  eventId?: string;
  action: RoundTripAction;
  ts: number;
}

/** A device event that spans a whole day (00:00–23:59) but lacks the OS all-day flag should
 *  still be treated as all-day so it never falsely "overlaps" timed events. */
function coerceDeviceAllDay(d: { start?: string; end?: string; allDay?: boolean }): boolean {
  return !!d.allDay || looksLikeAllDayRange(d.start, d.end);
}

const LEGACY_SYNC_KEY_RE = /^(.*):(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})$/;
const V2_SYNC_KEY_RE = /^v2:(.*):(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})$/;

/** Stable per-occurrence identity. Native calendar ids can contain colons, so encode them. */
function syncKey(nativeId: string, e: { date: string; start: string }): string {
  return `v2:${encodeURIComponent(nativeId)}:${e.date}T${e.start}`;
}

function nativeIdFromSyncKey(key?: string): string | null {
  if (!key) return null;
  const v2 = key.match(V2_SYNC_KEY_RE);
  if (v2) {
    try {
      return decodeURIComponent(v2[1]);
    } catch {
      return v2[1];
    }
  }
  // Backward compatibility for old keys. Use the final ":YYYY-MM-DDTHH:mm" suffix,
  // not the first colon, because EventKit/Android ids may themselves contain colons.
  const legacy = key.match(LEGACY_SYNC_KEY_RE);
  if (legacy) return legacy[1];
  const idx = key.indexOf(":");
  return idx > 0 ? key.slice(0, idx) : null;
}

function dateFromSyncKey(key?: string): string | null {
  if (!key) return null;
  const match = key.match(/:(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}$/);
  return match?.[1] || null;
}

function nativeIdsOf(event: Pick<SchedEvent, "extId" | "deviceSyncIds">): string[] {
  return [event.extId, ...Object.values(event.deviceSyncIds || {})]
    .map((key) => nativeIdFromSyncKey(key))
    .filter(Boolean) as string[];
}

function normTitle(s?: string): string {
  return normalizeEventTitleForMatch(s);
}
/** Content fingerprint: same day + loose title + same kind/time. Used ONLY to skip adding a
 *  mirror of something already shown — never to remove anything. */
function contentSig(e: { date: string; title?: string; start?: string; allDay?: boolean; reminder?: boolean }): string {
  const kind = e.allDay ? "ad" : e.reminder ? "rem" : (e.start || "");
  return `${e.date}|${normTitle(e.title)}|${kind}`;
}

function dayTitleSig(e: { date: string; title?: string }): string {
  return `${e.date}|${normTitle(e.title)}`;
}

function durationMin(e: { start?: string; end?: string }): number {
  if (!e.start || !e.end) return 0;
  const start = Number(e.start.slice(0, 2)) * 60 + Number(e.start.slice(3, 5));
  const end = Number(e.end.slice(0, 2)) * 60 + Number(e.end.slice(3, 5));
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0;
}

function hasAllDayCompanion(
  d: { date: string; title?: string; start?: string; end?: string; allDay?: boolean },
  dAllDay: boolean,
  heldAllDayTitles: Set<string>,
  deviceAllDayTitles: Set<string>,
): boolean {
  if (dAllDay) return false;
  if (durationMin(d) > 3 * 60) return false;
  const sig = dayTitleSig(d);
  return heldAllDayTitles.has(sig) || deviceAllDayTitles.has(sig);
}

let activeRoundTripLedger: RoundTripClaim[] | undefined;
function readRoundTripLedger(now = Date.now()): RoundTripClaim[] {
  if (activeRoundTripLedger) return activeRoundTripLedger;
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(ROUND_TRIP_LEDGER_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is RoundTripClaim =>
        !!x &&
        typeof x === "object" &&
        typeof x.sig === "string" &&
        typeof x.ts === "number" &&
        now - x.ts <= ROUND_TRIP_TTL_MS,
      )
      .slice(0, ROUND_TRIP_MAX);
  } catch {
    return [];
  }
}

function writeRoundTripLedger(claims: RoundTripClaim[]): void {
  if (activeRoundTripLedger) {
    activeRoundTripLedger = claims.filter((x) => Date.now() - x.ts <= ROUND_TRIP_TTL_MS).slice(0, ROUND_TRIP_MAX);
    return;
  }
  try {
    if (typeof localStorage === "undefined") return;
    const now = Date.now();
    localStorage.setItem(
      ROUND_TRIP_LEDGER_KEY,
      JSON.stringify(claims.filter((x) => now - x.ts <= ROUND_TRIP_TTL_MS).slice(0, ROUND_TRIP_MAX)),
    );
  } catch { /* localStorage may be unavailable in private/locked contexts */ }
}

function rememberRoundTrip(
  event: { date: string; title?: string; start?: string; allDay?: boolean; reminder?: boolean },
  meta: { nativeId?: string | null; eventId?: string; action: RoundTripAction },
): void {
  const sig = contentSig(event);
  const nativeId = meta.nativeId || undefined;
  const claim: RoundTripClaim = { sig, nativeId, eventId: meta.eventId, action: meta.action, ts: Date.now() };
  const sameClaim = (x: RoundTripClaim) =>
    x.sig === claim.sig &&
    (claim.nativeId ? x.nativeId === claim.nativeId : true) &&
    (claim.eventId ? x.eventId === claim.eventId : true);
  writeRoundTripLedger([claim, ...readRoundTripLedger().filter((x) => !sameClaim(x))]);
}

function deviceAsSchedEvent(d: { nativeId: string; date: string; start: string; end: string; title: string; allDay?: boolean }): SchedEvent {
  return {
    id: `device:${d.nativeId}:${d.date}:${d.start}`,
    title: d.title,
    category: inferCategory(d.title) ?? "other",
    date: d.date,
    start: d.start,
    end: d.end,
    allDay: d.allDay,
    origin: "device",
  };
}

function findRoundTripTwin(
  d: { nativeId: string; date: string; start: string; end: string; title: string; allDay?: boolean },
  events: SchedEvent[],
  claimed: Set<string>,
): SchedEvent | null {
  const sig = contentSig(d);
  const claims = readRoundTripLedger().filter(
    (claim) => claim.action !== "deleted" && (claim.nativeId === d.nativeId || claim.sig === sig),
  );
  if (!claims.length) return null;
  const deviceEvent = deviceAsSchedEvent(d);
  for (const claim of claims) {
    if (!claim.eventId) continue;
    const direct = events.find((event) => event.id === claim.eventId);
    if (direct && !direct.cancelled && !claimed.has(direct.id) && (isDuplicateLikeEvent(direct, deviceEvent) || isCrossDeviceCalendarTwin(direct, deviceEvent))) return direct;
  }
  const matches = events.filter((event) => !event.cancelled && !claimed.has(event.id) && (isDuplicateLikeEvent(event, deviceEvent) || isCrossDeviceCalendarTwin(event, deviceEvent)));
  return matches.length === 1 ? matches[0] : null;
}

function normalizeEventColor(value?: string | null): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  const match = raw.match(/^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
  if (!match) return undefined;
  const hex = match[1].length === 8 ? match[1].slice(2) : match[1];
  return `#${hex.toLowerCase()}`;
}

function localDeviceColor(event: Pick<SchedEvent, "color" | "category"> | { color?: string | null; category?: string | null }): string | undefined {
  const explicit = normalizeEventColor(event.color);
  if (explicit) return explicit;
  return event.category ? normalizeEventColor(categoryMeta(event.category).color) : undefined;
}

/** Signature used by the auto-sync controller. Device-origin mirrors are normally ignored so
 * sync's own pull writes cannot cause a loop, but a user edit/delete on one is real pending work
 * and must schedule a push. */
export function calendarSyncWorkSignature(events: SchedEvent[]): string {
  return events
    // Accepted shared projections are managed native entries too. Their share revision and
    // canonical fields trigger updates, while device-origin mirrors remain quiet unless dirty.
    .filter((event) => (event.origin !== "device" || event.deviceDirty || event.deviceDeletePending))
    .map((event) => event.deviceDeletePending
      ? `delete:${event.id}:${event.extId || ""}:${Object.values(event.deviceSyncIds || {}).join(",")}`
      : [
        event.id,
        event.title,
        event.date,
        event.start,
        event.end,
        event.allDay ? 1 : 0,
        event.reminder ? 1 : 0,
        event.cancelled ? 1 : 0,
        event.recurrence || "none",
        event.recurrenceEnd || "",
        event.recurrenceStepDays || "",
        (event.exDates || []).join(","),
        event.location || "",
        event.room || "",
        event.notes || "",
        event.priority || "",
        (event.tags || []).join(","),
        event.category || "",
        localDeviceColor(event) || "",
        event.deviceDirty ? 1 : 0,
        event.deviceLocalRevision || 0,
        event.extId || "",
        Object.values(event.deviceSyncIds || {}).join(","),
        isReceivedSharedProjection(event) ? event.shareId : "",
        isReceivedSharedProjection(event) ? event.shareOwnerUid : "",
        isReceivedSharedProjection(event) ? event.shareRev || 0 : 0,
      ].join(":"))
    .join("|");
}

function newestDeviceModifiedAt(events: Array<Pick<DeviceEvent, "modifiedAt">>): number | undefined {
  const newest = Math.max(0, ...events.map((event) => event.modifiedAt || 0));
  return newest || undefined;
}

function syncContentSignature(event: {
  title?: string;
  date?: string;
  start?: string;
  end?: string;
  endDate?: string;
  allDay?: boolean;
  reminder?: boolean;
  cancelled?: boolean;
  location?: string;
  room?: string;
  notes?: string;
  color?: string | null;
  category?: string | null;
  recurrence?: Recurrence;
  recurrenceStepDays?: number;
  recurrenceEnd?: string;
  exDates?: string[];
}): string {
  return JSON.stringify([
    (event.title || "").trim(),
    event.date || "",
    event.start || "",
    event.end || "",
    !!event.allDay,
    !!event.reminder,
    !!event.cancelled,
    (event.location || "").trim(),
    stripDeviceFooter(event.notes),
    localDeviceColor(event) || "",
    event.recurrence || "none",
    event.recurrenceStepDays || 0,
    event.recurrenceEnd || "",
    [...(event.exDates || [])].sort(),
    // Keep legacy signatures for ordinary events; add span identity only when
    // present so upgrading doesn't turn every unchanged native echo into an edit.
    ...(event.endDate || event.room || roomFromDeviceNotes(event.notes)
      ? [event.endDate || "", event.room ?? roomFromDeviceNotes(event.notes) ?? ""] : []),
  ]);
}

function syncBaselineIncludesColor(baseline?: string): boolean {
  if (!baseline) return false;
  try {
    const parsed = JSON.parse(baseline);
    return Array.isArray(parsed) && parsed.length >= 14;
  } catch {
    return false;
  }
}

function observationKey(event: Pick<DeviceEvent, "nativeId" | "date">): string {
  return JSON.stringify([event.nativeId, event.date]);
}

function observedContent(event: DeviceEvent): string {
  // The rolling read window and inferred series end are not user edits.
  return syncContentSignature({ ...event, date: "", allDay: coerceDeviceAllDay(event), color: deviceEventColor(event) });
}

function observeDeviceContent(target: SchedEvent, incoming: DeviceEvent[]): Record<string, string> {
  const retainedKeys = new Set(Object.values(target.deviceSyncIds || {}).map((key) =>
    JSON.stringify([nativeIdFromSyncKey(key), dateFromSyncKey(key)])));
  return {
    ...Object.fromEntries(Object.entries(target.deviceObservedContent || {}).filter(([key]) => retainedKeys.has(key))),
    ...Object.fromEntries(incoming.map((event) => [observationKey(event), observedContent(event)])),
  };
}

function hasObservedSeriesChange(target: SchedEvent, incoming: DeviceEvent[]): boolean | undefined {
  const previous = target.deviceObservedContent || {};
  let known = false;
  for (const event of incoming) {
    const prior = previous[observationKey(event)];
    const signature = observedContent(event);
    if (prior !== undefined) {
      known = true;
      if (prior !== signature) return true;
    } else if (Object.entries(previous).some(([key, value]) => key.startsWith(`[${JSON.stringify(event.nativeId)},`) && value === signature)) {
      // A newly visible date with unchanged series content is not a new edit.
      known = true;
    }
  }
  return known ? false : undefined;
}

function shouldRetroactivelyPushLocalColor(
  event: SchedEvent,
  remoteColorState: { color?: string; known: boolean },
  remoteModifiedAt?: number,
): boolean {
  const localColor = localDeviceColor(event);
  if (!localColor || event.deviceDirty || event.deviceDeletePending || event.cancelled) return false;
  if (syncBaselineIncludesColor(event.deviceSyncBaseline)) return false;
  const remoteHasNewerColor = !!remoteColorState.color &&
    remoteColorState.color !== localColor &&
    !!remoteModifiedAt &&
    !!event.deviceRemoteModifiedAt &&
    remoteModifiedAt > event.deviceRemoteModifiedAt + 1000;
  return !remoteHasNewerColor;
}

function retroactiveColorDirtyPatch(event: SchedEvent): Partial<SchedEvent> {
  const color = localDeviceColor(event);
  if (!color) return {};
  return {
    deviceDirty: true,
    deviceLocalEditAt: Date.now(),
    deviceLocalRevision: (event.deviceLocalRevision || 0) + 1,
  };
}

/** Last-user-action policy for edit-vs-edit races. Explicit deletion is handled separately and
 * always wins over an edit. When the platform exposes no reliable modified timestamp (Android),
 * a pending Fasti edit wins this pass; once confirmed, later device edits win while clean. */
function deviceEditWins(event: SchedEvent, remoteModifiedAt: number | undefined, remoteSignature: string): boolean {
  // Adoption can preserve richer Fasti content alongside an older native description.
  // An unchanged native echo is not a new edit and must not replace that content later.
  if (!event.deviceDirty) {
    if (remoteModifiedAt && event.deviceRemoteModifiedAt && remoteModifiedAt < event.deviceRemoteModifiedAt) return false;
    return !event.deviceSyncBaseline || event.deviceSyncBaseline !== remoteSignature;
  }
  if (event.deviceDeletePending || event.cancelled) return false;
  if (event.deviceSyncBaseline) {
    const localChanged = syncContentSignature(event) !== event.deviceSyncBaseline;
    const remoteChanged = remoteSignature !== event.deviceSyncBaseline;
    if (localChanged && !remoteChanged) return false;
    if (!localChanged && remoteChanged) return true;
    if (!localChanged && !remoteChanged) return true;
  }
  if (!remoteModifiedAt || !event.deviceLocalEditAt) return false;
  return remoteModifiedAt > event.deviceLocalEditAt;
}

function sameLocalRevision(event: SchedEvent | undefined, sentRevision?: number): boolean {
  return !!event && (event.deviceLocalRevision || 0) === (sentRevision || 0);
}

/** Mark a native write complete only if the local event is still the exact revision we sent.
 * A newer edit keeps deviceDirty=true and will be flushed by the next serialized sync pass. */
function acknowledgeDeviceWrite(
  eventId: string,
  sentRevision: number | undefined,
  patch: Partial<SchedEvent>,
): boolean {
  const latest = useStore.getState().events.find((event) => event.id === eventId);
  if (!latest) return false;
  const acknowledged = sameLocalRevision(latest, sentRevision);
  useStore.getState().updateEvent(eventId, {
    ...patch,
    deviceLocalRevision: latest.deviceLocalRevision,
    deviceDirty: acknowledged ? false : true,
    deviceLocalEditAt: acknowledged ? undefined : latest.deviceLocalEditAt,
  });
  return acknowledged;
}

function latestSharedProjection(event: SharedSchedEvent): SharedSchedEvent | undefined {
  return useStore.getState().sharedEvents[sharedEventStoreKey(event.shareId, event.id)];
}

function deviceLinks(event: Pick<SchedEvent, "extId" | "deviceSyncIds">): string[] {
  return [...new Set([event.extId, ...Object.values(event.deviceSyncIds || {})].filter(Boolean) as string[])].sort();
}

function sameDeviceLinks(a: Pick<SchedEvent, "extId" | "deviceSyncIds">, b: Pick<SchedEvent, "extId" | "deviceSyncIds">): boolean {
  const nativeIds = (event: Pick<SchedEvent, "extId" | "deviceSyncIds">) => deviceLinks(event)
    .map((link) => nativeIdFromSyncKey(link) || link)
    .sort();
  return nativeIds(a).join("|") === nativeIds(b).join("|");
}

function equivalentSharedProjection(a: SharedSchedEvent, b: SharedSchedEvent): boolean {
  return sharedProjectionSourceKey(a) === sharedProjectionSourceKey(b)
    || (!!a.sharedPlanId && a.sharedPlanId === b.sharedPlanId);
}

/** An omitted filter is intentional: existing installs should continue mirroring every
 * accepted shared event until the user makes a friend-specific choice. */
export function isSharedOwnerSelectedForDeviceCalendar(ownerUid: string, selectedOwnerUids?: string[]): boolean {
  return !Array.isArray(selectedOwnerUids) || selectedOwnerUids.includes(ownerUid);
}

/** One owner event may arrive through direct and group grants at the same time. Collapse those
 * grants to one native projection, transfer its device-local id when the preferred grant changes,
 * and clean up duplicate native ids left by older builds. */
function canonicalSharedDeviceProjections(): SharedSchedEvent[] {
  const state = useStore.getState();
  const groups: SharedSchedEvent[][] = [];
  for (const event of Object.values(state.sharedEvents)) {
    const matchingIndexes = groups
      .map((items, index) => items.some((candidate) => equivalentSharedProjection(candidate, event)) ? index : -1)
      .filter((index) => index >= 0);
    if (!matchingIndexes.length) {
      groups.push([event]);
      continue;
    }
    const primary = groups[matchingIndexes[0]];
    primary.push(event);
    for (const index of matchingIndexes.slice(1).sort((a, b) => b - a)) primary.push(...groups.splice(index, 1)[0]);
  }

  const out: SharedSchedEvent[] = [];
  for (const group of groups) {
    const sharedPlanIds = new Set(group.map((event) => event.sharedPlanId).filter(Boolean));
    const ownedPlan = state.events.find((event) =>
      !isReceivedSharedProjection(event)
      && !event.deviceDeletePending
      && !!event.sharedPlanId
      && sharedPlanIds.has(event.sharedPlanId));
    if (ownedPlan) {
      const linked = group.filter((event) => deviceLinks(event).length);
      if (linked.length && !deviceLinks(ownedPlan).length) {
        const donor = linked.shift()!;
        useStore.getState().updateEvent(ownedPlan.id, {
          extId: donor.extId,
          deviceSyncIds: donor.deviceSyncIds,
          deviceDirty: true,
          deviceLocalEditAt: Date.now(),
          deviceLocalRevision: (ownedPlan.deviceLocalRevision || 0) + 1,
          deviceRemoteModifiedAt: donor.deviceRemoteModifiedAt,
          deviceSyncBaseline: donor.deviceSyncBaseline,
        });
        updateSharedDeviceState(donor, { extId: undefined, deviceSyncIds: {}, deviceDirty: false });
      }
      const currentOwner = useStore.getState().events.find((event) => event.id === ownedPlan.id) || ownedPlan;
      for (const extra of linked) {
        if (sameDeviceLinks(extra, currentOwner)) updateSharedDeviceState(extra, { extId: undefined, deviceSyncIds: {}, deviceDirty: false });
        else useStore.getState().queueSharedEventDeviceLinkCleanup(extra.shareId, extra.id);
      }
      continue;
    }

    let canonical = group.reduce((best, event) => preferredSharedProjection(best, event));
    const linked = group.filter((event) => deviceLinks(event).length);
    if (!deviceLinks(canonical).length && linked.length) {
      const donor = linked.shift()!;
      updateSharedDeviceState(canonical, {
        extId: donor.extId,
        deviceSyncIds: donor.deviceSyncIds,
        deviceDirty: true,
        deviceLocalEditAt: Date.now(),
        deviceLocalRevision: Math.max(canonical.deviceLocalRevision || 0, donor.deviceLocalRevision || 0) + 1,
        deviceRemoteModifiedAt: donor.deviceRemoteModifiedAt,
        deviceSyncBaseline: donor.deviceSyncBaseline,
      });
      if (donor !== canonical) updateSharedDeviceState(donor, { extId: undefined, deviceSyncIds: {}, deviceDirty: false });
      canonical = latestSharedProjection(canonical) || canonical;
    }
    for (const extra of group) {
      if (extra.shareId === canonical.shareId && extra.id === canonical.id) continue;
      const currentExtra = latestSharedProjection(extra) || extra;
      if (!deviceLinks(currentExtra).length) continue;
      if (sameDeviceLinks(currentExtra, canonical)) updateSharedDeviceState(currentExtra, { extId: undefined, deviceSyncIds: {}, deviceDirty: false });
      else useStore.getState().queueSharedEventDeviceLinkCleanup(currentExtra.shareId, currentExtra.id);
    }
    out.push(latestSharedProjection(canonical) || canonical);
  }
  return out.sort((a, b) => sharedEventStoreKey(a.shareId, a.id).localeCompare(sharedEventStoreKey(b.shareId, b.id)));
}

function updateSharedDeviceState(event: SharedSchedEvent, patch: Partial<SchedEvent>): void {
  useStore.getState().updateSharedEventDeviceState(event.shareId, event.id, patch);
}

function updateCalendarLink(event: SchedEvent, patch: Partial<SchedEvent>): void {
  if (isReceivedSharedProjection(event)) updateSharedDeviceState(event, patch);
  else useStore.getState().updateEvent(event.id, patch);
}

function occurrenceOn(event: SchedEvent, date: string): SchedEvent | undefined {
  if (isRecurringEvent(event)) return expandEvents([event], dayjs(date), dayjs(date)).find((item) => item.date === date);
  return event.date === date ? event : undefined;
}

function occurrenceLink(event: SchedEvent, date: string): string | undefined {
  return isRecurringEvent(event) ? event.deviceSyncIds?.[date] : event.extId;
}

function acknowledgeSharedDeviceWrite(
  event: SharedSchedEvent,
  sentRevision: number | undefined,
  patch: Partial<SchedEvent>,
): boolean {
  const latest = latestSharedProjection(event);
  if (!latest) return false;
  const acknowledged = sameLocalRevision(latest, sentRevision);
  updateSharedDeviceState(latest, {
    ...patch,
    deviceLocalRevision: latest.deviceLocalRevision,
    deviceDirty: acknowledged ? false : true,
    deviceLocalEditAt: acknowledged ? undefined : latest.deviceLocalEditAt,
  });
  return acknowledged;
}

function findReusableDeviceNativeId(
  occurrence: SchedEvent,
  deviceEvents: Array<{ nativeId: string; date: string; start: string; end: string; title: string; allDay?: boolean }>,
  usedNativeIds: Set<string>,
): string | null {
  const matches = deviceEvents.filter((d) =>
    !usedNativeIds.has(d.nativeId) &&
    looksLikeSame(occurrence, { ...d, allDay: coerceDeviceAllDay(d) }),
  );
  return matches.length === 1 ? matches[0].nativeId : null;
}

/** Is a device event effectively the same event the user already has? Day + loose title +
 *  near-identical start (or both all-day). Used only to re-link, never to add/remove. */
function looksLikeSame(local: SchedEvent, d: { date: string; start: string; end: string; title: string; allDay?: boolean }): boolean {
  const deviceEvent: SchedEvent = {
    id: `device:${d.date}:${d.start}:${d.title}`,
    title: d.title,
    category: inferCategory(d.title) ?? local.category ?? "other",
    date: d.date,
    start: d.start,
    end: d.end,
    allDay: d.allDay,
    origin: "device",
  };
  // A retained source is protected against destructive dedupe, not identity lookup.
  return matchesCalendarHistory(local, d, occurrenceOn)
    || isDuplicateLikeEvent({ ...local, combinationSource: false }, deviceEvent) || isCrossDeviceCalendarTwin(local, deviceEvent);
}

function staleFastiRevision(local: SchedEvent, incoming: DeviceEvent): boolean {
  if (!deviceEventHasOwnedMarker(incoming, local) || !local.calendarEditedAt) return false;
  const footer = (incoming.notes || "").split(DEVICE_NOTE_DIVIDER).slice(1).join(DEVICE_NOTE_DIVIDER);
  const revision = Number(footer.match(/^Fasti revision: (\d+)$/m)?.[1] || 0);
  if (revision >= local.calendarEditedAt) return false;
  // An old footer alone isn't proof of an old event: a genuine Calendar edit
  // retains that footer. Reject known past content, not every native edit.
  const knownPast = (local.calendarIdentityHistory || []).some((prior) => {
    const occurrence = occurrenceOn({ ...local, ...prior }, incoming.date);
    return occurrence && occurrence.title.trim() === incoming.title.trim()
      && occurrence.start === incoming.start && occurrence.end === incoming.end
      && !!occurrence.allDay === !!incoming.allDay
      && (occurrence.endDate || "") === (incoming.endDate || "")
      && (incoming.location === undefined || (occurrence.location || "") === incoming.location)
      && (roomFromDeviceNotes(incoming.notes) === undefined || (occurrence.room || "") === roomFromDeviceNotes(incoming.notes))
      && (incoming.notes === undefined || (occurrence.notes || "") === stripDeviceFooter(incoming.notes));
  });
  return knownPast || !!(incoming.modifiedAt && incoming.modifiedAt < local.calendarEditedAt);
}

function calendarDescriptionPatch(local: SchedEvent, incoming: DeviceEvent): Pick<SchedEvent, "location" | "room" | "notes"> {
  let baseline: unknown[] = [];
  try { const parsed = JSON.parse(local.deviceSyncBaseline || "null"); if (Array.isArray(parsed)) baseline = parsed; } catch { /* legacy baseline */ }
  return {
    location: reconcileCalendarText(local.location, incoming.location, typeof baseline[7] === "string" ? baseline[7] : undefined),
    // A room is a single identifier, not prose: do not concatenate old/new rooms.
    room: roomFromDeviceNotes(incoming.notes) ?? local.room,
    notes: reconcileCalendarText(local.notes, incoming.notes === undefined ? undefined : stripDeviceFooter(incoming.notes), typeof baseline[8] === "string" ? baseline[8] : undefined),
  };
}

/** Remove stale mirrors only after the current device has supplied a matching native event.
 * Generic hydration must not do this: without a live device read, two independently linked
 * same-looking events could be mistaken for a device switch. */
function removeStaleDeviceTwins(
  canonical: SchedEvent,
  deviceEvents: DeviceEvent[],
  readReliable: boolean,
): void {
  if (canonical.origin === "device" || !readReliable) return;
  const nativeIds = new Set(deviceEvents.map((event) => event.nativeId));
  for (const other of useStore.getState().events) {
    if (other.id === canonical.id || other.origin !== "device" || other.cancelled || other.deviceDeletePending) continue;
    // A mirror with personal work or graph relationships needs an explicit review.
    const state = useStore.getState();
    const needsReview = other.deviceDirty || other.tasks?.length || other.done || other.doneDates?.length || other.image || other.courseItemId
      || (other.notes?.trim() && stripDeviceFooter(other.notes) !== stripDeviceFooter(canonical.notes))
      || state.links.some((link) => link.dependentId === other.id || link.prerequisiteId === other.id);
    const keys = [other.extId, ...Object.values(other.deviceSyncIds || {})].filter(Boolean) as string[];
    if (!keys.length) continue;
    const covered = keys.every((key) => {
      const date = dateFromSyncKey(key);
      const occurrence = date ? occurrenceOn(canonical, date) : undefined;
      const targetId = date ? nativeIdFromSyncKey(occurrenceLink(canonical, date)) : null;
      const oldId = nativeIdFromSyncKey(key);
      const observed = deviceEvents.find((event) => event.nativeId === targetId && event.date === date);
      if (!occurrence || !observed || !isCrossDeviceCalendarTwin(occurrence, { ...other, date: date! })) return false;
      if (oldId !== targetId && oldId && nativeIds.has(oldId)) return false;
      return true;
    });
    if (!covered) continue;
    if (needsReview) {
      // Restore identity without throwing away personal work. This also prevents the
      // subsequent missing-native sweep treating an old-device id as a deletion.
      const nextIds = Object.fromEntries(Object.keys(other.deviceSyncIds || {}).map((date) => [date, occurrenceLink(canonical, date)!]));
      state.updateEvent(other.id, {
        ...(other.extId ? { extId: occurrenceLink(canonical, other.date) } : {}),
        ...(Object.keys(nextIds).length ? { deviceSyncIds: nextIds } : {}),
        deviceDirty: !!other.deviceDirty,
      });
      continue;
    }
    useStore.getState().deleteEvent(other.id, { localOnly: true });
    syncLog("cal.crossDevice.removeStaleMirror", { canonicalId: canonical.id, removedId: other.id });
  }
}

export function timeBounds(e: Pick<SchedEvent, "date" | "start" | "end" | "allDay" | "endDate">): { startMs: number; endMs: number } {
  if (e.allDay) {
    const start = dayjs(e.date).startOf("day");
    // A multi-day span (endDate set, past the start date) pushes as one native all-day
    // event covering every day in the range. The engine uses an EXCLUSIVE end;
    // the native bridge converts it to the provider's boundary convention.
    const lastDay = e.endDate && e.endDate > e.date ? dayjs(e.endDate).startOf("day") : start;
    return { startMs: start.valueOf(), endMs: lastDay.add(1, "day").valueOf() };
  }
  const startMs = dayjs(`${e.date}T${e.start || "00:00"}`).valueOf();
  const hasExplicitEnd = typeof e.end === "string" && e.end.trim().length > 0;
  let endMs = dayjs(`${e.date}T${e.end || e.start || "00:00"}`).valueOf();
  // A timed event may legitimately cross midnight (for example 22:00–02:00).
  // Preserve that duration when exporting to Apple/Google Calendar; only an
  // omitted or malformed end gets the one-hour safety fallback.
  if (hasExplicitEnd && endMs <= startMs) {
    // Resolve tomorrow's wall-clock time again. Adding 24 elapsed hours shifts
    // the native end by an hour when daylight saving starts or ends overnight.
    const nextDate = dayjs(e.date).add(1, "day").format("YYYY-MM-DD");
    endMs = dayjs(`${nextDate}T${e.end}`).valueOf();
  }
  if (!(endMs > startMs)) endMs = startMs + 60 * 60 * 1000;
  return { startMs, endMs };
}

// EventKit / Android CalendarContract have no event-priority or tag fields, so we carry
// urgency + tags out to the OS calendar as a small labelled footer in the description.
// The divider lets us strip a previous footer before re-adding one, so repeated pushes are
// idempotent (a dirty event re-modified many times never accumulates duplicate footers).
const DEVICE_NOTE_DIVIDER = "— Fasti —";

function priorityMarker(p?: SchedEvent["priority"]): string | null {
  if (p === "urgent") return "Urgent";
  if (p === "important") return "Important";
  return null;
}
/** Remove a Fasti-written priority/tag footer from a device description, leaving the user's own
 *  notes. MUST be applied whenever device notes flow back INTO an app event, or the footer
 *  (which we add on push) would round-trip into the app's notes field and read as duplicated
 *  text alongside the priority/tag chips. A device event we never decorated is returned as-is. */
function stripDeviceFooter(notes?: string | null): string {
  return (notes || "").split(DEVICE_NOTE_DIVIDER)[0].replace(/\s+$/, "");
}
function colorFromDeviceNotes(notes?: string | null): string | undefined {
  const parts = (notes || "").split(DEVICE_NOTE_DIVIDER);
  if (parts.length < 2) return undefined;
  const marker = parts.slice(1).join(DEVICE_NOTE_DIVIDER).match(/\bFasti color:\s*(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8})\b/i);
  return normalizeEventColor(marker?.[1]);
}

function deviceEventColorState(event: Pick<DeviceEvent, "color" | "notes" | "nativeColorSupported">): { color?: string; known: boolean } {
  const nativeColor = normalizeEventColor(event.color);
  if (nativeColor) return { color: nativeColor, known: true };
  if (event.nativeColorSupported) return { known: true };
  const footerColor = colorFromDeviceNotes(event.notes);
  return footerColor ? { color: footerColor, known: true } : { known: false };
}

function deviceEventColor(event: Pick<DeviceEvent, "color" | "notes" | "nativeColorSupported">): string | undefined {
  return deviceEventColorState(event).color;
}

/** Build the device-calendar description for an event, embedding priority/tags. */

export function sharedDeviceMarker(e: Pick<SharedSchedEvent, "shareId" | "id">): string {
  return `Fasti shared ID: ${encodeURIComponent(e.shareId)}:${encodeURIComponent(e.id)}`;
}

export function ownedDeviceMarker(e: Pick<SchedEvent, "id">): string {
  return `Fasti event ID: ${encodeURIComponent(e.id)}`;
}

function deviceEventHasOwnedMarker(event: Pick<DeviceEvent, "notes">, local: SchedEvent): boolean {
  const footer = (event.notes || "").split(DEVICE_NOTE_DIVIDER).slice(1).join(DEVICE_NOTE_DIVIDER);
  return !isReceivedSharedProjection(local) && footer.split(/\r?\n/).some((line) => line.trim() === ownedDeviceMarker(local));
}

function deviceTitle(e: SchedEvent): string {
  if (!isReceivedSharedProjection(e)) return e.title;
  const sourceName = sharedSourceNameForViewer(e, useStore.getState().contactNicknames, "Shared");
  return `[${sourceName}] ${e.title}`;
}

function deviceNotes(e: Pick<SchedEvent, "id" | "notes" | "room" | "priority" | "tags" | "tasks" | "done" | "color" | "category" | "calendarEditedAt"> & Partial<Pick<SharedSchedEvent, "shareId" | "shareOwnerUid" | "shareOwnerName" | "shareOwnerHandle" | "shareGroupName">>): string | undefined {
  const base = stripDeviceFooter(e.notes);
  const lines: string[] = [];
  lines.push(`Fasti room: ${JSON.stringify(cleanEventRoom(e.room))}`);
  const marker = priorityMarker(e.priority);
  const color = localDeviceColor(e);
  if (marker) lines.push(marker);
  if (e.tags && e.tags.length) lines.push(`Tags: ${e.tags.join(", ")}`);
  if (e.done) lines.push("Status: Completed");
  if (e.tasks?.length) {
    lines.push("Tasks:");
    for (const task of e.tasks.slice(0, 30)) lines.push(`${taskProgress(task) >= 100 ? "[x]" : "[ ]"} ${task.text}`);
  }
  if (color) lines.push(`Fasti color: ${color}`);
  if (!e.shareId) lines.push(ownedDeviceMarker(e));
  if (!e.shareId && e.calendarEditedAt) lines.push(`Fasti revision: ${e.calendarEditedAt}`);
  if (e.shareId && e.shareOwnerUid) {
    const owner = sharedSourceNameForViewer(e, useStore.getState().contactNicknames, "Someone");
    lines.push(`Shared via Fasti by ${owner}`);
    lines.push("Managed by Fasti sharing; propose changes in Fasti.");
    lines.push(sharedDeviceMarker(e as Pick<SharedSchedEvent, "shareId" | "id">));
  }
  if (!lines.length) return base || undefined;
  const footer = `${DEVICE_NOTE_DIVIDER}\n${lines.join("\n")}`;
  return base ? `${base}\n\n${footer}` : footer;
}

function selectedSharedCalendar(): { calendarId?: string } {
  const id = useStore.getState().calendarSync.sharedCalendarId;
  return id ? { calendarId: id } : {};
}

function expectedDeviceProjectionSignature(event: SchedEvent): string {
  return JSON.stringify([
    deviceTitle(event),
    event.date,
    event.start,
    event.end,
    !!event.allDay,
    event.location || "",
    deviceNotes(event) || "",
    localDeviceColor(event) || "",
  ]);
}

function actualDeviceProjectionSignature(event: DeviceEvent): string {
  return JSON.stringify([
    event.title,
    event.date,
    event.start,
    event.end,
    coerceDeviceAllDay(event),
    event.location || "",
    event.notes || "",
    deviceEventColor(event) || "",
  ]);
}

function deviceEventHasSharedMarker(event: Pick<DeviceEvent, "notes">, shared: SharedSchedEvent): boolean {
  const footer = (event.notes || "").split(DEVICE_NOTE_DIVIDER).slice(1).join(DEVICE_NOTE_DIVIDER);
  return footer.split(/\r?\n/).some((line) => line.trim() === sharedDeviceMarker(shared));
}

interface DeviceSeriesGroup {
  first: DeviceEvent;
  events: DeviceEvent[];
  recurrence: Recurrence;
  recurrenceStepDays?: number;
  recurrenceEnd?: string;
  allDay: boolean;
  deviceSyncIds: Record<string, string>;
}

interface ExcludedDeviceLink {
  eventId: string;
  date: string;
  key: string;
  nativeId: string;
}

function isRecurringEvent(e: Pick<SchedEvent, "recurrence">): boolean {
  return !!e.recurrence && e.recurrence !== "none";
}

function excludedDeviceLinksByEvent(events: SchedEvent[]): Map<string, ExcludedDeviceLink[]> {
  const out = new Map<string, ExcludedDeviceLink[]>();
  for (const event of events) {
    if (!isRecurringEvent(event) || !event.deviceSyncIds || !event.exDates?.length) continue;
    const exDates = new Set(event.exDates);
    for (const [date, key] of Object.entries(event.deviceSyncIds)) {
      if (!exDates.has(date)) continue;
      const nativeId = nativeIdFromSyncKey(key);
      if (!nativeId) continue;
      out.set(event.id, [...(out.get(event.id) || []), { eventId: event.id, date, key, nativeId }]);
    }
  }
  return out;
}

function withoutExcludedDeviceSyncIds(event: SchedEvent, ids: Record<string, string>): Record<string, string> {
  if (!event.exDates?.length) return ids;
  const next = { ...ids };
  for (const date of event.exDates) delete next[date];
  return next;
}

function dateInSyncWindow(date: string, fromMs: number, toMs: number): boolean {
  const ms = dayjs(date).valueOf();
  return ms >= fromMs && ms <= toMs;
}

function hasLinkedOccurrenceMissingFromGroup(event: SchedEvent, groupSyncIds: Record<string, string>, fromMs: number, toMs: number): boolean {
  if (!event.deviceSyncIds) return false;
  const exDates = new Set(event.exDates || []);
  return Object.keys(event.deviceSyncIds).some((date) =>
    dateInSyncWindow(date, fromMs, toMs) &&
    !exDates.has(date) &&
    !groupSyncIds[date],
  );
}

function diffDays(a: string, b: string): number {
  return dayjs(b).startOf("day").diff(dayjs(a).startOf("day"), "day");
}

function inferDeviceSeriesCadence(dates: string[]): { recurrence: Recurrence; recurrenceStepDays?: number } | null {
  if (dates.length < 2) return null;
  const diffs = dates.slice(1).map((date, i) => diffDays(dates[i], date));
  if (!diffs.length || diffs.some((d) => d <= 0)) return null;
  const same = diffs.every((d) => d === diffs[0]);
  if (same && diffs[0] >= 1 && diffs[0] <= 6) {
    return { recurrence: "daily", recurrenceStepDays: diffs[0] === 1 ? undefined : diffs[0] };
  }
  if (same && diffs[0] % 7 === 0 && diffs[0] <= 56) {
    if (diffs[0] === 14) return { recurrence: "biweekly" };
    return { recurrence: "weekly", recurrenceStepDays: diffs[0] === 7 ? undefined : diffs[0] };
  }
  const sameMonthDay = dates.every((date) => dayjs(date).date() === dayjs(dates[0]).date());
  const monthly = sameMonthDay && dates.slice(1).every((date, i) => dayjs(date).diff(dayjs(dates[i]), "month") === 1);
  if (monthly) return { recurrence: "monthly" };
  const yearly = dates.slice(1).every((date, i) => dayjs(date).diff(dayjs(dates[i]), "year") === 1);
  if (yearly) return { recurrence: "yearly" };
  return null;
}

function recurrenceCadenceDays(recurrence: Recurrence, stepDays?: number): number {
  if (stepDays && stepDays > 0) return stepDays;
  if (recurrence === "daily") return 1;
  if (recurrence === "weekly") return 7;
  if (recurrence === "biweekly") return 14;
  if (recurrence === "monthly") return 31;
  if (recurrence === "yearly") return 366;
  return 7;
}

function buildDeviceSeriesGroups(deviceEvents: DeviceEvent[], toMs: number): DeviceSeriesGroup[] {
  // Group both timed AND all-day occurrences. Recurring all-day events (birthdays, weekly
  // bin day, monthly rent, anniversaries) were previously dropped from grouping, so their
  // recurrence was never saved — the device just spat out one loose occurrence per date.
  const bySeries = new Map<string, DeviceEvent[]>();
  for (const d of deviceEvents) {
    if (d.isDetached) continue;
    const ad = coerceDeviceAllDay(d);
    const key = [
      d.nativeId,
      normTitle(d.title),
      ad ? "allday" : d.start,
      ad ? "allday" : d.end,
      (d.location || "").trim().toLowerCase(),
    ].join("|");
    bySeries.set(key, [...(bySeries.get(key) || []), d]);
  }
  const groups: DeviceSeriesGroup[] = [];
  for (const events of bySeries.values()) {
    const allDay = coerceDeviceAllDay(events[0]);
    const byDate = new Map<string, DeviceEvent>();
    for (const d of events) if (!byDate.has(d.date)) byDate.set(d.date, d);
    const sorted = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    const cadence = inferDeviceSeriesCadence(sorted.map((d) => d.date));
    if (!cadence) continue;
    // A single multi-day all-day span (e.g. a 3-day trip) flattens to consecutive days that
    // look exactly like a "daily" series. Only accept all-day series at weekly+ cadence,
    // which a contiguous span can never produce — so we never mistake one trip for a daily repeat.
    if (allDay && cadence.recurrence === "daily") continue;
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const reachesWindowEdge = dayjs(toMs).startOf("day").diff(dayjs(last.date).startOf("day"), "day") <= recurrenceCadenceDays(cadence.recurrence, cadence.recurrenceStepDays) + 1;
    groups.push({
      first,
      events: sorted,
      recurrence: cadence.recurrence,
      recurrenceStepDays: cadence.recurrenceStepDays,
      recurrenceEnd: reachesWindowEdge ? undefined : last.date,
      allDay,
      deviceSyncIds: Object.fromEntries(sorted.map((d) => [d.date, syncKey(d.nativeId, d)])),
    });
  }
  return groups;
}

/** Events the user owns that aren't already on the OS calendar — i.e. what a sync would export.
 *  Excludes device-origin mirrors, reminders, cancelled, and anything already linked. Drives the
 *  discovery nudge's "is there anything worth syncing yet?" gate. */
export function countPushableEvents(events: SchedEvent[]): number {
  return events.filter(
    (e) => e.origin !== "device" && !e.reminder && !e.cancelled && !e.extId && !Object.keys(e.deviceSyncIds || {}).length,
  ).length;
}

// ── Discovery-nudge cadence: found often enough to matter, capped so it never nags. ──
export const CAL_NUDGE_GAP_MS = 5 * 24 * 60 * 60 * 1000; // at most once every 5 days
export const CAL_NUDGE_MAX = 3; // …and never more than 3 times total
export const CAL_NUDGE_PUSHABLE_MIN = 3; // only once there's enough on the schedule to be worth syncing

/**
 * Pure eligibility for the "turn on sync?" nudge. The HARD rule the product cares about most:
 * never prompt someone who already turned sync on (`prefs.enabled`). Also silent after opt-out,
 * once the cap/cooldown is hit, on web, before onboarding, or with nothing worth syncing. Kept
 * pure + exported so every branch is unit-tested without needing to mount React.
 */
export function calendarSyncNudgeEligible(args: {
  prefs: Pick<CalendarSyncPrefs, "enabled" | "nudgeOptOut" | "nudgeCount" | "nudgeLastAt">;
  supported: boolean;
  onboarded: boolean;
  pushable: number;
  now?: number;
}): boolean {
  const now = args.now ?? Date.now();
  return (
    args.supported &&
    args.onboarded &&
    !args.prefs.enabled && // ← already on in Settings ⇒ never nag
    !args.prefs.nudgeOptOut &&
    (args.prefs.nudgeCount || 0) < CAL_NUDGE_MAX &&
    now - (args.prefs.nudgeLastAt || 0) >= CAL_NUDGE_GAP_MS &&
    args.pushable >= CAL_NUDGE_PUSHABLE_MIN
  );
}

type MirrorInstance = { date: string; start?: string; end?: string; allDay?: boolean; title?: string };

/**
 * One-shot export of ONE event/occurrence to the OS calendar, WITHOUT enabling ongoing sync —
 * the "Just this event" choice. Always a single native write (bounded, no lag, even for a daily
 * series): a recurring event mirrors only the tapped occurrence (linked under that date in
 * `deviceSyncIds`); a one-off mirrors itself (linked via `extId`). The link matches what a full
 * sync would set, so later enabling "sync everything" recognizes it and never duplicates.
 *
 * Returns { pushed } (0 if already linked / native write refused) or null when it can't run at
 * all (web / not entitled / access denied / not an OS-calendar event). Entitlement is re-checked
 * here, so even a stale UI can never push for a non-subscriber.
 */
export async function mirrorEventToDevice(eventId: string, occurrence?: MirrorInstance): Promise<{ pushed: number } | null> {
  const result = await runSyncTransaction("calendar:mirror-one", () => mirrorEventToDeviceUnsafe(eventId, occurrence));
  if (result?.pushed) trackCalendarAnalytics("calendar_sync_event_added", { scope: "one", pushed: result.pushed });
  return result;
}

async function mirrorEventToDeviceUnsafe(eventId: string, occurrence?: MirrorInstance): Promise<{ pushed: number } | null> {
  const st = useStore.getState();
  if (!TIERS[st.tier].limits.calendarSync) return null; // entitlement gate — not just the UI
  if (!calendarDevice.calendarPlatformSupported()) return null;
  const base = st.events.find((e) => e.id === eventId)
    || Object.values(st.sharedEvents).find((e) => e.id === eventId);
  if (!base || base.cancelled) return null;
  if (isReceivedSharedProjection(base)
    && !isSharedOwnerSelectedForDeviceCalendar(base.shareOwnerUid, st.calendarSync.sharedOwnerUids)) {
    return { pushed: 0 };
  }
  if (base.origin === "device") return { pushed: 0 }; // already lives on the device calendar
  if (base.reminder) return null; // reminders are local-notification items, not OS calendar blocks

  const recurring = isRecurringEvent(base);
  // The exact instance to mirror: the tapped occurrence for a series, else the event itself.
  const inst: SchedEvent = recurring && occurrence ? { ...base, ...occurrence } : base;

  // Already linked (this instance)? Nothing to do — keeps repeat taps idempotent.
  if (recurring ? !!base.deviceSyncIds?.[inst.date] : !!base.extId) return { pushed: 0 };

  const ok = await ensureCalendarSyncAccess("event_calendar_sync", "single_event");
  if (!ok) return null;

  // The revision we're about to mirror. If the user edits the event during the native write
  // (the createDeviceEvent await crosses the bridge for hundreds of ms), acknowledgeDeviceWrite
  // below keeps it deviceDirty so that pending edit still pushes out — instead of us falsely
  // marking it clean and letting the next pull revert the edit. Same discipline as the engine push.
  const sentRevision = base.deviceLocalRevision;
  const { startMs, endMs } = timeBounds(inst);
  const color = localDeviceColor(inst);
  const nativeId = await calendarDevice.createDeviceEvent({
    title: deviceTitle(inst), startMs, endMs, allDay: inst.allDay, location: inst.location, notes: deviceNotes(inst), color, calendarColor: color,
    ...(isReceivedSharedProjection(inst) ? { calendarKind: "shared" as const } : {}),
    ...(isReceivedSharedProjection(inst) ? selectedSharedCalendar() : {}),
  });
  if (!nativeId) return { pushed: 0 };

  const key = syncKey(nativeId, inst);
  const latest = isReceivedSharedProjection(base)
    ? latestSharedProjection(base)
    : useStore.getState().events.find((e) => e.id === eventId);
  if (!latest) {
    // Deleted mid-flight — remove the orphan we just created rather than leave a ghost behind.
    if (await calendarDevice.deleteDeviceEvent(nativeId, "this")) rememberRoundTrip(inst, { nativeId, eventId, action: "deleted" });
    return { pushed: 0 };
  }
  // Baseline is the content we actually wrote to the device (the snapshot), not `latest` —
  // if a concurrent edit changed `latest`, that edit is unsynced and must stay pending.
  const patch = recurring
    ? {
        deviceSyncIds: { ...(latest.deviceSyncIds || {}), [inst.date]: key },
        deviceRemoteModifiedAt: Date.now(),
        deviceSyncBaseline: syncContentSignature(base),
      }
    : {
        extId: key,
        deviceRemoteModifiedAt: Date.now(),
        deviceSyncBaseline: syncContentSignature(base),
      };
  if (isReceivedSharedProjection(base)) acknowledgeSharedDeviceWrite(base, sentRevision, patch);
  else acknowledgeDeviceWrite(eventId, sentRevision, patch);
  rememberRoundTrip(inst, { nativeId, eventId, action: "pushed" });
  await calendarDevice.commitCalendarChanges();
  syncLog("cal.mirrorOne", { eventId, recurring, date: inst.date });
  return { pushed: 1 };
}

/**
 * Turn on ongoing two-way sync in one step (the "Keep everything in sync" / nudge path):
 * confirm access, flip the master toggle on permanently, and run a full sync now. The
 * CalendarSyncController then keeps it fresh. Returns false if not entitled or access denied.
 */
export async function enableFullCalendarSync(source: CalendarSyncSource = "event_calendar_sync"): Promise<boolean> {
  const st = useStore.getState();
  trackCalendarSyncEvent("calendar_sync_enable_started", source, { tier: st.tier, scope: "full" });
  if (!TIERS[st.tier].limits.calendarSync) {
    trackCalendarSyncEvent("calendar_sync_enable_failed", source, { reason: "tier_locked", scope: "full" });
    return false;
  }
  if (calendarDevice.calendarPlatformSupported()) {
    const ok = await ensureCalendarSyncAccess(source, "full");
    if (!ok) {
      trackCalendarSyncEvent("calendar_sync_enable_failed", source, { reason: "access_denied", scope: "full" });
      return false;
    }
  }
  useStore.getState().setCalendarSync({ enabled: true, auto: true });
  await runCalendarSync({ force: true, reason: "manual" });
  trackCalendarSyncEvent("calendar_sync_enabled", source, { tier: st.tier, auto: true, scope: "full" });
  return true;
}

/**
 * Reverse-discovery count: how many events already sitting in the OS calendar are NOT shown in
 * the app yet — the concrete "you're missing N events" hook for the sync nudge. Returns null
 * (never a number) when it can't answer without side effects: web, or — importantly — when
 * calendar access hasn't been granted. It never requests permission just to produce a count.
 */
export async function countDeviceEventsMissingFromApp(): Promise<number | null> {
  if (!calendarDevice.calendarPlatformSupported()) return null;
  if (!(await calendarDevice.hasCalendarAccess())) return null; // never prompt merely to count
  const now = dayjs();
  const fromMs = now.subtract(PULL_BACK_DAYS, "day").startOf("day").valueOf();
  const toMs = now.add(PULL_FWD_DAYS, "day").endOf("day").valueOf();
  const deviceEvents = await calendarDevice.listDeviceEvents(fromMs, toMs);
  if (!deviceEvents) return null;
  const held = new Set<string>();
  for (const e of useStore.getState().events) {
    if (e.cancelled) continue;
    if (e.recurrence && e.recurrence !== "none") {
      for (const occ of expandEvents([e], dayjs(fromMs), dayjs(toMs))) held.add(contentSig(occ));
    } else {
      held.add(contentSig(e));
    }
  }
  const missing = new Set<string>();
  for (const d of deviceEvents) {
    const sig = contentSig({ ...d, allDay: coerceDeviceAllDay(d) });
    if (!held.has(sig)) missing.add(sig);
  }
  return missing.size;
}

/**
 * Two-way sync between the app and the OS calendar.
 *  PULL: each device occurrence → one local mirror, keyed by `syncKey`.
 *  PUSH: in-app events the user owns → device (create / update / delete).
 * Returns counts, or null if sync isn't enabled / available / permitted.
 */
export async function runCalendarSync(
  opts?: { force?: boolean; reason?: "user-edit" | "manual" | "permission" },
): Promise<{ pulled: number; pushed: number; deviceDupsRemoved: number } | null> {
  const reason = opts?.reason || "auto";
  try {
    const result = await runSyncTransaction(`calendar:${reason}`, () => runCalendarSyncUnsafe(opts));
    if (result && (result.pulled > 0 || result.pushed > 0 || result.deviceDupsRemoved > 0)) {
      const source: CalendarSyncSource = reason === "permission" ? "permission_prompt" : reason === "manual" ? "settings" : "background";
      trackCalendarSyncEvent("calendar_sync_changes_delivered", source, {
        reason,
        pulled: result.pulled,
        pushed: result.pushed,
        duplicatesRemoved: result.deviceDupsRemoved,
      });
    }
    // Automatic reconciliation can run often; only report user initiated or
    // forced runs so telemetry remains useful and low noise.
    if (result && (opts?.force || opts?.reason === "manual" || opts?.reason === "permission")) {
      trackCalendarAnalytics("calendar_sync_run_completed", {
        reason,
        pulled: result.pulled,
        pushed: result.pushed,
        duplicatesRemoved: result.deviceDupsRemoved,
      });
    }
    return result;
  } catch (error) {
    if (opts?.force || opts?.reason === "manual" || opts?.reason === "permission") {
      trackCalendarAnalytics("calendar_sync_run_failed", { reason });
    }
    throw error;
  }
}

async function runCalendarSyncUnsafe(
  opts?: { force?: boolean; reason?: "user-edit" | "manual" | "permission" },
): Promise<{ pulled: number; pushed: number; deviceDupsRemoved: number } | null> {
  if (_running && Date.now() - _runStartedAt < RUN_BUDGET_MS + 10000) {
    syncLog("cal.skip.running");
    return null;
  }
  if (!opts?.force && Date.now() - _lastRunAt < MIN_AUTO_GAP_MS) {
    syncLog("cal.skip.cooldown", { sinceMs: Date.now() - _lastRunAt });
    return null;
  }
  const st = useStore.getState();
  if (st.calendarMatchUndo) return null;
  if (!opts?.force && !st.calendarSync.enabled) return null;
  if (!TIERS[st.tier].limits.calendarSync) return null; // entitlement revoked → no sync
  if (!calendarDevice.calendarPlatformSupported()) return null;

  _running = true;
  reportCalendarSyncStatus("running");
  _runStartedAt = Date.now();
  _lastRunAt = _runStartedAt;
  syncLog("cal.run.start", { force: !!opts?.force, reason: opts?.reason, events: st.events.length });
  const deadline = _runStartedAt + RUN_BUDGET_MS;
  activeRoundTripLedger = readRoundTripLedger();
  try {
    const accessSource: CalendarSyncSource = opts?.reason === "permission" ? "permission_prompt" : opts?.reason === "manual" ? "settings" : "background";
    const ok = await ensureCalendarSyncAccess(accessSource, "full");
    if (!ok) return null;

    const now = dayjs();
    const fromMs = now.subtract(PULL_BACK_DAYS, "day").startOf("day").valueOf();
    const toMs = now.add(PULL_FWD_DAYS, "day").endOf("day").valueOf();

    // Idempotent heal of duplicate calendar/import copies a previous build may have left behind.
    // The repair keeps the richer/local event, adopts device sync ids, and normalizes full-day
    // 00:00-23:59 style items into all-day events.
    const before = useStore.getState().events.length;
    useStore.getState().dedupeContentEvents();
    const healed = before - useStore.getState().events.length;
    let repairedCount = Math.max(0, healed);
    if (healed > 0) syncLog("cal.heal", { removed: healed });

    // ── PULL: reconcile device occurrences → local mirrors, purely by identity.
    let listedDeviceEvents = await calendarDevice.listDeviceEvents(fromMs, toMs);
    if (!listedDeviceEvents) {
      syncLog("cal.abort.readFailed");
      return null;
    }
    let deletionReadReliable = true;
    const initiallySeenNativeIds = new Set(listedDeviceEvents.map((event) => event.nativeId));
    const missingLinkedNativeIds = new Set<string>();
    for (const event of useStore.getState().events) {
      for (const key of [event.extId, ...Object.values(event.deviceSyncIds || {})]) {
        const nativeId = nativeIdFromSyncKey(key);
        const linkedDate = dateFromSyncKey(key);
        if (!nativeId || !linkedDate || !dateInSyncWindow(linkedDate, fromMs, toMs) || initiallySeenNativeIds.has(nativeId)) continue;
        missingLinkedNativeIds.add(nativeId);
      }
    }
    if (missingLinkedNativeIds.size) {
      const broadEvents = await calendarDevice.listDeviceEvents(
        now.subtract(MISSING_LINK_LOOKUP_BACK_DAYS, "day").startOf("day").valueOf(),
        now.add(MISSING_LINK_LOOKUP_FWD_DAYS, "day").endOf("day").valueOf(),
      );
      if (!broadEvents) {
        // A failed confirmation read must never be interpreted as user deletion.
        deletionReadReliable = false;
        syncLog("cal.missing.confirmFailed", { count: missingLinkedNativeIds.size });
      } else {
        const existingKeys = new Set(listedDeviceEvents.map((event) => syncKey(event.nativeId, event)));
        const recovered = broadEvents.filter((event) => missingLinkedNativeIds.has(event.nativeId) && !existingKeys.has(syncKey(event.nativeId, event)));
        if (recovered.length) {
          listedDeviceEvents = [...listedDeviceEvents, ...recovered];
          syncLog("cal.missing.recovered", { count: recovered.length });
        }
      }
    }
    const nowMs = Date.now();
    const deletedNativeIds = new Set(
      readRoundTripLedger(nowMs)
        .filter((claim) => claim.action === "deleted" && claim.nativeId && nowMs - claim.ts <= DELETED_NATIVE_TTL_MS)
        .map((claim) => claim.nativeId as string),
    );
    const deviceEvents = listedDeviceEvents.filter((event) => !deletedNativeIds.has(event.nativeId));
    if (deviceEvents.length !== listedDeviceEvents.length) {
      syncLog("cal.skip.staleDeleted", { count: listedDeviceEvents.length - deviceEvents.length });
    }
    const deviceKeys = new Set(deviceEvents.map((d) => syncKey(d.nativeId, d)));
    const seenNativeIds = new Set(deviceEvents.map((d) => d.nativeId));
    const deviceNativeDates = new Set(deviceEvents.map((d) => `${d.nativeId}|${d.date}`));
    // Restore identity before indexing mirrors. In particular, a recipient's accepted share
    // may coexist with an old Apple import. Match expanded dates, never only the series anchor.
    const adoptedKeys = new Set<string>();
    const beforeIdentityRepair = useStore.getState().events.length;
    const reviewNativeIds = new Set<string>();
    const reviewEventIds = new Set<string>();
    const candidates = [
      ...useStore.getState().events.filter((event) => event.origin !== "device" && !isReceivedSharedProjection(event)),
      ...canonicalSharedDeviceProjections(),
    ].filter((event) => !event.cancelled && !event.deviceDeletePending);
    for (const d of deviceEvents) {
      const key = syncKey(d.nativeId, d);
      const keptSeparate = useStore.getState().dismissedMatchKeys.some((pair) => pair.endsWith(`|${d.nativeId}`));
      const matching = candidates.flatMap((snapshot) => {
        const current = isReceivedSharedProjection(snapshot)
          ? latestSharedProjection(snapshot)
          : useStore.getState().events.find((event) => event.id === snapshot.id);
        if (!current) return [];
        const marker = deviceEventHasOwnedMarker(d, current)
          || (isReceivedSharedProjection(current) && deviceEventHasSharedMarker(d, current));
        if (keptSeparate && !marker) return [];
        const historyMatch = matchesCalendarHistory(current, d, occurrenceOn);
        const occurrence = occurrenceOn(current, d.date) || ((marker || historyMatch) && !isRecurringEvent(current) ? { ...current, date: d.date } : undefined);
        if (!occurrence) return [];
        const linkedId = nativeIdFromSyncKey(occurrenceLink(current, d.date));
        if (linkedId && seenNativeIds.has(linkedId) && linkedId !== d.nativeId) return [];
        if (useStore.getState().dismissedMatchKeys.includes(`${current.id}|${d.nativeId}`)) return [];
        return marker || looksLikeSame(occurrence, d) ? [{ current, occurrence, marker, linkedId }] : [];
      });
      const marked = matching.filter((match) => match.marker);
      let matches = marked.length ? marked : matching;
      if (marked.length === 1 && marked[0].linkedId) {
        const owner = marked[0];
        // A marker can rename/reidentify an already shared native link. Carry its
        // retained aliases along, even when their old titles no longer match.
        // Combining alone is NOT proof that two distinct native events are one.
        const aliases = candidates.flatMap((snapshot) => {
          const current = isReceivedSharedProjection(snapshot) ? latestSharedProjection(snapshot)
            : useStore.getState().events.find((event) => event.id === snapshot.id);
          if (!current || current.id === owner.current.id
            || !areCombined(useStore.getState().eventCombinations, owner.current, current, d.date)
            || nativeIdFromSyncKey(occurrenceLink(current, d.date)) !== owner.linkedId) return [];
          const occurrence = occurrenceOn(current, d.date);
          return occurrence ? [{ current, occurrence, marker: false, linkedId: owner.linkedId }] : [];
        });
        matches = [...marked, ...aliases];
      }
      const combinedMatches = matches.length > 1 && matches.every((match) => match.current.id === matches[0].current.id
        || areCombined(useStore.getState().eventCombinations, matches[0].current, match.current, d.date));
      if (combinedMatches && (marked.length === 1 || deviceEvents.filter((other) => other.date === d.date && looksLikeSame(matches[0].occurrence, other)).length === 1)) {
        // A confirmed identity or unique matching native occurrence backs the group. Restore every original link;
        // do not choose a winner, replace titles, or manufacture a third event.
        let rebound = false;
        for (const match of matches) {
          if (match.linkedId === d.nativeId) continue;
          rebound = true;
          updateCalendarLink(match.current, {
            ...(isRecurringEvent(match.current) ? { deviceSyncIds: { ...match.current.deviceSyncIds, [d.date]: key } } : { extId: key }),
            deviceDirty: !!match.current.deviceDirty,
            ...(!match.marker ? { deviceSyncBaseline: syncContentSignature({ ...d, allDay: coerceDeviceAllDay(d), color: deviceEventColor(d) }) } : {}),
          });
        }
        if (rebound) adoptedKeys.add(key);
        continue;
      }
      if (matches.length !== 1) {
        if (matches.length > 1) {
          reviewNativeIds.add(d.nativeId);
          matches.forEach((match) => reviewEventIds.add(match.current.id));
        }
        continue;
      }
      const { current, occurrence, marker, linkedId } = matches[0];
      // Do not let one look-alike take an event already owned by a different Fasti record.
      if (candidates.some((event) => event !== current && event.id !== current.id &&
        nativeIdFromSyncKey(occurrenceLink(event, d.date)) === d.nativeId)) continue;
      if (!marker && linkedId !== d.nativeId && deviceEvents.filter((other) => other.date === d.date && looksLikeSame(occurrence, other)).length !== 1) {
        reviewNativeIds.add(d.nativeId);
        reviewEventIds.add(current.id);
        continue;
      }
      if (linkedId !== d.nativeId) {
        const patch = isRecurringEvent(current)
          ? { deviceSyncIds: { ...(current.deviceSyncIds || {}), [d.date]: key } }
          : { extId: key };
        updateCalendarLink(current, {
          ...patch,
          deviceRemoteModifiedAt: d.modifiedAt ?? current.deviceRemoteModifiedAt,
          ...(!marker ? { deviceSyncBaseline: syncContentSignature({ ...d, allDay: coerceDeviceAllDay(d), color: deviceEventColor(d) }) } : {}),
          deviceDirty: !!current.deviceDirty || matchesCalendarHistory(current, d, occurrenceOn) || staleFastiRevision(current, d),
        });
        if (!marker) adoptedKeys.add(key);
      }
      const latest = isReceivedSharedProjection(current) ? latestSharedProjection(current)
        : useStore.getState().events.find((event) => event.id === current.id);
      if (latest) removeStaleDeviceTwins(latest, deviceEvents, deletionReadReliable);
    }
    repairedCount += Math.max(0, beforeIdentityRepair - useStore.getState().events.length);
    const syncState = useStore.getState();
    const events = [...syncState.events, ...Object.values(syncState.sharedEvents)];
    const excludedDeviceLinks = excludedDeviceLinksByEvent(events);

    // Index every native key the app already holds (a mirror's extId, or a recurring app
    // event's per-occurrence deviceSyncIds), so a known occurrence is recognized, never re-added.
    const byKey = new Map<string, SchedEvent>();
    const byNativeId = new Map<string, SchedEvent>();
    for (const e of [...events].sort((a, b) => Number(!!b.combinationNativeSource) - Number(!!a.combinationNativeSource)
      || Number(a.origin === "device") - Number(b.origin === "device"))) {
      for (const k of [e.extId, ...Object.values(e.deviceSyncIds || {})]) {
        if (!k) continue;
        if (!byKey.has(k)) byKey.set(k, e);
        const nativeId = nativeIdFromSyncKey(k);
        if (nativeId && !byNativeId.has(nativeId)) byNativeId.set(nativeId, e);
      }
    }
    // Content the app ALREADY shows (own events + every in-window occurrence of recurring
    // events). A device occurrence matching this is never mirrored — that's how the user's own
    // imported class and its device copy don't both appear. Add-only: nothing here removes.
    const heldSigs = new Set<string>();
    const heldAllDayTitles = new Set<string>();
    for (const e of events) {
      if (e.cancelled) continue;
      if (e.recurrence && e.recurrence !== "none") {
        for (const occ of expandEvents([e], dayjs(fromMs), dayjs(toMs))) {
          heldSigs.add(contentSig(occ));
          if (occ.allDay) heldAllDayTitles.add(dayTitleSig(occ));
        }
      } else {
        heldSigs.add(contentSig(e));
        if (e.allDay) heldAllDayTitles.add(dayTitleSig(e));
      }
    }
    const deviceAllDayTitles = new Set(
      deviceEvents
        .filter((d) => coerceDeviceAllDay(d))
        .map((d) => dayTitleSig(d)),
    );

    const claimedTwins = new Set<string>();
    const toAdd: Omit<SchedEvent, "id">[] = [];
    const seriesGroups = buildDeviceSeriesGroups(deviceEvents, toMs).filter((group) => {
      const owners = group.events.map((d) => byKey.get(syncKey(d.nativeId, d))).filter(Boolean) as SchedEvent[];
      return new Set(owners.map((event) => event.id)).size <= 1 && owners.every(isRecurringEvent);
    });
    const groupedDeviceKeys = new Set(seriesGroups.flatMap((group) => group.events.map((d) => syncKey(d.nativeId, d))));

    for (const group of seriesGroups) {
      const first = group.first;
      const existing =
        group.events.map((d) => byKey.get(syncKey(d.nativeId, d))).find(Boolean) ||
        byNativeId.get(first.nativeId) ||
        null;

      if (existing && isReceivedSharedProjection(existing)) {
        const nextIds = { ...(existing.deviceSyncIds || {}), ...group.deviceSyncIds };
        updateSharedDeviceState(existing, { extId: undefined, deviceSyncIds: nextIds });
        for (const d of group.events) {
          const key = syncKey(d.nativeId, d);
          byKey.set(key, existing);
          byNativeId.set(d.nativeId, existing);
          rememberRoundTrip({ date: d.date, title: d.title, start: d.start, allDay: group.allDay }, { nativeId: d.nativeId, eventId: existing.id, action: "updated" });
        }
        continue;
      }

      const basePatch = (target: SchedEvent): Partial<SchedEvent> => {
        // A pending local edit (deviceDirty) must win over the device, even for device-origin
        // series. Previously device-origin events were ALWAYS mirrored, so editing a recurring
        // device event (e.g. to all-day) was reverted on the next pull. When dirty, we skip
        // mirroring the device fields AND keep the dirty flag so the edit still pushes out.
        const remoteModifiedAt = newestDeviceModifiedAt(group.events);
        const firstColorState = deviceEventColorState(first);
        const firstColor = firstColorState.color;
        const remoteSignature = syncContentSignature({
          ...first,
          allDay: group.allDay,
          color: firstColor,
          recurrence: group.recurrence,
          recurrenceStepDays: group.recurrenceStepDays,
          recurrenceEnd: group.recurrenceEnd,
        });
        const retroactiveLocalColor = shouldRetroactivelyPushLocalColor(target, firstColorState, remoteModifiedAt);
        const observedChange = hasObservedSeriesChange(target, group.events);
        const staleRevision = group.events.some((d) => staleFastiRevision(target, d));
        const safeToMirrorFields = !staleRevision && !group.events.some((d) => adoptedKeys.has(syncKey(d.nativeId, d)))
          && observedChange !== false && ((observedChange === true && !target.deviceDirty) || deviceEditWins(target, remoteModifiedAt, remoteSignature));
        const changedNativeRevision = safeToMirrorFields && remoteSignature !== target.deviceSyncBaseline;
        const deviceSyncIds = withoutExcludedDeviceSyncIds(target, { ...(target.deviceSyncIds || {}), ...group.deviceSyncIds });
        const preserveLocalCadence = !safeToMirrorFields || (isRecurringEvent(target) && hasLinkedOccurrenceMissingFromGroup(target, group.deviceSyncIds, fromMs, toMs));
        return {
          ...(safeToMirrorFields ? {
            title: first.title,
            category: target.category,
            // Reading a later portion of a series must not erase its historical anchor.
            date: isRecurringEvent(target) && target.date < first.date ? target.date : first.date,
            start: first.start,
            end: first.end,
            allDay: group.allDay,
            reminder: false,
            cancelled: false,
            ...calendarDescriptionPatch(target, first),
            ...(firstColorState.known && !retroactiveLocalColor ? { color: firstColor } : {}),
            deviceDirty: changedNativeRevision && deviceEventHasOwnedMarker(first, target),
            ...(changedNativeRevision ? {
              calendarEditedAt: Math.max(Date.now(), (target.calendarEditedAt || 0) + 1),
              calendarIdentityHistory: mergeCalendarHistory(target.calendarIdentityHistory, [calendarIdentityVersion(target)]),
            } : {}),
            deviceLocalEditAt: undefined,
            deviceRemoteModifiedAt: remoteModifiedAt ?? target.deviceRemoteModifiedAt,
            deviceSyncBaseline: remoteSignature,
          } : {}),
          recurrence: preserveLocalCadence ? target.recurrence : group.recurrence,
          recurrenceStepDays: preserveLocalCadence ? target.recurrenceStepDays : group.recurrenceStepDays,
          recurrenceEnd: preserveLocalCadence ? target.recurrenceEnd : group.recurrenceEnd,
          extId: undefined,
          deviceSyncIds,
          deviceObservedContent: observeDeviceContent(target, group.events),
          ...(target.origin === "device" ? { origin: "device" as const, importLabel: "Device calendar" } : {}),
          ...(!safeToMirrorFields ? { deviceDirty: !!target.deviceDirty || staleRevision } : {}),
          ...(!target.deviceDirty && group.events.some((d) => adoptedKeys.has(syncKey(d.nativeId, d)))
            ? { deviceSyncBaseline: remoteSignature } : {}),
          ...(retroactiveLocalColor ? retroactiveColorDirtyPatch(target) : {}),
        };
      };

      const adoptSeries = (target: SchedEvent, action: RoundTripAction) => {
        if (isReceivedSharedProjection(target)) {
          updateSharedDeviceState(target, { deviceSyncIds: { ...(target.deviceSyncIds || {}), ...group.deviceSyncIds } });
        } else useStore.getState().updateEvent(target.id, basePatch(target));
        const excludedDates = new Set(target.exDates || []);
        for (const d of group.events) {
          if (excludedDates.has(d.date)) {
            rememberRoundTrip({ date: d.date, title: d.title, start: d.start, allDay: group.allDay }, { nativeId: d.nativeId, eventId: target.id, action: "skipped" });
            continue;
          }
          const K = syncKey(d.nativeId, d);
          byKey.set(K, target);
          byNativeId.set(d.nativeId, target);
          heldSigs.add(contentSig({ ...d, allDay: group.allDay }));
          rememberRoundTrip({ date: d.date, title: d.title, start: d.start, allDay: group.allDay }, { nativeId: d.nativeId, eventId: target.id, action });
        }
        const latest = isReceivedSharedProjection(target) ? latestSharedProjection(target)
          : useStore.getState().events.find((event) => event.id === target.id);
        if (latest) removeStaleDeviceTwins(latest, deviceEvents, deletionReadReliable);
      };

      if (existing && existing.id !== "__pending__") {
        adoptSeries(existing, existing.origin === "device" ? "pulled" : "adopted");
        continue;
      }

      const seriesTwins = events.filter((x) =>
        !claimedTwins.has(x.id) &&
        !x.cancelled &&
        !x.deviceDeletePending &&
        !useStore.getState().dismissedMatchKeys.includes(`${x.id}|${first.nativeId}`) &&
        nativeIdsOf(x).every((id) => !seenNativeIds.has(id)) &&
        looksLikeSame(occurrenceOn(x, first.date) || x, first) &&
        ((x.recurrence && x.recurrence !== "none") || !x.origin),
      );
      const twin = !reviewNativeIds.has(first.nativeId) && seriesTwins.length === 1 ? seriesTwins[0] : undefined;
      if (twin) {
        claimedTwins.add(twin.id);
        adoptSeries(twin, "adopted");
        syncLog("cal.series.adopt", { eventId: twin.id, nativeId: first.nativeId, count: group.events.length });
        continue;
      }

      if (group.events.every((d) => !reviewNativeIds.has(d.nativeId) && heldSigs.has(contentSig({ ...d, allDay: group.allDay })))) {
        for (const d of group.events) {
          rememberRoundTrip({ date: d.date, title: d.title, start: d.start, allDay: group.allDay }, { nativeId: d.nativeId, action: "skipped" });
        }
        continue;
      }

      for (const d of group.events) {
        const K = syncKey(d.nativeId, d);
        byKey.set(K, { id: "__pending__" } as SchedEvent);
        heldSigs.add(contentSig({ ...d, allDay: group.allDay }));
      }
      const firstColor = deviceEventColor(first);
      toAdd.push({
        title: first.title,
        category: inferCategory(first.title) ?? "personal",
        date: first.date,
        start: first.start,
        end: first.end,
        allDay: group.allDay,
        location: first.location || "",
        room: roomFromDeviceNotes(first.notes),
        notes: stripDeviceFooter(first.notes),
        ...(firstColor ? { color: firstColor } : {}),
        recurrence: group.recurrence,
        recurrenceStepDays: group.recurrenceStepDays,
        recurrenceEnd: group.recurrenceEnd,
        deviceSyncIds: group.deviceSyncIds,
        deviceRemoteModifiedAt: newestDeviceModifiedAt(group.events),
        deviceSyncBaseline: syncContentSignature({
          ...first,
          allDay: group.allDay,
          color: firstColor,
          recurrence: group.recurrence,
          recurrenceStepDays: group.recurrenceStepDays,
          recurrenceEnd: group.recurrenceEnd,
        }),
        origin: "device",
        importLabel: "Device calendar",
      });
      syncLog("cal.series.pull", { nativeId: first.nativeId, recurrence: group.recurrence, count: group.events.length });
    }

    for (const d of deviceEvents) {
      const K = syncKey(d.nativeId, d);
      if (groupedDeviceKeys.has(K)) continue;
      const dAllDay = coerceDeviceAllDay(d);
      const hit = byKey.get(K) || byNativeId.get(d.nativeId);
      if (hit && isRecurringEvent(hit) && hit.exDates?.includes(d.date)) {
        rememberRoundTrip({ date: d.date, title: d.title, start: d.start, allDay: dAllDay }, { nativeId: d.nativeId, eventId: hit.id, action: "skipped" });
        syncLog("cal.skip.exDate", { nativeId: d.nativeId, eventId: hit.id, date: d.date });
        continue;
      }
      const suppressedByAllDayCompanion = hasAllDayCompanion(d, dAllDay, heldAllDayTitles, deviceAllDayTitles);
      // Never delete an event with a pending local edit. When the user converts THIS event to
      // all-day, its own now-all-day copy registers as a "companion" of the still-timed device
      // occurrence — without this guard the suppression would self-delete the user's change
      // before it can be pushed out.
      if (suppressedByAllDayCompanion && hit?.origin === "device" && !hit.deviceDirty) {
        useStore.getState().deleteEvent(hit.id, { localOnly: true });
        rememberRoundTrip({ date: d.date, title: d.title, start: d.start, allDay: dAllDay }, { nativeId: d.nativeId, eventId: hit.id, action: "skipped" });
        syncLog("cal.skip.timedAllDayTwin", { nativeId: d.nativeId, title: d.title, date: d.date });
        continue;
      }
      if (hit) {
        if (isReceivedSharedProjection(hit)) {
          if (isRecurringEvent(hit)) {
            updateSharedDeviceState(hit, { deviceSyncIds: { ...(hit.deviceSyncIds || {}), [d.date]: K } });
          } else {
            updateSharedDeviceState(hit, { extId: K });
          }
          rememberRoundTrip({ date: d.date, title: d.title, start: d.start, allDay: dAllDay }, { nativeId: d.nativeId, eventId: hit.id, action: "updated" });
          byKey.set(K, hit);
          byNativeId.set(d.nativeId, hit);
          continue;
        }
        // Known occurrence. If the native calendar item moved, its start-based key changes; match
        // by native id too, then update the stored key instead of pulling a duplicate mirror.
        const patch: Partial<SchedEvent> = {};
        if (hit.recurrence && hit.recurrence !== "none") {
          if (hit.deviceSyncIds?.[d.date] !== K) patch.deviceSyncIds = { ...(hit.deviceSyncIds || {}), [d.date]: K };
        } else if (hit.extId !== K) {
          patch.extId = K;
        }

        // Mirror device-side edits when the device is the latest writer. A newer pending Fasti
        // edit stays dirty and pushes below; a newer native edit clears that pending write.
        const remoteColorState = deviceEventColorState(d);
        const remoteColor = remoteColorState.color;
        const remoteSignature = syncContentSignature({ ...d, allDay: dAllDay, color: remoteColor });
        const retroactiveLocalColor = shouldRetroactivelyPushLocalColor(hit, remoteColorState, d.modifiedAt);
        const staleRevision = staleFastiRevision(hit, d);
        const applyDeviceEdit = !staleRevision && !adoptedKeys.has(K) && deviceEditWins(hit, d.modifiedAt, remoteSignature);
        if (staleRevision) patch.deviceDirty = true;
        if (applyDeviceEdit && (!hit.recurrence || hit.recurrence === "none")) {
          const changed =
            hit.title !== d.title ||
            hit.date !== d.date ||
            hit.start !== d.start ||
            hit.end !== d.end ||
            !!hit.allDay !== dAllDay ||
            (hit.endDate || "") !== (d.endDate || "") ||
            !!hit.reminder ||
            !!hit.cancelled ||
            (hit.location || "") !== (d.location || "") ||
            (hit.notes || "") !== stripDeviceFooter(d.notes) ||
            (remoteColorState.known && !retroactiveLocalColor && normalizeEventColor(hit.color) !== remoteColor);
          if (changed) {
            Object.assign(patch, {
              title: d.title,
              category: hit.category,
              date: d.date,
              start: d.start,
              end: d.end,
              allDay: dAllDay,
              endDate: d.endDate,
              reminder: false,
              cancelled: false,
              ...calendarDescriptionPatch(hit, d),
              ...(remoteColorState.known && !retroactiveLocalColor ? { color: remoteColor } : {}),
              deviceDirty: !!hit.calendarEditedAt && deviceEventHasOwnedMarker(d, hit),
              calendarEditedAt: Math.max(Date.now(), (hit.calendarEditedAt || 0) + 1),
              calendarIdentityHistory: mergeCalendarHistory(hit.calendarIdentityHistory, [calendarIdentityVersion(hit)]),
              deviceLocalEditAt: undefined,
              deviceRemoteModifiedAt: d.modifiedAt ?? hit.deviceRemoteModifiedAt,
              deviceSyncBaseline: remoteSignature,
            } satisfies Partial<SchedEvent>);
          } else if (remoteSignature !== hit.deviceSyncBaseline || (d.modifiedAt && d.modifiedAt !== hit.deviceRemoteModifiedAt)) {
            Object.assign(patch, {
              deviceDirty: false,
              deviceLocalEditAt: undefined,
              deviceRemoteModifiedAt: d.modifiedAt ?? hit.deviceRemoteModifiedAt,
              deviceSyncBaseline: remoteSignature,
            } satisfies Partial<SchedEvent>);
          }
        }
        if (retroactiveLocalColor) {
          Object.assign(patch, retroactiveColorDirtyPatch(hit));
        }
        if (Object.keys(patch).length) useStore.getState().updateEvent(hit.id, patch);
        rememberRoundTrip(
          { date: d.date, title: d.title, start: d.start, allDay: dAllDay },
          { nativeId: d.nativeId, eventId: hit.id, action: hit.origin === "device" ? "pulled" : "updated" },
        );
        byKey.set(K, hit);
        byNativeId.set(d.nativeId, hit);
        continue;
      }

      const sig = contentSig({ date: d.date, title: d.title, start: d.start, allDay: dAllDay });

      const markerShared = Object.values(useStore.getState().sharedEvents)
        .find((event) => deviceEventHasSharedMarker(d, event));
      if (markerShared) {
        if (isRecurringEvent(markerShared)) {
          updateSharedDeviceState(markerShared, { deviceSyncIds: { ...(markerShared.deviceSyncIds || {}), [d.date]: K } });
        } else {
          updateSharedDeviceState(markerShared, { extId: K });
        }
        rememberRoundTrip({ date: d.date, title: d.title, start: d.start, allDay: dAllDay }, { nativeId: d.nativeId, eventId: markerShared.id, action: "adopted" });
        byKey.set(K, markerShared);
        byNativeId.set(d.nativeId, markerShared);
        continue;
      }

      if (suppressedByAllDayCompanion) {
        rememberRoundTrip({ date: d.date, title: d.title, start: d.start, allDay: dAllDay }, { nativeId: d.nativeId, action: "skipped" });
        syncLog("cal.skip.timedAllDayTwin", { nativeId: d.nativeId, title: d.title, date: d.date });
        continue;
      }

      // Round-trip guard: if a calendar item looks like something Fasti just pulled/adopted/
      // pushed, silently re-link it to that existing event instead of showing a second card.
      const roundTripTwin = reviewNativeIds.has(d.nativeId) ? null : findRoundTripTwin({ ...d, allDay: dAllDay }, events.filter((event) =>
        !event.deviceDeletePending &&
        !useStore.getState().dismissedMatchKeys.includes(`${event.id}|${d.nativeId}`) &&
        nativeIdsOf(event).every((id) => !seenNativeIds.has(id))), claimedTwins);
      if (roundTripTwin) {
        claimedTwins.add(roundTripTwin.id);
        if (roundTripTwin.recurrence && roundTripTwin.recurrence !== "none") {
          updateCalendarLink(roundTripTwin, {
            deviceSyncIds: { ...(roundTripTwin.deviceSyncIds || {}), [d.date]: K },
            deviceRemoteModifiedAt: d.modifiedAt ?? roundTripTwin.deviceRemoteModifiedAt,
            deviceSyncBaseline: syncContentSignature({ ...d, allDay: dAllDay, color: deviceEventColor(d) }),
            ...(roundTripTwin.deviceDirty ? {} : { deviceDirty: false }),
          });
        } else {
          updateCalendarLink(roundTripTwin, {
            extId: K,
            deviceRemoteModifiedAt: d.modifiedAt ?? roundTripTwin.deviceRemoteModifiedAt,
            deviceSyncBaseline: syncContentSignature({ ...d, allDay: dAllDay, color: deviceEventColor(d) }),
            ...(roundTripTwin.deviceDirty ? {} : { deviceDirty: false }),
          });
        }
        rememberRoundTrip({ date: d.date, title: d.title, start: d.start, allDay: dAllDay }, { nativeId: d.nativeId, eventId: roundTripTwin.id, action: "adopted" });
        byKey.set(K, roundTripTwin);
        byNativeId.set(d.nativeId, roundTripTwin);
        heldSigs.add(sig);
        removeStaleDeviceTwins(roundTripTwin, deviceEvents, deletionReadReliable);
        syncLog("cal.roundtrip.adopt", { eventId: roundTripTwin.id, nativeId: d.nativeId });
        continue;
      }

      // Re-link (never add): adopt an unlinked user look-alike, or re-point an event whose
      // device id changed (all its linked native ids vanished). This changes no event count.
      const twins = events.filter((x) => {
        if (claimedTwins.has(x.id) || x.cancelled || x.deviceDeletePending || !looksLikeSame(occurrenceOn(x, d.date) || x, d)) return false;
        if (useStore.getState().dismissedMatchKeys.includes(`${x.id}|${d.nativeId}`)) return false;
        const ids = nativeIdsOf(x);
        if (!ids.length) return !x.origin; // unlinked AND the user's own → adopt
        return ids.every((id) => !seenNativeIds.has(id)); // every prior link is gone → re-point
      });
      const twin = !reviewNativeIds.has(d.nativeId) && twins.length === 1 ? twins[0] : undefined;
      if (twin) {
        claimedTwins.add(twin.id);
        if (twin.recurrence && twin.recurrence !== "none") {
          updateCalendarLink(twin, {
            deviceSyncIds: { ...(twin.deviceSyncIds || {}), [d.date]: K },
            deviceRemoteModifiedAt: d.modifiedAt ?? twin.deviceRemoteModifiedAt,
            deviceSyncBaseline: syncContentSignature({ ...d, allDay: dAllDay, color: deviceEventColor(d) }),
            ...(twin.deviceDirty ? {} : { deviceDirty: false }),
          });
        } else {
          updateCalendarLink(twin, {
            extId: K,
            deviceRemoteModifiedAt: d.modifiedAt ?? twin.deviceRemoteModifiedAt,
            deviceSyncBaseline: syncContentSignature({ ...d, allDay: dAllDay, color: deviceEventColor(d) }),
            ...(twin.deviceDirty ? {} : { deviceDirty: false }),
          });
        }
        rememberRoundTrip({ date: d.date, title: d.title, start: d.start, allDay: dAllDay }, { nativeId: d.nativeId, eventId: twin.id, action: "adopted" });
        byKey.set(K, twin);
        byNativeId.set(d.nativeId, twin);
        heldSigs.add(sig);
        removeStaleDeviceTwins(twin, deviceEvents, deletionReadReliable);
        continue;
      }

      // The app already shows this content (a user event / a recurring occurrence) → don't mirror.
      if (!reviewNativeIds.has(d.nativeId) && heldSigs.has(sig)) {
        rememberRoundTrip({ date: d.date, title: d.title, start: d.start, allDay: dAllDay }, { nativeId: d.nativeId, action: "skipped" });
        continue;
      }

      heldSigs.add(sig);
      byKey.set(K, { id: "__pending__" } as SchedEvent); // reserve so identical entries don't double-add
      const remoteColor = deviceEventColor(d);
      toAdd.push({
        title: d.title,
        category: inferCategory(d.title) ?? "personal",
        date: d.date,
        start: d.start,
        end: d.end,
        allDay: dAllDay,
        endDate: d.endDate,
        location: d.location || "",
        room: roomFromDeviceNotes(d.notes),
        notes: stripDeviceFooter(d.notes),
        ...(remoteColor ? { color: remoteColor } : {}),
        recurrence: "none",
        extId: K,
        deviceRemoteModifiedAt: d.modifiedAt,
        deviceSyncBaseline: syncContentSignature({ ...d, allDay: dAllDay, color: remoteColor }),
        origin: "device",
        importLabel: "Device calendar",
      });
    }
    if (toAdd.length) {
      useStore.getState().addEvents(toAdd);
      for (const event of toAdd) {
        const nativeId = nativeIdFromSyncKey(event.extId) || nativeIdFromSyncKey(Object.values(event.deviceSyncIds || {})[0]);
        rememberRoundTrip(event, { nativeId, action: "pulled" });
      }
    }
    const pulled = toAdd.length;

    // ── DELETE stale mirrors: a device-origin mirror inside the pulled window whose key is no
    // longer on the device means that occurrence was deleted/edited away on the device. Pure
    // identity — we never delete based on content, so this can't fight the add step above.
    for (const e of useStore.getState().events) {
      if (!deletionReadReliable) break;
      if (!e.extId) continue;
      // A stale device mirror with unsynced personal edits must reach the
      // cross-device reconciliation path below when a canonical twin exists;
      // deleting it here would erase those edits before review. A lone dirty
      // device event remains terminally deleted as before.
      if (e.origin === "device" && e.deviceDirty) {
        const keys = new Set([e.extId, ...Object.values(e.deviceSyncIds || {})].filter(Boolean));
        const hasCanonicalTwin = useStore.getState().events.some((other) => other.id !== e.id && other.origin !== "device"
          && [other.extId, ...Object.values(other.deviceSyncIds || {})].some((key) => !!key && keys.has(key)));
        if (hasCanonicalTwin) continue;
      }
      const inWindow = dateInSyncWindow(e.date, fromMs, toMs);
      const nativeId = nativeIdFromSyncKey(e.extId);
      if (inWindow && !deviceKeys.has(e.extId) && (!nativeId || !seenNativeIds.has(nativeId))) {
        // Native deletion is terminal, including against an unsent local edit. Recreating a
        // deleted device event is much more surprising than discarding that pending edit.
        syncLog("cal.delete.remoteSingle", { eventId: e.id, nativeId, date: e.date, origin: e.origin, localDirty: !!e.deviceDirty });
        useStore.getState().deleteEvent(e.id, { localOnly: true });
      }
    }
    for (const e of useStore.getState().events) {
      if (!deletionReadReliable) break;
      if (!isRecurringEvent(e) || !e.deviceSyncIds || e.extId) continue;
      const inWindowKeys = Object.entries(e.deviceSyncIds).filter(([date]) => {
        return dateInSyncWindow(date, fromMs, toMs);
      });
      if (!inWindowKeys.length) continue;
      const missingKeys = inWindowKeys.filter(([date, key]) => {
        if (deviceKeys.has(key)) return false;
        const nativeId = nativeIdFromSyncKey(key);
        return !nativeId || !deviceNativeDates.has(`${nativeId}|${date}`);
      });
      if (!missingKeys.length) continue;
      const nativeIds = nativeIdsOf(e);
      const missingEveryKnownOccurrence = missingKeys.length === inWindowKeys.length;
      const nativeSeriesGone = nativeIds.length === 0 || nativeIds.every((id) => !seenNativeIds.has(id));
      if (missingEveryKnownOccurrence && nativeSeriesGone) {
        syncLog("cal.delete.remoteSeries", { eventId: e.id, nativeIds, dates: inWindowKeys.map(([date]) => date), origin: e.origin, localDirty: !!e.deviceDirty });
        useStore.getState().deleteEvent(e.id, { localOnly: true });
        continue;
      }
      const nextIds = { ...e.deviceSyncIds };
      const exDates = new Set(e.exDates || []);
      for (const [date] of missingKeys) {
        delete nextIds[date];
        exDates.add(date);
      }
      syncLog("cal.delete.remoteOccurrences", { eventId: e.id, dates: missingKeys.map(([date]) => date), origin: e.origin });
      useStore.getState().updateEvent(e.id, {
        deviceSyncIds: nextIds,
        exDates: [...exDates].sort(),
        deviceDirty: e.deviceDirty,
        deviceLocalEditAt: e.deviceLocalEditAt,
      });
    }

    const beforePostPull = useStore.getState().events.length;
    useStore.getState().dedupeContentEvents();
    const postPullHealed = beforePostPull - useStore.getState().events.length;
    repairedCount += Math.max(0, postPullHealed);
    if (postPullHealed > 0) syncLog("cal.heal.postPull", { removed: postPullHealed });

    // ── Calendar twins: a pulled calendar event matching an event the user already had.
    // A strong same-event match (same title/date with near-identical overlapping time) is
    // normalized automatically in favor of the canonical Fasti event. Only materially
    // different times remain a user review, since those may be two legitimate appointments.
    try {
      const after = useStore.getState();
      const dismissed = new Set(after.dismissedMatchKeys);
      const pendingKeys = new Set(after.pendingCalMatches.map((m) => m.pairKey));
      const devEvents = after.events.filter((e) => e.origin === "device" && e.extId);
      const mineUnlinked = [...after.events.filter((e) => !e.origin && !e.deviceDeletePending && !e.cancelled), ...Object.values(after.sharedEvents).filter((e) => !e.cancelled)];
      const dayLabel = (e: SchedEvent) => dayjs(e.date).isSame(dayjs(), "day") ? translate(after.language, "home.today")
        : new Intl.DateTimeFormat(after.language, { weekday: "short", month: "short", day: "numeric" }).format(dayjs(e.date).toDate());
      const timeLabel = (e: SchedEvent) => e.allDay ? translate(after.language, "detail.allDay") : `${fmtTime(e.start)}–${fmtTime(e.end)}`;
      const suggestions: CalMatch[] = [];
      const autoResolved: CalMatch[] = [];
      for (const dev of devEvents) {
        const candidates = mineUnlinked.flatMap((u) => {
          const occurrence = occurrenceOn(u, dev.date);
          const linkedNativeId = nativeIdFromSyncKey(occurrenceLink(u, dev.date));
          if (linkedNativeId && seenNativeIds.has(linkedNativeId) && linkedNativeId !== nativeIdFromSyncKey(dev.extId)) return [];
          const strongTwin = !dev.deviceDirty && !!occurrence && looksLikeSame(occurrence, dev);
          const ownedNativeKeys = new Set([u.extId, ...Object.values(u.deviceSyncIds || {})].filter(Boolean));
          const hasProtectedMirror = ownedNativeKeys.size > 0 && after.events.some((other) => {
            if (other.id === dev.id || other.origin !== "device" || !other.deviceDirty) return false;
            return [other.extId, ...Object.values(other.deviceSyncIds || {})].some((key) => !!key && ownedNativeKeys.has(key));
          });
          const candidate = !areCombined(after.eventCombinations, u, dev, dev.date) && occurrence && (strongTwin || (normTitle(u.title) && normTitle(u.title) === normTitle(dev.title)))
            && !dismissed.has(`${u.id}|${nativeIdFromSyncKey(dev.extId) || dev.id}`);
          return candidate ? [{ event: u, strongTwin: strongTwin && !hasProtectedMirror }] : [];
        });
        if (candidates.length !== 1 || !dev.extId) {
          // Multiple possible Fasti owners are genuinely ambiguous. Keep the old
          // review flow instead of silently attaching the calendar event to one.
          if (candidates.length > 1 && dev.extId) {
            const mine = candidates[0].event;
            const pairKey = `${mine.id}|${nativeIdFromSyncKey(dev.extId) || dev.id}`;
            if (!dismissed.has(pairKey) && !pendingKeys.has(pairKey)) suggestions.push({
              id: `cm_${dev.id}`,
              pairKey,
              localId: mine.id,
              ...(isReceivedSharedProjection(mine) ? { localShareId: mine.shareId } : {}),
              deviceEventId: dev.id,
              deviceKey: dev.extId,
              title: dev.title,
              mineDetail: `${dayLabel({ ...mine, date: dev.date })} · ${timeLabel(mine)}`,
              theirsDetail: `${dayLabel(dev)} · ${timeLabel(dev)} · ${translate(after.language, "nav.calendar")}`,
            });
          }
          continue;
        }
        const mine = candidates[0].event;
        const strongTwin = candidates[0].strongTwin;
        const pairKey = `${mine.id}|${nativeIdFromSyncKey(dev.extId) || dev.id}`;
        if (dismissed.has(pairKey) || pendingKeys.has(pairKey)) continue;
        const match: CalMatch = {
          id: `cm_${dev.id}`,
          pairKey,
          localId: mine.id,
          ...(isReceivedSharedProjection(mine) ? { localShareId: mine.shareId } : {}),
          deviceEventId: dev.id,
          deviceKey: dev.extId,
          title: dev.title,
          mineDetail: `${dayLabel({ ...mine, date: dev.date })} · ${timeLabel(mine)}`,
          theirsDetail: `${dayLabel(dev)} · ${timeLabel(dev)} · ${translate(after.language, "nav.calendar")}`,
        };
        if (strongTwin) autoResolved.push(match);
        else suggestions.push(match);
      }
      if (suggestions.length) after.addCalMatches(suggestions);
      // Reuse the same identity-safe resolver as the manual "Keep mine" action. It adopts
      // the native link, removes the duplicate mirror, preserves the richer Fasti event,
      // and immediately clears the transient undo state so no review sheet is shown.
      for (const match of autoResolved) {
        const current = useStore.getState();
        if (!current.pendingCalMatches.some((item) => item.pairKey === match.pairKey)) current.addCalMatches([match]);
        const pending = useStore.getState().pendingCalMatches.find((item) => item.pairKey === match.pairKey);
        if (!pending) continue;
        useStore.getState().resolveCalMatch(pending.id, "mine");
        useStore.getState().finishCalMatch();
        syncLog("cal.duplicate.autoResolved", { pairKey: match.pairKey, localId: match.localId, deviceEventId: match.deviceEventId });
      }
    } catch { /* matching is best-effort */ }

    // ── PUSH: app → device.
    if (useStore.getState().calendarMatchUndo) return null;
    let pushed = 0;
    const appEvents = useStore.getState().events;

    // DELETE: cancelled/tombstoned in-app events that were linked to the device calendar.
    for (const e of appEvents) {
      if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
      if (!e.cancelled && !e.deviceDeletePending) continue;
      const nativeIds = [...new Set(nativeIdsOf(e))];
      if (!nativeIds.length) {
        const latest = useStore.getState().events.find((event) => event.id === e.id);
        if (latest?.deviceDeletePending) useStore.getState().deleteEvent(e.id, { localOnly: true });
        else if (latest?.cancelled) {
          acknowledgeDeviceWrite(e.id, e.deviceLocalRevision, {
            extId: undefined,
            deviceSyncIds: {},
            deviceRemoteModifiedAt: undefined,
            deviceSyncBaseline: undefined,
          });
        }
        continue;
      }
      let deleted = 0;
      const deleteSpan = e.recurrence && e.recurrence !== "none" ? "future" : "this";
      for (const nativeId of nativeIds) {
        if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
        if (await calendarDevice.deleteDeviceEvent(nativeId, deleteSpan)) {
          rememberRoundTrip(e, { nativeId, eventId: e.id, action: "deleted" });
          deleted++;
          pushed++;
        }
      }
      if (deleted === nativeIds.length) {
        const latest = useStore.getState().events.find((event) => event.id === e.id);
        if (latest?.deviceDeletePending) {
          useStore.getState().deleteEvent(e.id, { localOnly: true });
        } else if (latest) {
          acknowledgeDeviceWrite(e.id, e.deviceLocalRevision, {
            extId: undefined,
            deviceSyncIds: {},
            deviceRemoteModifiedAt: undefined,
            deviceSyncBaseline: undefined,
            ...(latest.origin === "device" ? { origin: undefined } : {}),
            ...(latest.importLabel === "Device calendar" ? { importLabel: undefined } : {}),
          });
        }
      }
    }

    // DELETE: single occurrences excluded from a linked recurring series. A local `exDate`
    // hides the occurrence in Fasti; if that occurrence has its own native id, remove it from
    // the device calendar too. When a native id is shared by still-active occurrences, do not
    // risk deleting the whole series; just drop the excluded local link so future pulls skip it.
    for (const e of appEvents) {
      if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
      if (e.cancelled || e.deviceDeletePending || !isRecurringEvent(e)) continue;
      const links = excludedDeviceLinks.get(e.id) || [];
      if (!links.length) continue;
      const exDates = new Set(e.exDates || []);
      const nextIds = { ...(e.deviceSyncIds || {}) };
      const activeNativeIds = new Set(
        Object.entries(nextIds)
          .filter(([date]) => !exDates.has(date))
          .map(([, key]) => nativeIdFromSyncKey(key))
          .filter(Boolean) as string[],
      );
      let changedLinks = false;
      const deletedNativeIds = new Set<string>();
      for (const link of links) {
        if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
        if (!exDates.has(link.date)) continue;
        if (activeNativeIds.has(link.nativeId)) {
          delete nextIds[link.date];
          changedLinks = true;
          syncLog("cal.exDate.skipSharedNative", { eventId: e.id, nativeId: link.nativeId, date: link.date });
          continue;
        }
        if (deletedNativeIds.has(link.nativeId)) {
          delete nextIds[link.date];
          changedLinks = true;
          continue;
        }
        if (await calendarDevice.deleteDeviceEvent(link.nativeId, "this")) {
          deletedNativeIds.add(link.nativeId);
          delete nextIds[link.date];
          changedLinks = true;
          rememberRoundTrip({ ...e, date: link.date }, { nativeId: link.nativeId, eventId: e.id, action: "deleted" });
          pushed++;
        }
      }
      if (changedLinks) {
        useStore.getState().updateEvent(e.id, {
          deviceSyncIds: nextIds,
          deviceRemoteModifiedAt: Date.now(),
          ...(Object.keys(nextIds).length ? {} : { deviceDirty: false }),
        });
        e.deviceSyncIds = nextIds;
      }
    }

    // ── SHARED PROJECTIONS: accepted shares are authoritative, managed device entries.
    // They live in `sharedEvents` (not the owner's local event array), retain per-device
    // native ids across API refreshes, and are recreated/updated whenever the approved
    // projection changes. Direct edits in Apple/Google Calendar never bypass approval.
    const allSharedProjections = canonicalSharedDeviceProjections();
    const selectedOwnerUids = useStore.getState().calendarSync.sharedOwnerUids;

    // Deselecting a friend must also remove that friend's Fasti-managed entries from the
    // native calendar. Keep the links when a native delete fails so the next sync can retry.
    for (const snapshot of allSharedProjections) {
      if (isSharedOwnerSelectedForDeviceCalendar(snapshot.shareOwnerUid, selectedOwnerUids)) continue;
      const current = latestSharedProjection(snapshot);
      if (!current) continue;
      const links: Array<{ date?: string; key: string }> = [
        ...(current.extId ? [{ key: current.extId }] : []),
        ...Object.entries(current.deviceSyncIds || {}).map(([date, key]) => ({ date, key })),
      ];
      let allSucceeded = true;
      const deleted = new Set<string>();
      for (const link of links) {
        if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) { allSucceeded = false; break; }
        const nativeId = nativeIdFromSyncKey(link.key);
        if (!nativeId || deleted.has(nativeId)) continue;
        if (await calendarDevice.deleteDeviceEvent(nativeId, "this")) {
          deleted.add(nativeId);
          rememberRoundTrip({ ...current, ...(link.date ? { date: link.date } : {}) }, { nativeId, eventId: current.id, action: "deleted" });
          pushed++;
        } else {
          allSucceeded = false;
        }
      }
      if (allSucceeded) {
        updateSharedDeviceState(current, {
          extId: undefined,
          deviceSyncIds: {},
          deviceDirty: false,
          deviceRemoteModifiedAt: Date.now(),
          deviceSyncBaseline: syncContentSignature(current),
        });
      }
    }

    const sharedProjections = allSharedProjections.filter((event) =>
      isSharedOwnerSelectedForDeviceCalendar(event.shareOwnerUid, selectedOwnerUids),
    );
    for (const snapshot of sharedProjections) {
      if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
      if (reviewEventIds.has(snapshot.id) || useStore.getState().pendingCalMatches.some((match) => match.localId === snapshot.id && match.localShareId === snapshot.shareId)) continue;
      let current = latestSharedProjection(snapshot);
      if (!current) continue;

      const deleteLinks = async (links: Array<{ date?: string; key: string }>) => {
        const deleted = new Set<string>();
        let allSucceeded = true;
        for (const link of links) {
          if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) { allSucceeded = false; break; }
          const nativeId = nativeIdFromSyncKey(link.key);
          if (!nativeId || deleted.has(nativeId)) continue;
          if (await calendarDevice.deleteDeviceEvent(nativeId, "this")) {
            deleted.add(nativeId);
            rememberRoundTrip({ ...current!, ...(link.date ? { date: link.date } : {}) }, { nativeId, eventId: current!.id, action: "deleted" });
            pushed++;
          } else {
            allSucceeded = false;
          }
        }
        return allSucceeded;
      };

      const recurring = isRecurringEvent(current);
      if (current.cancelled || current.reminder) {
        const links = [
          ...(current.extId ? [{ key: current.extId }] : []),
          ...Object.entries(current.deviceSyncIds || {}).map(([date, key]) => ({ date, key })),
        ];
        if (!links.length || await deleteLinks(links)) {
          acknowledgeSharedDeviceWrite(current, current.deviceLocalRevision, {
            extId: undefined,
            deviceSyncIds: {},
            deviceRemoteModifiedAt: Date.now(),
            deviceSyncBaseline: syncContentSignature(current),
          });
        }
        continue;
      }

      // A recurrence-mode transition cannot reuse the old linkage safely. Shared recurring
      // entries are materialized per occurrence so one approval never edits unrelated events.
      if (recurring && current.extId) {
        if (await deleteLinks([{ key: current.extId }])) {
          updateSharedDeviceState(current, { extId: undefined, deviceDirty: true });
          current = latestSharedProjection(current) || current;
        }
      } else if (!recurring && Object.keys(current.deviceSyncIds || {}).length) {
        const oldLinks = Object.entries(current.deviceSyncIds || {}).map(([date, key]) => ({ date, key }));
        if (await deleteLinks(oldLinks)) {
          updateSharedDeviceState(current, { deviceSyncIds: {}, deviceDirty: true });
          current = latestSharedProjection(current) || current;
        }
      }

      const occurrences = recurring
        ? expandEvents([current], dayjs(fromMs), dayjs(toMs))
        : [current];
      const activeDates = new Set(occurrences.map((occurrence) => occurrence.date));

      // Remove dates dropped by an approved recurrence edit or single-instance cancellation.
      if (recurring && current.deviceSyncIds) {
        const activeNativeIds = new Set(
          Object.entries(current.deviceSyncIds)
            .filter(([date]) => activeDates.has(date))
            .map(([, key]) => nativeIdFromSyncKey(key))
            .filter(Boolean) as string[],
        );
        const staleLinks = Object.entries(current.deviceSyncIds)
          .filter(([date]) => dateInSyncWindow(date, fromMs, toMs) && !activeDates.has(date))
          .map(([date, key]) => ({ date, key }))
          .filter(({ key }) => {
            const nativeId = nativeIdFromSyncKey(key);
            return !nativeId || !activeNativeIds.has(nativeId);
          });
        if (staleLinks.length && await deleteLinks(staleLinks)) {
          const nextIds = { ...(current.deviceSyncIds || {}) };
          staleLinks.forEach(({ date }) => { if (date) delete nextIds[date]; });
          updateSharedDeviceState(current, { deviceSyncIds: nextIds, deviceDirty: true });
          current = latestSharedProjection(current) || current;
        }
      }

      for (const occurrence of occurrences) {
        if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
        const latest = latestSharedProjection(current);
        if (!latest || !sameLocalRevision(latest, current.deviceLocalRevision)) break;
        const linkedKey = recurring ? latest.deviceSyncIds?.[occurrence.date] : latest.extId;
        let nativeId = nativeIdFromSyncKey(linkedKey);
        let deviceEvent = nativeId
          ? deviceEvents.find((event) => event.nativeId === nativeId && (!recurring || event.date === occurrence.date))
            || deviceEvents.find((event) => event.nativeId === nativeId)
          : undefined;
        if (!deviceEvent) {
          deviceEvent = deviceEvents.find((event) =>
            event.date === occurrence.date
            && deviceEventHasSharedMarker(event, latest)
          );
          if (deviceEvent) nativeId = deviceEvent.nativeId;
        }

        const color = localDeviceColor(occurrence);
        const { startMs, endMs } = timeBounds(occurrence);
        const payload = {
          title: deviceTitle(occurrence),
          startMs,
          endMs,
          allDay: occurrence.allDay,
          location: occurrence.location,
          notes: deviceNotes(occurrence),
          color,
          calendarColor: color,
          calendarKind: "shared" as const,
          ...selectedSharedCalendar(),
        };
        let wrote = false;
        const selectedCalendarId = useStore.getState().calendarSync.sharedCalendarId;
        const selectedCalendarChanged = !!deviceEvent && !!selectedCalendarId && deviceEvent.calendarId !== selectedCalendarId;
        if (selectedCalendarChanged && nativeId) {
          // Shared projections are managed by Fasti. Re-home only those managed entries
          // when the user changes the destination calendar; unrelated device events remain untouched.
          if (await calendarDevice.deleteDeviceEvent(nativeId, "this")) {
            nativeId = await calendarDevice.createDeviceEvent(payload);
            wrote = !!nativeId;
          }
        } else if (!nativeId || (!deviceEvent && dateInSyncWindow(occurrence.date, fromMs, toMs))) {
          nativeId = await calendarDevice.createDeviceEvent(payload);
          wrote = !!nativeId;
        } else if (deviceEvent && actualDeviceProjectionSignature(deviceEvent) !== expectedDeviceProjectionSignature(occurrence)) {
          wrote = await calendarDevice.modifyDeviceEvent(nativeId, payload);
        } else if (!deviceEvent && latest.deviceDirty) {
          wrote = await calendarDevice.modifyDeviceEvent(nativeId, payload);
        }
        if (!nativeId) continue;
        if (wrote) pushed++;

        const key = syncKey(nativeId, occurrence);
        const patch: Partial<SchedEvent> = recurring
          ? { deviceSyncIds: { ...(latest.deviceSyncIds || {}), [occurrence.date]: key } }
          : { extId: key };
        acknowledgeSharedDeviceWrite(latest, latest.deviceLocalRevision, {
          ...patch,
          deviceRemoteModifiedAt: deviceEvent?.modifiedAt || Date.now(),
          deviceSyncBaseline: syncContentSignature(latest),
        });
        rememberRoundTrip(occurrence, { nativeId, eventId: latest.id, action: wrote ? "pushed" : "adopted" });
        current = latestSharedProjection(latest) || latest;
      }
    }

    const activeEvents = appEvents.filter((e) => !e.cancelled && !isReceivedSharedProjection(e));

    // UPDATE: only events with genuine pending edits (deviceDirty). Device mirrors are never
    // created again; dirty linked mirrors are modified in-place on the built-in calendar.
    for (const e of activeEvents) {
      if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
      if (reviewEventIds.has(e.id) || useStore.getState().pendingCalMatches.some((match) => match.localId === e.id || match.deviceEventId === e.id)) continue;
      if (!e.deviceDirty || e.deviceDeletePending) continue;
      if (e.reminder) {
        const nativeIds = [...new Set(nativeIdsOf(e))];
        let deleted = 0;
        for (const nativeId of nativeIds) {
          if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
          const deleteSpan = e.recurrence && e.recurrence !== "none" ? "future" : "this";
          if (await calendarDevice.deleteDeviceEvent(nativeId, deleteSpan)) {
            rememberRoundTrip(e, { nativeId, eventId: e.id, action: "deleted" });
            deleted++;
            pushed++;
          }
        }
        if (deleted === nativeIds.length) {
          acknowledgeDeviceWrite(e.id, e.deviceLocalRevision, {
            extId: undefined,
            deviceSyncIds: {},
            deviceRemoteModifiedAt: undefined,
            ...(e.origin === "device" ? { origin: undefined } : {}),
            ...(e.importLabel === "Device calendar" ? { importLabel: undefined } : {}),
          });
        }
        continue;
      }
      if (e.recurrence && e.recurrence !== "none") {
        let reconciledAny = false;
        let allSucceeded = true;
        for (const occurrence of expandEvents([e], dayjs(fromMs), dayjs(toMs))) {
          const latestBeforeWrite = useStore.getState().events.find((event) => event.id === e.id);
          if (!sameLocalRevision(latestBeforeWrite, e.deviceLocalRevision)) {
            allSucceeded = false;
            break;
          }
          const nativeId = nativeIdFromSyncKey(e.deviceSyncIds?.[occurrence.date]);
          if (!nativeId) { allSucceeded = false; continue; }
          const observed = deviceEvents.find((native) => native.nativeId === nativeId && native.date === occurrence.date);
          if (observed && actualDeviceProjectionSignature(observed) === expectedDeviceProjectionSignature(occurrence)) {
            reconciledAny = true;
            continue;
          }
          if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) { allSucceeded = false; break; }
          const { startMs, endMs } = timeBounds(occurrence);
          const color = localDeviceColor(occurrence);
          if (await calendarDevice.modifyDeviceEvent(nativeId, { title: occurrence.title, startMs, endMs, allDay: occurrence.allDay, location: occurrence.location, notes: deviceNotes(occurrence), color, calendarColor: color })) {
            const latest = useStore.getState().events.find((event) => event.id === e.id);
            if (!latest) break;
            const nextIds = { ...(latest.deviceSyncIds || {}), [occurrence.date]: syncKey(nativeId, occurrence) };
            useStore.getState().updateEvent(e.id, { deviceSyncIds: nextIds, deviceRemoteModifiedAt: Date.now() });
            e.deviceSyncIds = nextIds;
            rememberRoundTrip(occurrence, { nativeId, eventId: e.id, action: "pushed" });
            reconciledAny = true;
            pushed++;
          } else allSucceeded = false;
        }
        if (reconciledAny && allSucceeded) acknowledgeDeviceWrite(e.id, e.deviceLocalRevision, {
          deviceRemoteModifiedAt: Date.now(),
          deviceSyncBaseline: syncContentSignature(e),
        });
        continue;
      }
      const nativeId = nativeIdFromSyncKey(e.extId);
      if (!nativeId) continue;
      const { startMs, endMs } = timeBounds(e);
      const color = localDeviceColor(e);
      if (await calendarDevice.modifyDeviceEvent(nativeId, { title: e.title, startMs, endMs, allDay: e.allDay, location: e.location, notes: deviceNotes(e), color, calendarColor: color })) {
        rememberRoundTrip(e, { nativeId, eventId: e.id, action: "pushed" });
        acknowledgeDeviceWrite(e.id, e.deviceLocalRevision, {
          extId: syncKey(nativeId, e),
          deviceRemoteModifiedAt: Date.now(),
          deviceSyncBaseline: syncContentSignature(e),
        });
        pushed++;
      }
    }

    // CREATE: the user's own events that aren't on the device yet. Reuse an existing identical
    // device event (by content) instead of creating a second copy, so a re-import / round-trip
    // never duplicates on the device side.
    const usedNativeIds = new Set<string>();
    const pushable = activeEvents
      .flatMap((e) => {
        if (reviewEventIds.has(e.id) || useStore.getState().pendingCalMatches.some((match) => match.localId === e.id)) return [];
        if (e.origin === "device") return []; // already lives on the device
        if (e.reminder) return []; // reminders are local-notification items, not OS calendar blocks
        if (!e.recurrence || e.recurrence === "none") return !e.extId ? [{ base: e, occurrence: e }] : [];
        return expandEvents([e], dayjs(fromMs), dayjs(toMs))
          .filter((occurrence) => !e.deviceSyncIds?.[occurrence.date])
          .map((occurrence) => ({ base: e, occurrence }));
      })
      .slice(0, MAX_PUSH_PER_RUN);
    for (const { base, occurrence } of pushable) {
      if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
      const latestBeforeWrite = useStore.getState().events.find((event) => event.id === base.id);
      if (!sameLocalRevision(latestBeforeWrite, base.deviceLocalRevision)) continue;
      const { startMs, endMs } = timeBounds(occurrence);
      const claimedNativeIds = new Set([
        ...usedNativeIds,
        ...[...useStore.getState().events, ...Object.values(useStore.getState().sharedEvents)]
          .filter((event) => event.id !== base.id).flatMap(nativeIdsOf),
      ]);
      let nativeId: string | null = findReusableDeviceNativeId(occurrence, deviceEvents.filter((d) =>
        !reviewNativeIds.has(d.nativeId) && !useStore.getState().dismissedMatchKeys.includes(`${base.id}|${d.nativeId}`)), claimedNativeIds);
      const reusedNative = !!nativeId;
      let createdNative = false;
      if (nativeId) {
        syncLog("cal.push.reuse", { eventId: base.id, nativeId });
        usedNativeIds.add(nativeId);
      } else {
        const color = localDeviceColor(occurrence);
        nativeId = await calendarDevice.createDeviceEvent({ title: occurrence.title, startMs, endMs, allDay: occurrence.allDay, location: occurrence.location, notes: deviceNotes(occurrence), color, calendarColor: color });
        if (nativeId) {
          createdNative = true;
          usedNativeIds.add(nativeId);
        }
      }
      if (nativeId) {
        const latest = useStore.getState().events.find((event) => event.id === base.id);
        if (!latest) {
          // The user deleted an unlinked event while native creation was in flight. Remove only
          // the event we created; never delete a pre-existing Calendar event we merely reused.
          if (createdNative && await calendarDevice.deleteDeviceEvent(nativeId, "this")) {
            rememberRoundTrip(occurrence, { nativeId, eventId: base.id, action: "deleted" });
          }
          continue;
        }
        if (reusedNative) {
          const color = localDeviceColor(occurrence);
          await calendarDevice.modifyDeviceEvent(nativeId, {
            title: occurrence.title,
            startMs,
            endMs,
            allDay: occurrence.allDay,
            location: occurrence.location,
            notes: deviceNotes(occurrence),
            color,
            calendarColor: color,
          });
        }
        const key = syncKey(nativeId, occurrence);
        if (base.recurrence && base.recurrence !== "none") {
          const nextIds = { ...(latest.deviceSyncIds || {}), [occurrence.date]: key };
          acknowledgeDeviceWrite(base.id, base.deviceLocalRevision, {
            deviceSyncIds: nextIds,
            deviceRemoteModifiedAt: Date.now(),
            deviceSyncBaseline: syncContentSignature(base),
          });
          base.deviceSyncIds = nextIds;
        } else {
          acknowledgeDeviceWrite(base.id, base.deviceLocalRevision, {
            extId: key,
            deviceRemoteModifiedAt: Date.now(),
            deviceSyncBaseline: syncContentSignature(base),
          });
        }
        rememberRoundTrip(occurrence, { nativeId, eventId: base.id, action: "pushed" });
        pushed++;
      }
    }

    await calendarDevice.commitCalendarChanges();
    const beforeFinalHeal = useStore.getState().events.length;
    useStore.getState().dedupeContentEvents();
    const finalHealed = beforeFinalHeal - useStore.getState().events.length;
    repairedCount += Math.max(0, finalHealed);
    if (finalHealed > 0) syncLog("cal.heal.final", { removed: finalHealed });
    useStore.getState().setCalendarSync({ lastSync: Date.now() });
    reportCalendarSyncStatus("completed");
    const completedState = useStore.getState();
    if (!completedState.pendingCalMatches.length && ![...completedState.events, ...Object.values(completedState.sharedEvents)].some((event) => event.deviceDirty || event.deviceDeletePending)) completeUpgradeIntent("calendarSync");
    syncLog("cal.run.done", { pulled, pushed, events: useStore.getState().events.length });
    return { pulled, pushed, deviceDupsRemoved: repairedCount };
  } finally {
    const ledger = activeRoundTripLedger;
    activeRoundTripLedger = undefined;
    if (ledger) writeRoundTripLedger(ledger);
    _running = false;
    if (readCalendarSyncStatus().phase === "running") reportCalendarSyncStatus("failed");
  }
}
