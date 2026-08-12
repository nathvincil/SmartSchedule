import { Capacitor } from "@capacitor/core";
import type { Tier } from "./tiers";
import type { BillingInterval } from "./types";
import { API_BASE } from "./apiBase";
import { trackAnalyticsEvent } from "./analytics";

/**
 * Unified subscription layer.
 *  • Mobile (iOS/Android): RevenueCat → StoreKit / Google Play Billing (App-Store-compliant).
 *  • Web: Square hosted checkout via our server (/api/billing/checkout).
 *  • Dev / unconfigured: a "simulated" mode so the paywall still works in preview.
 *
 * Store products expected in RevenueCat (entitlements "Plus" and "Pro"):
 *   fasti_plus_monthly, fasti_plus_yearly,
 *   fasti_pro_monthly,  fasti_pro_yearly
 */
const native = Capacitor?.isNativePlatform?.() ?? false;
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
const isDevBuild = !!(import.meta as any).env?.DEV;
const RC_KEY = native
  ? Capacitor.getPlatform() === "ios"
    ? env.VITE_REVENUECAT_IOS_KEY
    : env.VITE_REVENUECAT_ANDROID_KEY
  : undefined;

// Release builds must use the platform SDK keys (`appl_…` on iOS, `goog_…` on
// Android). RevenueCat Test Store keys (`test_…`) are useful for local native
// testing, but they must never ship to App Store / Play review, so they require
// an explicit opt-in flag.
const allowTestStore = isDevBuild || env.VITE_REVENUECAT_ALLOW_TEST_STORE === "true";
const isRevenueCatNativeKey = (k?: string): boolean =>
  !!k && (/^(appl_|goog_)/.test(k) || (allowTestStore && /^test_/.test(k)));
const rcEnabled = native && isRevenueCatNativeKey(RC_KEY);
const debugBilling = env.VITE_DEBUG_BILLING === "true";

export type BillingMode = "revenuecat" | "square" | "simulated";

function isLocalWebHost(): boolean {
  try {
    const host = typeof window !== "undefined" ? window.location.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "") : "";
    if (!host) return true;
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
    if (host === "127.0.0.1" || host === "::1" || host === "0.0.0.0") return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    const private172 = host.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
    return !!private172 && Number(private172[1]) >= 16 && Number(private172[1]) <= 31;
  } catch {
    return false;
  }
}

export function billingMode(): BillingMode {
  if (rcEnabled) return "revenuecat";
  if (!native) {
    // Never let deployed web builds mint local subscriptions. Web access is
    // server-verified and paid through the real checkout path; simulation is
    // only for localhost/dev previews.
    if (env.VITE_WEB_BILLING === "simulated" && (isDevBuild || isLocalWebHost())) return "simulated";
    return "square";
  }
  // Native release builds fail closed if RevenueCat is misconfigured.
  return isDevBuild ? "simulated" : "revenuecat";
}

export interface PurchaseResult {
  tier: Tier | null; // resolved entitlement after purchase (null if pending/cancelled)
  entitlement?: StoreEntitlement;
  cancelled?: boolean;
  pendingWeb?: boolean; // web checkout opened in a new tab — entitlement lands via webhook
  error?: string;
  errorCode?: string;
}

export interface StoreEntitlement {
  tier: Tier;
  renewsAt?: number | null;
  productIdentifier?: string | null;
  willRenew?: boolean | null;
  pendingStoreUpgrade?: {
    fromTier: Tier;
    targetTier: "plus" | "pro";
    productIdentifier?: string | null;
    createdAt: number;
    until?: number | null;
  };
  // True when a "free" reading came from a missing/lagging customerInfo (e.g. the
  // listener fired before RevenueCat finished syncing on resume) rather than a real
  // free account. The store must NOT downgrade a subscriber on a transient read.
  transientEmpty?: boolean;
  // True when this entitlement comes from a deliberate identity change (sign-out or
  // account switch). The store applies it AUTHORITATIVELY — bypassing the
  // false-downgrade guards — so a signed-out account's paid access drops immediately.
  identityReset?: boolean;
  // RevenueCat's sandbox flag for the active entitlement: true for TestFlight /
  // StoreKit-test / Play-internal purchases. Feeds analytics real-vs-test split.
  // undefined when there's no active entitlement to read it from.
  isSandbox?: boolean;
}

export interface StorePlanPrice {
  price: string;
  pricePerMonth?: string | null;
  productIdentifier?: string | null;
  introPrice?: StoreIntroPrice | null;
  trialOptionIdentifier?: string | null;
}

export interface StoreIntroPrice {
  price: string;
  priceAmount?: number | null;
  period?: string | null;
  periodUnit?: string | null;
  periodNumberOfUnits?: number | null;
  cycles?: number | null;
  freeTrialDays?: number | null;
}

export type StorePlanPrices = Partial<Record<"plus" | "pro", Partial<Record<BillingInterval, StorePlanPrice>>>>;

export interface BillingDiagnostics {
  mode: BillingMode;
  platform: "ios" | "android" | "web";
  native: boolean;
  rcEnabled: boolean;
  keyStatus: "missing" | "invalid" | "test" | "ios_public" | "android_public";
  appUserID: string | null;
  isAnonymous: boolean | null;
  storefront?: string | null;
  offerings: string[];
  products: string[];
  directProducts: string[];
  entitlement: StoreEntitlement | null;
  error?: string;
}

export type RevenueCatIdentitySyncResult = "synced" | "unavailable" | "failed";

// Entitlement identifiers as named in the RevenueCat dashboard. Defaults match
// RevenueCat's own casing ("Plus"/"Pro"); override via env if you named them
// differently. Matching is case-insensitive so "plus"/"Plus" both work.
const ENT_PRO = env.VITE_RC_ENTITLEMENT_PRO || "Pro";
const ENT_PLUS = env.VITE_RC_ENTITLEMENT_PLUS || "Plus";

