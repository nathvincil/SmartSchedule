import { Capacitor } from "@capacitor/core";
import { GoogleAuthProvider, OAuthProvider, getRedirectResult, onAuthStateChanged, reauthenticateWithCredential, reauthenticateWithPopup, signInWithCredential, signInWithPopup, signInWithRedirect, signOut, type AuthCredential, type User } from "firebase/auth";
import { deleteDoc, doc, getDoc, onSnapshot, runTransaction, serverTimestamp, setDoc, type Unsubscribe } from "firebase/firestore";
import dayjs from "dayjs";
import { auth, db, firebaseReady } from "./firebase";
import { migrateBottomTabs, migrateTodayCards, normalizeInvestmentProfile, normalizeSharedEventLocalOverrides, TODAY_CARDS_VERSION, useStore } from "./store";
import { expandEvents } from "./date";
import { repairEventCollection, sanitizeStoredEvent, type EventRepairResult } from "./eventSanitize";
import { isDuplicateLikeEvent } from "./eventIdentity";
import { isReceivedSharedProjection } from "./sharedEventIdentity";
import { annotateCombinations, sanitizeEventCombinations } from "./eventCombinations";
import type { BottomDockTab, EventLink, InvestmentProfile, NotifPrefs, Persona, SchedEvent, SharedEventLocalOverride, UserProfile } from "./types";
import { syncLog } from "./syncDebug";
import { runSyncTransaction } from "./syncCoordinator";
import { clearImportPayloads } from "./importPayloadStore";
import { sanitizeReminderImportEvents } from "./reminderGroups";
import type { Course } from "./types";
import type { ImportJob } from "./importJob";
import { ALL_ACCENTS, type Accent } from "./tiers";
import { normalizeContactNickname } from "./userFacingText";
import { mergeCalendarHistory } from "./calendarReconciliation";
import { conflictDismissalKeysForKey } from "./retention";

const STORAGE_KEY = "smartschedule-v1";
const META_KEY = "smartschedule-sync-meta-v1";
const DEVICE_KEY = "smartschedule-device-id";
const SYNC_DOC_PATH = ["apps", "smartschedule", "users"] as const;
// A short quiet window coalesces rapid edits without making a second device feel
// stale. The Firestore listener remains live independently of this write debounce.
const CLOUD_PUSH_QUIET_MS = 350;
const DELETED_RECORD_TTL_MS = 90 * 24 * 60 * 60 * 1000;

