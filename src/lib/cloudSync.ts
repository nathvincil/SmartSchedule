import { Capacitor } from "@capacitor/core";
import { GoogleAuthProvider, OAuthProvider, onAuthStateChanged, signInWithCredential, signInWithPopup, signOut, type User } from "firebase/auth";
import { deleteDoc, doc, getDoc, onSnapshot, serverTimestamp, setDoc, type Unsubscribe } from "firebase/firestore";
import dayjs from "dayjs";
import { auth, db, firebaseReady } from "./firebase";
import { useStore } from "./store";
import type { SchedEvent } from "./types";

const STORAGE_KEY = "smartschedule-v1";
const META_KEY = "smartschedule-sync-meta-v1";
const DEVICE_KEY = "smartschedule-device-id";
const SYNC_DOC_PATH = ["apps", "smartschedule", "users"] as const;

const SYNC_KEYS = [
  "onboarded",
  "areas",
  "goals",
  "events",
  "expenses",
  "userGoals",
  "importJobs",
  "courses",
  "courseSources",
  "courseItems",
  "tier",
  "language",
  "themeMode",
  "accent",
  "mapsProvider",
  "usage",
  "comments",
  "links",
  "history",
  "syllabi",
  "checkIns",
  "subscription",
  "notifPrefs",
  "calendarSync",
  "investmentProfile",
  "featurePrompts",
  "widgetOrder",
] as const;

type SyncKey = (typeof SYNC_KEYS)[number];
type SyncState = Partial<Record<SyncKey, unknown>>;

export interface CloudSyncStatus {
  active: boolean;
  syncing: boolean;
  paused: boolean;
  userEmail?: string;
  lastSyncedAt?: number;
  message?: string;
  error?: string;
}

export interface ScheduleConflict {
  id: string;
  date: string;
  a: SchedEvent;
  b: SchedEvent;
}

export interface SyncConflict {
  remotePayload: string;
  remoteRevision: string;
  remoteDeviceId?: string;
  remoteUpdatedAt?: number;
  localPayload: string;
  localHash: string;
  remoteHash: string;
  conflicts: ScheduleConflict[];
}

interface SyncMeta {
  deviceId: string;
  lastAppliedRevision?: string;
  lastSyncedHash?: string;
  lastSyncedAt?: number;
}

interface CloudDoc {
  payload?: string;
  revision?: string;
  deviceId?: string;
  clientUpdatedAt?: number;
}

let status: CloudSyncStatus = { active: false, syncing: false, paused: false };
let muted = false;
let pausedForConflict = false;
const statusListeners = new Set<(status: CloudSyncStatus) => void>();

export function watchCloudUser(cb: (user: User | null) => void) {
  if (!auth) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(auth, cb);
}

export function watchSyncStatus(cb: (status: CloudSyncStatus) => void) {
  cb(status);
  statusListeners.add(cb);
  return () => { statusListeners.delete(cb); };
}