const productId = (tier: "plus" | "pro", interval: BillingInterval) =>
  `fasti_${tier}_${interval === "yearly" ? "yearly" : "monthly"}`;

export const ANDROID_TRIAL_DAYS: Record<BillingInterval, number> = {
  monthly: 7,
  yearly: 14,
};

/** Android acquisition trials are configured in Play for every paid plan. Google
 * only returns the offer token when the current Play account is eligible, but the
 * paywall should still explain the offer to prospective new subscribers. Purchase
 * copy remains eligibility-aware and is driven by the actual returned offer. */
export function trialDaysForPaywall(
  platform: string,
  interval: BillingInterval,
  eligibleTrialDays?: number | null,
): number | null {
  const actual = Number(eligibleTrialDays);
  if (Number.isFinite(actual) && actual > 0) return actual;
  return platform === "android" ? ANDROID_TRIAL_DAYS[interval] : null;
}

/** Post-expiry offers may only mention a trial the store says this account can use. */
export function eligibleTrialDaysForPaywall(
  platform: string,
  interval: BillingInterval,
  eligibleTrialDays?: number | null,
): number | null {
  const actual = Number(eligibleTrialDays);
  if (!Number.isFinite(actual) || actual <= 0) return null;
  return trialDaysForPaywall(platform, interval, actual);
}

const TIER_RANK: Record<Tier, number> = { free: 0, plus: 1, pro: 2 };

function keyStatus(key?: string): BillingDiagnostics["keyStatus"] {
  if (!key) return "missing";
  if (/^appl_/.test(key)) return "ios_public";
  if (/^goog_/.test(key)) return "android_public";
  if (/^test_/.test(key)) return "test";
  return "invalid";
}

