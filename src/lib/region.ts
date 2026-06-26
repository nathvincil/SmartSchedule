import { reverseGeocodeRegion } from "./maps";
import { getCurrentLocation } from "./permissions";
import { translate, type Lang } from "./i18n";

export type RegionDetectionSource = "location" | "locale" | "none";

export interface RegionDetectionResult {
  region: string;
  source: RegionDetectionSource;
}

export function normalizeRegion(value?: string | null): string {
  return (value || "").trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
}

export function regionLabel(region?: string | null, lang: Lang = "en"): string {
  const code = normalizeRegion(region);
  if (!code) return translate(lang, "region.notDetected");
  if (code === "CA" || code === "CAN") return translate(lang, "money.region.canada");
  if (code === "US" || code === "USA") return translate(lang, "money.region.us");
  try {
    const regionCode = code.slice(0, 2);
    const display = new Intl.DisplayNames([lang], { type: "region" }).of(regionCode);
    if (display) return display;
  } catch {
    /* display names unavailable */
  }
  return code;
}

export function defaultRegionFromLocale(): string {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;
    const parsed = typeof Intl.Locale === "function" ? new Intl.Locale(locale).region : undefined;
    const fallback = locale.match(/[-_]([A-Za-z]{2})(?:[-_]|$)/)?.[1];
    return normalizeRegion(parsed || fallback || "");
  } catch {
    return "";
  }
}

export async function detectRegionFromLocation(opts: { requestPermission?: boolean } = {}): Promise<RegionDetectionResult> {
  const point = await getCurrentLocation({
    allowCached: true,
    cacheMaxAgeMs: 24 * 60 * 60 * 1000,
    highAccuracy: false,
    timeoutMs: 10_000,
    maximumAgeMs: 10 * 60_000,
    requestPermission: opts.requestPermission,
  });
  if (point) {
    const countryCode = await reverseGeocodeRegion(point);
    const region = normalizeRegion(countryCode);
    if (region) return { region, source: "location" };
  }
  const localeRegion = defaultRegionFromLocale();
  return localeRegion ? { region: localeRegion, source: "locale" } : { region: "", source: "none" };
}