export async function signInWithGoogle(): Promise<User> {
  if (!firebaseReady || !auth) throw new Error("Firebase is not configured");
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  if (Capacitor.isNativePlatform()) {
    const { FirebaseAuthentication } = await import("@capacitor-firebase/authentication");
    const signInResult = await Promise.race([
      FirebaseAuthentication.signInWithGoogle(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Google sign-in timed out")), 30000)),
    ]);
    const idToken = signInResult.credential?.idToken;
    const accessToken = signInResult.credential?.accessToken;
    const tokenResult = !idToken ? await FirebaseAuthentication.getIdToken({ forceRefresh: false }) : null;
    const credentialToken = idToken || tokenResult?.token;
    if (!credentialToken) throw new Error("Google sign-in completed without an ID token");
    const credential = GoogleAuthProvider.credential(credentialToken, accessToken ?? undefined);
    const result = await signInWithCredential(auth, credential);
    return result.user;
  }

  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signInWithApple(): Promise<User> {
  if (!firebaseReady || !auth) throw new Error("Firebase is not configured");
  const provider = new OAuthProvider("apple.com");
  provider.addScope("email");
  provider.addScope("name");

  if (Capacitor.isNativePlatform()) {
    const { FirebaseAuthentication } = await import("@capacitor-firebase/authentication");
    const signInResult = await Promise.race([
      FirebaseAuthentication.signInWithApple(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Apple sign-in timed out")), 30000)),
    ]);
    const idToken = signInResult.credential?.idToken;
    if (!idToken) throw new Error("Apple sign-in completed without an ID token");
    const credential = provider.credential({
      idToken,
      rawNonce: signInResult.credential?.nonce,
    });
    const result = await signInWithCredential(auth, credential);
    return result.user;
  }

  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutCloud() {
  if (!auth) return;
  if (Capacitor.isNativePlatform()) {
    try {
      const { FirebaseAuthentication } = await import("@capacitor-firebase/authentication");
      await FirebaseAuthentication.signOut();
    } catch {
      /* native plugin unavailable */
    }
  }
  await signOut(auth);
  emitStatus({ active: false, syncing: false, paused: false, userEmail: undefined, message: "Signed out" });
}

/**
 * Permanently delete the user's account: their synced cloud data AND the auth
 * account itself. Required by the App Store / Play for any app with sign-in.
 * Re-authenticates if the session is too old (Firebase requires a recent login
 * to delete an account).
 */
export async function deleteCloudAccount(): Promise<void> {
  if (!auth) throw new Error("Cloud sync is not configured");
  let user = auth.currentUser;
  if (!user) throw new Error("Not signed in");

  const wipeData = async (u: User) => {
    if (db) { try { await deleteDoc(syncRef(u)); } catch { /* best effort */ } }
  };

  await wipeData(user);
  try {
    await user.delete();
  } catch (e: any) {
    if (e?.code === "auth/requires-recent-login") {
      await reauthenticateCloudUser(); // re-prompt, then retry
      user = auth.currentUser;
      if (user) { await wipeData(user); await user.delete(); }
    } else {
      throw e;
    }
  }

  // clear the native plugin session too
  if (Capacitor.isNativePlatform()) {
    try {
      const { FirebaseAuthentication } = await import("@capacitor-firebase/authentication");
      await FirebaseAuthentication.signOut();
    } catch { /* native plugin unavailable */ }
  }
  emitStatus({ active: false, syncing: false, paused: false, userEmail: undefined, message: "Account deleted" });
}

async function reauthenticateCloudUser(): Promise<User> {
  const providerId = auth?.currentUser?.providerData?.[0]?.providerId;
  return providerId === "apple.com" ? signInWithApple() : signInWithGoogle();
}

export function startRealtimeSync(
  user: User,
  handlers: {
    onConflict: (conflict: SyncConflict) => void;
    onScheduleConflicts?: (conflicts: ScheduleConflict[]) => void;
  }
): Unsubscribe {
  if (!db) throw new Error("Cloud sync is not configured");
  const ref = syncRef(user);
  const deviceId = getDeviceId();
  let ready = false;
  let debounce: ReturnType<typeof setTimeout> | null = null;

  emitStatus({ active: true, syncing: true, paused: false, userEmail: user.email || user.displayName || undefined, error: undefined });

  const unsubscribeStore = useStore.subscribe(() => {
    if (!ready || muted || pausedForConflict) return;
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      void pushIfChanged(user).catch((err) => emitStatus({ syncing: false, error: err instanceof Error ? err.message : "Sync failed" }));
    }, 1200);
  });

  const unsubscribeDoc = onSnapshot(
    ref,
    (snap) => {
      const data = snap.data() as CloudDoc | undefined;
      if (!snap.exists() || !data?.payload || !data.revision) {
        ready = true;
        void pushLocalState(user).catch((err) => emitStatus({ syncing: false, error: err instanceof Error ? err.message : "Sync failed" }));
        return;
      }

      const meta = getSyncMeta();
      const remoteHash = hashPayload(data.payload);
      const localPayload = currentSyncPayload();
      const localHash = hashPayload(localPayload);
      const fromThisDevice = data.deviceId === deviceId;

      if (fromThisDevice && localHash !== remoteHash) {
        ready = true;
        setSyncMeta({ ...meta, lastAppliedRevision: data.revision, lastSyncedHash: remoteHash, lastSyncedAt: Date.now() });
        void pushIfChanged(user).catch((err) => emitStatus({ syncing: false, error: err instanceof Error ? err.message : "Sync failed" }));
        return;
      }

      if (fromThisDevice || localHash === remoteHash) {
        ready = true;
        setSyncMeta({ ...meta, lastAppliedRevision: data.revision, lastSyncedHash: remoteHash, lastSyncedAt: Date.now() });
        pausedForConflict = false;
        emitStatus({ active: true, syncing: false, paused: false, lastSyncedAt: Date.now(), message: "Synced", error: undefined });
        return;
      }

      const localChanged = !!meta.lastSyncedHash && localHash !== meta.lastSyncedHash;
      const remoteChanged = data.revision !== meta.lastAppliedRevision;
      if (!meta.lastSyncedHash || (localChanged && remoteChanged)) {
        ready = true;
        pausedForConflict = true;
        const mergedPayload = mergePayloads(localPayload, data.payload);
        handlers.onConflict({
          remotePayload: data.payload,
          remoteRevision: data.revision,
          remoteDeviceId: data.deviceId,
          remoteUpdatedAt: data.clientUpdatedAt,
          localPayload,
          localHash,
          remoteHash,
          conflicts: findScheduleConflicts(payloadEvents(mergedPayload)),
        });
        emitStatus({ active: true, syncing: false, paused: true, message: "Sync conflict", error: undefined });
        return;
      }

      ready = true;
      applyPayload(data.payload, data.revision, remoteHash);
      const conflicts = findScheduleConflicts(payloadEvents(data.payload));
      if (conflicts.length) handlers.onScheduleConflicts?.(conflicts);
    },
    (err) => emitStatus({ active: true, syncing: false, paused: false, error: err.message })
  );

  return () => {
    if (debounce) clearTimeout(debounce);
    unsubscribeStore();
    unsubscribeDoc();
    emitStatus({ active: false, syncing: false, paused: false });
  };
}

export async function pushLocalState(user: User) {
  if (!db) throw new Error("Cloud sync is not configured");
  const payload = currentSyncPayload();
  const hash = hashPayload(payload);
  const revision = makeRevision();
  await setDoc(syncRef(user), {
    payload,
    revision,
    deviceId: getDeviceId(),
    clientUpdatedAt: Date.now(),
    updatedAt: serverTimestamp(),
  });
  pausedForConflict = false;
  setSyncMeta({ ...getSyncMeta(), lastAppliedRevision: revision, lastSyncedHash: hash, lastSyncedAt: Date.now() });
  emitStatus({ active: true, syncing: false, paused: false, lastSyncedAt: Date.now(), message: "Synced", error: undefined });
}

export async function pushIfChanged(user: User) {
  if (!db) throw new Error("Cloud sync is not configured");
  const meta = getSyncMeta();
  const payload = currentSyncPayload();
  const hash = hashPayload(payload);
  if (hash === meta.lastSyncedHash) return;

  emitStatus({ active: true, syncing: true, paused: false, error: undefined });
  const snap = await getDoc(syncRef(user));
  const data = snap.data() as CloudDoc | undefined;
  if (snap.exists() && data?.payload && data.revision && data.revision !== meta.lastAppliedRevision) {
    const remoteHash = hashPayload(data.payload);
    if (remoteHash !== hash) {
      pausedForConflict = true;
      emitStatus({ active: true, syncing: false, paused: true, message: "Sync conflict" });
      throw new Error("Cloud changed on another device. Review the sync conflict.");
    }
  }
  await pushLocalState(user);
}

export async function pullCloudState(user: User): Promise<boolean> {
  if (!db) throw new Error("Cloud sync is not configured");
  const snap = await getDoc(syncRef(user));
  const data = snap.data() as CloudDoc | undefined;
  if (!snap.exists() || !data?.payload || !data.revision) return false;
  applyPayload(data.payload, data.revision, hashPayload(data.payload));
  return true;
}

export async function resolveSyncConflict(user: User, conflict: SyncConflict, resolution: "local" | "remote" | "merge") {
  if (resolution === "remote") {
    applyPayload(conflict.remotePayload, conflict.remoteRevision, conflict.remoteHash);
    pausedForConflict = false;
    return findScheduleConflicts(payloadEvents(conflict.remotePayload));
  }

  if (resolution === "merge") {
    const payload = mergePayloads(currentSyncPayload(), conflict.remotePayload);
    applyPayload(payload, conflict.remoteRevision, hashPayload(payload));
    await pushLocalState(user);
    pausedForConflict = false;
    return findScheduleConflicts(payloadEvents(payload));
  }

  await pushLocalState(user);
  pausedForConflict = false;
  return findScheduleConflicts(useStore.getState().events || []);
}

export function findScheduleConflicts(events: SchedEvent[], horizonDays = 120): ScheduleConflict[] {
  const out: ScheduleConflict[] = [];
  const start = dayjs().subtract(7, "day");
  const end = dayjs().add(horizonDays, "day");
  // Only timed blocks can clash — all-day events and reminders are header items.
  const expanded = expandEventsForConflicts(events, start, end).filter((e) => !e.cancelled && !e.allDay && !e.reminder);
  const byDate = new Map<string, SchedEvent[]>();
  for (const event of expanded) byDate.set(event.date, [...(byDate.get(event.date) || []), event]);

  for (const [date, dayEvents] of byDate) {
    const sorted = dayEvents.sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i];
        const b = sorted[j];
        if (toMin(b.start) >= toMin(a.end)) break;
        if (a.id === b.id || isSoftOverlap(a, b)) continue;
        out.push({ id: `${date}-${a.id}-${b.id}`, date, a, b });
        if (out.length >= 20) return out;
      }
    }
  }
  return out;
}