function introTrialDays(intro: any): number | null {
  const units = Number(intro?.periodNumberOfUnits);
  const cycles = Math.max(1, Number(intro?.cycles) || 1);
  const unit = String(intro?.periodUnit || "").toUpperCase();
  if (Number.isFinite(units) && units > 0) {
    const days =
      unit === "DAY" ? units :
      unit === "WEEK" ? units * 7 :
      unit === "MONTH" ? units * 30 :
      unit === "YEAR" ? units * 365 :
      null;
    return days ? days * cycles : null;
  }

  const period = String(intro?.period || "");
  const match = period.match(/^P(\d+)([DWMY])$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const periodUnit = match[2].toUpperCase();
  const days =
    periodUnit === "D" ? amount :
    periodUnit === "W" ? amount * 7 :
    periodUnit === "M" ? amount * 30 :
    periodUnit === "Y" ? amount * 365 :
    null;
  return days ? days * cycles : null;
}

function introPriceFromProduct(product: any): StoreIntroPrice | null {
  const intro = product?.introPrice;
  if (!intro) return null;
  const priceAmount = Number(intro.price);
  const isFree = Number.isFinite(priceAmount) && priceAmount === 0;
  return {
    price: intro.priceString || (isFree ? "Free" : ""),
    priceAmount: Number.isFinite(priceAmount) ? priceAmount : null,
    period: intro.period || null,
    periodUnit: intro.periodUnit || null,
    periodNumberOfUnits: typeof intro.periodNumberOfUnits === "number" ? intro.periodNumberOfUnits : null,
    cycles: typeof intro.cycles === "number" ? intro.cycles : null,
    freeTrialDays: isFree ? introTrialDays(intro) : null,
  };
}

function periodDays(period: any, cycles = 1): number | null {
  const units = Number(period?.value ?? period?.periodNumberOfUnits);
  const unit = String(period?.unit ?? period?.periodUnit ?? "").toUpperCase();
  if (Number.isFinite(units) && units > 0) {
    const days =
      unit === "DAY" ? units :
      unit === "WEEK" ? units * 7 :
      unit === "MONTH" ? units * 30 :
      unit === "YEAR" ? units * 365 :
      null;
    return days ? days * Math.max(1, cycles) : null;
  }

  const iso = String(period?.iso8601 ?? period?.period ?? "");
  const match = iso.match(/^P(\d+)([DWMY])$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const isoUnit = match[2].toUpperCase();
  const days =
    isoUnit === "D" ? amount :
    isoUnit === "W" ? amount * 7 :
    isoUnit === "M" ? amount * 30 :
    isoUnit === "Y" ? amount * 365 :
    null;
  return days ? days * Math.max(1, cycles) : null;
}

export function googleTrialDaysFromOption(option: any): number | null {
  const free = option?.freePhase;
  if (!free || Number(free?.price?.amountMicros) !== 0) return null;
  return periodDays(free.billingPeriod, Number(free.billingCycleCount) || 1);
}

/** Pick the exact acquisition offer configured in Play for this interval. Returning
 * subscribers normally receive no eligible free option and safely fall back to the
 * package/base plan instead of being promised a trial they cannot redeem. */
export function pickGoogleTrialOption(product: any, interval: BillingInterval): any | null {
  const expectedDays = ANDROID_TRIAL_DAYS[interval];
  const options = [
    ...(Array.isArray(product?.subscriptionOptions) ? product.subscriptionOptions : []),
    ...(product?.defaultOption ? [product.defaultOption] : []),
  ];
  const unique = Array.from(new Map(options.filter(Boolean).map((option: any) => [String(option.id || ""), option])).values());
  const expected = unique.filter((option: any) => googleTrialDaysFromOption(option) === expectedDays);
  const expectedTag = `free-trial-${expectedDays}d`;
  return expected.find((option: any) =>
    String(option?.id || "").toLowerCase().endsWith(`:trial-${expectedDays}d`) ||
    (Array.isArray(option?.tags) && option.tags.some((tag: unknown) => String(tag).toLowerCase() === expectedTag))
  ) || expected[0] || null;
}

export function introPriceFromPackage(pkg: any, interval: BillingInterval): StoreIntroPrice | null {
  const option = pickGoogleTrialOption(pkg?.product, interval);
  const free = option?.freePhase;
  const freeTrialDays = googleTrialDaysFromOption(option);
  if (free && freeTrialDays) {
    return {
      price: free?.price?.formatted || "Free",
      priceAmount: Number(free?.price?.amountMicros) / 1_000_000 || 0,
      period: free?.billingPeriod?.iso8601 || null,
      periodUnit: free?.billingPeriod?.unit || null,
      periodNumberOfUnits: Number(free?.billingPeriod?.value) || null,
      cycles: Number(free?.billingCycleCount) || 1,
      freeTrialDays,
    };
  }
  return introPriceFromProduct(pkg?.product);
}

function allOfferings(offerings: any): any[] {
  const all = offerings?.all || {};
  const values = Object.values(all);
  return offerings?.current && !values.includes(offerings.current) ? [offerings.current, ...values] : values;
}

function offeringForTier(offerings: any, tier: "plus" | "pro"): any | null {
  const all = offerings?.all || {};
  const entry = Object.entries(all).find(([key]) => key.toLowerCase() === tier);
  return (entry?.[1] as any) || null;
}

function packageMentions(pkg: any, tier: "plus" | "pro", interval: BillingInterval): boolean {
  const intRe = interval === "yearly" ? /(annual|year)/ : /month/;
  const haystack = [
    pkg?.identifier,
    pkg?.packageType,
    pkg?.product?.identifier,
    pkg?.product?.title,
    pkg?.product?.description,
  ].map((s) => String(s || "").toLowerCase());
  return haystack.some((s) => s.includes(tier) && intRe.test(s));
}

function packageIntervalMatches(pkg: any, interval: BillingInterval): boolean {
  const wantType = interval === "yearly" ? "ANNUAL" : "MONTHLY";
  const id = String(pkg?.identifier || "").toLowerCase();
  const product = String(pkg?.product?.identifier || "").toLowerCase();
  return (
    String(pkg?.packageType || "").toUpperCase() === wantType ||
    (interval === "yearly" ? /(annual|year)/ : /month/).test(id) ||
    (interval === "yearly" ? /(annual|year)/ : /month/).test(product)
  );
}

function pickPackage(offerings: any, tier: "plus" | "pro", interval: BillingInterval): any | null {
  const exactId = productId(tier, interval);
  const tierOffering = offeringForTier(offerings, tier);
  const currentPackages: any[] = offerings?.current?.availablePackages || [];
  const tierPackages: any[] = tierOffering?.availablePackages || [];
  const packages = tierPackages.length ? tierPackages : currentPackages;
  const everyPackage = allOfferings(offerings).flatMap((offering) => offering?.availablePackages || []);
  const unique = Array.from(new Map(everyPackage.map((pkg: any) => [`${pkg?.identifier}:${pkg?.product?.identifier}`, pkg])).values());

  return (
    packages.find((p) => p.product?.identifier === exactId) ||
    packages.find((p) => packageMentions(p, tier, interval)) ||
    unique.find((p) => p.product?.identifier === exactId) ||
    unique.find((p) => packageMentions(p, tier, interval)) ||
    (tierPackages.length ? tierPackages.find((p) => packageIntervalMatches(p, interval)) : null) ||
    null
  );
}

function objectEntries(value: any): [string, any][] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    return value
      .map((entry, index) => {
        if (!entry || typeof entry !== "object") return [String(index), entry] as [string, any];
        return [String(entry.identifier || entry.productIdentifier || entry.productId || index), entry] as [string, any];
      });
  }
  return Object.entries(value);
}

function stringArray(value: any): string[] {
  return Array.isArray(value) ? value.map((v) => String(v || "").trim()).filter(Boolean) : [];
}

function parseDateMillis(value: any): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function tierFromProductIdentifier(productIdentifier?: string | null): Tier | null {
  const id = String(productIdentifier || "").toLowerCase();
  if (!id) return null;
  const tokens = id.split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.includes("pro")) return "pro";
  if (tokens.includes("plus")) return "plus";
  return null;
}

function higherTier(a: Tier, b: Tier): Tier {
  return TIER_RANK[b] > TIER_RANK[a] ? b : a;
}

const DAY_MS = 86_400_000;

function pendingStoreUpgradeUntil(renewsAt: number | null | undefined, interval: BillingInterval): number {
  const now = Date.now();
  const fallbackDays = interval === "yearly" ? 370 : 45;
  const base = renewsAt && renewsAt > now ? renewsAt : now + fallbackDays * DAY_MS;
  return base + 3 * DAY_MS;
}

function entitlementIdTier(key: string, info: any): Tier | null {
  const ids = [key, info?.identifier].map((v) => String(v || "").toLowerCase()).filter(Boolean);
  if (ids.some((id) => id === ENT_PRO.toLowerCase())) return "pro";
  if (ids.some((id) => id === ENT_PLUS.toLowerCase())) return "plus";
  return null;
}

function subscriptionInfoForProduct(ci: any, productIdentifier?: string | null): any | null {
  const product = String(productIdentifier || "");
  if (!product) return null;
  const subs = ci?.subscriptionsByProductIdentifier || ci?.subscriptions_by_product_identifier || ci?.subscriber?.subscriptions;
  const exact = subs?.[product];
  if (exact) return exact;
  const match = objectEntries(subs).find(([key, value]) =>
    key === product || value?.productIdentifier === product || value?.product_identifier === product || value?.productId === product
  );
  return match?.[1] || null;
}