// What syncs to the cloud = cross-device data plus a versioned account-preferences envelope.
// The envelope restores intentional settings after a sign-in without copying device authority:
// calendar links, last-sync state, OS notification authorization, and recipient-side share
// materialization stay local. This prevents a second phone from inheriting native ids or a
// permission grant it has never received while still making the app feel like the same account.
const SYNC_KEYS = [
  "onboarded",
  "areas",
  "goals",
  "events",
  "eventCombinations",
  "expenses",
  "debts",
  "userGoals",
  "importJobs",
  "courses",
  "courseSources",
  "courseItems",
  "flashcards",
  "lmsConnections",
  "earnedBadges",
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
interface AccountPreferences {
  version: 1;
  updatedAt: number;
  persona: Persona;
  userProfile: UserProfile;
  languageAuto: boolean;
  temperatureUnit: "celsius" | "fahrenheit";
  conflictNeverAsk: string[];
  discardedOverlapSuggestions?: string[];
  conflictReminders: Record<string, number>;
  language?: string;
  themeMode: "light" | "dark" | "system";
  accent: Accent;
  mapsProvider: "auto" | "apple" | "google";
  soundEffectsEnabled: boolean;
  notifPrefs: NotifPrefs;
  calendarAutoSync: boolean;
  whatsNewEnabled: boolean;
  widgetOrder: string[];
  todayCards: string[];
  todayCardsVersion: number;
  todaySourceSelection: string[] | null;
  tourSeen: boolean;
  seenFlows: Record<string, boolean>;
  pendingImportDemo: boolean;
  bottomTabs: BottomDockTab[];
  peopleDockDefaultApplied: boolean;
  bottomDockForcedResetApplied: boolean;
  activeTerm: string;
  activeTermInitialized: boolean;
  collapsedSettingsSections: string[];
  settingsSectionDefaultsApplied: boolean;
  contactNicknames: Record<string, string>;
  sharedEventLocalOverrides: Record<string, SharedEventLocalOverride>;
}
type SyncState = Partial<Record<SyncKey, unknown>> & { accountPrefs?: AccountPreferences };
const RECORD_SYNC_KEYS = [
  "events",
  "eventCombinations",
  "expenses",
  "debts",
  "userGoals",
  "importJobs",
  "courses",
  "courseSources",
  "courseItems",
  "flashcards",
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

export function isCloudSyncConflictError(err: unknown): boolean {
  return err instanceof Error && /cloud changed on another device/i.test(err.message);
}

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
    code === "auth/cancelled-popup-request" ||
    code === "auth/operation-not-supported-in-this-environment";
}

export function authErrorMessage(err: unknown, provider?: "apple" | "google"): string {
  const code = typeof err === "object" && err && "code" in err ? String((err as { code?: unknown }).code || "") : "";
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const numericStatus = /^(?:error:\s*)?(\d+)\s*:/i.exec(message)?.[1] || (/^\d+$/.test(code) ? code : "");
  if (/redirecting/i.test(message)) return "Redirecting to sign in...";
  // The native Apple framework returns these errors before Firebase receives a
  // credential. Never expose the framework's opaque error text to customers.
  if (provider === "apple" && /(?:AuthenticationServices\.)?AuthorizationError.*\b1001\b|ASAuthorizationError.*\b1001\b/i.test(message)) {
    return "Sign-in was closed before it finished.";
  }
  if (provider === "apple" && /(?:AuthenticationServices\.)?AuthorizationError.*\b1000\b|ASAuthorizationError.*\b1000\b/i.test(message)) {
    return "Apple sign-in is unavailable on this device right now. Check that you are signed in to iCloud with two-factor authentication, then try again.";
  }
  if (provider !== "apple" && (numericStatus === "10" || /developer[_ ]error|api(?:exception)?\s*:?\s*10\b/i.test(message))) {
    return "Google sign-in is not available in this version yet. Update Fasti from Google Play, then try again.";
  }
  if (numericStatus === "7") {
    return "Network connection failed during sign-in. Check your connection and try again.";
  }
  if (numericStatus === "16" || numericStatus === "12501") {
    return "Sign-in was closed before it finished.";
  }
  if (provider !== "apple" && (numericStatus === "17" || numericStatus === "18")) {
    return "Google services are not available on this device. Enable or update Google Play services, then try again.";
  }
  if (provider !== "apple" && /attempt to invoke virtual method|nullpointerexception|null object reference/i.test(message)) {
    return "Google services are not available on this device. Enable or update Google Play services, then try again.";
  }
  if (code === "auth/unauthorized-domain") {
    return "This domain is not authorized for sign-in yet. Add both getfasti.com and www.getfasti.com in Firebase Authentication > Settings > Authorized domains.";
  }
  if (code === "auth/operation-not-allowed") return "This sign-in provider is not enabled in Firebase Authentication.";
  if (code === "auth/popup-closed-by-user") return "Sign-in was closed before it finished.";
  if (code === "auth/popup-blocked") return "The sign-in popup was blocked. Allow popups for this site, then try again.";
  if (code === "auth/network-request-failed") return "Network connection failed during sign-in. Check your connection and try again.";
  if (code === "auth/account-exists-with-different-credential") return "This email already uses a different sign-in method. Try the same Apple or Google account you used in the app.";
  if (code === "auth/invalid-credential") return "That sign-in credential was rejected. Try again with the same account you used in the app.";
  if (numericStatus) return provider === "apple" ? "Apple sign-in didn't complete. Please try again." : provider === "google" ? "Google sign-in didn't complete. Please try again." : "Sign-in didn't complete. Please try again.";
  return err instanceof Error && err.message ? err.message : "Sign-in didn't complete. Please try again.";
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
  const result = await getRedirectResult(auth);
  return result?.user || auth.currentUser || null;
}

async function preserveGuestPurchaseIdentityBeforeSignIn(): Promise<void> {
  try {
    const billing = await import("./billing");
    billing.rememberGuestPurchaseIdentityForRecovery(await billing.currentRevenueCatAppUserID());
  } catch {
    // Sign-in should still work when billing is unavailable; existing signed-in
    // accounts can restore through RevenueCat later.
  }
}

export async function signInWithGoogle(): Promise<User> {
  if (!firebaseReady || !auth) throw new Error("Firebase is not configured");
  await preserveGuestPurchaseIdentityBeforeSignIn();
  const provider = googleProvider();

  if (Capacitor.isNativePlatform()) {
    const result = await signInWithCredential(auth, await nativeGoogleCredential());
    return result.user;
  }

  return signInWithWebProvider(provider);
}

export async function signInWithApple(): Promise<User> {
  if (!firebaseReady || !auth) throw new Error("Firebase is not configured");
  await preserveGuestPurchaseIdentityBeforeSignIn();
  const provider = appleProvider();

  if (Capacitor.isNativePlatform()) {
    const result = await signInWithCredential(auth, await nativeAppleCredential(provider));
    return result.user;
  }

  return signInWithWebProvider(provider);
}

export async function signOutCloud() {
  if (!auth) return;
  // Must run before signOut(auth) below — the unregister call needs the still-live
  // ID token, and a stale push token pointing at a signed-out account is exactly
  // the kind of leak this cleanup exists to prevent.
  try {
    const { unregisterPushNotifications } = await import("./pushNotify");
    await unregisterPushNotifications();
  } catch {
    /* best-effort */
  }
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
  // The next account on this device must never inherit this account's revision
  // baseline. Its own restore will establish a fresh baseline before realtime
  // sync starts.
  clearCloudSyncSessionMetadata();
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
    // Purge server-owned social/collaboration records while the Firebase ID
    // token is still valid. The endpoint is idempotent because Firebase may
    // require a second reauthentication attempt below.
    const { peopleHubApi } = await import("./peopleHub");
    await peopleHubApi<{ ok: true }>("/api/account/delete-data", {
      method: "POST",
      body: JSON.stringify({ confirmUid: u.uid }),
    }, 60_000);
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
  // Credential Manager can return NoCredentialException on otherwise valid Android
  // devices (for example when its account provider state is unavailable). The classic
  // Google account picker is the reliable native equivalent of our iOS flow.
  const nativeSignIn = Capacitor.getPlatform() === "android"
    ? FirebaseAuthentication.signInWithGoogle({ useCredentialManager: false })
    : FirebaseAuthentication.signInWithGoogle();
  const signInResult = await Promise.race([
    nativeSignIn,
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
  let disposed = false;
  let debounce: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempt = 0;
  let unsubscribeDoc: Unsubscribe = () => {};
  pausedForConflict = false;

  emitStatus({ active: true, syncing: true, paused: false, userEmail: user.email || user.displayName || undefined, error: undefined });

  const surfaceCurrentConflict = async (): Promise<boolean> => {
    const conflict = await loadCurrentSyncConflict(user);
    if (!conflict) return false;
    // A cloud write race is not a user-facing conflict by itself. The payload
    // merge is record-aware and deterministic, so reconcile it automatically
    // and only surface schedule overlaps (which are a separate, real UX issue).
    try {
      const scheduleConflicts = await resolveSyncConflict(user, conflict, "merge");
      if (scheduleConflicts.length) handlers.onScheduleConflicts?.(scheduleConflicts);
    } catch {
      // The other device may have written again while we were reconciling. The
      // listener will deliver that revision; leave the retry path armed rather
      // than freezing sync behind a local/cloud chooser.
      pausedForConflict = false;
      emitStatus({ active: true, syncing: true, paused: false, message: "Syncing changes", error: undefined });
    }
    return true;
  };

  const schedulePushIfChanged = () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = null;
      void pushIfChanged(user).catch(async (err) => {
        if (isCloudSyncConflictError(err) && await surfaceCurrentConflict().catch(() => false)) return;
        emitStatus({ syncing: false, error: err instanceof Error ? err.message : "Sync failed" });
      });
    }, CLOUD_PUSH_QUIET_MS);
  };

  const unsubscribeStore = useStore.subscribe(() => {
    if (!ready || muted || pausedForConflict) return;
    syncLog("cloud.subscribe.fire");
    schedulePushIfChanged();
  });

  const reconnectDelays = [500, 1_500, 4_000, 8_000] as const;
  const scheduleDocReconnect = (err: Error) => {
    emitStatus({ active: true, syncing: false, paused: false, error: err.message });
    if (disposed || reconnectTimer) return;
    const delay = reconnectDelays[Math.min(reconnectAttempt, reconnectDelays.length - 1)];
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      startDocListener();
    }, delay);
  };
  const startDocListener = () => {
    if (disposed) return;
    unsubscribeDoc();
    unsubscribeDoc = onSnapshot(
      ref,
      (snap) => {
        reconnectAttempt = 0;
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
        // First contact on a device with no agreed baseline (fresh sign-in, reinstall, or
        // cleared storage — even our own prior writes look foreign once the deviceId is
        // regenerated). There is nothing to arbitrate against, so this is NOT a real conflict:
        // auto-merge the UNION of local and remote and push it, instead of opening a
        // non-dismissable conflict sheet that froze every future push until the user manually
        // resolved it (the "fresh device never syncs / data disappears" bug). mergeRecords
        // unions by id and honors tombstones from both sides, so no local record is lost and
        // nothing the user deleted is resurrected. We apply with the REMOTE hash as the baseline
        // so the device stays "dirty" until the merged push actually lands — a write racing in
        // before our push then surfaces as a normal conflict rather than silently dropping our
        // local-only records.
        if (!meta.lastSyncedHash && !(localChanged && remoteChanged)) {
          ready = true;
          pausedForConflict = false;
          const mergedPayload = mergePayloads(localPayload, data.payload);
          applyPayloadUnsafe(mergedPayload, data.revision, remoteHash);
          try {
            await pushLocalStateUnsafe(user, data.revision);
          } catch {
            // Cloud advanced between this snapshot and our push — let the next snapshot
            // reconcile via a debounced retry rather than stalling the pipeline.
            schedulePushIfChanged();
          }
          const bootstrapConflicts = findScheduleConflicts(payloadEvents(mergedPayload));
          if (bootstrapConflicts.length) handlers.onScheduleConflicts?.(bootstrapConflicts);
          return;
        }
        if (localChanged && remoteChanged) {
          ready = true;
          const mergedPayload = mergePayloads(localPayload, data.payload);
          const mergedHash = hashPayload(mergedPayload);
          if (mergedHash === remoteHash) {
            // The local delta was only a stale ordering/defaults difference.
            // Applying the remote baseline is enough; do not manufacture a
            // conflict or write an identical document back to Firestore.
            applyPayloadUnsafe(data.payload, data.revision, remoteHash);
            return;
          }

          // Both sides changed since the last common baseline. Merge the
          // record sets and immediately publish the result against the exact
          // revision we just read. Firestore's transaction still protects us
          // if a third write lands during this operation; in that case the
          // next snapshot retries the same reconciliation.
          applyPayloadUnsafe(mergedPayload, data.revision, remoteHash);
          try {
            await pushLocalStateUnsafe(user, data.revision);
          } catch (err) {
            if (!isCloudSyncConflictError(err)) throw err;
            pausedForConflict = false;
            emitStatus({ active: true, syncing: true, paused: false, message: "Syncing changes", error: undefined });
            schedulePushIfChanged();
          }
          const scheduleConflicts = findScheduleConflicts(payloadEvents(mergedPayload));
          if (scheduleConflicts.length) handlers.onScheduleConflicts?.(scheduleConflicts);
          return;
        }

        ready = true;
        applyPayloadUnsafe(data.payload, data.revision, remoteHash);
        const conflicts = findScheduleConflicts(payloadEvents(data.payload));
        if (conflicts.length) handlers.onScheduleConflicts?.(conflicts);
      }).catch((err) => emitStatus({ active: true, syncing: false, paused: false, error: err instanceof Error ? err.message : "Sync failed" }));
      },
      (err) => scheduleDocReconnect(err instanceof Error ? err : new Error("Realtime sync disconnected")),
    );
  };
  startDocListener();

  return () => {
    disposed = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    // Flush a queued push instead of dropping it: a change made within the debounce window
    // (user added a task, then the listener tore down because the app backgrounded or the
    // entitlement effect re-ran) would otherwise never reach the cloud. pushIfChanged is
    // hash-deduped, so this no-ops when nothing actually changed, and it bails on a real
    // conflict rather than overwriting.
    if (debounce) {
      clearTimeout(debounce);
      debounce = null;
      if (!pausedForConflict) void pushIfChanged(user).catch(() => {});
    }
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
  void import("./shareSync")
    .then((m) => m.pingReproject(user))
    .catch(() => {});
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

/**
 * Reconcile an account immediately after authentication. Unlike the explicit
 * "Download" action above, this path preserves any work the user made before
 * the account finished restoring (for example offline changes on a freshly
 * installed device), then writes the merged result back against the revision
 * that was read. This makes every sign-in surface safe to use as an account
 * restore point rather than relying on whichever screen happens to start the
 * realtime listener first.
 */
export async function restoreCloudStateAfterSignIn(
  user: User,
  isStillCurrent: () => boolean = () => true,
  options: { writeBack?: boolean } = {},
): Promise<boolean> {
  return runSyncTransaction("cloud:sign-in-restore", async () => {
    if (!db) throw new Error("Cloud sync is not configured");
    if (!isStillCurrent()) return false;

    const snap = await getDoc(syncRef(user));
    if (!isStillCurrent()) return false;
    const data = snap.data() as CloudDoc | undefined;

    if (!snap.exists() || !data?.payload || !data.revision) {
      // First account connection: establish the cloud copy from the current
      // device only when the account is entitled to cloud sync. A free sign-in
      // may still read an existing account, but it must not become an
      // unadvertised cloud-write route.
      if (!options.writeBack) return false;
      await pushLocalStateUnsafe(user);
      return true;
    }

    const remoteHash = hashPayload(data.payload);
    const localPayload = currentSyncPayload();
    const localHash = hashPayload(localPayload);
    if (localHash === remoteHash) {
      setSyncMetaFromPayload(data.payload, data.revision, remoteHash);
      pausedForConflict = false;
      emitStatus({ active: true, syncing: false, paused: false, lastSyncedAt: Date.now(), message: "Synced", error: undefined });
      return true;
    }

    // Merge on every account restore instead of applying the remote snapshot
    // wholesale. The merge is record-aware (events/tasks, money, workspace,
    // goals, tombstones, and versioned preferences) and protects local changes
    // made before or during the sign-in handoff.
    const mergedPayload = mergePayloads(localPayload, data.payload);
    applyPayloadUnsafe(mergedPayload, data.revision, remoteHash);
    if (!isStillCurrent()) return false;
    if (!options.writeBack) return true;
    await pushLocalStateUnsafe(user, data.revision);
    return true;
  });
}

export async function loadCurrentSyncConflict(user: User): Promise<SyncConflict | null> {
  return runSyncTransaction("cloud:load-conflict", async () => {
    if (!db) throw new Error("Cloud sync is not configured");
    const snap = await getDoc(syncRef(user));
    const data = snap.data() as CloudDoc | undefined;
    if (!snap.exists() || !data?.payload || !data.revision) {
      pausedForConflict = false;
      emitStatus({ active: true, syncing: false, paused: false, message: undefined, error: undefined });
      return null;
    }

    const remoteHash = hashPayload(data.payload);
    const localPayload = currentSyncPayload();
    const localHash = hashPayload(localPayload);
    if (localHash === remoteHash) {
      setSyncMetaFromPayload(data.payload, data.revision, remoteHash);
      pausedForConflict = false;
      emitStatus({ active: true, syncing: false, paused: false, lastSyncedAt: Date.now(), message: "Synced", error: undefined });
      return null;
    }

    pausedForConflict = true;
    const mergedPayload = mergePayloads(localPayload, data.payload);
    const conflict: SyncConflict = {
      remotePayload: data.payload,
      remoteRevision: data.revision,
      remoteDeviceId: data.deviceId,
      remoteUpdatedAt: data.clientUpdatedAt,
      localPayload,
      localHash,
      remoteHash,
      conflicts: findScheduleConflicts(payloadEvents(mergedPayload)),
    };
    emitStatus({ active: true, syncing: false, paused: true, message: "Sync conflict", error: undefined });
    return conflict;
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
    return findScheduleConflicts(annotateCombinations(useStore.getState().events || [], useStore.getState().eventCombinations));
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
  if (e.extId === undefined && e.deviceSyncIds === undefined && !e.deviceDirty && !e.deviceDeletePending && e.deviceLocalEditAt === undefined && e.deviceLocalRevision === undefined && e.deviceRemoteModifiedAt === undefined && e.deviceSyncBaseline === undefined && e.deviceObservedContent === undefined) return e;
  const {
    extId: _x,
    deviceSyncIds: _d,
    deviceDirty: _dd,
    deviceDeletePending: _dp,
    deviceLocalEditAt: _localEditAt,
    deviceLocalRevision: _localRevision,
    deviceRemoteModifiedAt: _remoteModifiedAt,
    deviceSyncBaseline: _syncBaseline,
    deviceObservedContent: _observedContent,
    ...rest
  } = e;
  return rest as SchedEvent;
}

function hasDeviceLink(e: SchedEvent): boolean {
  return !!e.extId || Object.keys(e.deviceSyncIds || {}).length > 0 || !!e.deviceDirty;
}

const CLOUD_DEVICE_CONTENT_KEYS: (keyof SchedEvent)[] = [
  "title", "category", "date", "start", "end", "allDay", "reminder", "location", "room", "notes",
  "cancelled", "done", "doneDates", "undoneDates", "tasks", "priority", "tags", "color",
  "recurrence", "recurrenceEnd", "recurrenceStepDays", "exDates",
];

function cloudEventChangedLinkedDeviceContent(remote: SchedEvent, local: SchedEvent): boolean {
  return CLOUD_DEVICE_CONTENT_KEYS.some((key) => JSON.stringify(remote[key]) !== JSON.stringify(local[key]));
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

const SAFE_PERSONAS = new Set<Persona>(["student", "studentJob", "professional", "freelancer", "parent", "general"]);
const SAFE_THEME_MODES = new Set<AccountPreferences["themeMode"]>(["light", "dark", "system"]);
const SAFE_MAPS_PROVIDERS = new Set<AccountPreferences["mapsProvider"]>(["auto", "apple", "google"]);
const SAFE_BOTTOM_TABS = new Set<BottomDockTab>(["home", "calendar", "courses", "people", "assistant"]);
const SAFE_ACCENTS = new Set<Accent>(ALL_ACCENTS);

function safeText(value: unknown, max = 120): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text && text.length <= max ? text : undefined;
}

function safeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function safeStringArray(value: unknown, maxItems: number, maxText = 80): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => safeText(item, maxText)).filter((item): item is string => !!item))].slice(0, maxItems);
}

