import { Capacitor } from "@capacitor/core";
import { GoogleAuthProvider, OAuthProvider, getRedirectResult, onAuthStateChanged, reauthenticateWithCredential, reauthenticateWithPopup, signInWithCredential, signInWithPopup, signInWithRedirect, signOut, type AuthCredential, type User } from "firebase/auth";
import { deleteDoc, doc, getDoc, onSnapshot, runTransaction, serverTimestamp, setDoc, type Unsubscribe } from "firebase/firestore";
import dayjs from "dayjs";
import { auth, db, firebaseReady } from "./firebase";
import { useStore } from "./store";
import { expandEvents } from "./date";
import { repairEventCollection, type EventRepairResult } from "./eventSanitize";
import { isDuplicateLikeEvent } from "./eventIdentity";
import type { EventLink, SchedEvent } from "./types";
import { syncLog } from "./syncDebug";
import { runSyncTransaction } from "./syncCoordinator";
import { clearImportPayloads } from "./importPayloadStore";

const STORAGE_KEY = "smartschedule-v1";
const META_KEY = "smartschedule-sync-meta-v1";
const DEVICE_KEY = "smartschedule-device-id";
const SYNC_DOC_PATH = ["apps", "smartschedule", "users"] as const;
const CLOUD_PUSH_QUIET_MS = 6500;
const DELETED_RECORD_TTL_MS = 90 * 24 * 60 * 60 * 1000;

// What syncs to the cloud = real cross-device DATA. Device-/UI-specific PREFERENCES are
// deliberately NOT here: they live in this device's localStorage only. Syncing them caused the
// "my settings reset to default when I reopen the app" bug — on launch the cloud copy (possibly
// stale, or written by another device / an older build) would overwrite what the user just set.
// Excluded on purpose: calendarSync + notifPrefs (per-device: each device has its own calendar
// links and notification permissions — these must never be clobbered by another device), and
// language/themeMode/accent/mapsProvider/widgetOrder (UI presets that should feel stable and
// instant from local storage, never reverted by a cloud round-trip).
const SYNC_KEYS = [
  "onboarded",
  "areas",
  "goals",
  "events",
  "expenses",
  "debts",
  "userGoals",
  "importJobs",
  "courses",
  "courseSources",
  "courseItems",
  "usage",
  "comments",
  "links",
  "history",
  "syllabi",
  "checkIns",
  "investmentProfile",
  "featurePrompts",
] as const;

type SyncKey = (typeof SYNC_KEYS)[number];
type SyncState = Partial<Record<SyncKey, unknown>>;
const RECORD_SYNC_KEYS = [
  "events",
  "expenses",
  "debts",
  "userGoals",
  "importJobs",
  "courses",
  "courseSources",
  "courseItems",
  "comments",
  "links",
  "history",
  "checkIns",
] as const satisfies readonly SyncKey[];
type RecordSyncKey = (typeof RECORD_SYNC_KEYS)[number];
type DeletedRecords = Partial<Record<RecordSyncKey, Record<string, number>>>;
type RecordKeys = Partial<Record<RecordSyncKey, string[]>>;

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
  deletedRecords?: DeletedRecords;
  recordKeys?: RecordKeys;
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
const accountDeletesInFlight = new Set<string>();
const cloudResetsInFlight = new Set<string>();
const statusListeners = new Set<(status: CloudSyncStatus) => void>();
let memorySyncMeta: SyncMeta | null = null;
let memoryDeviceId = "";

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

function prefersRedirectAuth(): boolean {
  if (Capacitor.isNativePlatform()) return false;
  try {
    const ua = navigator.userAgent || "";
    const touch = navigator.maxTouchPoints > 1;
    return touch && /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
  } catch {
    return false;
  }
}

function redirectStartedError(): Error {
  return new Error("Redirecting to sign in...");
}

function shouldFallbackToRedirect(err: unknown): boolean {
  const code = typeof err === "object" && err && "code" in err ? String((err as { code?: unknown }).code || "") : "";
  return code === "auth/popup-blocked" ||
    code === "auth/popup-closed-by-user" ||
    code === "auth/cancelled-popup-request" ||
    code === "auth/operation-not-supported-in-this-environment";
}

async function signInWithWebProvider(provider: GoogleAuthProvider | OAuthProvider): Promise<User> {
  if (!auth) throw new Error("Firebase is not configured");
  if (prefersRedirectAuth()) {
    await signInWithRedirect(auth, provider);
    throw redirectStartedError();
  }
  try {
    const result = await signInWithPopup(auth, provider);
    return result.user;
  } catch (err) {
    if (!shouldFallbackToRedirect(err)) throw err;
    await signInWithRedirect(auth, provider);
    throw redirectStartedError();
  }
}