function expirationForProduct(ci: any, productIdentifier?: string | null): number | null {
  const product = String(productIdentifier || "");
  const sub = subscriptionInfoForProduct(ci, product);
  const allExpirationDates = ci?.allExpirationDates || ci?.all_expiration_dates || {};
  return (
    parseDateMillis(sub?.expiresDate) ||
    parseDateMillis(sub?.expires_date) ||
    parseDateMillis(sub?.expirationDate) ||
    parseDateMillis(sub?.expiration_date) ||
    parseDateMillis(product ? allExpirationDates?.[product] : null) ||
    parseDateMillis(ci?.latestExpirationDate) ||
    parseDateMillis(ci?.latest_expiration_date) ||
    null
  );
}

function subscriptionIsActive(ci: any, productIdentifier: string, info?: any): boolean {
  if (info?.isActive === true) return true;
  if (info?.is_active === true) return true;
  if (stringArray(ci?.activeSubscriptions || ci?.active_subscriptions).includes(productIdentifier)) return true;
  if (info?.isActive === false || info?.is_active === false) return false;
  const expires = expirationForProduct(ci, productIdentifier);
  return !!expires && expires > Date.now();
}

function activeProductResolutionFromCustomerInfo(ci: any): { tier: Tier; info?: any; productIdentifier?: string } {
  let best: { tier: Tier; info?: any; productIdentifier?: string } = { tier: "free" };
  const activeProducts = stringArray(ci?.activeSubscriptions || ci?.active_subscriptions);
  const candidates = new Map<string, any>();
  for (const product of activeProducts) candidates.set(product, subscriptionInfoForProduct(ci, product) || {});
  for (const [key, info] of objectEntries(ci?.subscriptionsByProductIdentifier || ci?.subscriptions_by_product_identifier || ci?.subscriber?.subscriptions)) {
    const product = String(info?.productIdentifier || info?.product_identifier || info?.productId || key || "");
    if (!product || !subscriptionIsActive(ci, product, info)) continue;
    candidates.set(product, info);
  }
  for (const [productIdentifier, info] of candidates) {
    const tier = tierFromProductIdentifier(productIdentifier);
    if (!tier || TIER_RANK[tier] <= TIER_RANK[best.tier]) continue;
    best = { tier, info, productIdentifier };
  }
  return best;
}

function activeEntitlementFromCustomerInfo(ci: any): { tier: Tier; info?: any; productIdentifier?: string } {
  const active = objectEntries(ci?.entitlements?.active || ci?.entitlements?.active_entitlements);
  const activeFromAll = objectEntries(ci?.entitlements?.all).filter(([, info]) => info?.isActive === true || info?.is_active === true);
  const entries = active.length ? active : activeFromAll;
  let best: { tier: Tier; info?: any; productIdentifier?: string } = { tier: "free" };
  for (const [key, info] of entries) {
    const productIdentifier = info?.productIdentifier || info?.product_identifier || info?.productId || info?.product_id || null;
    const tier = entitlementIdTier(key, info) || tierFromProductIdentifier(productIdentifier) || "plus";
    if (TIER_RANK[tier] > TIER_RANK[best.tier]) best = { tier, info, productIdentifier };
  }
  const productBest = activeProductResolutionFromCustomerInfo(ci);
  if (TIER_RANK[productBest.tier] > TIER_RANK[best.tier]) best = productBest;
  return best;
}

function tierFromCustomerInfo(ci: any): Tier {
  return activeEntitlementFromCustomerInfo(ci).tier;
}

export function storeEntitlementFromCustomerInfo(ci: any): StoreEntitlement {
  const ent = activeEntitlementFromCustomerInfo(ci);
  const productIdentifier =
    ent.productIdentifier ||
    ent.info?.productIdentifier ||
    ent.info?.product_identifier ||
    ent.info?.productId ||
    ent.info?.product_id ||
    null;
  const subInfo = subscriptionInfoForProduct(ci, productIdentifier);
  const renewsAt =
    parseDateMillis(ent.info?.expirationDateMillis) ||
    parseDateMillis(ent.info?.expiration_date_millis) ||
    parseDateMillis(ent.info?.expirationDate) ||
    parseDateMillis(ent.info?.expiration_date) ||
    parseDateMillis(ent.info?.expiresDate) ||
    parseDateMillis(ent.info?.expires_date) ||
    expirationForProduct(ci, productIdentifier);
  const willRenew =
    typeof ent.info?.willRenew === "boolean" ? ent.info.willRenew :
    typeof ent.info?.will_renew === "boolean" ? ent.info.will_renew :
    typeof subInfo?.willRenew === "boolean" ? subInfo.willRenew :
    typeof subInfo?.will_renew === "boolean" ? subInfo.will_renew :
    null;
  // A "free" tier with no readable customerInfo (null/undefined, or no entitlements
  // or subscription object at all) is almost always a transient/lagging read, not
  // a real free account. A genuine free user has a present customerInfo with empty
  // entitlements.active / activeSubscriptions.
  const hasReadablePlanShape = !!ci && (
    !!ci.entitlements ||
    !!ci.subscriptionsByProductIdentifier ||
    !!ci.subscriptions_by_product_identifier
  );
  const transientEmpty = ent.tier === "free" && !hasReadablePlanShape;
  const isSandbox =
    typeof ent.info?.isSandbox === "boolean" ? ent.info.isSandbox :
    typeof ent.info?.is_sandbox === "boolean" ? ent.info.is_sandbox :
    undefined;
  return {
    tier: ent.tier,
    renewsAt: Number.isFinite(renewsAt) ? renewsAt : null,
    productIdentifier,
    willRenew,
    transientEmpty,
    isSandbox,
  };
}