function safeHour(value: unknown, fallback: number): number {
  const number = typeof value === "number" ? value : Number.NaN;
  return Number.isInteger(number) && number >= 0 && number <= 23 ? number : fallback;
}

function safeLeadMinutes(value: unknown, fallback: number): number {
  const number = typeof value === "number" ? value : Number.NaN;
  return Number.isInteger(number) && number >= 0 && number <= 1440 ? number : fallback;
}

function safeNotifPrefs(value: unknown, fallback: NotifPrefs): NotifPrefs {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const overridesSource = source.importReminderOverrides && typeof source.importReminderOverrides === "object"
    ? source.importReminderOverrides as Record<string, unknown>
    : {};
  const importReminderOverrides = Object.fromEntries(
    Object.entries(overridesSource)
      .map(([label, minutes]) => {
        const cleanLabel = safeText(label, 160);
        if (!cleanLabel) return null;
        if (minutes === null) return [cleanLabel, null] as const;
        const cleanMinutes = safeLeadMinutes(minutes, -1);
        return cleanMinutes >= 0 ? [cleanLabel, cleanMinutes] as const : null;
      })
      .filter((entry): entry is readonly [string, number | null] => !!entry)
      .slice(0, 80),
  );
  return {
    enabled: safeBoolean(source.enabled, fallback.enabled),
    eventReminders: safeBoolean(source.eventReminders, fallback.eventReminders),
    leadMinutes: safeLeadMinutes(source.leadMinutes, fallback.leadMinutes),
    dailyCheckin: safeBoolean(source.dailyCheckin, fallback.dailyCheckin),
    checkinHour: safeHour(source.checkinHour, fallback.checkinHour),
    morningSummary: safeBoolean(source.morningSummary, fallback.morningSummary),
    summaryHour: safeHour(source.summaryHour, fallback.summaryHour),
    predayReminders: safeBoolean(source.predayReminders, fallback.predayReminders !== false),
    predayHour: safeHour(source.predayHour, fallback.predayHour ?? 20),
    chatNotifications: safeBoolean(source.chatNotifications, fallback.chatNotifications !== false),
    ...(Object.keys(importReminderOverrides).length ? { importReminderOverrides } : {}),
  };
}