export async function completeRedirectSignIn(): Promise<User | null> {
  if (!firebaseReady || !auth || Capacitor.isNativePlatform()) return null;
  const result = await getRedirectResult(auth).catch((err) => {
    console.warn("[auth] redirect result failed", err);
    return null;
  });
  return result?.user || auth.currentUser || null;
}

export async function signInWithGoogle(): Promise<User> {
  if (!firebaseReady || !auth) throw new Error("Firebase is not configured");
  const provider = googleProvider();

  if (Capacitor.isNativePlatform()) {
    const result = await signInWithCredential(auth, await nativeGoogleCredential());
    return result.user;
  }

  return signInWithWebProvider(provider);
}

export async function signInWithApple(): Promise<User> {
  if (!firebaseReady || !auth) throw new Error("Firebase is not configured");
  const provider = appleProvider();

  if (Capacitor.isNativePlatform()) {
    const result = await signInWithCredential(auth, await nativeAppleCredential(provider));
    return result.user;
  }

  return signInWithWebProvider(provider);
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
  // Industry standard: revert RevenueCat to a fresh anonymous customer so the
  // signed-out account's subscription no longer applies on this device, and
  // authoritatively drop local paid state (Pro features disappear immediately).
  try {
    const [{ revenueCatLogOut }, { useStore }] = await Promise.all([import("./billing"), import("./store")]);
    const ent = await revenueCatLogOut();
    useStore.getState().applyStoreEntitlement(ent);
    useStore.getState().reconcileBilling();
  } catch {
    /* sign-out must still succeed even if the billing reset hiccups */
  }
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
  const cloudAuth = auth;
  let user = cloudAuth.currentUser;
  if (!user) throw new Error("Not signed in");
  const targetUid = user.uid;
  const deletingUids = new Set<string>([targetUid]);
  let appleAuthorizationCode: string | undefined;
  accountDeletesInFlight.add(targetUid);
  muted = true;

  const wipeData = async (u: User) => {
    if (db) await deleteDoc(syncRef(u));
  };
  const currentTargetUser = () => {
    const next = cloudAuth.currentUser;
    if (!next || next.uid !== targetUid) throw new Error("Sign in again with the account you want to delete.");
    return next;
  };

  try {
    ({ user, appleAuthorizationCode } = await reauthenticateCloudUser(user));
    user = currentTargetUser();
    await wipeData(user);
    try {
      await revokeNativeAppleAccessIfNeeded(user, appleAuthorizationCode);
      await user.delete();
    } catch (e: any) {
      if (e?.code === "auth/requires-recent-login") {
        ({ user, appleAuthorizationCode } = await reauthenticateCloudUser(currentTargetUser()));
        user = currentTargetUser();
        await wipeData(user);
        await revokeNativeAppleAccessIfNeeded(user, appleAuthorizationCode);
        await user.delete();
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
    clearSyncMeta();
    pausedForConflict = false;
    // Deleting the account also reverts RevenueCat to anonymous and drops local
    // paid state, same as a sign-out.
    try {
      const [{ revenueCatLogOut }, { useStore }] = await Promise.all([import("./billing"), import("./store")]);
      const ent = await revenueCatLogOut();
      useStore.getState().applyStoreEntitlement(ent);
      useStore.getState().reconcileBilling();
    } catch { /* deletion must still complete even if the billing reset hiccups */ }
    emitStatus({ active: false, syncing: false, paused: false, userEmail: undefined, message: "Account deleted" });
  } finally {
    for (const uid of deletingUids) accountDeletesInFlight.delete(uid);
    muted = false;
  }
}

function googleProvider() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return provider;
}

function appleProvider() {
  const provider = new OAuthProvider("apple.com");
  provider.addScope("email");
  provider.addScope("name");
  return provider;
}

async function nativeGoogleCredential(): Promise<AuthCredential> {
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
  return GoogleAuthProvider.credential(credentialToken, accessToken ?? undefined);
}

async function nativeAppleCredential(provider = appleProvider()): Promise<AuthCredential> {
  return (await nativeAppleSignIn(provider)).credential;
}

async function nativeAppleSignIn(provider = appleProvider()): Promise<{ credential: AuthCredential; authorizationCode?: string }> {
  const { FirebaseAuthentication } = await import("@capacitor-firebase/authentication");
  const signInResult = await Promise.race([
    FirebaseAuthentication.signInWithApple(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Apple sign-in timed out")), 30000)),
  ]);
  const idToken = signInResult.credential?.idToken;
  if (!idToken) throw new Error("Apple sign-in completed without an ID token");
  return {
    credential: provider.credential({
      idToken,
      rawNonce: signInResult.credential?.nonce,
    }),
    authorizationCode: signInResult.credential?.authorizationCode,
  };
}

async function revokeNativeAppleAccessIfNeeded(user: User, authorizationCode?: string) {
  const usesApple = user.providerData.some((p) => p.providerId === "apple.com");
  if (!usesApple || !authorizationCode || !Capacitor.isNativePlatform()) return;
  const { FirebaseAuthentication } = await import("@capacitor-firebase/authentication");
  await FirebaseAuthentication.revokeAccessToken({ token: authorizationCode });
}

async function reauthenticateCloudUser(user: User): Promise<{ user: User; appleAuthorizationCode?: string }> {
  const providerId = user.providerData.find((p) => p.providerId === "apple.com" || p.providerId === "google.com")?.providerId;
  if (Capacitor.isNativePlatform()) {
    const appleSignIn = providerId === "apple.com" ? await nativeAppleSignIn() : null;
    const credential = appleSignIn ? appleSignIn.credential : await nativeGoogleCredential();
    const result = await reauthenticateWithCredential(user, credential);
    return { user: result.user, appleAuthorizationCode: appleSignIn?.authorizationCode };
  }

  const provider = providerId === "apple.com" ? appleProvider() : googleProvider();
  const result = await reauthenticateWithPopup(user, provider);
  return { user: result.user };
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

  const schedulePushIfChanged = () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = null;
      void pushIfChanged(user).catch((err) => emitStatus({ syncing: false, error: err instanceof Error ? err.message : "Sync failed" }));
    }, CLOUD_PUSH_QUIET_MS);
  };

  const unsubscribeStore = useStore.subscribe(() => {
    if (!ready || muted || pausedForConflict) return;
    syncLog("cloud.subscribe.fire");
    schedulePushIfChanged();
  });

  const unsubscribeDoc = onSnapshot(
    ref,
    (snap) => {
      void runSyncTransaction("cloud:snapshot", async () => {
        const data = snap.data() as CloudDoc | undefined;
        if (cloudResetsInFlight.has(user.uid)) {
          ready = true;
          return;
        }
        if (accountDeletesInFlight.has(user.uid)) {
          ready = true;
          emitStatus({ active: false, syncing: false, paused: false, userEmail: undefined, message: "Account deleted" });
          return;
        }
        if (!snap.exists() || !data?.payload || !data.revision) {
          ready = true;
          await pushLocalStateUnsafe(user);
          return;
        }

        const meta = getSyncMeta();
        const remoteHash = hashPayload(data.payload);
        const localPayload = currentSyncPayload();
        const localHash = hashPayload(localPayload);
        const fromThisDevice = data.deviceId === deviceId;

        if (fromThisDevice && localHash !== remoteHash) {
          ready = true;
          setSyncMetaFromPayload(data.payload, data.revision, remoteHash);
          schedulePushIfChanged();
          return;
        }

        if (fromThisDevice || localHash === remoteHash) {
          ready = true;
          setSyncMetaFromPayload(data.payload, data.revision, remoteHash);
          pausedForConflict = false;
          emitStatus({ active: true, syncing: false, paused: false, lastSyncedAt: Date.now(), message: "Synced", error: undefined });
          return;
        }

        const localChanged = !!meta.lastSyncedHash && localHash !== meta.lastSyncedHash;
        const remoteChanged = data.revision !== meta.lastAppliedRevision;
        if (localChanged && !remoteChanged) {
          ready = true;
          setSyncMetaFromPayload(data.payload, data.revision, remoteHash);
          schedulePushIfChanged();
          return;
        }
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
        applyPayloadUnsafe(data.payload, data.revision, remoteHash);
        const conflicts = findScheduleConflicts(payloadEvents(data.payload));
        if (conflicts.length) handlers.onScheduleConflicts?.(conflicts);
      }).catch((err) => emitStatus({ active: true, syncing: false, paused: false, error: err instanceof Error ? err.message : "Sync failed" }));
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
  return runSyncTransaction("cloud:push", () => pushLocalStateUnsafe(user));
}

async function pushLocalStateUnsafe(user: User, expectedRemoteRevision = getSyncMeta().lastAppliedRevision) {
  if (!db) throw new Error("Cloud sync is not configured");
  if (accountDeletesInFlight.has(user.uid)) return;
  if (cloudResetsInFlight.has(user.uid)) return;
  const payload = currentSyncPayload();
  const hash = hashPayload(payload);
  const revision = makeRevision();
  try {
    await runTransaction(db, async (tx) => {
      const ref = syncRef(user);
      const snap = await tx.get(ref);
      const data = snap.data() as CloudDoc | undefined;
      if (snap.exists() && data?.payload && data.revision) {
        const remoteHash = hashPayload(data.payload);
        const matchesExpected = !!expectedRemoteRevision && data.revision === expectedRemoteRevision;
        const alreadySamePayload = remoteHash === hash;
        if (!matchesExpected && !alreadySamePayload) {
          throw new Error("Cloud changed on another device. Review the sync conflict.");
        }
      } else if (expectedRemoteRevision) {
        throw new Error("Cloud changed on another device. Review the sync conflict.");
      }
      tx.set(ref, {
        payload,
        revision,
        deviceId: getDeviceId(),
        clientUpdatedAt: Date.now(),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes("Cloud changed on another device")) {
      pausedForConflict = true;
      emitStatus({ active: true, syncing: false, paused: true, message: "Sync conflict" });
    }
    throw err;
  }
  pausedForConflict = false;
  setSyncMetaFromPayload(payload, revision, hash);
  emitStatus({ active: true, syncing: false, paused: false, lastSyncedAt: Date.now(), message: "Synced", error: undefined });
}

export async function pushIfChanged(user: User) {
  return runSyncTransaction("cloud:push-if-changed", () => pushIfChangedUnsafe(user));
}

async function pushIfChangedUnsafe(user: User) {
  if (!db) throw new Error("Cloud sync is not configured");
  if (accountDeletesInFlight.has(user.uid)) return;
  const meta = getSyncMeta();
  const payload = currentSyncPayload();
  const hash = hashPayload(payload);
  if (hash === meta.lastSyncedHash) { syncLog("cloud.push.noop"); return; }
  syncLog("cloud.push", { events: payloadEvents(payload).length });

  emitStatus({ active: true, syncing: true, paused: false, error: undefined });
  try {
    await pushLocalStateUnsafe(user, meta.lastAppliedRevision);
  } catch (err) {
    pausedForConflict = true;
    emitStatus({ active: true, syncing: false, paused: true, message: "Sync conflict" });
    throw err;
  }
}

export async function pullCloudState(user: User): Promise<boolean> {
  return runSyncTransaction("cloud:pull", async () => {
    if (!db) throw new Error("Cloud sync is not configured");
    const snap = await getDoc(syncRef(user));
    const data = snap.data() as CloudDoc | undefined;
    if (!snap.exists() || !data?.payload || !data.revision) return false;
    applyPayloadUnsafe(data.payload, data.revision, hashPayload(data.payload));
    return true;
  });
}

export async function resolveSyncConflict(user: User, conflict: SyncConflict, resolution: "local" | "remote" | "merge") {
  return runSyncTransaction("cloud:resolve-conflict", async () => {
    if (resolution === "remote") {
      applyPayloadUnsafe(conflict.remotePayload, conflict.remoteRevision, conflict.remoteHash);
      pausedForConflict = false;
      return findScheduleConflicts(payloadEvents(conflict.remotePayload));
    }

    if (resolution === "merge") {
      const payload = mergePayloads(currentSyncPayload(), conflict.remotePayload);
      applyPayloadUnsafe(payload, conflict.remoteRevision, hashPayload(payload));
      await pushLocalStateUnsafe(user, conflict.remoteRevision);
      pausedForConflict = false;
      return findScheduleConflicts(payloadEvents(payload));
    }

    await pushLocalStateUnsafe(user, conflict.remoteRevision);
    pausedForConflict = false;
    return findScheduleConflicts(useStore.getState().events || []);
  });
}

/** Reset the local store and make the cloud copy reflect that reset immediately.
 * This does not rely on AccountSyncController staying mounted/entitled after the
 * reset downgrades the local tier to free. */
export async function resetLocalAndCloudData(): Promise<void> {
  return runSyncTransaction("cloud:reset", async () => {
    const user = auth?.currentUser || null;
    const uid = user?.uid;
    const previousState = useStore.getState();
    const previousPersisted = readPersistedStoreSnapshot();
    const previousMeta = getSyncMeta();
    if (uid) cloudResetsInFlight.add(uid);
    muted = true;
    pausedForConflict = false;
    try {
      clearSyncMeta();
      await clearImportPayloads().catch(() => {});
      try {
        useStore.getState().reset();
      } catch (err) {
        // Zustand persist writes after mutating memory. A full/private localStorage
        // should not block building the authoritative reset payload.
        syncLog("cloud.reset.persistFailed", { message: err instanceof Error ? err.message : String(err) });
      }
      if (user && db) {
        const payload = currentSyncPayload();
        const hash = hashPayload(payload);
        const revision = makeRevision();
        try {
          await setDoc(syncRef(user), {
            payload,
            revision,
            deviceId: getDeviceId(),
            clientUpdatedAt: Date.now(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          restoreLocalStoreSnapshot(previousState, previousPersisted);
          setSyncMeta(previousMeta);
          emitStatus({ active: true, syncing: false, paused: false, userEmail: user.email || user.displayName || undefined, error: err instanceof Error ? err.message : "Cloud reset failed" });
          throw err;
        }
        setSyncMetaFromPayload(payload, revision, hash);
        emitStatus({ active: true, syncing: false, paused: false, userEmail: user.email || user.displayName || undefined, lastSyncedAt: Date.now(), message: "Reset synced", error: undefined });
      } else {
        emitStatus({ active: false, syncing: false, paused: false, message: "Reset", error: undefined });
      }
    } finally {
      if (uid) cloudResetsInFlight.delete(uid);
      muted = false;
    }
  });
}

export function findScheduleConflicts(events: SchedEvent[], horizonDays = 120): ScheduleConflict[] {
  const out: ScheduleConflict[] = [];
  const start = dayjs().subtract(7, "day");
  const end = dayjs().add(horizonDays, "day");
  // Only timed blocks can clash — all-day events and reminders are header items.
  const expanded = expandEvents(events, start, end).filter((e) => !e.cancelled && !e.deviceDeletePending && !e.allDay && !e.reminder);
  const byDate = new Map<string, SchedEvent[]>();
  for (const event of expanded) byDate.set(event.date, [...(byDate.get(event.date) || []), event]);

  for (const [date, dayEvents] of byDate) {
    const sorted = dayEvents.sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i];
        const b = sorted[j];
        if (toMin(b.start) >= toMin(a.end)) break;
        if (a.id === b.id || isSoftOverlap(a, b) || isDuplicateLikeEvent(a, b)) continue;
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

/** Events mirrored from THIS device's OS calendar are per-device — they're re-derived from the
 *  local calendar on every sync. Syncing them through the cloud makes them appear/disappear as
 *  the cloud copy and the live calendar pull fight over the events array. Keep them out. */
function isDeviceMirror(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { origin?: string }).origin === "device";
}

/** Per-device calendar linkage (native ids + the dirty flag) must not sync: those ids only
 *  mean anything on the device that created them, and the flag toggling true→false every
 *  calendar sync would churn the cloud hash and trigger a needless push each run. */
function stripDeviceLinkage(e: SchedEvent): SchedEvent {
  if (e.extId === undefined && e.deviceSyncIds === undefined && !e.deviceDirty && !e.deviceDeletePending && e.deviceLocalEditAt === undefined && e.deviceLocalRevision === undefined && e.deviceRemoteModifiedAt === undefined && e.deviceSyncBaseline === undefined) return e;
  const {
    extId: _x,
    deviceSyncIds: _d,
    deviceDirty: _dd,
    deviceDeletePending: _dp,
    deviceLocalEditAt: _localEditAt,
    deviceLocalRevision: _localRevision,
    deviceRemoteModifiedAt: _remoteModifiedAt,
    deviceSyncBaseline: _syncBaseline,
    ...rest
  } = e;
  return rest as SchedEvent;
}

function hasDeviceLink(e: SchedEvent): boolean {
  return !!e.extId || Object.keys(e.deviceSyncIds || {}).length > 0 || !!e.deviceDirty;
}

function calendarLinkKeys(e: SchedEvent): string[] {
  return [e.extId, ...Object.values(e.deviceSyncIds || {})].filter(Boolean) as string[];
}

function calendarLinkClaimedByOther(events: SchedEvent[], event: SchedEvent): boolean {
  const keys = new Set(calendarLinkKeys(event));
  if (!keys.size) return false;
  return events.some((other) => other.id !== event.id && calendarLinkKeys(other).some((key) => keys.has(key)));
}

function deviceDeleteTombstone(event: SchedEvent): SchedEvent {
  return {
    ...event,
    cancelled: true,
    done: false,
    deviceDirty: true,
    deviceDeletePending: true,
    deviceLocalEditAt: Date.now(),
    deviceLocalRevision: (event.deviceLocalRevision || 0) + 1,
  };
}

function writeMergedPersistedStore(syncState: SyncState, version = 0) {
  try {
    const existing = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    const existingState = existing?.state && typeof existing.state === "object" ? existing.state : {};
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...existing,
        version: existing.version ?? version,
        state: { ...existingState, ...syncState },
      }),
    );
  } catch {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: syncState, version }));
    } catch {
      /* storage can be unavailable/full; Zustand still holds the applied state */
    }
  }
}

