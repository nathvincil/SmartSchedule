import type { BillingInterval } from "./types";
import { THEME_FALLBACK_PRICES, TIERS, type PurchasableTheme, type Tier } from "./tiers";
import { UPLOAD_PACK_FALLBACK_PRICE } from "./uploadCredits";

/**
 * Purchasing-power pricing for the local/simulated paywall.
 *
 * Store billing is deliberately not calculated here. App Store, Google Play,
 * and RevenueCat must own the final amount charged to a customer; their
 * regional catalog prices win whenever they are available. This policy gives
 * the web preview and an unconfigured local build the same predictable ladder,
 * and serves as the price card a store operator can copy into regional prices.
 */
export type PppBand = "base" | "standard" | "access" | "deepAccess";

export interface PppPrice {
  monthly: string;
  quarterly?: string;
  yearly: string;
}

export interface PppProfile {
  region: string;
  band: PppBand;
  multiplier: number;
  adjusted: boolean;
  prices: Record<Exclude<Tier, "free">, PppPrice>;
}

const BASE_PRICES: Record<Exclude<Tier, "free">, PppPrice> = {
  plus: { monthly: TIERS.plus.priceMonthly, yearly: TIERS.plus.priceYearly },
  pro: { monthly: TIERS.pro.priceMonthly, quarterly: "CA$34.99", yearly: TIERS.pro.priceYearly },
};

// PPP is deliberately limited to the two pilot markets where the purchasing-
// power gap is most likely to matter for a student product. Every other
// storefront keeps the normal catalog price until we have enough Fasti data to
// justify another regional price policy.
const BAND_BY_REGION: Record<string, PppBand> = {
  BR: "access",
  IN: "deepAccess",
};

/** The only storefronts included in the initial PPP subscription pilot. */
export const PPP_PILOT_REGIONS = ["BR", "IN"] as const;

/** Keep Pro monthly/yearly at reference price; the quarterly Pro offer is a separate PPP test. */
const PPP_PILOT_TIERS = new Set<Exclude<Tier, "free">>(["plus"]);

const BAND_MULTIPLIER: Record<PppBand, number> = {
  base: 1,
  standard: 0.8,
  access: 0.55,
  deepAccess: 0.35,
};

// Rounded price points are easier to understand and better suited to store
// catalogs than multiplying every amount to an arbitrary cent value.
const BAND_PRICES: Record<Exclude<PppBand, "base">, Record<Exclude<Tier, "free">, PppPrice>> = {
  standard: {
    plus: { monthly: "CA$5.49", yearly: "CA$47.99" },
    pro: { monthly: "CA$10.99", yearly: "CA$95.99" },
  },
  access: {
    plus: { monthly: "R$19.90", yearly: "R$199.90" },
    pro: { monthly: "CA$7.99", quarterly: "R$99.90", yearly: "CA$71.99" },
  },
  deepAccess: {
    plus: { monthly: "₹299", yearly: "₹2,999" },
    pro: { monthly: "CA$4.99", quarterly: "₹1,499", yearly: "CA$44.99" },
  },
};

function normalizeRegion(region?: string | null): string {
  return String(region || "").trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
}

export function pppBandForRegion(region?: string | null): PppBand {
  return BAND_BY_REGION[normalizeRegion(region)] || "base";
}

export function pppProfileForRegion(region?: string | null): PppProfile {
  const normalized = normalizeRegion(region);
  const band = pppBandForRegion(normalized);
  const regionalPrices = band === "base" ? BASE_PRICES : BAND_PRICES[band];
  return {
    region: normalized,
    band,
    multiplier: BAND_MULTIPLIER[band],
    adjusted: band !== "base",
    prices: {
      ...BASE_PRICES,
      pro: {
        ...BASE_PRICES.pro,
        ...(band !== "base" ? { quarterly: BAND_PRICES[band].pro.quarterly } : {}),
      },
      ...Object.fromEntries(
        [...PPP_PILOT_TIERS].map((tier) => [tier, regionalPrices[tier]]),
      ),
    } as Record<Exclude<Tier, "free">, PppPrice>,
  };
}

export function pppPriceFor(
  tier: Exclude<Tier, "free">,
  interval: BillingInterval,
  region?: string | null,
): string {
  const price = pppProfileForRegion(region).prices[tier][interval];
  // Quarterly is deliberately a Pro-only product.
  return price || "—";
}

export function pppQuarterlyMonthlyEquivalent(region?: string | null): string {
  const quarterly = pppPriceFor("pro", "quarterly", region);
  const currency = quarterly.replace(/[\d.,\s]/g, "") || "CA$";
  const amount = Number(quarterly.replace(/[^0-9.]/g, ""));
  return Number.isFinite(amount) ? `${currency}${(amount / 3).toFixed(2)}` : "—";
}

export function pppMonthlyEquivalent(
  tier: Exclude<Tier, "free">,
  region?: string | null,
): string {
  const yearly = Number(pppPriceFor(tier, "yearly", region).replace(/[^0-9.]/g, ""));
  const currency = pppPriceFor(tier, "yearly", region).replace(/[\d.,\s]/g, "") || "CA$";
  return `${currency}${(yearly / 12).toFixed(2)}`;
}

function oneTimePricePoint(basePrice: string, band: PppBand): string {
  const currency = basePrice.replace(/[\d.,\s]/g, "") || "CA$";
  const amount = Number(basePrice.replace(/[^0-9.]/g, ""));
  if (band === "base" || !Number.isFinite(amount)) return basePrice;
  if (Math.abs(amount - 3.99) < 0.01) return `${currency}${band === "standard" ? "2.99" : band === "access" ? "1.99" : "1.49"}`;
  if (Math.abs(amount - 4.99) < 0.01) return `${currency}${band === "standard" ? "3.99" : band === "access" ? "2.49" : "1.99"}`;
  if (Math.abs(amount - 5.99) < 0.01) return `${currency}${band === "standard" ? "4.49" : band === "access" ? "2.99" : "1.99"}`;
  return `${currency}${Math.max(0.99, Math.round(amount * BAND_MULTIPLIER[band] * 2) / 2).toFixed(2)}`;
}

export function pppThemePriceFor(theme: PurchasableTheme, region?: string | null): string {
  // The first experiment is subscription-only. Keep one-time catalog items on
  // their reference price so the Plus price test has a clean treatment.
  void region;
  return THEME_FALLBACK_PRICES[theme];
}

export function pppUploadPackPriceForRegion(region?: string | null): string {
  // The first experiment is subscription-only. Keep the upload pack on its
  // reference price until it has its own demand data.
  void region;
  return UPLOAD_PACK_FALLBACK_PRICE;
}