function accountPreferencesFromSource(source: Record<string, unknown>): AccountPreferences {
  const retention = plainRecord(source.retention) || {};
  const rawNeverAsk = retention.conflictNeverAsk ?? source.conflictNeverAsk;
  const rawReminders = plainRecord(retention.conflictReminders ?? source.conflictReminders) || {};
  const rawProfile = source.userProfile && typeof source.userProfile === "object" ? source.userProfile as Record<string, unknown> : {};
  const rawPrefs = source.notifPrefs && typeof source.notifPrefs === "object" ? source.notifPrefs as NotifPrefs : {} as NotifPrefs;
  const persona = typeof source.persona === "string" && SAFE_PERSONAS.has(source.persona as Persona)
    ? source.persona as Persona
    : "general";
  const languageAuto = safeBoolean(source.languageAuto, true);
  const themeMode = typeof source.themeMode === "string" && SAFE_THEME_MODES.has(source.themeMode as AccountPreferences["themeMode"])
    ? source.themeMode as AccountPreferences["themeMode"]
    : "dark";
  const accent = typeof source.accent === "string" && SAFE_ACCENTS.has(source.accent as Accent)
    ? source.accent as Accent
    : "default";
  const mapsProvider = typeof source.mapsProvider === "string" && SAFE_MAPS_PROVIDERS.has(source.mapsProvider as AccountPreferences["mapsProvider"])
    ? source.mapsProvider as AccountPreferences["mapsProvider"]
    : "auto";
  const rawCalendarSync = source.calendarSync && typeof source.calendarSync === "object" ? source.calendarSync as Record<string, unknown> : {};
  const rawSeenFlows = source.seenFlows && typeof source.seenFlows === "object" ? source.seenFlows as Record<string, unknown> : {};
  const seenFlows = Object.fromEntries(
    Object.entries(rawSeenFlows)
      .filter(([id, seen]) => !!safeText(id, 120) && seen === true)
      .slice(0, 160),
  ) as Record<string, boolean>;
  const bottomTabs = safeStringArray(source.bottomTabs, 6, 24)
    .filter((tab): tab is BottomDockTab => SAFE_BOTTOM_TABS.has(tab as BottomDockTab));
  const updatedAt = typeof source.accountPrefsUpdatedAt === "number" && Number.isFinite(source.accountPrefsUpdatedAt)
    ? Math.max(0, Math.floor(source.accountPrefsUpdatedAt))
    : 0;
  const todayCardsVersion = typeof source.todayCardsVersion === "number" && Number.isFinite(source.todayCardsVersion)
    ? Math.max(1, Math.floor(source.todayCardsVersion))
    : 1;
  const sourceTodayCards = Array.isArray(source.todayCards) ? safeStringArray(source.todayCards, 24) : undefined;
  const todayCards = migrateTodayCards(sourceTodayCards, todayCardsVersion);
  const todaySourceSelection = !Object.prototype.hasOwnProperty.call(source, "todaySourceSelection") || source.todaySourceSelection === null
    ? null
    : safeStringArray(source.todaySourceSelection, 200);
  const rawNicknames = source.contactNicknames && typeof source.contactNicknames === "object" && !Array.isArray(source.contactNicknames)
    ? source.contactNicknames as Record<string, unknown>
    : {};
  const contactNicknames = Object.fromEntries(
    Object.entries(rawNicknames).slice(0, 500).flatMap(([rawUid, rawNickname]) => {
      const uid = rawUid.trim().slice(0, 160);
      const nickname = normalizeContactNickname(rawNickname);
      return uid && nickname ? [[uid, nickname]] : [];
    }),
  );
  const sharedEventLocalOverrides = normalizeSharedEventLocalOverrides(source.sharedEventLocalOverrides);
  return {
    version: 1,
    updatedAt,
    persona,
    userProfile: {
      ...(safeText(rawProfile.name, 80) ? { name: safeText(rawProfile.name, 80) } : {}),
      ...(safeText(rawProfile.birthday, 16) ? { birthday: safeText(rawProfile.birthday, 16) } : {}),
      ...(safeText(rawProfile.region, 16) ? { region: safeText(rawProfile.region, 16) } : {}),
    },
    languageAuto,
    temperatureUnit: source.temperatureUnit === "fahrenheit" ? "fahrenheit" : "celsius",
    discardedOverlapSuggestions: Array.isArray(retention.discardedOverlapSuggestions ?? source.discardedOverlapSuggestions) ? [...new Set(((retention.discardedOverlapSuggestions ?? source.discardedOverlapSuggestions) as unknown[]).filter((key): key is string => typeof key === "string"))].slice(-200) : [],
    conflictNeverAsk: Array.isArray(rawNeverAsk) ? [...new Set(rawNeverAsk.filter((key): key is string => typeof key === "string"))] : [],
    conflictReminders: Object.fromEntries(Object.entries(rawReminders)
      .filter(([, until]) => typeof until === "number" && Number.isFinite(until))) as Record<string, number>,
    ...(!languageAuto && safeText(source.language, 8) ? { language: safeText(source.language, 8) } : {}),
    themeMode,
    accent,
    mapsProvider,
    soundEffectsEnabled: safeBoolean(source.soundEffectsEnabled, true),
    notifPrefs: safeNotifPrefs(rawPrefs, {
      enabled: false,
      eventReminders: true,
      leadMinutes: 30,
      dailyCheckin: true,
      checkinHour: 20,
      morningSummary: false,
      summaryHour: 7,
      predayReminders: true,
      predayHour: 20,
      chatNotifications: true,
    }),
    calendarAutoSync: safeBoolean(rawCalendarSync.auto, true),
    whatsNewEnabled: safeBoolean(source.whatsNewEnabled, true),
    widgetOrder: safeStringArray(source.widgetOrder, 24),
    todayCards,
    todayCardsVersion: TODAY_CARDS_VERSION,
    todaySourceSelection,
    tourSeen: safeBoolean(source.tourSeen, false),
    seenFlows,
    pendingImportDemo: safeBoolean(source.pendingImportDemo, false),
    bottomTabs,
    peopleDockDefaultApplied: safeBoolean(source.peopleDockDefaultApplied, true),
    // Defaults to false so an account written BEFORE this migration existed still
    // gets the one-time forced dock reset when it is restored on a device.
    bottomDockForcedResetApplied: safeBoolean(source.bottomDockForcedResetApplied, false),
    // The chosen semester follows the account so a second device opens on the same one.
    activeTerm: safeText(source.activeTerm, 64) || "",
    activeTermInitialized: safeBoolean(source.activeTermInitialized, false),
    collapsedSettingsSections: safeStringArray(source.collapsedSettingsSections, 40),
    settingsSectionDefaultsApplied: safeBoolean(source.settingsSectionDefaultsApplied, true),
    contactNicknames,
    sharedEventLocalOverrides,
  };
}

function parseAccountPreferences(value: unknown): AccountPreferences | undefined {
  if (!value || typeof value !== "object") return undefined;
  const source = value as Record<string, unknown>;
  if (source.version !== 1) return undefined;
  return accountPreferencesFromSource({
    ...source,
    calendarSync: { auto: source.calendarAutoSync },
    accountPrefsUpdatedAt: source.updatedAt,
  });
}

function accountPreferencesPatch(preferences: AccountPreferences, current: Record<string, unknown>): Record<string, unknown> {
  const currentRetention = current.retention as ReturnType<typeof useStore.getState>["retention"] | undefined;
  const currentNotifPrefs = current.notifPrefs as NotifPrefs | undefined;
  const currentCalendarSync = current.calendarSync && typeof current.calendarSync === "object"
    ? current.calendarSync as Record<string, unknown>
    : {};
  const currentSharedEvents = current.sharedEvents && typeof current.sharedEvents === "object"
    ? current.sharedEvents as Record<string, SchedEvent>
    : undefined;
  const sharedEvents = currentSharedEvents
    ? Object.fromEntries(Object.entries(currentSharedEvents).map(([key, event]) => {
        const color = preferences.sharedEventLocalOverrides[key]?.color;
        return [key, color ? { ...event, color } : event];
      }))
    : undefined;
  return {
    persona: preferences.persona,
    userProfile: preferences.userProfile,
    languageAuto: preferences.languageAuto,
    temperatureUnit: preferences.temperatureUnit,
    retention: {
      ...currentRetention,
      discardedOverlapSuggestions: [...new Set([...(currentRetention?.discardedOverlapSuggestions || []), ...(preferences.discardedOverlapSuggestions || [])])].slice(-200),
      conflictNeverAsk: [...new Set([...(currentRetention?.conflictNeverAsk || []), ...preferences.conflictNeverAsk])],
      conflictReminders: mergeConflictReminders(currentRetention?.conflictReminders, preferences.conflictReminders),
    },
    ...(!preferences.languageAuto && preferences.language ? { language: preferences.language } : {}),
    themeMode: preferences.themeMode,
    accent: preferences.accent,
    mapsProvider: preferences.mapsProvider,
    soundEffectsEnabled: preferences.soundEffectsEnabled,
    notifPrefs: safeNotifPrefs(preferences.notifPrefs, currentNotifPrefs || preferences.notifPrefs),
    // Only the user's auto-sync intent follows the account. `enabled`, native ids,
    // sync timestamps, and permission/nudge state remain specific to this device.
    calendarSync: { ...currentCalendarSync, auto: preferences.calendarAutoSync },
    whatsNewEnabled: preferences.whatsNewEnabled,
    widgetOrder: preferences.widgetOrder,
    todayCards: preferences.todayCards,
    todayCardsVersion: preferences.todayCardsVersion,
    todaySourceSelection: preferences.todaySourceSelection,
    tourSeen: preferences.tourSeen,
    seenFlows: preferences.seenFlows,
    pendingImportDemo: preferences.pendingImportDemo,
    // A restored account carrying a pre-migration dock runs the same one-time forced
    // reset as local hydration, so signing in on a second device cannot resurrect the
    // old layout after this device already reset it.
    bottomTabs: migrateBottomTabs(preferences.bottomTabs, {
      peopleDockDefaultApplied: preferences.peopleDockDefaultApplied,
      forcedResetApplied: preferences.bottomDockForcedResetApplied,
    }),
    peopleDockDefaultApplied: preferences.peopleDockDefaultApplied,
    bottomDockForcedResetApplied: true,
    activeTerm: preferences.activeTerm,
    activeTermInitialized: preferences.activeTermInitialized,
    collapsedSettingsSections: preferences.collapsedSettingsSections,
    settingsSectionDefaultsApplied: preferences.settingsSectionDefaultsApplied,
    contactNicknames: preferences.contactNicknames,
    sharedEventLocalOverrides: preferences.sharedEventLocalOverrides,
    ...(sharedEvents ? { sharedEvents } : {}),
    accountPrefsUpdatedAt: preferences.updatedAt,
  };
}