/** Reject a hung native call after `ms` so the UI never spins forever. */
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
  ]);
}

let _configured = false;
let _appUserIdCache: { value: string; expiresAt: number } | null = null;
// Returns the Purchases plugin wrapped in a PLAIN object. Returning the Capacitor
// plugin proxy directly from an async fn makes JS treat it as a thenable and call
// `.then()` on it → "Purchases.then() is not implemented on ios". The wrapper avoids that.
async function rc(): Promise<{ Purchases: any } | null> {
  if (!rcEnabled || !RC_KEY) return null; // never configure with a web/test key on device
  try {
    const mod: any = await import("@revenuecat/purchases-capacitor");
    if (!_configured) {
      if ((import.meta as any).env?.DEV && mod.LOG_LEVEL) {
        try { await mod.Purchases.setLogLevel({ level: mod.LOG_LEVEL.DEBUG }); } catch { /* noop */ }
      }
      await withTimeout(mod.Purchases.configure({ apiKey: RC_KEY }), 8000, "configure");
      _configured = true;
    }
    return { Purchases: mod.Purchases };
  } catch {
    return null;
  }
}

function isAnonymousAppUserID(appUserID?: string | null): boolean {
  return !!appUserID && /^\$RCAnonymousID:/.test(appUserID);
}

function nativeStorePlatform(): "ios" | "android" | "web" {
  if (!native) return "web";
  return Capacitor.getPlatform() === "android" ? "android" : "ios";
}

function revenueCatStoreName(): "App Store" | "Google Play" | "the store" {
  const platform = nativeStorePlatform();
  if (platform === "ios") return "App Store";
  if (platform === "android") return "Google Play";
  return "the store";
}

function revenueCatConfigErrorMessage(): string {
  const platform = nativeStorePlatform();
  if (platform === "android") {
    const checklist = [
      "RevenueCat Android app uses the exact fasti_* product IDs",
      "those Google Play products are in the Current offering",
      "the Play Console subscriptions are active",
      "and this build is installed for a Google Play license tester",
    ];
    return `RevenueCat couldn't load any Google Play products. Check that ${checklist.join(", ")}.`;
  }
  if (platform === "ios") {
    const checklist = [
      "RevenueCat iOS app uses the exact fasti_* product IDs",
      "those App Store products are in the Current offering",
      "the App Store Connect subscriptions are fully configured",
      "and the products are available to your sandbox tester",
    ];
    return `RevenueCat couldn't load any App Store products. Check that ${checklist.join(", ")}.`;
  }
  return "RevenueCat couldn't load any store products. Check that the fasti_* products are configured for this platform and added to the Current offering.";
}

function noMatchingPlanMessage(): string {
  return `No matching plan in ${revenueCatStoreName()}. Add the fasti_* products to your Current offering in RevenueCat (see BILLING_SETUP.md).`;
}

function unavailablePlanMessage(): string {
  const platform = nativeStorePlatform();
  if (platform === "android") {
    return "This plan isn't available from Google Play yet. Check the subscription is active in Play Console, linked in RevenueCat, available to your license tester, and added to the Current offering.";
  }
  if (platform === "ios") {
    return "This plan isn't available from the App Store yet. Check the product is approved or available in App Store Connect, available to your sandbox tester, and added to the Current offering.";
  }
  return "This plan isn't available from the store yet. Check the product is active, linked in RevenueCat, and added to the Current offering.";
}

function storeTimeoutMessage(): string {
  const platform = nativeStorePlatform();
  if (platform === "android") {
    return "Google Play didn't respond. Make sure the subscriptions are active in Play Console, the app was installed from a Play testing track or internal app sharing, and you're using a license tester account.";
  }
  if (platform === "ios") {
    return "The App Store didn't respond. Make sure the products are available in App Store Connect or Fasti.storekit, and you're signed into a sandbox account.";
  }
  return "The store didn't respond. Make sure the products are live and you're using a valid test account, then try again.";
}

function productUnavailableMessage(): string {
  const platform = nativeStorePlatform();
  if (platform === "android") {
    return "Google Play couldn't find this subscription item. Install this exact build from a Play testing track or internal app sharing, confirm the Google account is opted in as a tester/license tester, and make sure the fasti_* subscriptions and base plans are active in Play Console.";
  }
  if (platform === "ios") {
    return "The App Store couldn't find this subscription item. Check the fasti_* products are available in App Store Connect or Fasti.storekit and added to the Current RevenueCat offering.";
  }
  return "The store couldn't find this subscription item. Check the product is active and added to the Current RevenueCat offering.";
}

function isProductUnavailableError(e: any): boolean {
  const haystack = `${e?.code || ""} ${e?.message || ""} ${e?.underlyingErrorMessage || ""}`.toLowerCase();
  return (
    haystack.includes("item_unavailable") ||
    haystack.includes("productnotavailable") ||
    haystack.includes("product_not_available") ||
    haystack.includes("not available for purchase") ||
    haystack.includes("item could not be found") ||
    haystack.includes("item you were attempting to purchase could not be found") ||
    haystack.includes("item you requested is not available")
  );
}

function isPurchaseCancelledError(e: any): boolean {
  const code = String(e?.code || "").trim().toLowerCase();
  const message = String(e?.message || "").toLowerCase();
  return !!(
    e?.userCancelled ||
    code === "1" ||
    code === "purchase_cancelled" ||
    code === "purchase_cancelled_error" ||
    /\b(user\s*)?cancell?ed\b/.test(message)
  );
}