function syncRef(user: User) {
  if (!db) throw new Error("Cloud sync is not configured");
  return doc(db, ...SYNC_DOC_PATH, user.uid, "sync", "state");
}

function currentSyncPayload() {
  const source = useStore.getState() as unknown as Record<string, unknown>;
  const state: SyncState = {};
  for (const key of SYNC_KEYS) state[key] = source[key];
  return JSON.stringify({ state, version: 0 });
}

function applyPayload(payload: string, revision?: string, hash?: string) {
  const parsed = parsePayload(payload);
  muted = true;
  useStore.setState(parsed.state as never, false);
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: parsed.state, version: parsed.version ?? 0 }));
  const nextHash = hash ?? hashPayload(payload);
  setSyncMeta({ ...getSyncMeta(), lastAppliedRevision: revision, lastSyncedHash: nextHash, lastSyncedAt: Date.now() });
  emitStatus({ active: true, syncing: false, paused: false, lastSyncedAt: Date.now(), message: "Synced", error: undefined });
  queueMicrotask(() => { muted = false; });
}

function parsePayload(payload: string): { state: SyncState; version?: number } {
  const raw = JSON.parse(payload);
  const input = raw?.state && typeof raw.state === "object" ? raw.state : raw;
  const state: SyncState = {};
  for (const key of SYNC_KEYS) {
    if (key in input) state[key] = input[key];
  }
  return { state, version: typeof raw?.version === "number" ? raw.version : 0 };
}