function readPersistedStoreSnapshot(): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

function restoreLocalStoreSnapshot(previousState: ReturnType<typeof useStore.getState>, previousPersisted: string | null) {
  try {
    useStore.setState(previousState, true);
  } catch (err) {
    syncLog("cloud.reset.rollbackMemoryFailed", { message: err instanceof Error ? err.message : String(err) });
  }
  try {
    if (typeof localStorage === "undefined") return;
    if (previousPersisted == null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, previousPersisted);
  } catch (err) {
    syncLog("cloud.reset.rollbackPersistFailed", { message: err instanceof Error ? err.message : String(err) });
  }
}

function currentSyncPayload() {
  const source = useStore.getState() as unknown as Record<string, unknown>;
  const state: SyncState = {};
  for (const key of SYNC_KEYS) state[key] = source[key];
  if (Array.isArray(state.events)) {
    const repaired = repairEventCollection((state.events as SchedEvent[]).filter((e) => !isDeviceMirror(e) && !e.deviceDeletePending).map(stripDeviceLinkage));
    state.events = repaired.events;
    if (Array.isArray(state.links)) state.links = rewireEventLinks(state.links as EventLink[], repaired);
  }
  normalizeSyncStateReferences(state);
  const meta = getSyncMeta();
  let deleted = collectDeletedRecords(state, meta);
  applyDeletedRecordsToState(state, deleted);
  normalizeSyncStateReferences(state);
  deleted = collectDeletedRecords(state, { ...meta, deletedRecords: deleted });
  if (!sameDeletedRecords(deleted, meta.deletedRecords)) setSyncMeta({ ...meta, deletedRecords: deleted });
  return JSON.stringify({ state, deleted, version: 0 });
}