function purchaseFailureCode(e: any): string {
  const rawCode = String(e?.code || e?.errorCode || "").trim();
  if (rawCode && !["unknown", "undefined", "null"].includes(rawCode.toLowerCase())) return rawCode;
  const haystack = `${e?.message || ""} ${e?.underlyingErrorMessage || ""} ${e?.readableErrorCode || ""}`.toLowerCase();
  if (/\b(network|offline|internet|connection|could not connect)\b/.test(haystack)) return "network";
  if (/\b(timed out|timeout)\b/.test(haystack)) return "store_timeout";
  if (/\b(not allowed|not_authorized|not authorized|permission|restricted)\b/.test(haystack)) return "purchase_not_allowed";
  if (/\b(payment|billing).{0,40}\b(invalid|declined|failed)\b/.test(haystack)) return "payment_failed";
  if (/\b(receipt|verification|signature)\b/.test(haystack)) return "receipt_verification_failed";
  if (
    /\b(product|item|subscription).{0,80}\b(unavailable|not available|not found|could not be found|could not find)\b/.test(haystack) ||
    /\b(unavailable|not available|not found|could not be found|could not find).{0,80}\b(product|item|subscription)\b/.test(haystack)
  ) return "product_unavailable";
  return "purchase_failed";
}

function purchaseFailureMessage(e: any): string {
  return String(e?.message || e?.underlyingErrorMessage || "Purchase failed").trim() || "Purchase failed";
}

/** Keep RevenueCat's customer identity aligned with the signed-in Firebase user
 * so restore / cross-device subscription state is predictable. */
export async function syncRevenueCatIdentity(appUserID?: string | null): Promise<RevenueCatIdentitySyncResult> {
  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return "unavailable";
  const nextId = appUserID?.trim() || null;
  // Firebase restores its persisted session asynchronously. During that short
  // window currentUser/onAuthStateChanged can be null even though the same user
  // will be restored a moment later. Logging RevenueCat out here creates a new
  // anonymous customer and makes the paid entitlement appear to disappear.
  // Keep the current store identity unless we have a concrete user to log in.
  if (!nextId) return "unavailable";
  try {
    const currentId = (await withTimeout<{ appUserID: string }>(Purchases.getAppUserID(), 8000, "getAppUserID"))?.appUserID || null;
    if (currentId !== nextId) {
      await withTimeout(Purchases.logIn({ appUserID: nextId }), 12000, "logIn");
    }
    _appUserIdCache = { value: nextId, expiresAt: Date.now() + 5 * 60_000 };
    return "synced";
  } catch (e: any) {
    console.warn("[billing] identity sync failed:", e?.message || e);
    return "failed";
  }
}

/** Industry-standard sign-out: revert RevenueCat to a fresh ANONYMOUS customer so
 * the signed-out account's entitlements no longer apply on this device. Returns the
 * now-anonymous customer's entitlement (flagged identityReset) so the store can drop
 * paid access immediately. Note: purchases the user made WHILE signed in stay on
 * that account (they reappear on the next sign-in / restore), which is correct. */
export async function revenueCatLogOut(): Promise<StoreEntitlement> {
  _appUserIdCache = null;
  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return { tier: "free", identityReset: true };
  try {
    let info: any = null;
    try {
      const res = await withTimeout<{ customerInfo: any }>(Purchases.logOut(), 12000, "logOut");
      info = res?.customerInfo ?? null;
    } catch (e: any) {
      // RevenueCat throws if the customer is already anonymous — that's fine, it
      // means there's no signed-in identity to clear.
      if (!String(e?.message || e).toLowerCase().includes("anonymous")) throw e;
    }
    _appUserIdCache = null;
    if (!info) info = await readCustomerInfo(Purchases, true);
    return { ...storeEntitlementFromCustomerInfo(info), identityReset: true };
  } catch (e: any) {
    console.warn("[billing] logout failed:", e?.message || e);
    // Even on failure, force a local downgrade so sign-out ALWAYS drops paid access.
    return { tier: "free", identityReset: true };
  }
}

/** RevenueCat's current customer id for server-side entitlement verification.
 * Anonymous ids are random bearer identifiers; signed-in ids are additionally
 * bound to the Firebase token by the server. */
export async function currentRevenueCatAppUserID(): Promise<string | null> {
  if (_appUserIdCache && _appUserIdCache.expiresAt > Date.now()) return _appUserIdCache.value;
  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return null;
  try {
    const value = (await withTimeout<{ appUserID: string }>(Purchases.getAppUserID(), 5000, "getAppUserID"))?.appUserID?.trim();
    if (!value) return null;
    _appUserIdCache = { value, expiresAt: Date.now() + 5 * 60_000 };
    return value;
  } catch {
    return null;
  }
}

/** Read the user's current entitlement from the store (for launch sync / restore). */
export async function currentEntitlement(): Promise<Tier | null> {
  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return null;
  try {
    const { customerInfo } = await withTimeout<{ customerInfo: any }>(Purchases.getCustomerInfo(), 10000, "getCustomerInfo");
    return tierFromCustomerInfo(customerInfo);
  } catch {
    return null;
  }
}

/** Read the full store entitlement shape so the app can keep local subscription
 * state coherent with RevenueCat on launch. */
async function readCustomerInfo(Purchases: any, forceRefresh = false): Promise<any> {
  if (forceRefresh && Purchases.invalidateCustomerInfoCache) {
    try {
      await withTimeout(Purchases.invalidateCustomerInfoCache(), 5000, "invalidateCustomerInfoCache");
    } catch {
      /* best-effort freshness */
    }
  }
  const { customerInfo } = await withTimeout<{ customerInfo: any }>(Purchases.getCustomerInfo(), 10000, "getCustomerInfo");
  return customerInfo;
}

export async function currentStoreEntitlement(options: { forceRefresh?: boolean } = {}): Promise<StoreEntitlement | null> {
  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return null;
  try {
    const customerInfo = await readCustomerInfo(Purchases, !!options.forceRefresh);
    return storeEntitlementFromCustomerInfo(customerInfo);
  } catch {
    return null;
  }
}