function mergeConflictReminders(a: Record<string, number> = {}, b: Record<string, number> = {}): Record<string, number> {
  return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((key) => [key, Math.max(a[key] || 0, b[key] || 0)]));
}

function mergeAccountPreferences(remoteValue: unknown, localValue: unknown): AccountPreferences | undefined {
  const remote = parseAccountPreferences(remoteValue);
  const local = parseAccountPreferences(localValue);
  if (!remote) return local;
  if (!local) return remote;
  // Equal revisions occur when a newly installed device has only defaults. Keep
  // the remote copy in that tie so defaults never erase an existing account setup.
  return { ...(local.updatedAt > remote.updatedAt ? local : remote),
    discardedOverlapSuggestions: [...new Set([...(remote.discardedOverlapSuggestions || []), ...(local.discardedOverlapSuggestions || [])])].slice(-200),
    conflictNeverAsk: [...new Set([...remote.conflictNeverAsk, ...local.conflictNeverAsk])],
    conflictReminders: mergeConflictReminders(remote.conflictReminders, local.conflictReminders),
  };
}

function currentSyncPayload() {
  const source = useStore.getState() as unknown as Record<string, unknown>;
  const state: SyncState = {};
  for (const key of SYNC_KEYS) state[key] = source[key];
  // A zero revision means this is a clean device with no explicit account
  // preference migration yet. Do not write its defaults over an older account.
  if ((typeof source.accountPrefsUpdatedAt === "number" && source.accountPrefsUpdatedAt > 0) || useStore.getState().retention.conflictNeverAsk?.length) {
    state.accountPrefs = accountPreferencesFromSource(source);
  }
  if (Array.isArray(state.events)) {
    const repaired = repairEventCollection((state.events as SchedEvent[])
      .filter((e) => !isDeviceMirror(e) && !e.deviceDeletePending && !isReceivedSharedProjection(e))
      .map(stripDeviceLinkage));
    state.events = sanitizeSyncReminderImports({ ...state, events: repaired.events }).events || repaired.events;
    state.courseItems = rewireCourseItemEventIds(state.courseItems, repaired, state.events as SchedEvent[]);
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
  const remoteAccountPrefs = parsed.state.accountPrefs;
  delete parsed.state.accountPrefs;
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
      const localDevice = localEvents.filter((e) => isDeviceMirror(e) && !isReceivedSharedProjection(e));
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
        .filter((e) => !isReceivedSharedProjection(e))
        .filter((e) => !tombstoneIds.has(e.id))
        .map((e) => {
          const local = localById.get(e.id);
          const deviceContentChanged = !!local && hasDeviceLink(local) && cloudEventChangedLinkedDeviceContent(e, local);
          return local
            ? {
                ...e,
                extId: local.extId,
                deviceSyncIds: local.deviceSyncIds,
                deviceDirty: deviceContentChanged ? true : local.deviceDirty,
                deviceDeletePending: local.deviceDeletePending,
                deviceLocalEditAt: deviceContentChanged ? Date.now() : local.deviceLocalEditAt,
                deviceLocalRevision: deviceContentChanged ? (local.deviceLocalRevision || 0) + 1 : local.deviceLocalRevision,
                deviceRemoteModifiedAt: local.deviceRemoteModifiedAt,
                deviceSyncBaseline: local.deviceSyncBaseline,
                deviceObservedContent: local.deviceObservedContent,
              }
            : e;
        });
      const repaired = repairEventCollection([...incoming, ...localDevice, ...localTombstones, ...remoteDeletedLinked]);
      parsed.state.events = sanitizeSyncReminderImports({ ...parsed.state, events: repaired.events }).events || repaired.events;
      parsed.state.courseItems = rewireCourseItemEventIds(parsed.state.courseItems, repaired, parsed.state.events as SchedEvent[]);
      if (Array.isArray(parsed.state.links)) parsed.state.links = rewireEventLinks(parsed.state.links as EventLink[], repaired);
      syncLog("cloud.apply", { incoming: incoming.length, localDevice: localDevice.length, localTombstones: localTombstones.length, remoteDeletedLinked: remoteDeletedLinked.length });
    }
    // Migrate legacy decisions before replacing events and losing their old IDs.
    const localRetention = useStore.getState().retention;
    const migratedNeverAsk = (localRetention.conflictNeverAsk || []).flatMap((key) => conflictDismissalKeysForKey(key, [...useStore.getState().events, ...Object.values(useStore.getState().sharedEvents)]));
    const accountPrefsPatch = remoteAccountPrefs
      ? accountPreferencesPatch(remoteAccountPrefs, useStore.getState() as unknown as Record<string, unknown>)
      : {};
    const nextRetention = (accountPrefsPatch.retention || localRetention) as typeof localRetention;
    const stateToApply = { ...parsed.state, ...accountPrefsPatch, retention: { ...nextRetention, conflictNeverAsk: [...new Set([...(nextRetention.conflictNeverAsk || []), ...migratedNeverAsk])] } };
    try {
      useStore.setState(stateToApply as never, false);
    } catch (err) {
      // Zustand persist writes through localStorage after mutating in-memory state.
      // If storage is full/private, keep the applied in-memory state and continue.
      syncLog("cloud.apply.persistFailed", { message: err instanceof Error ? err.message : String(err) });
    }
    writeMergedPersistedStore(stateToApply, parsed.version ?? 0);
    const nextHash = hash ?? hashPayload(payload);
    setSyncMeta({ ...getSyncMeta(), lastAppliedRevision: revision, lastSyncedHash: nextHash, lastSyncedAt: Date.now(), deletedRecords: parsed.deleted, recordKeys: cloudRecordKeys });
    // A successful apply means this device has reconciled with the cloud, so any prior
    // conflict pause is resolved. Clearing it here re-arms the store-subscription push path
    // that is gated on pausedForConflict — without this, a pause set by a failed nudge-push
    // (or a resolution that errored) would silently freeze all future pushes for the session
    // even after a clean snapshot reconciled the state.
    pausedForConflict = false;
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
    if (key in input) {
      state[key] = key === "investmentProfile"
        ? normalizeSyncedInvestmentProfile(input[key])
        : input[key];
    }
  }
  const accountPrefs = parseAccountPreferences(input.accountPrefs);
  if ("eventCombinations" in state) state.eventCombinations = sanitizeEventCombinations(state.eventCombinations);
  if (accountPrefs) state.accountPrefs = accountPrefs;
  return { state, version: typeof raw?.version === "number" ? raw.version : 0, deleted: normalizeDeletedRecords(raw?.deleted) };
}

function mergePayloads(localPayload: string, remotePayload: string) {
  const localParsed = parsePayload(localPayload);
  const remoteParsed = parsePayload(remotePayload);
  const local = localParsed.state;
  const remote = remoteParsed.state;
  const deleted = mergeDeletedRecords(remoteParsed.deleted, localParsed.deleted);
  const merged: SyncState = { ...remote, ...local };

  // Onboarding completion is monotonic during account restore. A fresh install
  // contributes the default `false`, but it must never make a returning account
  // with a completed cloud profile look new again.
  const remoteHasSavedData = [
    remote.events,
    remote.expenses,
    remote.debts,
    remote.userGoals,
    remote.importJobs,
    remote.courses,
    remote.courseSources,
      remote.courseItems,
      remote.flashcards,
  ].some((value) => Array.isArray(value) && value.length > 0);
  merged.onboarded = remote.onboarded === true || local.onboarded === true || remoteHasSavedData;

  merged.goals = mergeGoals(remote.goals, local.goals);
  merged.investmentProfile = mergeInvestmentProfiles(remote.investmentProfile, local.investmentProfile);
  const accountPrefs = mergeAccountPreferences(remote.accountPrefs, local.accountPrefs);
  if (accountPrefs) merged.accountPrefs = accountPrefs;
  merged.featurePrompts = { ...(remote.featurePrompts as object | undefined), ...(local.featurePrompts as object | undefined) };
  merged.syllabi = { ...(remote.syllabi as object | undefined), ...(local.syllabi as object | undefined) };

  merged.events = mergeRecords(remote.events, local.events, deleted.events, mergeSyncedEventRecord);
  merged.eventCombinations = mergeRecords(remote.eventCombinations, local.eventCombinations, deleted.eventCombinations);
  merged.userGoals = mergeRecords(remote.userGoals, local.userGoals, deleted.userGoals, mergeUserGoalRecord);
  merged.courses = mergeRecords(remote.courses, local.courses, deleted.courses, mergeUpdatedRecord);
  merged.courseSources = mergeRecords(remote.courseSources, local.courseSources, deleted.courseSources, mergeUpdatedRecord);
  merged.courseItems = mergeRecords(remote.courseItems, local.courseItems, deleted.courseItems, mergeUpdatedRecord);
  merged.flashcards = mergeRecords(remote.flashcards, local.flashcards, deleted.flashcards, mergeUpdatedRecord);
  for (const key of ["expenses", "debts", "importJobs", "comments", "links", "history", "checkIns"] as SyncKey[]) {
    merged[key] = mergeRecords(remote[key], local[key], deleted[key as RecordSyncKey]);
  }
  applyDeletedRecordsToState(merged, deleted);
  normalizeSyncStateReferences(merged);
  if (Array.isArray(merged.events)) {
    const repaired = repairEventCollection((merged.events as SchedEvent[]).filter((event) => !isReceivedSharedProjection(event)));
    const sanitizedState = sanitizeSyncReminderImports({ ...merged, events: repaired.events });
    const sanitizedEvents = Array.isArray(sanitizedState.events) ? (sanitizedState.events as SchedEvent[]) : repaired.events;
    merged.events = sanitizedEvents.sort((a, b) => (a.date + a.start + a.title).localeCompare(b.date + b.start + b.title));
    merged.courseItems = rewireCourseItemEventIds(merged.courseItems, repaired, merged.events as SchedEvent[]);
    if (Array.isArray(merged.links)) merged.links = rewireEventLinks(merged.links as EventLink[], repaired);
  }
  return JSON.stringify({ state: merged, deleted, version: 0 });
}