function mergePayloads(localPayload: string, remotePayload: string) {
  const local = parsePayload(localPayload).state;
  const remote = parsePayload(remotePayload).state;
  const merged: SyncState = { ...remote, ...local };

  merged.goals = { ...(remote.goals as object | undefined), ...(local.goals as object | undefined) };
  merged.notifPrefs = { ...(remote.notifPrefs as object | undefined), ...(local.notifPrefs as object | undefined) };
  merged.calendarSync = { ...(remote.calendarSync as object | undefined), ...(local.calendarSync as object | undefined) };
  merged.investmentProfile = { ...(remote.investmentProfile as object | undefined), ...(local.investmentProfile as object | undefined) };
  merged.featurePrompts = { ...(remote.featurePrompts as object | undefined), ...(local.featurePrompts as object | undefined) };
  merged.syllabi = { ...(remote.syllabi as object | undefined), ...(local.syllabi as object | undefined) };

  for (const key of ["events", "expenses", "userGoals", "importJobs", "courses", "courseSources", "courseItems", "comments", "links", "history", "checkIns"] as SyncKey[]) {
    merged[key] = mergeRecords(remote[key], local[key]);
  }
  if (Array.isArray(merged.events)) {
    merged.events = [...(merged.events as SchedEvent[])].sort((a, b) => (a.date + a.start + a.title).localeCompare(b.date + b.start + b.title));
  }
  return JSON.stringify({ state: merged, version: 0 });
}

