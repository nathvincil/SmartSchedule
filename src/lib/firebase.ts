import { Capacitor } from "@capacitor/core";
import { registerUpgradeIntentOwner } from "./upgradeIntentIdentity";
import { initializeApp, getApp, getApps } from "firebase/app";
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  type Auth,
} from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";
import firebaseAppletConfig from "../../firebase-applet-config.json";

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
const FIREBASE_WEB_APP_DOMAIN = "ai-studio-applet-webapp-b5618.web.app";
const customWebAuthDomains = new Set(["getfasti.com", "www.getfasti.com"]);

function sameSiteWebAuthDomain(): string | undefined {
  if (Capacitor.isNativePlatform() || typeof window === "undefined") return undefined;
  const host = window.location?.hostname?.trim().toLowerCase();
  return host && customWebAuthDomains.has(host) ? host : undefined;
}

function configuredAuthDomain(): string | undefined {
  const configured = env.VITE_FIREBASE_AUTH_DOMAIN || firebaseAppletConfig.authDomain;
  return configured === FIREBASE_WEB_APP_DOMAIN ? firebaseAppletConfig.authDomain : configured;
}

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || firebaseAppletConfig.apiKey,
  authDomain: sameSiteWebAuthDomain() || configuredAuthDomain(),
  projectId: env.VITE_FIREBASE_PROJECT_ID || firebaseAppletConfig.projectId,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || firebaseAppletConfig.storageBucket,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || firebaseAppletConfig.messagingSenderId,
  appId: env.VITE_FIREBASE_APP_ID || firebaseAppletConfig.appId,
};
const firestoreDatabaseId = env.VITE_FIRESTORE_DB_ID || firebaseAppletConfig.firestoreDatabaseId;

export const firebaseReady = Boolean(firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId);

export const firebaseApp = firebaseReady
  ? getApps().length
    ? getApp()
    : initializeApp(firebaseConfig)
  : null;

function initAuth(): Auth | null {
  if (!firebaseApp) return null;
  try {
    return Capacitor.isNativePlatform()
      ? initializeAuth(firebaseApp, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] })
      : initializeAuth(firebaseApp, { persistence: [browserLocalPersistence], popupRedirectResolver: browserPopupRedirectResolver });
  } catch {
    return getAuth(firebaseApp);
  }
}

export const auth = initAuth();
registerUpgradeIntentOwner(() => auth?.currentUser?.uid || "anonymous");
export const db: Firestore | null = firebaseApp
  ? firestoreDatabaseId
    ? getFirestore(firebaseApp, firestoreDatabaseId)
    : getFirestore(firebaseApp)
  : null;

/**
 * Starts a direct Firestore listener only after Firebase Auth has produced a
 * usable token for the expected account. It also tears the listener down as
 * soon as that account signs out or changes, preventing transient permission
 * failures during reloads and account switches.
 */
export function authenticatedFirestoreSubscription(uid: string, start: () => (() => void)): () => void {
  if (!auth || !uid) return () => {};
  let disposed = false;
  let generation = 0;
  let stopInner: (() => void) | null = null;
  const stopAuth = onAuthStateChanged(auth, (user) => {
    generation += 1;
    const currentGeneration = generation;
    stopInner?.();
    stopInner = null;
    if (!user || user.uid !== uid) return;
    void user.getIdToken().then(() => {
      if (disposed || generation !== currentGeneration || auth.currentUser?.uid !== uid) return;
      stopInner = start();
    }).catch(() => {});
  });
  return () => {
    disposed = true;
    generation += 1;
    stopAuth();
    stopInner?.();
    stopInner = null;
  };
}
