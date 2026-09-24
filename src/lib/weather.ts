import dayjs from "dayjs";
import { geocode, type LatLng } from "./maps";
import { getCurrentLocation } from "./permissions";

export interface WeatherHour {
  time: string;
  tempC: number;
  precipMm: number;
  precipProb: number;
  code: number;
}

export interface WeatherDay {
  date: string;
  /** Used only for hemisphere-aware seasonal recommendations. */
  latitude?: number;
  tempMaxC: number;
  tempMinC: number;
  precipMm: number;
  precipProb: number;
  code: number;
  label: string;
  icon: string;
  sourceLabel: string;
  hourly: WeatherHour[];
}

const CACHE_KEY = "fasti-weather-v1";
const WEATHER_TIMEOUT_MS = 7000;
const CURRENT_LOCATION_MAX_AGE_MS = 30 * 60_000;

type Cache = Record<string, { ts: number; day: WeatherDay }>;

const weatherInflight = new Map<string, Promise<WeatherDay | null>>();

function readCache(): Cache {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
  } catch {
    return {};
  }
}

function writeCache(cache: Cache) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* cache unavailable */
  }
}

function cacheKey(point: LatLng, dateISO: string, label: string) {
  return `${point.lat.toFixed(2)},${point.lng.toFixed(2)}:${dateISO}:${label.toLowerCase().slice(0, 48)}`;
}

function weatherCode(code: number): { label: string; icon: string } {
  if (code === 0) return { label: "Clear", icon: "sun" };
  if (code <= 3) return { label: "Cloudy", icon: "cloud" };
  if (code === 45 || code === 48) return { label: "Fog", icon: "fog" };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { label: "Rain", icon: "rain" };
  if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return { label: "Snow", icon: "snow" };
  if (code >= 95) return { label: "Storm", icon: "storm" };
  return { label: "Weather", icon: "cloud" };
}

function fetchWithTimeout(input: RequestInfo | URL): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), WEATHER_TIMEOUT_MS);
  return fetch(input, { signal: controller.signal }).finally(() => globalThis.clearTimeout(timer));
}

async function resolvePoint(location?: string | null, near?: LatLng | null, allowCurrentLocation = false): Promise<{ point: LatLng; label: string } | null> {
  const clean = location?.trim();
  if (clean) {
    const geo = await geocode(clean, near);
    if (geo) return { point: { lat: geo.lat, lng: geo.lon }, label: clean };
    return null;
  }
  if (!allowCurrentLocation) return null;
  const current = await getCurrentLocation({
    allowCached: true,
    cacheMaxAgeMs: CURRENT_LOCATION_MAX_AGE_MS,
    highAccuracy: false,
    timeoutMs: 4500,
    maximumAgeMs: CURRENT_LOCATION_MAX_AGE_MS,
    requestPermission: false,
  });
  return current ? { point: current, label: "current location" } : null;
}

export async function getWeatherDay(dateISO: string, opts: { location?: string | null; near?: LatLng | null; allowCurrentLocation?: boolean } = {}): Promise<WeatherDay | null> {
  const resolved = await resolvePoint(opts.location, opts.near, !!opts.allowCurrentLocation);
  if (!resolved) return null;

  const key = cacheKey(resolved.point, dateISO, resolved.label);
  const cached = readCache()[key];
  const date = dayjs(dateISO);
  const staleMs = date.isSame(dayjs(), "day") ? 45 * 60 * 1000 : 6 * 60 * 60 * 1000;
  if (cached && Date.now() - cached.ts < staleMs) return cached.day;

  // De-dupe concurrent identical lookups (several events sharing a place+day on one
  // screen) so they share a single forecast request instead of each firing one.
  const pending = weatherInflight.get(key);
  if (pending) return pending;

  const params = new URLSearchParams({
    latitude: String(resolved.point.lat),
    longitude: String(resolved.point.lng),
    start_date: dateISO,
    end_date: dateISO,
    timezone: "auto",
    temperature_unit: "celsius",
    precipitation_unit: "mm",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max",
    hourly: "temperature_2m,precipitation,precipitation_probability,weather_code",
  });
  const promise = (async (): Promise<WeatherDay | null> => {
    try {
      const res = await fetchWithTimeout(`https://api.open-meteo.com/v1/forecast?${params.toString()}`);
      if (!res.ok) return null;
      const data = await res.json();
      const code = Number(data.daily?.weather_code?.[0] ?? 3);
      const meta = weatherCode(code);
      const hourlyTimes: string[] = data.hourly?.time || [];
      const hourly: WeatherHour[] = hourlyTimes
        .map((time, i) => ({
          time,
          tempC: Number(data.hourly?.temperature_2m?.[i] ?? 0),
          precipMm: Number(data.hourly?.precipitation?.[i] ?? 0),
          precipProb: Number(data.hourly?.precipitation_probability?.[i] ?? 0),
          code: Number(data.hourly?.weather_code?.[i] ?? code),
        }))
        .filter((h) => dayjs(h.time).format("YYYY-MM-DD") === dateISO);
      const day: WeatherDay = {
        date: dateISO,
        latitude: resolved.point.lat,
        tempMaxC: Number(data.daily?.temperature_2m_max?.[0] ?? 0),
        tempMinC: Number(data.daily?.temperature_2m_min?.[0] ?? 0),
        precipMm: Number(data.daily?.precipitation_sum?.[0] ?? 0),
        precipProb: Number(data.daily?.precipitation_probability_max?.[0] ?? 0),
        code,
        label: meta.label,
        icon: meta.icon,
        sourceLabel: resolved.label,
        hourly,
      };
      // Re-read before writing so a concurrent fetch for a different key isn't clobbered.
      const fresh = readCache();
      fresh[key] = { ts: Date.now(), day };
      writeCache(fresh);
      return day;
    } catch {
      return null;
    }
  })().finally(() => weatherInflight.delete(key));
  weatherInflight.set(key, promise);
  return promise;
}

export function weatherHour(day: WeatherDay, hhmm?: string | null): WeatherHour | null {
  if (!hhmm || !day.hourly.length) return null;
  const target = dayjs(`${day.date}T${hhmm}`);
  return day.hourly.reduce((best, h) => (
    Math.abs(dayjs(h.time).diff(target, "minute")) < Math.abs(dayjs(best.time).diff(target, "minute")) ? h : best
  ), day.hourly[0]);
}

export function weatherAdvice(day: WeatherDay, eventTitle?: string, hhmm?: string | null): string {
  const hour = weatherHour(day, hhmm);
  const prob = hour?.precipProb ?? day.precipProb;
  const rain = (hour?.precipMm ?? day.precipMm) > 0.2 || prob >= 45 || day.icon === "rain" || day.icon === "storm";
  const temp = hour?.tempC ?? (day.tempMaxC + day.tempMinC) / 2;
  const when = hhmm ? ` around ${hhmm}` : "";
  const forEvent = eventTitle ? ` for ${eventTitle}` : "";
  if (rain) return `Rain is likely${when}${forEvent}. Bring an umbrella or leave a few minutes early.`;
  if (temp <= -5) return `It will be very cold${when}${forEvent}. Add a warmer layer.`;
  if (temp >= 30) return `It will be hot${when}${forEvent}. Keep water nearby.`;
  return `${day.label}${when}${forEvent}. Nothing dramatic in the forecast.`;
}

export function tempC(value: number, unit: "celsius" | "fahrenheit" = "celsius"): string {
  if (!Number.isFinite(value)) return "—";
  return `${Math.round(unit === "fahrenheit" ? value * 9 / 5 + 32 : value)}°${unit === "fahrenheit" ? "F" : "C"}`;
}