function mergeRecords(remoteValue: unknown, localValue: unknown) {
  const remote = Array.isArray(remoteValue) ? remoteValue : [];
  const local = Array.isArray(localValue) ? localValue : [];
  const byKey = new Map<string, unknown>();
  for (const item of remote) byKey.set(recordKey(item), item);
  for (const item of local) byKey.set(recordKey(item), item);
  return [...byKey.values()];
}

function recordKey(item: unknown) {
  if (item && typeof item === "object") {
    const rec = item as Record<string, unknown>;
    if (typeof rec.id === "string") return `id:${rec.id}`;
    // Records without a stable id (e.g. check-ins) are uniquely identified by their
    // timestamp. Key on that BEFORE date — keying on `date` alone collapsed every
    // distinct same-day record into one and silently dropped the rest, which was the
    // "merge deletes some data" bug.
    if (typeof rec.ts === "number") return `ts:${rec.ts}`;
  }
  // No id and no timestamp: key by full content so two genuinely different records
  // are never merged away (identical copies still dedupe to the same key).
  return `raw:${JSON.stringify(item)}`;
}

function payloadEvents(payload: string): SchedEvent[] {
  const state = parsePayload(payload).state;
  return Array.isArray(state.events) ? state.events as SchedEvent[] : [];
}

function getSyncMeta(): SyncMeta {
  const fallback = { deviceId: getDeviceId() };
  try {
    const raw = localStorage.getItem(META_KEY);
    return raw ? { ...fallback, ...JSON.parse(raw), deviceId: getDeviceId() } : fallback;
  } catch {
    return fallback;
  }
}

function setSyncMeta(meta: SyncMeta) {
  localStorage.setItem(META_KEY, JSON.stringify({ ...meta, deviceId: getDeviceId() }));
}

function getDeviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = `dev_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

function makeRevision() {
  return `${Date.now()}_${getDeviceId()}_${Math.random().toString(36).slice(2, 8)}`;
}

function hashPayload(payload: string) {
  let h = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function emitStatus(patch: Partial<CloudSyncStatus>) {
  status = { ...status, ...patch };
  for (const cb of statusListeners) cb(status);
}

function toMin(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function isSoftOverlap(a: SchedEvent, b: SchedEvent) {
  return a.cancelled || b.cancelled || (a.category === "other" && b.category === "other" && a.title === b.title);
}

function expandEventsForConflicts(events: SchedEvent[], from: dayjs.Dayjs, to: dayjs.Dayjs): SchedEvent[] {
  const out: SchedEvent[] = [];
  for (const e of events) {
    const base = dayjs(e.date);
    const seriesEnd = e.recurrenceEnd ? dayjs(e.recurrenceEnd).endOf("day") : null;
    const step = e.recurrence === "daily" ? 1 : e.recurrence === "weekly" ? 7 : e.recurrence === "biweekly" ? 14 : 0;
    const ex = new Set(e.exDates || []);
    if (e.recurrence === "monthly") {
      let cur = base;
      while (cur.isAfter(from)) cur = cur.subtract(1, "month");
      while (cur.isBefore(to.add(1, "day"))) {
        const iso = cur.format("YYYY-MM-DD");
        if (seriesEnd && cur.isAfter(seriesEnd)) break;
        if (cur.isAfter(from.subtract(1, "day")) && !ex.has(iso)) out.push({ ...e, date: iso });
        cur = cur.add(1, "month");
      }
      continue;
    }
    if (!step) {
      if (base.isAfter(from.subtract(1, "day")) && base.isBefore(to.add(1, "day"))) out.push(e);
      continue;
    }
    let cur = base;
    while (cur.isAfter(from)) cur = cur.subtract(step, "day");
    while (cur.isBefore(to.add(1, "day"))) {
      const iso = cur.format("YYYY-MM-DD");
      if (seriesEnd && cur.isAfter(seriesEnd)) break;
      if (cur.isAfter(from.subtract(1, "day")) && !ex.has(iso)) out.push({ ...e, date: iso });
      cur = cur.add(step, "day");
    }
  }
  return out.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}
