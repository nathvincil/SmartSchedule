import { Capacitor } from "@capacitor/core";
import type { Tier } from "./tiers";
import type { BillingInterval } from "./types";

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

export type BillingMode = "revenuecat" | "square" | "simulated";

export function billingMode(): BillingMode {
  if (rcEnabled) return "revenuecat";
  if (!native && env.VITE_WEB_BILLING === "square") return "square";
  return "simulated";
}

export interface PurchaseResult {
  tier: Tier | null; // resolved entitlement after purchase (null if pending/cancelled)
  entitlement?: StoreEntitlement;
  cancelled?: boolean;
  pendingWeb?: boolean; // web checkout opened in a new tab — entitlement lands via webhook
  error?: string;
}

export interface StoreEntitlement {
  tier: Tier;
  renewsAt?: number | null;
  productIdentifier?: string | null;
  willRenew?: boolean | null;
}

export interface StorePlanPrice {
  price: string;
  pricePerMonth?: string | null;
  productIdentifier?: string | null;
}

export type StorePlanPrices = Partial<Record<"plus" | "pro", Partial<Record<BillingInterval, StorePlanPrice>>>>;

// Entitlement identifiers as named in the RevenueCat dashboard. Defaults match
// RevenueCat's own casing ("Plus"/"Pro"); override via env if you named them
// differently. Matching is case-insensitive so "plus"/"Plus" both work.
const ENT_PRO = env.VITE_RC_ENTITLEMENT_PRO || "Pro";
const ENT_PLUS = env.VITE_RC_ENTITLEMENT_PLUS || "Plus";

const productId = (tier: "plus" | "pro", interval: BillingInterval) =>
  `fasti_${tier}_${interval === "yearly" ? "yearly" : "monthly"}`;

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

function activeEntitlementFromCustomerInfo(ci: any): { tier: Tier; info?: any } {
  const active = ci?.entitlements?.active || {};
  const entries = Object.entries(active);
  const find = (id: string) => entries.find(([key]) => key.toLowerCase() === id.toLowerCase());
  const pro = find(ENT_PRO);
  if (pro) return { tier: "pro", info: pro[1] };
  const plus = find(ENT_PLUS);
  if (plus) return { tier: "plus", info: plus[1] };
  // any other active entitlement at least counts as Plus (single-entitlement setups)
  return entries.length ? { tier: "plus", info: entries[0][1] } : { tier: "free" };
}

function tierFromCustomerInfo(ci: any): Tier {
  return activeEntitlementFromCustomerInfo(ci).tier;
}

function storeEntitlementFromCustomerInfo(ci: any): StoreEntitlement {
  const ent = activeEntitlementFromCustomerInfo(ci);
  const expires = ent.info?.expirationDate || ent.info?.expirationDateMillis || ent.info?.expiresDate;
  const renewsAt = typeof expires === "number" ? expires : expires ? Date.parse(expires) : null;
  return {
    tier: ent.tier,
    renewsAt: Number.isFinite(renewsAt) ? renewsAt : null,
    productIdentifier: ent.info?.productIdentifier || ent.info?.productId || null,
    willRenew: typeof ent.info?.willRenew === "boolean" ? ent.info.willRenew : null,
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
export async function currentStoreEntitlement(): Promise<StoreEntitlement | null> {
  const Purchases = (await rc())?.Purchases;
  if (!Purchases) return null;
  try {
    const { customerInfo } = await withTimeout<{ customerInfo: any }>(Purchases.getCustomerInfo(), 10000, "getCustomerInfo");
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
    // Diagnostic: see exactly what the configured key is returning (visible in Xcode/Safari console).
    const dbgOfferings = Object.keys(offerings?.all || {});
    const dbgProducts = allOfferings(offerings).flatMap((o: any) => (o?.availablePackages || []).map((p: any) => `${p?.product?.identifier}=${p?.product?.priceString || "no-price"}`)).filter(Boolean);
    console.info(`[billing] offerings: ${JSON.stringify(dbgOfferings)} · products: ${JSON.stringify(dbgProducts)}`);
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

/** Buy a tier. Returns the resolved entitlement (mobile) or a web-pending flag. */
export async function purchaseTier(tier: "plus" | "pro", interval: BillingInterval): Promise<PurchaseResult> {
  const mode = billingMode();

  if (mode === "revenuecat") {
    const Purchases = (await rc())?.Purchases;
    if (!Purchases) return { tier: null, error: "Billing unavailable" };
    try {
      const offerings: any = await withTimeout(Purchases.getOfferings(), 12000, "getOfferings");
      const pkg = pickPackage(offerings, tier, interval);
      if (!pkg) {
        // Surface what RevenueCat actually returned so the dashboard can be fixed fast.
        const offeringIds = Object.keys(offerings?.all || {});
        const productIds = allOfferings(offerings).flatMap((o: any) => (o?.availablePackages || []).map((p: any) => p?.product?.identifier).filter(Boolean));
        console.warn(`[billing] no '${tier}/${interval}' package. expected product '${productId(tier, interval)}'. offerings: ${JSON.stringify(offeringIds)} · products found: ${JSON.stringify(productIds)}`);
        return { tier: null, error: "No matching plan in your store. Add the fasti_* products to your Current offering in RevenueCat (see BILLING_SETUP.md)." };
      }
      // Fast-fail the most common "spins forever" cause: a package exists but the
      // store never loaded its product (not Approved in App Store Connect / Play, no
      // sandbox tester, or a Test-Store offering without products). Without this the
      // purchase sheet can't open and we'd block on the 45s timeout.
      const priced = pkg.product?.priceString || pkg.product?.price;
      if (!priced) {
        return { tier: null, error: "This plan isn't available from the store yet. Check the product is Approved/active in App Store Connect (or Play) and added to your sandbox / RevenueCat offering." };
      }
      const { customerInfo } = await withTimeout<{ customerInfo: any }>(Purchases.purchasePackage({ aPackage: pkg }), 45000, "purchasePackage");
      const entitlement = storeEntitlementFromCustomerInfo(customerInfo);
      return { tier: entitlement.tier, entitlement };
    } catch (e: any) {
      if (e?.userCancelled || e?.code === "PURCHASE_CANCELLED" || e?.code === 1) return { tier: null, cancelled: true };
      console.warn("[billing] purchase failed:", e?.code, e?.message, e);
      if (/timed out/.test(e?.message || "")) {
        return { tier: null, error: "The store didn't respond. Make sure the products are live in App Store Connect / Play and you're signed into a sandbox account, then try again." };
      }
      return { tier: null, error: e?.message || "Purchase failed" };
    }
  }

  if (mode === "square") {
    try {
      const base = env.VITE_API_BASE?.replace(/\/$/, "") || "";
      const appKey = (env as any).VITE_APP_API_KEY || "";
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 20000); // never let checkout hang
      let res: Response;
      try {
        res = await fetch(`${base}/api/billing/checkout`, {
          method: "POST",
          headers: appKey
            ? { "Content-Type": "application/json", "X-SS-Key": appKey }
            : { "Content-Type": "application/json" },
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
      return { tier: null, error: data.error || "Checkout failed" };
    } catch (e: any) {
      return { tier: null, error: e?.message || "Checkout failed" };
    }
  }

  return { tier: null, error: "simulated" }; // caller applies the simulated subscribe
}