function applyPayloadUnsafe(payload: string, revision?: string, hash?: string) {
  const parsed = parsePayload(payload);
  const meta = getSyncMeta();
  parsed.deleted = mergeDeletedRecords(parsed.deleted, impliedRemoteDeletedRecords(parsed.state, meta.recordKeys));
  applyDeletedRecordsToState(parsed.state, parsed.deleted);
  normalizeSyncStateReferences(parsed.state);
  const cloudRecordKeys = recordKeysFromState(parsed.state);
  muted = true;
  try {
    // Keep this device's own calendar linkage. The cloud payload carries pure event CONTENT
    // (no native ids, no device-mirror events). Re-attach local device-mirror events and graft
    // local linkage back onto matching synced events — so applying the cloud copy never disturbs
    // the calendar mirror. This is what stops the cloud↔calendar oscillation.
    if ("events" in parsed.state) {
      const localEvents = useStore.getState().events || [];
      const localDevice = localEvents.filter((e) => isDeviceMirror(e));
      const localTombstones = localEvents.filter((e) => e.deviceDeletePending);
      const tombstoneIds = new Set(localTombstones.map((e) => e.id));
      const localById = new Map(localEvents.map((e) => [e.id, e]));
      const incomingIds = new Set(Array.isArray(parsed.state.events) ? (parsed.state.events as SchedEvent[]).map((e) => e.id) : []);
      const remoteDeletedLinked = localEvents
        .filter((e) =>
          !isDeviceMirror(e) &&
          !e.deviceDeletePending &&
          !incomingIds.has(e.id) &&
          hasDeviceLink(e) &&
          !calendarLinkClaimedByOther(localEvents, e)
        )
        .map(deviceDeleteTombstone);
      const incoming = (Array.isArray(parsed.state.events) ? (parsed.state.events as SchedEvent[]) : [])
        .filter((e) => !isDeviceMirror(e))
        .filter((e) => !tombstoneIds.has(e.id))
        .map((e) => {
          const local = localById.get(e.id);
          return local
            ? {
                ...e,
                extId: local.extId,
                deviceSyncIds: local.deviceSyncIds,
                deviceDirty: local.deviceDirty,
                deviceDeletePending: local.deviceDeletePending,
                deviceLocalEditAt: local.deviceLocalEditAt,
                deviceLocalRevision: local.deviceLocalRevision,
                deviceRemoteModifiedAt: local.deviceRemoteModifiedAt,
                deviceSyncBaseline: local.deviceSyncBaseline,
              }
            : e;
        });
      const repaired = repairEventCollection([...incoming, ...localDevice, ...localTombstones, ...remoteDeletedLinked]);
      parsed.state.events = repaired.events;
      if (Array.isArray(parsed.state.links)) parsed.state.links = rewireEventLinks(parsed.state.links as EventLink[], repaired);
      syncLog("cloud.apply", { incoming: incoming.length, localDevice: localDevice.length, localTombstones: localTombstones.length, remoteDeletedLinked: remoteDeletedLinked.length });
    }
    try {
      useStore.setState(parsed.state as never, false);
    } catch (err) {
      // Zustand persist writes through localStorage after mutating in-memory state.
      // If storage is full/private, keep the applied in-memory state and continue.
      syncLog("cloud.apply.persistFailed", { message: err instanceof Error ? err.message : String(err) });
    }
    writeMergedPersistedStore(parsed.state, parsed.version ?? 0);
    const nextHash = hash ?? hashPayload(payload);
    setSyncMeta({ ...getSyncMeta(), lastAppliedRevision: revision, lastSyncedHash: nextHash, lastSyncedAt: Date.now(), deletedRecords: parsed.deleted, recordKeys: cloudRecordKeys });
    emitStatus({ active: true, syncing: false, paused: false, lastSyncedAt: Date.now(), message: "Synced", error: undefined });
  } finally {
    queueMicrotask(() => { muted = false; });
  }
}