export async function listenForCustomerInfoUpdates(onUpdate: (entitlement: StoreEntitlement) => void): Promise<() => void> {
  const Purchases = (await rc())?.Purchases;
  if (!Purchases?.addCustomerInfoUpdateListener) return () => {};
  try {
    const listenerToRemove = await withTimeout(
      Purchases.addCustomerInfoUpdateListener((customerInfo: any) => {
        onUpdate(storeEntitlementFromCustomerInfo(customerInfo));
      }),
      10000,
      "addCustomerInfoUpdateListener"
    );
    return () => {
      const removed = Purchases.removeCustomerInfoUpdateListener?.({ listenerToRemove });
      removed?.catch?.(() => {});
    };
  } catch {
    return () => {};
  }
}

/** Open the platform's subscription-management screen. Apple/Google require the
 * user to cancel there — an app can't cancel a store subscription itself. */
export async function manageSubscription(): Promise<boolean> {
  if (!native) return false;
  const url =
    Capacitor.getPlatform() === "ios"
      ? "itms-apps://apps.apple.com/account/subscriptions"
      : "https://play.google.com/store/account/subscriptions";
  try {
    window.open(url, "_blank");
    return true;
  } catch {
    return false;
  }
}

export async function restorePurchases(): Promise<StoreEntitlement | null> {
  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return null;
  try {
    const { customerInfo } = await withTimeout<{ customerInfo: any }>(Purchases.restorePurchases(), 45000, "restorePurchases");
    return storeEntitlementFromCustomerInfo(customerInfo);
  } catch {
    return null;
  }
}

export async function getStorePlanPrices(): Promise<StorePlanPrices | null> {
  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return null;
  try {
    const offerings: any = await withTimeout(Purchases.getOfferings(), 12000, "getOfferings");
    if (debugBilling) {
      const dbgOfferings = Object.keys(offerings?.all || {});
      const dbgProducts = allOfferings(offerings).flatMap((o: any) => (o?.availablePackages || []).map((p: any) => `${p?.product?.identifier}=${p?.product?.priceString || "no-price"}`)).filter(Boolean);
      console.info(`[billing] offerings: ${JSON.stringify(dbgOfferings)} · products: ${JSON.stringify(dbgProducts)}`);
    }
    const prices: StorePlanPrices = {};
    for (const tier of ["plus", "pro"] as const) {
      for (const interval of ["monthly", "yearly"] as const) {
        const pkg = pickPackage(offerings, tier, interval);
        const price = pkg?.product?.priceString;
        if (!price) continue;
        prices[tier] = {
          ...(prices[tier] || {}),
          [interval]: {
            price,
            pricePerMonth: pkg.product.pricePerMonthString || null,
            productIdentifier: pkg.product.identifier || null,
            introPrice: introPriceFromPackage(pkg, interval),
            trialOptionIdentifier: pickGoogleTrialOption(pkg.product, interval)?.id || null,
          },
        };
      }
    }
    return prices;
  } catch (e: any) {
    console.warn("[billing] getStorePlanPrices failed:", e?.message || e);
    return null;
  }
}

export async function getBillingDiagnostics(): Promise<BillingDiagnostics> {
  const platform = native ? (Capacitor.getPlatform() as "ios" | "android") : "web";
  const base: BillingDiagnostics = {
    mode: billingMode(),
    platform,
    native,
    rcEnabled,
    keyStatus: keyStatus(RC_KEY),
    appUserID: null,
    isAnonymous: null,
    storefront: null,
    offerings: [],
    products: [],
    directProducts: [],
    entitlement: null,
  };
  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return base;
  try {
    const [{ appUserID }, offerings, { customerInfo }, storefront, directProducts] = await Promise.all([
      withTimeout<{ appUserID: string }>(Purchases.getAppUserID(), 8000, "getAppUserID"),
      withTimeout<any>(Purchases.getOfferings(), 12000, "getOfferings"),
      withTimeout<{ customerInfo: any }>(Purchases.getCustomerInfo(), 10000, "getCustomerInfo"),
      withTimeout<any>(Purchases.getStorefront(), 8000, "getStorefront").catch(() => null),
      withTimeout<{ products: any[] }>(
        Purchases.getProducts({
          productIdentifiers: [
            "fasti_plus_monthly",
            "fasti_plus_yearly",
            "fasti_pro_monthly",
            "fasti_pro_yearly",
          ],
        }),
        12000,
        "getProducts"
      ).catch(() => ({ products: [] })),
    ]);
    return {
      ...base,
      appUserID: appUserID || null,
      isAnonymous: isAnonymousAppUserID(appUserID),
      storefront: storefront?.identifier || storefront?.countryCode || null,
      offerings: Object.keys(offerings?.all || {}),
      products: allOfferings(offerings)
        .flatMap((o: any) => (o?.availablePackages || []).map((p: any) => `${p?.product?.identifier || "unknown"}=${p?.product?.priceString || "no-price"}`))
        .filter(Boolean),
      directProducts: (directProducts?.products || [])
        .map((p: any) => `${p?.identifier || "unknown"}=${p?.priceString || "no-price"}`)
        .filter(Boolean),
      entitlement: storeEntitlementFromCustomerInfo(customerInfo),
    };
  } catch (e: any) {
    return { ...base, error: e?.message || String(e) };
  }
}

async function webCheckoutHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const appKey = (env as any).VITE_APP_API_KEY || "";
  if (appKey) headers["X-SS-Key"] = appKey;
  try {
    const { auth } = await import("./firebase");
    const token = await auth?.currentUser?.getIdToken?.(false);
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch {
    /* checkout can still fail cleanly server-side */
  }
  return headers;
}