/** Merge two investmentProfile objects WITHOUT the old whole-object last-writer-wins, which
 *  silently destroyed money/workspace edits made on the other device (added jobs, a changed pay
 *  schedule, budgets). Scalar / nested-object fields follow the object with the newer updatedAt;
 *  workProfiles[] are UNION-merged by id so neither device's job is lost. The only residual risk
 *  is a job deleted on one device reappearing if the other device was offline with a stale copy —
 *  an accepted, far-rarer outcome than losing a job the user just created. */
function mergeInvestmentProfiles(remoteValue: unknown, localValue: unknown): unknown {
  const remote = normalizeSyncedInvestmentProfile(remoteValue) as unknown as Record<string, unknown> | undefined;
  const local = normalizeSyncedInvestmentProfile(localValue) as unknown as Record<string, unknown> | undefined;
  if (!remote) return local;
  if (!local) return remote;
  const remoteAt = typeof remote.updatedAt === "number" ? remote.updatedAt : 0;
  const localAt = typeof local.updatedAt === "number" ? local.updatedAt : 0;
  const localNewer = localAt >= remoteAt;
  const base: Record<string, unknown> = localNewer ? { ...remote, ...local } : { ...local, ...remote };
  const workProfiles = unionWorkProfiles(remote.workProfiles, local.workProfiles, localNewer);
  base.workProfiles = workProfiles || [];
  return normalizeInvestmentProfile(base as unknown as InvestmentProfile);
}

function normalizeSyncedInvestmentProfile(value: unknown): InvestmentProfile | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return normalizeInvestmentProfile(value as InvestmentProfile);
}

/** Union two workProfiles arrays by id, preserving first-seen order; the newer side wins on a
 *  shared id. Anonymous (id-less) entries are never collapsed. */
function unionWorkProfiles(remoteValue: unknown, localValue: unknown, localNewer: boolean): unknown[] | undefined {
  const remote = Array.isArray(remoteValue) ? remoteValue : [];
  const local = Array.isArray(localValue) ? localValue : [];
  if (!remote.length && !local.length) return undefined;
  const first = localNewer ? remote : local;
  const second = localNewer ? local : remote;
  const byKey = new Map<string, unknown>();
  const orderedKeys: string[] = [];
  let anon = 0;
  const stash = (item: unknown) => {
    const id = item && typeof item === "object" ? (item as Record<string, unknown>).id : undefined;
    const key = typeof id === "string" && id ? `id:${id}` : `anon:${anon++}`;
    if (!byKey.has(key)) orderedKeys.push(key);
    byKey.set(key, item);
  };
  for (const item of first) stash(item);
  for (const item of second) stash(item);
  return orderedKeys.map((key) => byKey.get(key));
}

function mergeRecords(remoteValue: unknown, localValue: unknown, deleted?: Record<string, number>, mergeSameRecord?: (remote: unknown, local: unknown) => unknown) {
  const remote = Array.isArray(remoteValue) ? remoteValue : [];
  const local = Array.isArray(localValue) ? localValue : [];
  const byKey = new Map<string, unknown>();
  for (const item of remote) {
    const key = recordKey(item);
    if (!deleted?.[key]) byKey.set(key, item);
  }
  for (const item of local) {
    const key = recordKey(item);
    if (deleted?.[key]) continue;
    const existing = byKey.get(key);
    byKey.set(key, existing && mergeSameRecord ? mergeSameRecord(existing, item) : item);
  }
  return [...byKey.values()];
}

const DEFAULT_SYNC_GOALS = {
  sleepTarget: 7.5,
  maxWorkHours: 24,
  studyTarget: 20,
  wage: 17.5,
  commuteBuffer: 30,
  commuteMethod: "transit",
} as const;

function mergeGoals(remoteValue: unknown, localValue: unknown): unknown {
  const remote = plainRecord(remoteValue);
  const local = plainRecord(localValue);
  if (!remote) return localValue;
  if (!local) return remoteValue;
  const merged: Record<string, unknown> = { ...remote };
  for (const [key, value] of Object.entries(local)) {
    if (value === undefined) continue;
    const defaultValue = (DEFAULT_SYNC_GOALS as Record<string, unknown>)[key];
    const remoteValueForKey = remote[key];
    const localLooksDefault = defaultValue !== undefined && value === defaultValue;
    const remoteLooksCustomized = defaultValue !== undefined && remoteValueForKey !== undefined && remoteValueForKey !== defaultValue;
    if (localLooksDefault && remoteLooksCustomized) continue;
    merged[key] = value;
  }
  return merged;
}

function mergeSyncedEventRecord(remoteValue: unknown, localValue: unknown): unknown {
  const remote = isSchedEventLike(remoteValue) ? remoteValue : null;
  const local = isSchedEventLike(localValue) ? localValue : null;
  if (!remote || !local) return localValue ?? remoteValue;
  if (remote.calendarEditedAt || local.calendarEditedAt) {
    const remoteAt = remote.calendarEditedAt || 0;
    const localAt = local.calendarEditedAt || 0;
    const winner = remoteAt === localAt
      ? (stableRecordString(stripDeviceLinkage(remote)) > stableRecordString(stripDeviceLinkage(local)) ? remote : local)
      : remoteAt > localAt ? remote : local;
    return sanitizeStoredEvent({ ...winner,
      calendarIdentityHistory: mergeCalendarHistory(remote.calendarIdentityHistory, local.calendarIdentityHistory),
      ...mergeEventCompletion(remote, local),
    });
  }
  const localFields = definedFields(local as unknown as Record<string, unknown>);
  const deviceSyncIds = { ...(remote.deviceSyncIds || {}), ...(local.deviceSyncIds || {}) };
  const completion = mergeEventCompletion(remote, local);
  return sanitizeStoredEvent({
    ...remote,
    ...localFields,
    calendarIdentityHistory: mergeCalendarHistory(remote.calendarIdentityHistory, local.calendarIdentityHistory),
    extId: local.extId || remote.extId,
    deviceSyncIds: Object.keys(deviceSyncIds).length ? deviceSyncIds : undefined,
    deviceDirty: !!(local.deviceDirty || remote.deviceDirty) || undefined,
    deviceDeletePending: !!(local.deviceDeletePending || remote.deviceDeletePending) || undefined,
    deviceLocalEditAt: Math.max(local.deviceLocalEditAt || 0, remote.deviceLocalEditAt || 0) || undefined,
    deviceLocalRevision: Math.max(local.deviceLocalRevision || 0, remote.deviceLocalRevision || 0) || undefined,
    deviceRemoteModifiedAt: Math.max(local.deviceRemoteModifiedAt || 0, remote.deviceRemoteModifiedAt || 0) || undefined,
    deviceSyncBaseline: local.deviceSyncBaseline || remote.deviceSyncBaseline,
    deviceObservedContent: local.deviceObservedContent,
    done: completion.done,
    doneDates: completion.doneDates,
    undoneDates: completion.undoneDates,
    exDates: uniqueStrings(remote.exDates, local.exDates),
    tags: uniqueStrings(remote.tags, local.tags),
    tasks: mergeEventTasks(remote.tasks, local.tasks),
    location: nonEmptyString(local.location) || nonEmptyString(remote.location),
    room: nonEmptyString(local.room) || nonEmptyString(remote.room),
    notes: mergeText(local.notes, remote.notes),
    image: local.image || remote.image,
  } as SchedEvent);
}

