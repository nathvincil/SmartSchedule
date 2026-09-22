/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string;
  readonly VITE_APP_API_KEY?: string;
  readonly VITE_UBER_CLIENT_ID?: string;
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET?: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  readonly VITE_FIRESTORE_DB_ID?: string;
  readonly VITE_REVENUECAT_IOS_KEY?: string;
  readonly VITE_REVENUECAT_ANDROID_KEY?: string;
  readonly VITE_REVENUECAT_WEB_KEY?: string;
  readonly VITE_REVENUECAT_ALLOW_TEST_STORE?: string;
  readonly VITE_RC_ENTITLEMENT_PLUS?: string;
  readonly VITE_RC_ENTITLEMENT_PRO?: string;
  readonly VITE_DEBUG_TIERS?: string;
  readonly VITE_DEBUG_BILLING?: string;
  readonly VITE_WEB_BILLING?: string;
  readonly VITE_WEB_APP_REQUIRES_CLOUD_SYNC?: string;
  readonly VITE_ENABLE_APPLE_SIGN_IN?: string;
  readonly VITE_GA_MEASUREMENT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