/** Buy a tier. Returns the resolved entitlement (mobile) or a web-pending flag. */
export async function purchaseTier(tier: "plus" | "pro", interval: BillingInterval): Promise<PurchaseResult> {
  const mode = billingMode();

  if (mode === "revenuecat") {
    const Purchases = (await rc())?.Purchases;
    if (!Purchases) return { tier: null, error: "Billing unavailable", errorCode: "billing_unavailable" };
    try {
      const offerings: any = await withTimeout(Purchases.getOfferings(), 12000, "getOfferings");
      const pkg = pickPackage(offerings, tier, interval);
      if (!pkg) {
        // Surface what RevenueCat actually returned so the dashboard can be fixed fast.
        const offeringIds = Object.keys(offerings?.all || {});
        const productIds = allOfferings(offerings).flatMap((o: any) => (o?.availablePackages || []).map((p: any) => p?.product?.identifier).filter(Boolean));
        console.warn(`[billing] no '${tier}/${interval}' package. expected product '${productId(tier, interval)}'. offerings: ${JSON.stringify(offeringIds)} · products found: ${JSON.stringify(productIds)}`);
        return { tier: null, error: noMatchingPlanMessage(), errorCode: "no_matching_plan" };
      }
      // Fast-fail the most common "spins forever" cause: a package exists but the
      // store never loaded its product (not active in the platform store, no
      // tester account, or a Test-Store offering without products). Without this the
      // purchase sheet can't open and we'd block on the 45s timeout.
      const priced = pkg.product?.priceString || pkg.product?.price;
      if (!priced) {
        return { tier: null, error: unavailablePlanMessage(), errorCode: "plan_unavailable" };
      }
      // The revenue-side half of the attribution join: /api/attribution/apple already knows
      // which install came from which keyword. RevenueCat's own server webhook confirms actual
      // payment. This client-side event is the middle step — did an install with attribution
      // data even reach the store sheet — which the webhook alone cannot show.
      trackAnalyticsEvent({ name: "purchase_started", category: "growth", feature: "billing", meta: { tier, interval } });
      const googleTrialOption = Capacitor.getPlatform() === "android"
        ? pickGoogleTrialOption(pkg.product, interval)
        : null;
      const purchase = googleTrialOption && typeof Purchases.purchaseSubscriptionOption === "function"
        ? Purchases.purchaseSubscriptionOption({ subscriptionOption: googleTrialOption })
        : Purchases.purchasePackage({ aPackage: pkg });
      const purchaseMethod = googleTrialOption ? "purchaseSubscriptionOption" : "purchasePackage";
      const { customerInfo } = await withTimeout<{ customerInfo: any }>(purchase, 45000, purchaseMethod);
      let entitlement = storeEntitlementFromCustomerInfo(customerInfo);
      const purchasedProductIdentifier = pkg.product?.identifier || productId(tier, interval);
      if (TIER_RANK[entitlement.tier] < TIER_RANK[tier]) {
        // The purchase completed, but RevenueCat can briefly keep returning the old
        // lower tier when Apple schedules a same-group change. Unlock the tier the user
        // confirmed and let later customerInfo updates reconcile the store state.
        console.warn(`[billing] purchase of '${tier}' completed but customerInfo resolved '${entitlement.tier}' — granting '${tier}' from the purchased package.`);
        entitlement = {
          tier,
          productIdentifier: purchasedProductIdentifier,
          renewsAt: entitlement.renewsAt,
          willRenew: true,
          pendingStoreUpgrade: {
            fromTier: entitlement.tier,
            targetTier: tier,
            productIdentifier: purchasedProductIdentifier,
            createdAt: Date.now(),
            until: pendingStoreUpgradeUntil(entitlement.renewsAt, interval),
          },
        };
      }
      trackAnalyticsEvent({ name: "purchase_completed", category: "growth", feature: "billing", meta: { tier: entitlement.tier, interval, productId: purchasedProductIdentifier } });
      return { tier: entitlement.tier, entitlement };
    } catch (e: any) {
      if (isPurchaseCancelledError(e)) return { tier: null, cancelled: true };
      console.warn("[billing] purchase failed:", e?.code, e?.message, e);
      if (String(e?.code || "") === "23") {
        return { tier: null, error: revenueCatConfigErrorMessage(), errorCode: "revenuecat_configuration" };
      }
      if (isProductUnavailableError(e)) {
        return { tier: null, error: productUnavailableMessage(), errorCode: "product_unavailable" };
      }
      if (/timed out/.test(e?.message || "")) {
        return { tier: null, error: storeTimeoutMessage(), errorCode: "store_timeout" };
      }
      return { tier: null, error: purchaseFailureMessage(e), errorCode: purchaseFailureCode(e) };
    }
  }

  if (mode === "square") {
    try {
      const base = API_BASE;
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 20000); // never let checkout hang
      let res: Response;
      try {
        res = await fetch(`${base}/api/billing/checkout`, {
          method: "POST",
          headers: await webCheckoutHeaders(),
          body: JSON.stringify({ tier, interval }),
          signal: ctrl.signal,
        });
      } finally {
        clearTimeout(to);
      }
      const data = await res.json();
      if (data.url) {
        window.open(data.url, "_blank");
        return { tier: null, pendingWeb: true };
      }
      return { tier: null, error: data.message || data.error || "Checkout failed", errorCode: String(data.code || data.error || `checkout_${res.status}`) };
    } catch (e: any) {
      return { tier: null, error: e?.message || "Checkout failed", errorCode: "checkout_failed" };
    }
  }

  return { tier: null, error: "simulated", errorCode: "simulated" }; // caller applies the simulated subscribe
}