function mergeUserGoalRecord(remoteValue: unknown, localValue: unknown): unknown {
  const remote = plainRecord(remoteValue);
  const local = plainRecord(localValue);
  if (!remote || !local) return localValue ?? remoteValue;
  const remoteAt = recordUpdatedAt(remote);
  const localAt = recordUpdatedAt(local);
  const hasConflictClock = remoteAt > 0 || localAt > 0;
  const winner = hasConflictClock ? pickUpdatedRecord(remote, local) : local;
  const loser = winner === local ? remote : local;
  const merged: Record<string, unknown> = hasConflictClock
    ? { ...winner }
    : { ...remote, ...definedFields(local) };
  if (typeof remote.createdAt === "number" && typeof local.createdAt === "number") merged.createdAt = Math.min(remote.createdAt, local.createdAt);
  if (hasConflictClock) merged.updatedAt = Math.max(remoteAt, localAt);
  if (!hasConflictClock && (typeof remote.savedAmount === "number" || typeof local.savedAmount === "number")) {
    // Pre-timestamp clients could only safely preserve the larger contribution.
    merged.savedAmount = Math.max(numberOrZero(remote.savedAmount), numberOrZero(local.savedAmount));
  }
  merged.title = nonEmptyString(winner.title) || nonEmptyString(loser.title) || "Goal";
  merged.emoji = nonEmptyString(winner.emoji) || nonEmptyString(loser.emoji) || "$";
  if (winner.destination === undefined && hasConflictClock) delete merged.destination;
  else merged.destination = nonEmptyString(winner.destination) || nonEmptyString(loser.destination);
  return merged;
}

function recordUpdatedAt(value: Record<string, unknown>): number {
  return typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) && value.updatedAt > 0 ? value.updatedAt : 0;
}

function stableRecordString(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (Array.isArray(value)) return `[${value.map(stableRecordString).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableRecordString(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? String(value);
}

function pickUpdatedRecord(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const aAt = recordUpdatedAt(a);
  const bAt = recordUpdatedAt(b);
  if (aAt !== bAt) return aAt > bAt ? a : b;
  // Date.now() can tie across devices. A stable lexical fallback makes merges
  // commutative, so both devices converge instead of each keeping its local copy.
  // Identity/timestamp metadata is merged separately and excluded from the tie key,
  // which also keeps three-way merges associative after ids are canonicalized.
  const withoutMetadata = (value: Record<string, unknown>) => {
    const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...content } = value;
    return stableRecordString(content);
  };
  const aContent = withoutMetadata(a);
  const bContent = withoutMetadata(b);
  if (aContent !== bContent) return aContent > bContent ? a : b;
  return stableRecordString(a) >= stableRecordString(b) ? a : b;
}

function mergeUpdatedRecord(remoteValue: unknown, localValue: unknown): unknown {
  const remote = plainRecord(remoteValue);
  const local = plainRecord(localValue);
  if (!remote || !local) return localValue ?? remoteValue;
  const remoteAt = recordUpdatedAt(remote);
  const localAt = recordUpdatedAt(local);
  if (!remoteAt && !localAt) return localValue;
  return pickUpdatedRecord(remote, local);
}

function isSchedEventLike(value: unknown): value is SchedEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as Partial<SchedEvent>;
  return typeof event.id === "string" && typeof event.title === "string" && typeof event.date === "string";
}

function plainRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function definedFields(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (field !== undefined) out[key] = field;
  }
  return out;
}

function nonEmptyString(value: unknown): string | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  return text || undefined;
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function uniqueStrings(a?: string[], b?: string[]): string[] | undefined {
  const values = [
    ...new Set(
      [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]
        .map((value) => (typeof value === "string" ? value.trim() : ""))
        .filter(Boolean),
    ),
  ];
  return values.length ? values : undefined;
}

function mergeText(a?: string, b?: string): string | undefined {
  const first = nonEmptyString(a);
  const second = nonEmptyString(b);
  if (!first) return second;
  if (!second) return first;
  if (first.toLowerCase().replace(/\s+/g, " ") === second.toLowerCase().replace(/\s+/g, " ")) return first;
  return `${first}\n\n${second}`;
}

function mergeEventTasks(a?: SchedEvent["tasks"], b?: SchedEvent["tasks"]): SchedEvent["tasks"] | undefined {
  const byId = new Map<string, NonNullable<SchedEvent["tasks"]>[number]>();
  const byText = new Map<string, string>();
  const add = (tasks: SchedEvent["tasks"] | undefined, localWins: boolean) => {
    for (const task of Array.isArray(tasks) ? tasks : []) {
    const text = nonEmptyString(task?.text);
    if (!text) continue;
    const textKey = text.toLowerCase().replace(/\s+/g, " ");
    const existingId = task.id ? byText.get(textKey) || task.id : byText.get(textKey);
    const existing = existingId ? byId.get(existingId) : undefined;
    const id = existing?.id || task.id || `task-${byId.size}-${textKey.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "item"}`;
    byText.set(textKey, id);
      byId.set(id, existing
        ? {
            ...(localWins ? existing : task),
            ...(localWins ? task : existing),
            id,
            text: localWins ? text : existing.text || text,
            done: localWins ? !!task.done : !!existing.done,
          }
        : { ...task, id, text, done: !!task.done });
    }
  };
  add(a, false);
  add(b, true);
  const tasks = [...byId.values()];
  return tasks.length ? tasks : undefined;
}

function mergeEventCompletion(remote: SchedEvent, local: SchedEvent): Pick<SchedEvent, "done" | "doneDates" | "undoneDates"> {
  const doneDates = new Set<string>();
  const undoneDates = new Set<string>();
  const apply = (doneValues?: string[], undoneValues?: string[]) => {
    for (const date of uniqueStrings(undefined, doneValues) || []) {
      doneDates.add(date);
      undoneDates.delete(date);
    }
    for (const date of uniqueStrings(undefined, undoneValues) || []) {
      undoneDates.add(date);
      doneDates.delete(date);
    }
  };
  apply(remote.doneDates, remote.undoneDates);
  apply(local.doneDates, local.undoneDates);
  const localHasDone = Object.prototype.hasOwnProperty.call(local, "done");
  const remoteHasDone = Object.prototype.hasOwnProperty.call(remote, "done");
  return {
    done: localHasDone ? !!local.done : remoteHasDone ? !!remote.done : undefined,
    doneDates: doneDates.size ? [...doneDates].sort() : undefined,
    undoneDates: undoneDates.size ? [...undoneDates].sort() : undefined,
  };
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
  return Array.isArray(state.events)
    ? annotateCombinations(repairEventCollection((state.events as SchedEvent[]).filter((event) => !isReceivedSharedProjection(event))).events, sanitizeEventCombinations(state.eventCombinations))
    : [];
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

function rewireCourseItemEventIds(value: unknown, repair: EventRepairResult, events: SchedEvent[]): unknown {
  if (!Array.isArray(value)) return value;
  const eventIds = new Set(events.map((event) => event.id));
  return value.map((candidate) => {
    const item = plainRecord(candidate);
    if (!item || !Array.isArray(item.createdEventIds)) return candidate;
    const createdEventIds = [...new Set(item.createdEventIds
      .filter((id): id is string => typeof id === "string")
      .map((id) => repair.mergedInto[id] || id)
      .filter((id) => eventIds.has(id)))]
      .sort();
    return { ...item, createdEventIds };
  });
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

function recordCreatedAt(value: Record<string, unknown>): number {
  return typeof value.createdAt === "number" && Number.isFinite(value.createdAt) && value.createdAt >= 0 ? value.createdAt : 0;
}

function normalizeIdentityPart(value: unknown): string {
  return nonEmptyString(value)?.toLowerCase().replace(/\s+/g, " ") || "";
}

function dedupeRecordsById(
  values: Record<string, unknown>[],
  mergeSame: (existing: unknown, incoming: unknown) => unknown,
): Record<string, unknown>[] {
  const byId = new Map<string, Record<string, unknown>>();
  for (const value of values) {
    const id = nonEmptyString(value.id);
    if (!id) continue;
    const existing = byId.get(id);
    const merged = existing ? plainRecord(mergeSame(existing, value)) : value;
    if (merged) byId.set(id, { ...merged, id });
  }
  return [...byId.values()];
}

function canonicalizeWorkspaceRecords(
  values: Record<string, unknown>[],
  identity: (value: Record<string, unknown>) => string,
): { records: Record<string, unknown>[]; remap: Map<string, string> } {
  const byId = dedupeRecordsById(values, mergeUpdatedRecord);
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const value of byId) {
    const id = nonEmptyString(value.id);
    if (!id) continue;
    const key = identity(value) || `id:${id}`;
    groups.set(key, [...(groups.get(key) || []), value]);
  }
  const remap = new Map<string, string>();
  const records: Record<string, unknown>[] = [];
  for (const group of groups.values()) {
    const ids = group.map((value) => nonEmptyString(value.id)).filter((id): id is string => !!id).sort();
    if (!ids.length) continue;
    const canonicalId = ids[0];
    const winner = group.reduce((current, candidate) => pickUpdatedRecord(current, candidate));
    const createdAt = Math.min(...group.map(recordCreatedAt));
    const updatedAt = Math.max(...group.map(recordUpdatedAt));
    for (const id of ids) remap.set(id, canonicalId);
    records.push({
      ...winner,
      id: canonicalId,
      createdAt,
      ...(updatedAt ? { updatedAt } : {}),
    });
  }
  records.sort((a, b) => recordCreatedAt(b) - recordCreatedAt(a) || String(a.id).localeCompare(String(b.id)));
  return { records, remap };
}

function normalizeSyncStateReferences(state: SyncState): void {
  const hasEvents = Array.isArray(state.events);
  const eventIds = new Set(hasEvents ? (state.events as SchedEvent[]).map((e) => e.id) : []);
  if (hasEvents && Array.isArray(state.links)) {
    const seen = new Set<string>();
    state.links = (state.links as EventLink[]).filter((link) => {
      if (!eventIds.has(link.dependentId) || !eventIds.has(link.prerequisiteId) || link.dependentId === link.prerequisiteId) return false;
      const key = `${link.dependentId}|${link.prerequisiteId}|${link.kind}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  if (Array.isArray(state.userGoals)) {
    const normalizedGoals = (state.userGoals as unknown[]).flatMap((value) => {
      const raw = plainRecord(value);
      const id = nonEmptyString(raw?.id);
      const title = nonEmptyString(raw?.title);
      if (!raw || !id || !title) return [];
      const kind = raw.kind === "event" ? "event" : "money";
      const createdAt = typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) && raw.createdAt >= 0 ? raw.createdAt : 0;
      const updatedAt = recordUpdatedAt(raw) || undefined;
      const normalized: Record<string, unknown> = {
        ...raw,
        id,
        kind,
        title,
        emoji: nonEmptyString(raw.emoji) || (kind === "money" ? "$" : "Goal"),
        createdAt,
        ...(updatedAt ? { updatedAt } : {}),
      };
      if (kind === "event") {
        delete normalized.targetAmount;
        delete normalized.savedAmount;
        delete normalized.deadline;
        delete normalized.destination;
      } else {
        const targetAmount = numberOrZero(raw.targetAmount);
        if (!(targetAmount > 0)) return [];
        normalized.targetAmount = targetAmount;
        normalized.savedAmount = Math.max(0, numberOrZero(raw.savedAmount));
        delete normalized.startDate;
        delete normalized.cadence;
      }
      return [normalized];
    });
    state.userGoals = dedupeRecordsById(normalizedGoals, mergeUserGoalRecord)
      .sort((a, b) => recordCreatedAt(b) - recordCreatedAt(a) || String(a.id).localeCompare(String(b.id)));
  }

  const hasCourses = Array.isArray(state.courses);
  const canonicalCourses = hasCourses
    ? canonicalizeWorkspaceRecords(
        (state.courses as unknown[]).flatMap((value) => {
          const course = plainRecord(value);
          return course && nonEmptyString(course.id) && (nonEmptyString(course.code) || nonEmptyString(course.name)) ? [course] : [];
        }),
        (course) => {
          const code = normalizeIdentityPart(course.code);
          const name = normalizeIdentityPart(course.name);
          return code ? `code:${code}` : name ? `name:${name}|term:${normalizeIdentityPart(course.term)}` : "";
        },
      )
    : { records: [] as Record<string, unknown>[], remap: new Map<string, string>() };
  if (hasCourses) state.courses = canonicalCourses.records;
  const courseIds = new Set(canonicalCourses.records.map((course) => String(course.id)));

  const hasSources = Array.isArray(state.courseSources);
  const rewiredSources = hasSources
    ? (state.courseSources as unknown[]).flatMap((value) => {
        const source = plainRecord(value);
        const id = nonEmptyString(source?.id);
        const oldCourseId = nonEmptyString(source?.courseId);
        if (!source || !id || !oldCourseId || !nonEmptyString(source.title)) return [];
        const courseId = canonicalCourses.remap.get(oldCourseId) || oldCourseId;
        if (hasCourses && !courseIds.has(courseId)) return [];
        return [{ ...source, id, courseId }];
      })
    : [];
  const canonicalSources = canonicalizeWorkspaceRecords(
    rewiredSources,
    (source) => stableRecordString([
      source.courseId,
      normalizeIdentityPart(source.type),
      normalizeIdentityPart(source.title),
      normalizeIdentityPart(source.fileName),
    ]),
  );
  if (hasSources) state.courseSources = canonicalSources.records;
  const sourceById = new Map<string, Record<string, unknown>>(
    canonicalSources.records
      .flatMap((source) => {
        const id = nonEmptyString(source.id);
        return id ? [[id, source] as [string, Record<string, unknown>]] : [];
      }),
  );

  const hasItems = Array.isArray(state.courseItems);
  const rewiredItems = hasItems
    ? (state.courseItems as unknown[]).flatMap((value) => {
        const item = plainRecord(value);
        const id = nonEmptyString(item?.id);
        const oldCourseId = nonEmptyString(item?.courseId);
        if (!item || !id || !oldCourseId || !nonEmptyString(item.title)) return [];
        const courseId = canonicalCourses.remap.get(oldCourseId) || oldCourseId;
        if (hasCourses && !courseIds.has(courseId)) return [];
        const oldSourceId = nonEmptyString(item.sourceId);
        const sourceId = oldSourceId ? canonicalSources.remap.get(oldSourceId) || oldSourceId : undefined;
        const linkedSource = sourceId ? sourceById.get(sourceId) : undefined;
        const next: Record<string, unknown> = { ...item, id, courseId, ...(sourceId ? { sourceId } : {}) };
        if (hasSources && sourceId && (!linkedSource || linkedSource.courseId !== courseId)) delete next.sourceId;
        return [next];
      })
    : [];
  const canonicalItems = canonicalizeWorkspaceRecords(
    rewiredItems,
    (item) => stableRecordString([
      item.courseId,
      normalizeIdentityPart(item.type),
      normalizeIdentityPart(item.title),
      normalizeIdentityPart(item.date),
      normalizeIdentityPart(item.start),
      normalizeIdentityPart(item.sourceId),
    ]),
  );
  if (hasItems) {
    const createdIdsByCanonical = new Map<string, Set<string>>();
    for (const item of rewiredItems) {
      const id = nonEmptyString(item.id);
      const canonicalId = id ? canonicalItems.remap.get(id) : undefined;
      if (!canonicalId || !Array.isArray(item.createdEventIds)) continue;
      const ids = createdIdsByCanonical.get(canonicalId) || new Set<string>();
      for (const eventId of item.createdEventIds) {
        if (typeof eventId === "string" && (!hasEvents || eventIds.has(eventId))) ids.add(eventId);
      }
      createdIdsByCanonical.set(canonicalId, ids);
    }
    state.courseItems = canonicalItems.records.map((item) => {
      const ids = createdIdsByCanonical.get(String(item.id));
      return ids ? { ...item, createdEventIds: [...ids].sort() } : item;
    });
  }
  const itemById = new Map<string, Record<string, unknown>>(
    (Array.isArray(state.courseItems) ? state.courseItems as Array<Record<string, unknown>> : canonicalItems.records)
      .flatMap((item) => {
        const id = nonEmptyString(item.id);
        return id ? [[id, item] as [string, Record<string, unknown>]] : [];
      }),
  );

  if (hasEvents && (hasCourses || hasSources || hasItems)) {
    state.events = (state.events as SchedEvent[]).map((event) => {
      const next = { ...event };
      if (next.courseId) next.courseId = canonicalCourses.remap.get(next.courseId) || next.courseId;
      if (next.sourceId) next.sourceId = canonicalSources.remap.get(next.sourceId) || next.sourceId;
      if (next.courseItemId) next.courseItemId = canonicalItems.remap.get(next.courseItemId) || next.courseItemId;
      if (hasCourses && next.courseId && !courseIds.has(next.courseId)) {
        next.courseId = undefined;
        next.courseItemId = undefined;
        next.sourceId = undefined;
        next.courseComponent = undefined;
        next.courseSection = undefined;
        next.courseAutoLinkSuppressed = true;
        return next;
      }
      if (next.courseItemId) {
        const item = itemById.get(next.courseItemId);
        if (!item || (next.courseId && item.courseId !== next.courseId)) next.courseItemId = undefined;
      }
      if (next.sourceId) {
        const source = sourceById.get(next.sourceId);
        if (!source || (next.courseId && source.courseId !== next.courseId)) next.sourceId = undefined;
      }
      return next;
    });
  }
}