function parsePayload(payload: string): { state: SyncState; version?: number; deleted: DeletedRecords } {
  const raw = JSON.parse(payload);
  const input = raw?.state && typeof raw.state === "object" ? raw.state : raw;
  const state: SyncState = {};
  for (const key of SYNC_KEYS) {
    if (key in input) state[key] = input[key];
  }
  return { state, version: typeof raw?.version === "number" ? raw.version : 0, deleted: normalizeDeletedRecords(raw?.deleted) };
}

function mergePayloads(localPayload: string, remotePayload: string) {
  const localParsed = parsePayload(localPayload);
  const remoteParsed = parsePayload(remotePayload);
  const local = localParsed.state;
  const remote = remoteParsed.state;
  const deleted = mergeDeletedRecords(remoteParsed.deleted, localParsed.deleted);
  const merged: SyncState = { ...remote, ...local };

  merged.goals = { ...(remote.goals as object | undefined), ...(local.goals as object | undefined) };
  merged.investmentProfile = { ...(remote.investmentProfile as object | undefined), ...(local.investmentProfile as object | undefined) };
  merged.featurePrompts = { ...(remote.featurePrompts as object | undefined), ...(local.featurePrompts as object | undefined) };
  merged.syllabi = { ...(remote.syllabi as object | undefined), ...(local.syllabi as object | undefined) };

  for (const key of ["events", "expenses", "debts", "userGoals", "importJobs", "courses", "courseSources", "courseItems", "comments", "links", "history", "checkIns"] as SyncKey[]) {
    merged[key] = mergeRecords(remote[key], local[key], deleted[key as RecordSyncKey]);
  }
  applyDeletedRecordsToState(merged, deleted);
  normalizeSyncStateReferences(merged);
  if (Array.isArray(merged.events)) {
    const repaired = repairEventCollection(merged.events as SchedEvent[]);
    merged.events = repaired.events.sort((a, b) => (a.date + a.start + a.title).localeCompare(b.date + b.start + b.title));
    if (Array.isArray(merged.links)) merged.links = rewireEventLinks(merged.links as EventLink[], repaired);
  }
  return JSON.stringify({ state: merged, deleted, version: 0 });
}

