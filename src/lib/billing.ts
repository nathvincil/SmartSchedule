import { canonicalBillingProductId, validWebBillingKey } from "./billingProducts";
import { Capacitor } from "@capacitor/core";
import { THEME_PRODUCT_IDS, themeForProductIdentifier, type PurchasableTheme, type Tier } from "./tiers";
import type { BillingInterval } from "./types";
import { trackAnalyticsEvent } from "./analytics";
import { UPLOAD_PACK_CREDITS, UPLOAD_PACK_PRODUCT_ID } from "./uploadCredits";
import { defaultRegionFromLocale } from "./region";
import { pppThemePriceFor, pppUploadPackPriceForRegion } from "./pppPricing";

/**
 * Unified subscription layer.
 *  • Mobile (iOS/Android): RevenueCat → StoreKit / Google Play Billing (App-Store-compliant).
 *  • Web: RevenueCat Billing through purchases-js (checkout stays in the web app).
 *  • Dev / unconfigured: a "simulated" mode so the paywall still works in preview.
 *
 * Store products expected in RevenueCat (entitlements "Plus" and "Pro"):
 *   fasti_plus_monthly, fasti_plus_yearly,
 *   fasti_pro_monthly, fasti_pro_quarterly, fasti_pro_yearly
 */
const native = Capacitor?.isNativePlatform?.() ?? false;
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
const isDevBuild = !!(import.meta as any).env?.DEV;
const NATIVE_RC_KEY = native
  ? Capacitor.getPlatform() === "ios"
    ? env.VITE_REVENUECAT_IOS_KEY
    : env.VITE_REVENUECAT_ANDROID_KEY
  : undefined;
const WEB_RC_KEY = !native ? env.VITE_REVENUECAT_WEB_KEY : undefined;
const RC_KEY = native ? NATIVE_RC_KEY : WEB_RC_KEY;

// Release builds must use the platform SDK keys (`appl_…` on iOS, `goog_…` on
// Android). RevenueCat Test Store keys (`test_…`) are useful for local native
// testing, but they must never ship to App Store / Play review, so they require
// an explicit opt-in flag.
const allowTestStore = isDevBuild || env.VITE_REVENUECAT_ALLOW_TEST_STORE === "true";
const isRevenueCatNativeKey = (k?: string): boolean =>
  !!k && (/^(appl_|goog_)/.test(k) || (allowTestStore && /^test_/.test(k)));
const isRevenueCatWebKey = (k?: string): boolean =>
  validWebBillingKey(k, allowTestStore, env.VITE_WEB_BILLING_ENVIRONMENT);
const rcEnabled = native ? isRevenueCatNativeKey(NATIVE_RC_KEY) : isRevenueCatWebKey(WEB_RC_KEY);
const debugBilling = env.VITE_DEBUG_BILLING === "true";

export type BillingMode = "revenuecat" | "simulated";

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
    // Never let deployed web builds mint local subscriptions. Production web
    // fails closed in RevenueCat mode when the public web key is missing;
    // simulation is only for an explicitly configured local preview.
    if (env.VITE_WEB_BILLING === "simulated" && (isDevBuild || isLocalWebHost())) return "simulated";
    return "revenuecat";
  }
  // Native release builds fail closed if RevenueCat is misconfigured.
  return isDevBuild ? "simulated" : "revenuecat";
}

export interface PurchaseResult {
  tier: Tier | null; // resolved entitlement after purchase (null if pending/cancelled)
  entitlement?: StoreEntitlement;
  cancelled?: boolean;
  error?: string;
  errorCode?: string;
}