function sanitizeSyncReminderImports(state: SyncState): SyncState {
  if (!Array.isArray(state.events)) return state;
  return {
    ...state,
    events: sanitizeReminderImportEvents(
      state.events as SchedEvent[],
      Array.isArray(state.importJobs) ? state.importJobs as ImportJob[] : [],
      Array.isArray(state.courses) ? state.courses as Course[] : [],
    ),
  };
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

/** Clears only the local cloud reconciliation baseline, never the user's cloud document. */
export function clearCloudSyncSessionMetadata() {
  clearSyncMeta();
  pausedForConflict = false;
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
  // Firestore payloads are semantically JSON documents, but object insertion
  // order can differ after Zustand hydration or a record-aware merge. Hash a
  // canonical representation so equivalent local/cloud state does not look
  // like a concurrent edit and trigger the conflict sheet.
  let canonical = payload;
  try {
    canonical = stableRecordString(JSON.parse(payload));
  } catch {
    // Keep the old behavior for malformed/legacy payloads; parsePayload will
    // report those through the existing error path when they are applied.
  }
  let h = 2166136261;
  for (let i = 0; i < canonical.length; i++) {
    h ^= canonical.charCodeAt(i);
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
  hashPayload,
  parsePayload,
  syncKeys: SYNC_KEYS,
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