function mergeRecords(remoteValue: unknown, localValue: unknown, deleted?: Record<string, number>) {
  const remote = Array.isArray(remoteValue) ? remoteValue : [];
  const local = Array.isArray(localValue) ? localValue : [];
  const byKey = new Map<string, unknown>();
  for (const item of remote) {
    const key = recordKey(item);
    if (!deleted?.[key]) byKey.set(key, item);
  }
  for (const item of local) {
    const key = recordKey(item);
    if (!deleted?.[key]) byKey.set(key, item);
  }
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
  return Array.isArray(state.events) ? repairEventCollection(state.events as SchedEvent[]).events : [];
}

function rewireEventLinks(links: EventLink[], repair: EventRepairResult): EventLink[] {
  if (!links.length || !repair.removedIds.length) return links;
  const removed = new Set(repair.removedIds);
  const seen = new Set<string>();
  const out: EventLink[] = [];
  for (const link of links) {
    const dependentId = repair.mergedInto[link.dependentId] || link.dependentId;
    const prerequisiteId = repair.mergedInto[link.prerequisiteId] || link.prerequisiteId;
    if ((removed.has(link.dependentId) && !repair.mergedInto[link.dependentId]) || (removed.has(link.prerequisiteId) && !repair.mergedInto[link.prerequisiteId])) continue;
    if (dependentId === prerequisiteId) continue;
    const key = `${dependentId}|${prerequisiteId}|${link.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...link, dependentId, prerequisiteId });
  }
  return out;
}

function normalizeDeletedRecords(value: unknown): DeletedRecords {
  if (!value || typeof value !== "object") return {};
  const now = Date.now();
  const out: DeletedRecords = {};
  for (const key of RECORD_SYNC_KEYS) {
    const bucket = (value as Record<string, unknown>)[key];
    if (!bucket || typeof bucket !== "object") continue;
    const entries = Object.entries(bucket as Record<string, unknown>)
      .filter((entry): entry is [string, number] => typeof entry[0] === "string" && typeof entry[1] === "number" && Number.isFinite(entry[1]) && now - entry[1] <= DELETED_RECORD_TTL_MS)
      .sort(([a], [b]) => a.localeCompare(b));
    if (entries.length) out[key] = Object.fromEntries(entries);
  }
  return out;
}

function mergeDeletedRecords(...values: Array<DeletedRecords | undefined>): DeletedRecords {
  const merged: DeletedRecords = {};
  for (const value of values) {
    const normalized = normalizeDeletedRecords(value);
    for (const key of RECORD_SYNC_KEYS) {
      const bucket = normalized[key];
      if (!bucket) continue;
      const target = merged[key] || {};
      for (const [record, ts] of Object.entries(bucket)) target[record] = Math.max(target[record] || 0, ts);
      merged[key] = target;
    }
  }
  return normalizeDeletedRecords(merged);
}

function sameDeletedRecords(a?: DeletedRecords, b?: DeletedRecords): boolean {
  return JSON.stringify(normalizeDeletedRecords(a)) === JSON.stringify(normalizeDeletedRecords(b));
}

function recordKeysFromState(state: SyncState): RecordKeys {
  const out: RecordKeys = {};
  for (const key of RECORD_SYNC_KEYS) {
    const value = state[key];
    if (!Array.isArray(value)) continue;
    out[key] = [...new Set(value.map(recordKey))].sort();
  }
  return out;
}

function impliedRemoteDeletedRecords(state: SyncState, previous?: RecordKeys): DeletedRecords {
  if (!previous) return {};
  const now = Date.now();
  const current = recordKeysFromState(state);
  const out: DeletedRecords = {};
  for (const key of RECORD_SYNC_KEYS) {
    if (!Array.isArray(state[key])) continue;
    const currentKeys = new Set(current[key] || []);
    const missing = (previous[key] || []).filter((record) => !currentKeys.has(record));
    if (missing.length) out[key] = Object.fromEntries(missing.map((record) => [record, now]));
  }
  return out;
}

function collectDeletedRecords(state: SyncState, meta: SyncMeta): DeletedRecords {
  return mergeDeletedRecords(meta.deletedRecords, impliedRemoteDeletedRecords(state, meta.recordKeys));
}

function applyDeletedRecordsToState(state: SyncState, deleted: DeletedRecords): void {
  for (const key of RECORD_SYNC_KEYS) {
    const bucket = deleted[key];
    if (!bucket || !Array.isArray(state[key])) continue;
    state[key] = (state[key] as unknown[]).filter((item) => !bucket[recordKey(item)]);
  }
}

function normalizeSyncStateReferences(state: SyncState): void {
  if (!Array.isArray(state.events)) return;
  const eventIds = new Set((state.events as SchedEvent[]).map((e) => e.id));
  if (Array.isArray(state.links)) {
    const seen = new Set<string>();
    state.links = (state.links as EventLink[]).filter((link) => {
      if (!eventIds.has(link.dependentId) || !eventIds.has(link.prerequisiteId) || link.dependentId === link.prerequisiteId) return false;
      const key = `${link.dependentId}|${link.prerequisiteId}|${link.kind}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  if (Array.isArray(state.courseItems)) {
    state.courseItems = (state.courseItems as Array<Record<string, unknown>>).map((item) => {
      const createdEventIds = Array.isArray(item.createdEventIds) ? item.createdEventIds.filter((id) => typeof id === "string" && eventIds.has(id)) : undefined;
      if (!Array.isArray(item.createdEventIds)) return item;
      return { ...item, createdEventIds };
    });
  }
}

function setSyncMetaFromPayload(payload: string, revision?: string, hash?: string) {
  const parsed = parsePayload(payload);
  const deleted = normalizeDeletedRecords(parsed.deleted);
  setSyncMeta({
    ...getSyncMeta(),
    lastAppliedRevision: revision,
    lastSyncedHash: hash ?? hashPayload(payload),
    lastSyncedAt: Date.now(),
    deletedRecords: deleted,
    recordKeys: recordKeysFromState(parsed.state),
  });
}

function getSyncMeta(): SyncMeta {
  const fallback = { deviceId: getDeviceId() };
  try {
    const raw = localStorage.getItem(META_KEY);
    if (raw) {
      const next = { ...fallback, ...JSON.parse(raw), deviceId: fallback.deviceId };
      memorySyncMeta = next;
      return next;
    }
  } catch {
    /* storage can be disabled/full; use the in-memory meta for this session */
  }
  return memorySyncMeta ? { ...fallback, ...memorySyncMeta, deviceId: fallback.deviceId } : fallback;
}

function setSyncMeta(meta: SyncMeta) {
  const next = { ...meta, deviceId: getDeviceId() };
  memorySyncMeta = next;
  try {
    localStorage.setItem(META_KEY, JSON.stringify(next));
  } catch {
    /* best-effort persistence; memorySyncMeta keeps sync usable until reload */
  }
}

function clearSyncMeta() {
  memorySyncMeta = null;
  try {
    localStorage.removeItem(META_KEY);
  } catch {
    /* best-effort */
  }
}

function getDeviceId() {
  try {
    const stored = typeof localStorage !== "undefined" ? localStorage.getItem(DEVICE_KEY) : null;
    if (stored) {
      memoryDeviceId = stored;
      return stored;
    }
  } catch {
    /* use memory fallback */
  }
  if (!memoryDeviceId) memoryDeviceId = `dev_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(DEVICE_KEY, memoryDeviceId);
  } catch {
    /* best-effort */
  }
  return memoryDeviceId;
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

export const __cloudSyncInternalsForTests = {
  applyPayloadUnsafe,
  currentSyncPayload,
  getSyncMeta,
  mergePayloads,
  parsePayload,
  setSyncMeta,
  clearSyncMeta,
};

function toMin(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function isSoftOverlap(a: SchedEvent, b: SchedEvent) {
  return a.cancelled || b.cancelled || (a.category === "other" && b.category === "other" && a.title === b.title);
}