export interface StoreEntitlement {
  tier: Tier;
  /** Permanently owned one-time themes reported by RevenueCat. */
  ownedThemes?: PurchasableTheme[];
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

export interface StoreThemePrice {
  price: string;
  productIdentifier: string;
}

export type StoreThemePrices = Partial<Record<PurchasableTheme, StoreThemePrice>>;

export interface ThemePurchaseResult {
  theme: PurchasableTheme | null;
  ownedThemes?: PurchasableTheme[];
  price?: string;
  cancelled?: boolean;
  simulated?: boolean;
  error?: string;
  errorCode?: string;
}

export interface StoreUploadPackPrice {
  price: string;
  productIdentifier: string;
}

export interface UploadPackPurchaseResult {
  purchased: boolean;
  price?: string;
  simulated?: boolean;
  cancelled?: boolean;
  error?: string;
  errorCode?: string;
}

export interface RestorePurchasesResult {
  entitlement?: StoreEntitlement;
  error?: string;
  errorCode?: string;
}

export interface NativePurchaseAccountOptions {
  /** The Firebase UID visible to the screen that initiated checkout, when one
   * exists. Supplying it closes the account-switch race for signed-in users. */
  appUserID?: string | null;
  /** Local preview-only region used to keep simulated price cards consistent. */
  pricingRegion?: string | null;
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
  keyStatus: "missing" | "invalid" | "test" | "ios_public" | "android_public" | "web_public" | "web_sandbox";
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

export const SUBSCRIPTION_PRODUCT_IDS = {
  plus: { monthly: "fasti_plus_monthly", yearly: "fasti_plus_yearly" },
  pro: { monthly: "fasti_pro_monthly", quarterly: "fasti_pro_quarterly", yearly: "fasti_pro_yearly" },
} as const;

const productId = (tier: "plus" | "pro", interval: BillingInterval) =>
  SUBSCRIPTION_PRODUCT_IDS[tier][interval as keyof typeof SUBSCRIPTION_PRODUCT_IDS[typeof tier]];

export const ANDROID_TRIAL_DAYS: Partial<Record<BillingInterval, number>> = {
  monthly: 7,
  yearly: 14,
};

/** Android acquisition trials are configured in Play for monthly/yearly paid plans. Google
 * only returns the offer token when the current Play account is eligible, but the
 * paywall should still explain the offer to prospective new subscribers. Purchase
 * copy remains eligibility-aware and is driven by the actual returned offer. */
export function trialDaysForPaywall(
  platform: string,
  interval: BillingInterval,
  eligibleTrialDays?: number | null,
): number | null {
  // Quarterly is intentionally a paid-immediately alternative, never a trial offer.
  if (interval === "quarterly") return null;
  const actual = Number(eligibleTrialDays);
  if (Number.isFinite(actual) && actual > 0) return actual;
  return platform === "android" ? ANDROID_TRIAL_DAYS[interval] ?? null : null;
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
  if (/^rcb_sb_/.test(key)) return "web_sandbox";
  if (/^rcb_/.test(key)) return "web_public";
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

/** RevenueCat's native and browser SDKs expose the same catalog through
 * different product fields. Keep package selection and price rendering shared
 * so web cannot silently drift from the iOS/Android plan IDs. */
export function productFromRevenueCatPackage(pkg: any): any | null {
  const product = pkg?.product || pkg?.webBillingProduct || pkg?.rcBillingProduct || null;
  if (!product) return null;
  const identifier = canonicalBillingProductId(product.identifier);
  return identifier === product.identifier ? product : { ...product, identifier };
}

function formattedProductPrice(product: any): string | null {
  const value =
    product?.priceString ||
    product?.price?.formattedPrice ||
    product?.currentPrice?.formattedPrice ||
    product?.defaultSubscriptionOption?.base?.price?.formattedPrice ||
    product?.defaultNonSubscriptionOption?.price?.formattedPrice;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function formattedProductMonthlyPrice(product: any): string | null {
  const value =
    product?.pricePerMonthString ||
    product?.defaultSubscriptionOption?.base?.pricePerMonth?.formattedPrice;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function periodDays(period: any, cycles = 1): number | null {
  const units = Number(period?.value ?? period?.number ?? period?.periodNumberOfUnits);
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
  if (interval === "quarterly") return null;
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
  if (interval === "quarterly") return null;
  const product = productFromRevenueCatPackage(pkg);
  const option = pickGoogleTrialOption(product, interval);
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
  const webTrial = product?.freeTrialPhase || product?.defaultSubscriptionOption?.trial;
  const webTrialDays = webTrial ? periodDays(webTrial.period || { iso8601: webTrial.periodDuration }) : null;
  if (webTrial && webTrialDays) {
    return {
      price: webTrial?.price?.formattedPrice || "Free",
      priceAmount: webTrial?.price ? Number(webTrial.price.amountMicros) / 1_000_000 : 0,
      period: webTrial.periodDuration || null,
      periodUnit: webTrial?.period?.unit || null,
      periodNumberOfUnits: Number(webTrial?.period?.number) || null,
      cycles: Number(webTrial?.cycleCount) || 1,
      freeTrialDays: webTrialDays,
    };
  }
  return introPriceFromProduct(product);
}

function allOfferings(offerings: any): any[] {
  const all = offerings?.all || {};
  const values = Object.values(all);
  return offerings?.current && !values.includes(offerings.current) ? [offerings.current, ...values] : values;
}

/** Resolve a purchase only by its canonical store product ID.
 * RevenueCat package names/types are presentation metadata and may be customized;
 * fuzzy tier/cadence matching can otherwise display one plan's price and purchase
 * another plan. A missing SKU must fail closed instead of falling back. */
export function pickSubscriptionPackage(offerings: any, tier: "plus" | "pro", interval: BillingInterval): any | null {
  if (interval === "quarterly" && tier !== "pro") return null;
  const exactId = productId(tier, interval).toLowerCase();
  const everyPackage = allOfferings(offerings).flatMap((offering) => offering?.availablePackages || []);
  return everyPackage.find((pkg: any) =>
    String(productFromRevenueCatPackage(pkg)?.identifier || "").trim().toLowerCase() === exactId,
  ) || null;
}

export function packageForRevenueCatProduct(offerings: any, productIdentifier: string): any | null {
  const wanted = String(productIdentifier || "").trim();
  if (!wanted) return null;
  return allOfferings(offerings)
    .flatMap((offering) => offering?.availablePackages || [])
    .find((pkg: any) => productFromRevenueCatPackage(pkg)?.identifier === wanted) || null;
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
  const values = Array.isArray(value)
    ? value
    : value instanceof Set
      ? Array.from(value)
      : [];
  return values.map((v) => String(v || "").trim()).filter(Boolean);
}

function purchasedThemeIdsFromCustomerInfo(ci: any): PurchasableTheme[] | undefined {
  const sources = [
    ci?.allPurchasedProductIdentifiers,
    ci?.all_purchased_product_identifiers,
    ci?.nonSubscriptionTransactions,
    ci?.non_subscription_transactions,
  ];
  const hasPurchaseShape = sources.some((value) => Array.isArray(value));
  if (!hasPurchaseShape) return undefined;
  const ids = sources.flatMap((value) => {
    if (!Array.isArray(value)) return [];
    return value.map((entry: any) => typeof entry === "string" ? entry : entry?.productIdentifier || entry?.product_identifier || entry?.productId || entry?.product_id || "");
  });
  return Array.from(new Set(ids.map((id) => themeForProductIdentifier(id)).filter((theme): theme is PurchasableTheme => !!theme)));
}

function parseDateMillis(value: any): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function tierFromProductIdentifier(productIdentifier?: string | null): Tier | null {
  const id = canonicalBillingProductId(productIdentifier).toLowerCase();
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
  const fallbackDays = interval === "yearly" ? 370 : interval === "quarterly" ? 100 : 45;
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
    !!ci.subscriptions_by_product_identifier ||
    Array.isArray(ci.allPurchasedProductIdentifiers) ||
    Array.isArray(ci.all_purchased_product_identifiers) ||
    Array.isArray(ci.nonSubscriptionTransactions) ||
    Array.isArray(ci.non_subscription_transactions)
  );
  const transientEmpty = ent.tier === "free" && !hasReadablePlanShape;
  const isSandbox =
    typeof ent.info?.isSandbox === "boolean" ? ent.info.isSandbox :
    typeof ent.info?.is_sandbox === "boolean" ? ent.info.is_sandbox :
    undefined;
  return {
    tier: ent.tier,
    ownedThemes: purchasedThemeIdsFromCustomerInfo(ci),
    renewsAt: Number.isFinite(renewsAt) ? renewsAt : null,
    productIdentifier: productIdentifier ? canonicalBillingProductId(productIdentifier) : null,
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

const PURCHASE_RECONCILE_DELAYS_MS = [0, 750, 2_000, 4_000] as const;

/**
 * StoreKit/Play can finish the transaction before RevenueCat has published the
 * updated CustomerInfo. Keep polling the verified customer briefly so a
 * successful Apple Pay sheet cannot return the user to a still-free paywall.
 */
async function entitlementAfterPurchase(
  Purchases: any,
  initial: StoreEntitlement,
  target: "plus" | "pro",
): Promise<StoreEntitlement> {
  let latest = initial;
  for (const delay of PURCHASE_RECONCILE_DELAYS_MS) {
    if (delay) await new Promise<void>((resolve) => setTimeout(resolve, delay));
    if (delay) {
      const customerInfo = await readCustomerInfo(Purchases, true).catch(() => null);
      if (customerInfo) {
        const candidate = storeEntitlementFromCustomerInfo(customerInfo);
        if (TIER_RANK[candidate.tier] > TIER_RANK[latest.tier]) latest = candidate;
      }
    }
    if (TIER_RANK[latest.tier] >= TIER_RANK[target]) return latest;
  }
  return latest;
}

let _configured = false;
let _appUserIdCache: { value: string; expiresAt: number } | null = null;
// Returns the Purchases plugin wrapped in a PLAIN object. Returning the Capacitor
// plugin proxy directly from an async fn makes JS treat it as a thenable and call
// `.then()` on it → "Purchases.then() is not implemented on ios". The wrapper avoids that.
async function rc(): Promise<{ Purchases: any } | null> {
  if (!native || !rcEnabled || !NATIVE_RC_KEY) return null; // never configure the native plugin with a web key
  try {
    const mod: any = await import("@revenuecat/purchases-capacitor");
    if (!_configured) {
      if ((import.meta as any).env?.DEV && mod.LOG_LEVEL) {
        try { await mod.Purchases.setLogLevel({ level: mod.LOG_LEVEL.DEBUG }); } catch { /* noop */ }
      }
      await withTimeout(mod.Purchases.configure({ apiKey: NATIVE_RC_KEY }), 8000, "configure");
      _configured = true;
    }
    return { Purchases: mod.Purchases };
  } catch {
    return null;
  }
}

let _webPurchases: any | null = null;
let _webAnonymousAppUserID = "";
const WEB_ANONYMOUS_ID_KEY = "fasti-revenuecat-anonymous-id";
const PURCHASE_RECOVERY_SOURCE_KEY = "fasti-purchase-recovery-source-v1";
const PURCHASE_RECOVERY_ACCOUNT_KEY = "fasti-purchase-recovery-account-v1";
const PURCHASE_RECOVERY_CONFLICT_ACCOUNT_KEY = "fasti-purchase-recovery-conflict-account-v1";
const recoveryConflictNotified = new Set<string>();
let pendingPurchaseRecoveryConflict = false;
let inMemoryPurchaseRecovery: { guestId: string; targetAccountId: string; conflictAccountId: string } = {
  guestId: "", targetAccountId: "", conflictAccountId: "",
};

function readRecoveryStorage(key: string): string {
  try { const value = localStorage.getItem(key); if (value) return value; } catch { /* try tab-scoped storage */ }
  try { return sessionStorage.getItem(key) || ""; } catch { return ""; }
}

function writeRecoveryStorage(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* try tab-scoped storage */ }
  try { sessionStorage.setItem(key, value); } catch { /* in-memory fallback remains available */ }
}

function removeRecoveryStorage(key: string): void {
  try { localStorage.removeItem(key); } catch { /* best effort */ }
  try { sessionStorage.removeItem(key); } catch { /* best effort */ }
}

function notifyPurchaseRecoveryConflict(accountId: string, guestId: string): void {
  const conflictKey = `${accountId}:${guestId}`;
  if (recoveryConflictNotified.has(conflictKey)) return;
  recoveryConflictNotified.add(conflictKey);
  pendingPurchaseRecoveryConflict = true;
  if (typeof window !== "undefined") window.dispatchEvent(new Event("fasti-purchase-recovery-account-conflict"));
}

export function consumePendingPurchaseRecoveryConflict(): boolean {
  const pending = pendingPurchaseRecoveryConflict;
  pendingPurchaseRecoveryConflict = false;
  return pending;
}

/** Preserve a guest customer before Firebase auth changes RevenueCat identity.
 * The ID is a high-entropy RevenueCat bearer ID; only the server can claim its
 * purchased balance, and browser storage lets redirect sign-in resume the claim. */
export function rememberGuestPurchaseIdentityForRecovery(appUserID: string | null | undefined): void {
  if (typeof appUserID !== "string" || !isAnonymousAppUserID(appUserID)) return;
  if (inMemoryPurchaseRecovery.guestId !== appUserID) {
    inMemoryPurchaseRecovery.targetAccountId = "";
    inMemoryPurchaseRecovery.conflictAccountId = "";
  }
  inMemoryPurchaseRecovery.guestId = appUserID;
  try {
    const previous = readRecoveryStorage(PURCHASE_RECOVERY_SOURCE_KEY);
    if (previous !== appUserID) {
      removeRecoveryStorage(PURCHASE_RECOVERY_ACCOUNT_KEY);
      removeRecoveryStorage(PURCHASE_RECOVERY_CONFLICT_ACCOUNT_KEY);
    }
    writeRecoveryStorage(PURCHASE_RECOVERY_SOURCE_KEY, appUserID);
  } catch { /* best effort */ }
}

async function claimRememberedGuestPurchaseIdentity(accountId: string): Promise<void> {
  let guestId = inMemoryPurchaseRecovery.guestId;
  let targetAccountId = inMemoryPurchaseRecovery.targetAccountId;
  let conflictAccountId = inMemoryPurchaseRecovery.conflictAccountId;
  try {
    const storedGuestId = readRecoveryStorage(PURCHASE_RECOVERY_SOURCE_KEY);
    if (!guestId) guestId = storedGuestId;
    if (!inMemoryPurchaseRecovery.guestId || storedGuestId === guestId) {
      targetAccountId = targetAccountId || readRecoveryStorage(PURCHASE_RECOVERY_ACCOUNT_KEY);
      conflictAccountId = conflictAccountId || readRecoveryStorage(PURCHASE_RECOVERY_CONFLICT_ACCOUNT_KEY);
    }
    if (conflictAccountId && conflictAccountId !== accountId) {
      removeRecoveryStorage(PURCHASE_RECOVERY_CONFLICT_ACCOUNT_KEY);
      removeRecoveryStorage(PURCHASE_RECOVERY_ACCOUNT_KEY);
      targetAccountId = "";
      inMemoryPurchaseRecovery.conflictAccountId = "";
      inMemoryPurchaseRecovery.targetAccountId = "";
    }
    if (guestId && !targetAccountId) {
      targetAccountId = accountId;
      inMemoryPurchaseRecovery.targetAccountId = accountId;
      writeRecoveryStorage(PURCHASE_RECOVERY_ACCOUNT_KEY, accountId);
    }
  } catch { /* unavailable storage */ }
  if (!isAnonymousAppUserID(guestId)) return;
  if (targetAccountId !== accountId) {
    notifyPurchaseRecoveryConflict(accountId, guestId);
    return;
  }
  if (conflictAccountId === accountId) {
    notifyPurchaseRecoveryConflict(accountId, guestId);
    return;
  }
  try {
    const { claimGuestUploadCredits, notifyUploadAllowanceChanged } = await import("./uploadCredits");
    await claimGuestUploadCredits(guestId);
    notifyUploadAllowanceChanged();
    inMemoryPurchaseRecovery = { guestId: "", targetAccountId: "", conflictAccountId: "" };
    try {
      removeRecoveryStorage(PURCHASE_RECOVERY_SOURCE_KEY);
      removeRecoveryStorage(PURCHASE_RECOVERY_ACCOUNT_KEY);
      removeRecoveryStorage(PURCHASE_RECOVERY_CONFLICT_ACCOUNT_KEY);
    } catch { /* claim is server-idempotent */ }
  } catch (error) {
    // Keep the guest ID for a later auth/billing retry; never discard an
    // unconfirmed claim during an offline or transient server failure.
    const message = String((error as any)?.message || error);
    if (message.includes("guest_purchase_already_linked")) {
      inMemoryPurchaseRecovery.conflictAccountId = accountId;
      inMemoryPurchaseRecovery.targetAccountId = "";
      try {
        removeRecoveryStorage(PURCHASE_RECOVERY_ACCOUNT_KEY);
        writeRecoveryStorage(PURCHASE_RECOVERY_CONFLICT_ACCOUNT_KEY, accountId);
      } catch { /* show in-session notice even if storage is unavailable */ }
      notifyPurchaseRecoveryConflict(accountId, guestId);
    }
    console.warn("[billing] guest purchase recovery will retry:", message);
  }
}

function anonymousWebAppUserID(): string {
  if (_webAnonymousAppUserID) return _webAnonymousAppUserID;
  try {
    const existing = typeof localStorage !== "undefined" ? localStorage.getItem(WEB_ANONYMOUS_ID_KEY) : null;
    if (existing && isAnonymousAppUserID(existing)) {
      _webAnonymousAppUserID = existing;
      return existing;
    }
  } catch { /* storage can be disabled */ }
  let suffix = "";
  try { suffix = globalThis.crypto?.randomUUID?.() || ""; } catch { /* fall through */ }
  if (!suffix) suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
  _webAnonymousAppUserID = `$RCAnonymousID:${suffix}`;
  try { localStorage.setItem(WEB_ANONYMOUS_ID_KEY, _webAnonymousAppUserID); } catch { /* best effort */ }
  return _webAnonymousAppUserID;
}

/** purchases-js requires an App User ID at configuration time. Signed-in users use
 * the Firebase UID; guests get a stable RevenueCat anonymous customer so checkout
 * works without an account and can still be linked later through sign-in. */
async function webRcForUser(appUserID?: string | null): Promise<{ Purchases: any } | null> {
  const nextId = normalizedAppUserID(appUserID) || anonymousWebAppUserID();
  if (native || !rcEnabled || !WEB_RC_KEY || !nextId) return null;
  try {
    const mod: any = await import("@revenuecat/purchases-js");
    if (!_webPurchases) {
      if (isDevBuild && mod.LogLevel) {
        try { mod.Purchases.setLogLevel(mod.LogLevel.Debug); } catch { /* noop */ }
      }
      _webPurchases = mod.Purchases.configure({ apiKey: WEB_RC_KEY, appUserId: nextId });
      void _webPurchases.preload?.().catch?.(() => {});
    } else if (_webPurchases.getAppUserId?.() !== nextId) {
      await withTimeout(_webPurchases.changeUser(nextId), 12000, "changeUser");
    }
    return { Purchases: _webPurchases };
  } catch (e: any) {
    console.warn("[billing] web RevenueCat init failed:", e?.message || e);
    return null;
  }
}

async function currentWebRevenueCatClient(): Promise<{ Purchases: any; appUserID: string } | null> {
  if (native) return null;
  try {
    const { auth } = await import("./firebase");
    const requestedAppUserID = normalizedAppUserID(auth?.currentUser?.uid);
    const client = await webRcForUser(requestedAppUserID);
    const appUserID = String(client?.Purchases?.getAppUserId?.() || requestedAppUserID || "").trim();
    return client && appUserID ? { ...client, appUserID } : null;
  } catch {
    return null;
  }
}

function isAnonymousAppUserID(appUserID?: string | null): boolean {
  return !!appUserID && /^\$RCAnonymousID:/.test(appUserID);
}

function normalizedAppUserID(value?: string | null): string | null {
  const normalized = String(value || "").trim();
  return normalized && !isAnonymousAppUserID(normalized) ? normalized : null;
}

/** Account identifiers are deliberately compared exactly. Firebase UIDs are
 * opaque, case-sensitive values, and treating them as emails or lower-casing
 * them would make a store purchase portable to the wrong Fasti account. */
export function revenueCatAccountMatches(expected?: string | null, actual?: string | null): boolean {
  const expectedId = normalizedAppUserID(expected);
  const actualId = normalizedAppUserID(actual);
  return !!expectedId && expectedId === actualId;
}

async function readRevenueCatAppUserID(Purchases: any, timeoutMs = 8000): Promise<string | null> {
  const value = await readRevenueCatCustomerID(Purchases, timeoutMs);
  return normalizedAppUserID(value);
}

async function readRevenueCatCustomerID(Purchases: any, timeoutMs = 8000): Promise<string | null> {
  const value = (await withTimeout<{ appUserID: string }>(Purchases.getAppUserID(), timeoutMs, "getAppUserID"))?.appUserID;
  const customerID = String(value || "").trim();
  return customerID && customerID.length <= 200 ? customerID : null;
}

type NativePurchaseIdentity =
  | { ok: true; appUserID: string }
  | { ok: false; error: string; errorCode: string };

async function currentFirebasePurchaseAccount(expectedAppUserID?: string | null): Promise<NativePurchaseIdentity> {
  try {
    const { auth } = await import("./firebase");
    const current = normalizedAppUserID(auth?.currentUser?.uid);
    const expected = normalizedAppUserID(expectedAppUserID);
    if (!current) {
      return {
        ok: false,
        error: "guest_purchase",
        errorCode: "purchase_account_anonymous",
      };
    }
    if (expected && !revenueCatAccountMatches(expected, current)) {
      return {
        ok: false,
        error: "Your signed-in account changed. Reopen the purchase from the active Fasti account.",
        errorCode: "purchase_account_changed",
      };
    }
    return { ok: true, appUserID: current };
  } catch {
    return {
      ok: false,
      error: "We couldn't verify the purchase right now. Please try again.",
      errorCode: "purchase_account_unavailable",
    };
  }
}

/**
 * Checkout is a money-and-ownership operation. Do not rely on a cached
 * RevenueCat value here: sync the Firebase UID and read it back from the plugin
 * immediately before a purchase or restore. For guests, the native RevenueCat
 * anonymous customer is verified instead; this prevents stale hydration and
 * account switches from assigning an unlock incorrectly.
 */
async function requireNativePurchaseIdentity(Purchases: any, expectedAppUserID?: string | null): Promise<NativePurchaseIdentity> {
  const authenticated = await currentFirebasePurchaseAccount(expectedAppUserID);
  if (!authenticated.ok && authenticated.errorCode !== "purchase_account_anonymous") return authenticated;
  if (!authenticated.ok) {
    try {
      const customerID = await readRevenueCatCustomerID(Purchases);
      if (customerID && isAnonymousAppUserID(customerID)) return { ok: true, appUserID: customerID };
    } catch { /* handled below */ }
    return {
      ok: false,
      error: "We couldn't prepare guest checkout right now. Please try again.",
      errorCode: "purchase_identity_unavailable",
    };
  }

  const synced = await syncRevenueCatIdentity(authenticated.appUserID);
  if (synced !== "synced") {
    return {
      ok: false,
      error: "Your purchase account is still syncing. Please try again in a moment.",
      errorCode: "purchase_identity_not_ready",
    };
  }

  try {
    const actual = await readRevenueCatCustomerID(Purchases);
    if (!actual || !revenueCatCustomerMatches(authenticated.appUserID, actual)) {
      _appUserIdCache = null;
      return {
        ok: false,
        error: "We couldn't confirm the purchase customer. Please try again.",
        errorCode: "purchase_identity_mismatch",
      };
    }
    _appUserIdCache = { value: actual, expiresAt: Date.now() + 5 * 60_000 };
    return { ok: true, appUserID: actual };
  } catch {
    return {
      ok: false,
      error: "We couldn't confirm the account that will own this purchase. Please try again.",
      errorCode: "purchase_identity_unavailable",
    };
  }
}

type WebPurchaseIdentity =
  | { ok: true; appUserID: string; email?: string; Purchases: any }
  | { ok: false; error: string; errorCode: string };

async function requireWebPurchaseIdentity(expectedAppUserID?: string | null): Promise<WebPurchaseIdentity> {
  if (!rcEnabled || !WEB_RC_KEY) {
    return {
      ok: false,
      error: "Web billing is not configured yet. Add the RevenueCat web public key and try again.",
      errorCode: "billing_unavailable",
    };
  }
  const authenticated = await currentFirebasePurchaseAccount(expectedAppUserID);
  if (!authenticated.ok && authenticated.errorCode !== "purchase_account_anonymous") return authenticated;
  const requestedAppUserID = authenticated.ok ? authenticated.appUserID : undefined;
  const synced = authenticated.ok ? await syncRevenueCatIdentity(authenticated.appUserID) : "unavailable";
  const Purchases = (await webRcForUser(requestedAppUserID))?.Purchases;
  const actual = String(Purchases?.getAppUserId?.() || "").trim();
  const identityMatches = authenticated.ok
    ? synced === "synced" && revenueCatCustomerMatches(authenticated.appUserID, actual)
    : !!actual && isAnonymousAppUserID(actual);
  if (!Purchases || !identityMatches) {
    return {
      ok: false,
      error: "We couldn't confirm the purchase customer. Please try again.",
      errorCode: "purchase_identity_mismatch",
    };
  }
  let email: string | undefined;
  if (authenticated.ok) try {
    const { auth } = await import("./firebase");
    email = auth?.currentUser?.uid === authenticated.appUserID ? auth.currentUser.email || undefined : undefined;
  } catch { /* checkout can collect the email */ }
  return { ok: true, appUserID: actual, email, Purchases };
}

function revenueCatCustomerMatches(expected?: string | null, actual?: string | null): boolean {
  const expectedID = String(expected || "").trim();
  const actualID = String(actual || "").trim();
  if (!expectedID || !actualID) return false;
  if (isAnonymousAppUserID(expectedID)) return expectedID === actualID;
  return revenueCatAccountMatches(expectedID, actualID);
}

function webPurchaseParams(rcPackage: any, identity: Extract<WebPurchaseIdentity, { ok: true }>, metadata: Record<string, string>) {
  const selectedLocale = typeof document !== "undefined" ? document.documentElement.lang || "en" : "en";
  return {
    rcPackage,
    customerEmail: identity.email,
    selectedLocale,
    defaultLocale: "en",
    termsAndConditionsUrl: "https://getfasti.com/terms",
    skipSuccessPage: true,
    metadata: { ...metadata, fasti_app_user_id: identity.appUserID },
  };
}

function nativeStorePlatform(): "ios" | "android" | "web" {
  if (!native) return "web";
  return Capacitor.getPlatform() === "android" ? "android" : "ios";
}

function revenueCatStoreName(): "App Store" | "Google Play" | "RevenueCat web checkout" {
  const platform = nativeStorePlatform();
  if (platform === "ios") return "App Store";
  if (platform === "android") return "Google Play";
  return "RevenueCat web checkout";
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
  return "RevenueCat couldn't load any web products. Check the RevenueCat Billing web configuration, product prices, entitlements, and offerings.";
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
  return "This plan isn't available on the website yet. Check that its RevenueCat Billing product has an active price and is included in a web offering.";
}

function storeTimeoutMessage(): string {
  const platform = nativeStorePlatform();
  if (platform === "android") {
    return "Google Play didn't respond. Make sure the subscriptions are active in Play Console, the app was installed from a Play testing track or internal app sharing, and you're using a license tester account.";
  }
  if (platform === "ios") {
    return "The App Store didn't respond. Make sure the products are available in App Store Connect or Fasti.storekit, and you're signed into a sandbox account.";
  }
  return "RevenueCat web checkout didn't respond. Check your connection and try again.";
}

function productUnavailableMessage(): string {
  const platform = nativeStorePlatform();
  if (platform === "android") {
    return "Google Play couldn't find this subscription item. Install this exact build from a Play testing track or internal app sharing, confirm the Google account is opted in as a tester/license tester, and make sure the fasti_* subscriptions and base plans are active in Play Console.";
  }
  if (platform === "ios") {
    return "The App Store couldn't find this subscription item. Check the fasti_* products are available in App Store Connect or Fasti.storekit and added to the Current RevenueCat offering.";
  }
  return "RevenueCat couldn't find this web plan. Check that the product is active and included in a web offering.";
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
  const code = String(e?.code ?? e?.errorCode ?? "").trim().toLowerCase();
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
  const nextId = normalizedAppUserID(appUserID);
  if (!nextId) return "unavailable";
  // Upload credits have their own trusted server ledger. Claim them even when
  // RevenueCat is temporarily unconfigured or unavailable so billing outages
  // cannot strand a previously captured guest balance.
  await claimRememberedGuestPurchaseIdentity(nextId);
  if (!native) {
    if (!rcEnabled) return "unavailable";
    try {
      let previousId = String(_webPurchases?.getAppUserId?.() || "").trim();
      rememberGuestPurchaseIdentityForRecovery(previousId);
      const Purchases = (await webRcForUser(nextId))?.Purchases;
      const confirmedId = normalizedAppUserID(Purchases?.getAppUserId?.());
      if (!Purchases || !confirmedId || !revenueCatAccountMatches(nextId, confirmedId)) {
        _appUserIdCache = null;
        return "failed";
      }
      _appUserIdCache = { value: confirmedId, expiresAt: Date.now() + 5 * 60_000 };
      await claimRememberedGuestPurchaseIdentity(nextId);
      return "synced";
    } catch (e: any) {
      console.warn("[billing] web identity sync failed:", e?.message || e);
      return "failed";
    }
  }
  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return "unavailable";
  // Firebase restores its persisted session asynchronously. During that short
  // window currentUser/onAuthStateChanged can be null even though the same user
  // will be restored a moment later. Logging RevenueCat out here creates a new
  // anonymous customer and makes the paid entitlement appear to disappear.
  // Keep the current store identity unless we have a concrete user to log in.
  if (!nextId) return "unavailable";
  try {
    const currentId = await readRevenueCatAppUserID(Purchases);
    if (currentId !== nextId) {
      rememberGuestPurchaseIdentityForRecovery(await readRevenueCatCustomerID(Purchases));
      await withTimeout(Purchases.logIn({ appUserID: nextId }), 12000, "logIn");
    }
    // Never mark the identity synced from the requested value alone. The native
    // plugin is authoritative, and this post-login read closes a stale-identity
    // window that could otherwise attach a purchase to a previous account.
    const confirmedId = await readRevenueCatAppUserID(Purchases);
    if (!confirmedId || !revenueCatAccountMatches(nextId, confirmedId)) {
      _appUserIdCache = null;
      return "failed";
    }
    _appUserIdCache = { value: confirmedId, expiresAt: Date.now() + 5 * 60_000 };
    await claimRememberedGuestPurchaseIdentity(nextId);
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
  if (!native) {
    try {
      _webPurchases?.close?.();
    } catch { /* local identity reset still wins */ }
    _webPurchases = null;
    _webAnonymousAppUserID = "";
    try { localStorage.removeItem(WEB_ANONYMOUS_ID_KEY); } catch { /* a new guest ID is best-effort */ }
    return { tier: "free", ownedThemes: [], identityReset: true };
  }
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
  if (!native) {
    const client = await currentWebRevenueCatClient();
    const value = String(client?.Purchases?.getAppUserId?.() || client?.appUserID || "").trim();
    if (!value) return null;
    _appUserIdCache = { value, expiresAt: Date.now() + 5 * 60_000 };
    return value;
  }
  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return null;
  try {
    const value = await readRevenueCatCustomerID(Purchases, 5000);
    if (!value) return null;
    _appUserIdCache = { value, expiresAt: Date.now() + 5 * 60_000 };
    return value;
  } catch {
    return null;
  }
}

/** Read the user's current entitlement from the store (for launch sync / restore). */
export async function currentEntitlement(): Promise<Tier | null> {
  const Purchases = native
    ? (await rc())?.Purchases
    : (await currentWebRevenueCatClient())?.Purchases;
  if (!Purchases) return null;
  try {
    const response = await withTimeout<any>(Purchases.getCustomerInfo(), 10000, "getCustomerInfo");
    const customerInfo = native ? response?.customerInfo : response;
    return tierFromCustomerInfo(customerInfo);
  } catch {
    return null;
  }
}

/** Read the full store entitlement shape so the app can keep local subscription
 * state coherent with RevenueCat on launch. */
async function readCustomerInfo(Purchases: any, forceRefresh = false): Promise<any> {
  if (native && forceRefresh && Purchases.invalidateCustomerInfoCache) {
    try {
      await withTimeout(Purchases.invalidateCustomerInfoCache(), 5000, "invalidateCustomerInfoCache");
    } catch {
      /* best-effort freshness */
    }
  }
  const response = await withTimeout<any>(Purchases.getCustomerInfo(), 10000, "getCustomerInfo");
  return native ? response?.customerInfo : response;
}

export async function currentStoreEntitlement(options: { forceRefresh?: boolean } = {}): Promise<StoreEntitlement | null> {
  const Purchases = native
    ? (await rc())?.Purchases
    : (await currentWebRevenueCatClient())?.Purchases;
  if (!Purchases) return null;
  try {
    const customerInfo = await readCustomerInfo(Purchases, !!options.forceRefresh);
    return storeEntitlementFromCustomerInfo(customerInfo);
  } catch {
    return null;
  }
}

export async function listenForCustomerInfoUpdates(onUpdate: (entitlement: StoreEntitlement) => void): Promise<() => void> {
  if (!native) {
    let disposed = false;
    let lastSignature = "";
    const refresh = async () => {
      if (disposed || document.visibilityState === "hidden") return;
      const entitlement = await currentStoreEntitlement({ forceRefresh: true });
      if (!entitlement || disposed) return;
      const signature = JSON.stringify([
        entitlement.tier,
        entitlement.productIdentifier,
        entitlement.renewsAt,
        entitlement.willRenew,
        entitlement.ownedThemes || [],
      ]);
      if (signature === lastSignature) return;
      lastSignature = signature;
      onUpdate(entitlement);
    };
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }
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

/** Open the authoritative subscription-management surface for the store that
 * owns the plan: RevenueCat's customer portal on web, App Store, or Google Play. */
export async function manageSubscription(): Promise<boolean> {
  let url = "";
  if (native) {
    url = Capacitor.getPlatform() === "ios"
      ? "itms-apps://apps.apple.com/account/subscriptions"
      : "https://play.google.com/store/account/subscriptions";
  } else {
    const Purchases = (await currentWebRevenueCatClient())?.Purchases;
    if (!Purchases) return false;
    try {
      const customerInfo = await withTimeout<any>(Purchases.getCustomerInfo(), 10000, "getCustomerInfo");
      url = String(customerInfo?.managementURL || "").trim();
    } catch {
      return false;
    }
  }
  if (!url) return false;
  try {
    window.open(url, "_blank");
    return true;
  } catch {
    return false;
  }
}

export async function restorePurchases(options: NativePurchaseAccountOptions = {}): Promise<RestorePurchasesResult> {
  if (!native) {
    const identity = await requireWebPurchaseIdentity(options.appUserID);
    if (!identity.ok) return { error: identity.error, errorCode: identity.errorCode };
    const entitlement = await currentStoreEntitlement({ forceRefresh: true });
    return entitlement
      ? { entitlement }
      : { error: "We couldn't sync purchases right now. Please try again.", errorCode: "billing_unavailable" };
  }
  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return { error: "Billing unavailable", errorCode: "billing_unavailable" };
  const identity = await requireNativePurchaseIdentity(Purchases, options.appUserID);
  if (!identity.ok) return { error: identity.error, errorCode: identity.errorCode };
  try {
    await withTimeout<{ customerInfo: any }>(Purchases.restorePurchases(), 45000, "restorePurchases");
    // Restore may involve a second network reconciliation. Do not apply its
    // result after an account switch, even if the store action itself completed.
    const confirmed = await requireNativePurchaseIdentity(Purchases, identity.appUserID);
    if (!confirmed.ok) return { error: confirmed.error, errorCode: confirmed.errorCode };
    // Read the entitlement from the verified current customer, rather than
    // trusting a possibly stale response captured before the restore finished.
    const customerInfo = await readCustomerInfo(Purchases, true);
    return { entitlement: storeEntitlementFromCustomerInfo(customerInfo) };
  } catch (e: any) {
    if (isPurchaseCancelledError(e)) return { error: "Restore was cancelled.", errorCode: "restore_cancelled" };
    return { error: "We couldn't restore purchases right now. Please try again.", errorCode: purchaseFailureCode(e) };
  }
}

export async function getStorePlanPrices(): Promise<StorePlanPrices | null> {
  const Purchases = native
    ? (await rc())?.Purchases
    : (await currentWebRevenueCatClient())?.Purchases;
  if (!Purchases) return null;
  try {
    const offerings: any = await withTimeout(Purchases.getOfferings(), 12000, "getOfferings");
    if (debugBilling) {
      const dbgOfferings = Object.keys(offerings?.all || {});
      const dbgProducts = allOfferings(offerings).flatMap((o: any) => (o?.availablePackages || []).map((p: any) => {
        const product = productFromRevenueCatPackage(p);
        return `${product?.identifier}=${formattedProductPrice(product) || "no-price"}`;
      })).filter(Boolean);
      console.info(`[billing] offerings: ${JSON.stringify(dbgOfferings)} · products: ${JSON.stringify(dbgProducts)}`);
    }
    const prices: StorePlanPrices = {};
    for (const tier of ["plus", "pro"] as const) {
      for (const interval of ["monthly", "quarterly", "yearly"] as const) {
        if (interval === "quarterly" && tier !== "pro") continue;
        const pkg = pickSubscriptionPackage(offerings, tier, interval);
        const product = productFromRevenueCatPackage(pkg);
        const price = formattedProductPrice(product);
        if (!price) continue;
        prices[tier] = {
          ...(prices[tier] || {}),
          [interval]: {
            price,
            pricePerMonth: formattedProductMonthlyPrice(product),
            productIdentifier: product?.identifier || null,
            introPrice: introPriceFromPackage(pkg, interval),
            trialOptionIdentifier: pickGoogleTrialOption(product, interval)?.id || null,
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

/** Fetch non-consumable theme products separately from subscription offerings.
 * RevenueCat does not expose these through the subscription package list. */
export async function getStoreThemePrices(): Promise<StoreThemePrices | null> {
  const Purchases = native
    ? (await rc())?.Purchases
    : (await currentWebRevenueCatClient())?.Purchases;
  if (!Purchases) return null;
  try {
    const products: any[] = native
      ? (await withTimeout<{ products: any[] }>(
          Purchases.getProducts({
            productIdentifiers: Object.values(THEME_PRODUCT_IDS),
            type: "NON_SUBSCRIPTION",
          }),
          12000,
          "getThemeProducts"
        )).products || []
      : allOfferings(await withTimeout<any>(Purchases.getOfferings(), 12000, "getThemeOfferings"))
          .flatMap((offering: any) => offering?.availablePackages || [])
          .map(productFromRevenueCatPackage)
          .filter(Boolean);
    const prices: StoreThemePrices = {};
    for (const product of products || []) {
      const theme = themeForProductIdentifier(product?.identifier);
      const price = formattedProductPrice(product);
      if (!theme || !price) continue;
      prices[theme] = {
        price,
        productIdentifier: product.identifier,
      };
    }
    return prices;
  } catch (e: any) {
    console.warn("[billing] getStoreThemePrices failed:", e?.message || e);
    return null;
  }
}

/** Read the localized one-time price for the two-upload pack. The store owns
 * currency conversion and tax display; the fallback is only for local preview
 * or a temporarily unavailable catalog. */
export async function getStoreUploadPackPrice(): Promise<StoreUploadPackPrice | null> {
  const Purchases = native
    ? (await rc())?.Purchases
    : (await currentWebRevenueCatClient())?.Purchases;
  if (!Purchases) return null;
  try {
    const product = native
      ? ((await withTimeout<{ products: any[] }>(
          Purchases.getProducts({ productIdentifiers: [UPLOAD_PACK_PRODUCT_ID], type: "NON_SUBSCRIPTION" }),
          12000,
          "getUploadPackProduct",
        )).products || []).find((entry: any) => entry?.identifier === UPLOAD_PACK_PRODUCT_ID)
      : productFromRevenueCatPackage(packageForRevenueCatProduct(
          await withTimeout<any>(Purchases.getOfferings(), 12000, "getUploadPackOfferings"),
          UPLOAD_PACK_PRODUCT_ID,
        ));
    const price = formattedProductPrice(product);
    return product?.identifier === UPLOAD_PACK_PRODUCT_ID && price
      ? { price, productIdentifier: product.identifier }
      : null;
  } catch (e: any) {
    console.warn("[billing] getStoreUploadPackPrice failed:", e?.message || e);
    return null;
  }
}

/** Buy the repeatable two-upload consumable. Credit delivery is completed by
 * the authenticated RevenueCat webhook on the server; the client never mints
 * paid upload balance from a store callback alone. */
export async function purchaseUploadPack(options: NativePurchaseAccountOptions = {}): Promise<UploadPackPurchaseResult> {
  const mode = billingMode();
  if (mode === "simulated") {
    trackAnalyticsEvent({ name: "upload_pack_purchase_completed", category: "growth", feature: "import", target: UPLOAD_PACK_PRODUCT_ID, meta: { simulated: true } });
    return { purchased: true, price: pppUploadPackPriceForRegion(options.pricingRegion || defaultRegionFromLocale()), simulated: true };
  }
  if (mode !== "revenuecat") return { purchased: false, error: "Billing unavailable", errorCode: "billing_unavailable" };

  if (!native) {
    const identity = await requireWebPurchaseIdentity(options.appUserID);
    if (!identity.ok) return { purchased: false, error: identity.error, errorCode: identity.errorCode };
    try {
      const offerings = await withTimeout<any>(identity.Purchases.getOfferings(), 12000, "getUploadPackOfferings");
      const pkg = packageForRevenueCatProduct(offerings, UPLOAD_PACK_PRODUCT_ID);
      const product = productFromRevenueCatPackage(pkg);
      if (!pkg || !product || !formattedProductPrice(product)) {
        return { purchased: false, error: "The upload pack is not available on the website yet.", errorCode: "upload_pack_unavailable" };
      }
      trackAnalyticsEvent({ name: "upload_pack_purchase_started", category: "growth", feature: "import", target: UPLOAD_PACK_PRODUCT_ID, meta: { productId: UPLOAD_PACK_PRODUCT_ID, platform: "web" } });
      await withTimeout<any>(
        identity.Purchases.purchase(webPurchaseParams(pkg, identity, { purchase_kind: "upload_pack", upload_credits: String(UPLOAD_PACK_CREDITS) })),
        30 * 60_000,
        "purchaseUploadPack",
      );
      const confirmed = await requireWebPurchaseIdentity(identity.appUserID);
      if (!confirmed.ok) return { purchased: false, error: confirmed.error, errorCode: confirmed.errorCode };
      trackAnalyticsEvent({ name: "upload_pack_purchase_completed", category: "growth", feature: "import", target: UPLOAD_PACK_PRODUCT_ID, meta: { productId: UPLOAD_PACK_PRODUCT_ID, platform: "web" } });
      return { purchased: true, price: formattedProductPrice(product) || undefined };
    } catch (e: any) {
      if (isPurchaseCancelledError(e)) return { purchased: false, cancelled: true };
      console.warn("[billing] web upload pack purchase failed:", e?.errorCode || e?.code, e?.message || e);
      return { purchased: false, error: "We couldn't add the upload pack right now. Please try again.", errorCode: purchaseFailureCode(e) };
    }
  }

  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return { purchased: false, error: "Billing unavailable", errorCode: "billing_unavailable" };
  const identity = await requireNativePurchaseIdentity(Purchases, options.appUserID);
  if (!identity.ok) return { purchased: false, error: identity.error, errorCode: identity.errorCode };
  try {
    const { products } = await withTimeout<{ products: any[] }>(
      Purchases.getProducts({ productIdentifiers: [UPLOAD_PACK_PRODUCT_ID], type: "NON_SUBSCRIPTION" }),
      12000,
      "getUploadPackProduct",
    );
    const product = (products || []).find((entry: any) => entry?.identifier === UPLOAD_PACK_PRODUCT_ID);
    if (!product) return { purchased: false, error: "The upload pack is not available from the store yet.", errorCode: "upload_pack_unavailable" };
    trackAnalyticsEvent({ name: "upload_pack_purchase_started", category: "growth", feature: "import", target: UPLOAD_PACK_PRODUCT_ID, meta: { productId: UPLOAD_PACK_PRODUCT_ID, platform: Capacitor.getPlatform() } });
    await withTimeout<{ customerInfo: any }>(Purchases.purchaseStoreProduct({ product }), 45_000, "purchaseUploadPack");
    const confirmed = await requireNativePurchaseIdentity(Purchases, identity.appUserID);
    if (!confirmed.ok) return { purchased: false, error: confirmed.error, errorCode: confirmed.errorCode };
    trackAnalyticsEvent({ name: "upload_pack_purchase_completed", category: "growth", feature: "import", target: UPLOAD_PACK_PRODUCT_ID, meta: { productId: UPLOAD_PACK_PRODUCT_ID, platform: Capacitor.getPlatform() } });
    return { purchased: true, price: formattedProductPrice(product) || undefined };
  } catch (e: any) {
    if (isPurchaseCancelledError(e)) return { purchased: false, cancelled: true };
    console.warn("[billing] native upload pack purchase failed:", e?.errorCode || e?.code, e?.message || e);
    return { purchased: false, error: "We couldn't add the upload pack right now. Please try again.", errorCode: purchaseFailureCode(e) };
  }
}

/** Purchase a permanent theme unlock. A subscription entitlement is intentionally
 * not required: the RevenueCat non-consumable purchase itself is the authority. */
export async function purchaseTheme(theme: PurchasableTheme, options: NativePurchaseAccountOptions = {}): Promise<ThemePurchaseResult> {
  const productIdentifier = THEME_PRODUCT_IDS[theme];
  const mode = billingMode();
  if (mode === "simulated") {
    trackAnalyticsEvent({ name: "theme_purchase_completed", category: "growth", feature: "themes", target: theme, meta: { simulated: true } });
    return { theme, ownedThemes: [theme], price: pppThemePriceFor(theme, options.pricingRegion || defaultRegionFromLocale()), simulated: true };
  }
  if (mode !== "revenuecat") return { theme: null, error: "Billing unavailable", errorCode: "billing_unavailable" };

  if (!native) {
    const identity = await requireWebPurchaseIdentity(options.appUserID);
    if (!identity.ok) return { theme: null, error: identity.error, errorCode: identity.errorCode };
    try {
      const offerings = await withTimeout<any>(identity.Purchases.getOfferings(), 12000, "getThemeOfferings");
      const pkg = packageForRevenueCatProduct(offerings, productIdentifier);
      const product = productFromRevenueCatPackage(pkg);
      if (!pkg || !product || !formattedProductPrice(product)) {
        return { theme: null, error: "This theme is not available from the web shop yet.", errorCode: "theme_unavailable" };
      }
      trackAnalyticsEvent({ name: "theme_purchase_started", category: "growth", feature: "themes", target: theme, meta: { productId: productIdentifier, platform: "web" } });
      const { customerInfo } = await withTimeout<any>(
        identity.Purchases.purchase(webPurchaseParams(pkg, identity, { purchase_kind: "theme", theme })),
        30 * 60_000,
        "purchaseTheme"
      );
      const confirmed = await requireWebPurchaseIdentity(identity.appUserID);
      if (!confirmed.ok) return { theme: null, error: confirmed.error, errorCode: confirmed.errorCode };
      let ownedThemes = purchasedThemeIdsFromCustomerInfo(customerInfo) || [];
      if (!ownedThemes.includes(theme)) {
        const refreshed = await readCustomerInfo(identity.Purchases, true).catch(() => null);
        ownedThemes = refreshed ? purchasedThemeIdsFromCustomerInfo(refreshed) || [] : [];
      }
      if (!ownedThemes.includes(theme)) {
        return {
          theme: null,
          error: "Your payment completed, but the unlock is still being verified. Refresh the website or sync purchases once it finishes.",
          errorCode: "theme_purchase_pending_verification",
        };
      }
      const price = formattedProductPrice(product) || undefined;
      trackAnalyticsEvent({ name: "theme_purchase_completed", category: "growth", feature: "themes", target: theme, meta: { productId: productIdentifier, platform: "web" } });
      return { theme, ownedThemes, price };
    } catch (e: any) {
      if (isPurchaseCancelledError(e)) return { theme: null, cancelled: true };
      console.warn("[billing] web theme purchase failed:", e?.errorCode || e?.code, e?.message || e);
      return { theme: null, error: "We couldn't unlock that theme right now. Please try again.", errorCode: purchaseFailureCode(e) };
    }
  }

  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return { theme: null, error: "Billing unavailable", errorCode: "billing_unavailable" };
  const identity = await requireNativePurchaseIdentity(Purchases, options.appUserID);
  if (!identity.ok) return { theme: null, error: identity.error, errorCode: identity.errorCode };
  try {
    const { products } = await withTimeout<{ products: any[] }>(
      Purchases.getProducts({ productIdentifiers: [productIdentifier], type: "NON_SUBSCRIPTION" }),
      12000,
      "getThemeProduct"
    );
    const product = (products || []).find((entry: any) => entry?.identifier === productIdentifier);
    if (!product) {
      return { theme: null, error: "This theme is not available from the store yet.", errorCode: "theme_unavailable" };
    }
    trackAnalyticsEvent({ name: "theme_purchase_started", category: "growth", feature: "themes", target: theme, meta: { productId: productIdentifier } });
    const { customerInfo } = await withTimeout<{ customerInfo: any }>(
      Purchases.purchaseStoreProduct({ product }),
      45000,
      "purchaseTheme"
    );
    const confirmedIdentity = await requireNativePurchaseIdentity(Purchases, identity.appUserID);
    if (!confirmedIdentity.ok) return { theme: null, error: confirmedIdentity.error, errorCode: confirmedIdentity.errorCode };
    let ownedThemes = purchasedThemeIdsFromCustomerInfo(customerInfo) || [];
    // StoreKit/Play can occasionally return a cached CustomerInfo directly after
    // confirmation. Refresh once, but never optimistically grant a theme that
    // RevenueCat has not attributed to this verified account.
    if (!ownedThemes.includes(theme)) {
      const refreshed = await readCustomerInfo(Purchases, true).catch(() => null);
      ownedThemes = refreshed ? purchasedThemeIdsFromCustomerInfo(refreshed) || [] : [];
    }
    if (!ownedThemes.includes(theme)) {
      return {
        theme: null,
        error: "Your payment completed, but the unlock is still being verified. Reopen the app or restore purchases once it finishes syncing.",
        errorCode: "theme_purchase_pending_verification",
      };
    }
    trackAnalyticsEvent({ name: "theme_purchase_completed", category: "growth", feature: "themes", target: theme, meta: { productId: productIdentifier } });
    return { theme, ownedThemes, price: product.priceString || String(product.price || "") };
  } catch (e: any) {
    if (isPurchaseCancelledError(e)) return { theme: null, cancelled: true };
    console.warn("[billing] theme purchase failed:", e?.code, e?.message || e);
    return { theme: null, error: "We couldn't unlock that theme right now. Please try again.", errorCode: purchaseFailureCode(e) };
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
  const Purchases = native
    ? (await rc())?.Purchases
    : (await currentWebRevenueCatClient())?.Purchases;
  if (!Purchases) return base;
  try {
    if (!native) {
      const [offerings, customerInfo] = await Promise.all([
        withTimeout<any>(Purchases.getOfferings(), 12000, "getOfferings"),
        withTimeout<any>(Purchases.getCustomerInfo(), 10000, "getCustomerInfo"),
      ]);
      const appUserID = normalizedAppUserID(Purchases.getAppUserId?.());
      const products = allOfferings(offerings)
        .flatMap((o: any) => (o?.availablePackages || []).map((pkg: any) => {
          const product = productFromRevenueCatPackage(pkg);
          return `${product?.identifier || "unknown"}=${formattedProductPrice(product) || "no-price"}`;
        }))
        .filter(Boolean);
      return {
        ...base,
        appUserID,
        isAnonymous: Purchases.isAnonymous?.() ?? isAnonymousAppUserID(appUserID),
        storefront: WEB_RC_KEY?.startsWith("pdl_")
          ? `Paddle ${env.VITE_WEB_BILLING_ENVIRONMENT || "unconfigured"}`
          : Purchases.isSandbox?.() ? "RevenueCat Billing sandbox" : "RevenueCat Billing production",
        offerings: Object.keys(offerings?.all || {}),
        products,
        directProducts: products.filter((entry: string) => entry.startsWith("fasti_theme_")),
        entitlement: storeEntitlementFromCustomerInfo(customerInfo),
      };
    }
    const [{ appUserID }, offerings, { customerInfo }, storefront, directProducts] = await Promise.all([
      withTimeout<{ appUserID: string }>(Purchases.getAppUserID(), 8000, "getAppUserID"),
      withTimeout<any>(Purchases.getOfferings(), 12000, "getOfferings"),
      withTimeout<{ customerInfo: any }>(Purchases.getCustomerInfo(), 10000, "getCustomerInfo"),
      withTimeout<any>(Purchases.getStorefront(), 8000, "getStorefront").catch(() => null),
      withTimeout<{ products: any[] }>(
        Purchases.getProducts({
          productIdentifiers: [
            ...Object.values(SUBSCRIPTION_PRODUCT_IDS.plus),
            ...Object.values(SUBSCRIPTION_PRODUCT_IDS.pro),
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
        .flatMap((o: any) => (o?.availablePackages || []).map((p: any) => {
          const product = productFromRevenueCatPackage(p);
          return `${product?.identifier || "unknown"}=${formattedProductPrice(product) || "no-price"}`;
        }))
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

/** Buy a tier through the RevenueCat SDK for the current platform. */
export async function purchaseTier(tier: "plus" | "pro", interval: BillingInterval, options: NativePurchaseAccountOptions = {}): Promise<PurchaseResult> {
  const mode = billingMode();

  if (mode === "revenuecat" && !native) {
    const identity = await requireWebPurchaseIdentity(options.appUserID);
    if (!identity.ok) return { tier: null, error: identity.error, errorCode: identity.errorCode };
    let purchaseAttempted = false;
    try {
      const offerings = await withTimeout<any>(identity.Purchases.getOfferings(), 12000, "getOfferings");
      const pkg = pickSubscriptionPackage(offerings, tier, interval);
      const product = productFromRevenueCatPackage(pkg);
      if (!pkg) return { tier: null, error: noMatchingPlanMessage(), errorCode: "no_matching_plan" };
      if (!product || !formattedProductPrice(product)) {
        return { tier: null, error: unavailablePlanMessage(), errorCode: "plan_unavailable" };
      }
      const purchasedProductIdentifier = product.identifier || productId(tier, interval);
      purchaseAttempted = true;
      const { customerInfo } = await withTimeout<any>(
        identity.Purchases.purchase(webPurchaseParams(pkg, identity, { purchase_kind: "subscription", tier, interval })),
        30 * 60_000,
        "purchaseTier"
      );
      const confirmed = await requireWebPurchaseIdentity(identity.appUserID);
      if (!confirmed.ok) return { tier: null, error: confirmed.error, errorCode: confirmed.errorCode };
      let entitlement = storeEntitlementFromCustomerInfo(customerInfo);
      entitlement = await entitlementAfterPurchase(identity.Purchases, entitlement, tier);
      if (TIER_RANK[entitlement.tier] < TIER_RANK[tier]) {
        entitlement = {
          tier,
          ownedThemes: entitlement.ownedThemes,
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
      return { tier: entitlement.tier, entitlement };
    } catch (e: any) {
      if (isPurchaseCancelledError(e)) return { tier: null, cancelled: true };
      if (purchaseAttempted) {
        const confirmed = await requireWebPurchaseIdentity(identity.appUserID).catch(() => ({ ok: false as const }));
        if (confirmed.ok) {
          const recovered = await entitlementAfterPurchase(identity.Purchases, { tier: "free" }, tier);
          if (TIER_RANK[recovered.tier] >= TIER_RANK[tier]) {
            return { tier: recovered.tier, entitlement: recovered };
          }
        }
      }
      console.warn("[billing] web purchase failed:", e?.errorCode || e?.code, e?.message || e);
      if (isProductUnavailableError(e)) return { tier: null, error: productUnavailableMessage(), errorCode: "product_unavailable" };
      if (/timed out/i.test(e?.message || "")) return { tier: null, error: storeTimeoutMessage(), errorCode: "store_timeout" };
      return { tier: null, error: purchaseFailureMessage(e), errorCode: purchaseFailureCode(e) };
    }
  }

  if (mode === "revenuecat") {
    const Purchases = (await rc())?.Purchases;
    if (!Purchases) return { tier: null, error: "Billing unavailable", errorCode: "billing_unavailable" };
    const identity = await requireNativePurchaseIdentity(Purchases, options.appUserID);
    if (!identity.ok) return { tier: null, error: identity.error, errorCode: identity.errorCode };
    let purchaseAttempted = false;
    try {
      const offerings: any = await withTimeout(Purchases.getOfferings(), 12000, "getOfferings");
      const pkg = pickSubscriptionPackage(offerings, tier, interval);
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
      const googleTrialOption = Capacitor.getPlatform() === "android"
        ? pickGoogleTrialOption(pkg.product, interval)
        : null;
      purchaseAttempted = true;
      const purchase = googleTrialOption && typeof Purchases.purchaseSubscriptionOption === "function"
        ? Purchases.purchaseSubscriptionOption({ subscriptionOption: googleTrialOption })
        : Purchases.purchasePackage({ aPackage: pkg });
      const purchaseMethod = googleTrialOption ? "purchaseSubscriptionOption" : "purchasePackage";
      const { customerInfo } = await withTimeout<{ customerInfo: any }>(purchase, 45000, purchaseMethod);
      const confirmedIdentity = await requireNativePurchaseIdentity(Purchases, identity.appUserID);
      if (!confirmedIdentity.ok) return { tier: null, error: confirmedIdentity.error, errorCode: confirmedIdentity.errorCode };
      let entitlement = storeEntitlementFromCustomerInfo(customerInfo);
      const purchasedProductIdentifier = pkg.product?.identifier || productId(tier, interval);
      entitlement = await entitlementAfterPurchase(Purchases, entitlement, tier);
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
      return { tier: entitlement.tier, entitlement };
    } catch (e: any) {
      if (isPurchaseCancelledError(e)) return { tier: null, cancelled: true };
      // A native purchase can be committed by Apple/Google immediately before
      // the JS bridge times out or throws while delivering the result. Verify the
      // same RevenueCat customer once more and recover a paid entitlement instead
      // of showing a failure for a transaction that already succeeded.
      if (purchaseAttempted) {
        const confirmed = await requireNativePurchaseIdentity(Purchases, identity.appUserID).catch(() => ({ ok: false as const }));
        if (confirmed.ok) {
          const recovered = await entitlementAfterPurchase(Purchases, { tier: "free" }, tier);
          if (TIER_RANK[recovered.tier] >= TIER_RANK[tier]) {
            return { tier: recovered.tier, entitlement: recovered };
          }
        }
      }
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

  return { tier: null, error: "simulated", errorCode: "simulated" }; // caller applies the simulated subscribe
}
