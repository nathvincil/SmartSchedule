import { Capacitor } from "@capacitor/core";
import type { MapsProvider } from "./store";
import type { CommuteMethod } from "./types";

export type MapsTarget = "apple" | "google";

/** Resolve "auto" to the best provider for the current platform. */
export function resolveProvider(pref: MapsProvider): MapsTarget {
  if (pref === "apple" || pref === "google") return pref;
  try {
    return Capacitor.getPlatform() === "ios" ? "apple" : "google";
  } catch {
    return "google";
  }
}

function enc(s: string) {
  return encodeURIComponent(s.trim());
}

export interface LatLng {
  lat: number;
  lng: number;
}

export function parseLatLng(value?: string | null): LatLng | null {
  const raw = value?.trim();
  if (!raw) return null;
  const match = raw.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function currentLocationAlias(value?: string | null): boolean {
  const raw = value?.trim();
  return !!raw && (/^(current|my|your)\s+location$/i.test(raw) || /^here$/i.test(raw));
}

/** URL that shows a place (search) in the chosen maps app. */
export function placeUrl(query: string, target: MapsTarget): string {
  return target === "apple"
    ? `https://maps.apple.com/?q=${enc(query)}`
    : `https://www.google.com/maps/search/?api=1&query=${enc(query)}`;
}

/** URL that opens turn-by-turn directions to a destination, optionally from a
 * given origin ("lat,lng" or an address). Without an origin the maps app uses
 * the device's current location automatically. */
export function directionsUrl(destination: string, target: MapsTarget, origin?: string, method: CommuteMethod = "car"): string {
  const cleanOrigin = currentLocationAlias(origin) ? undefined : origin?.trim();
  const o = cleanOrigin ? enc(cleanOrigin) : "";
  const appleMode = method === "walk" ? "w" : method === "transit" ? "r" : method === "bike" ? "b" : "d";
  const googleMode = method === "walk" ? "walking" : method === "transit" ? "transit" : method === "bike" ? "bicycling" : "driving";
  return target === "apple"
    ? `https://maps.apple.com/?daddr=${enc(destination)}${cleanOrigin ? `&saddr=${o}` : ""}&dirflg=${appleMode}`
    : `https://www.google.com/maps/dir/?api=1&destination=${enc(destination)}${cleanOrigin ? `&origin=${o}` : ""}&travelmode=${googleMode}`;
}

export function rideShareUrl(destination: string, method: Extract<CommuteMethod, "uber" | "lyft">, origin?: string): string {
  const dest = enc(destination);
  const originPoint = parseLatLng(origin);
  if (method === "uber") {
    const clientId = (import.meta as any).env?.VITE_UBER_CLIENT_ID;
    const pickup = originPoint
      ? `&pickup[latitude]=${originPoint.lat}&pickup[longitude]=${originPoint.lng}`
      : origin?.trim()
        ? `&pickup[formatted_address]=${enc(origin)}&pickup[nickname]=Pickup`
        : "&pickup=my_location";
    return `https://m.uber.com/ul/?action=setPickup${clientId ? `&client_id=${enc(clientId)}` : ""}${pickup}&dropoff[formatted_address]=${dest}&dropoff[nickname]=Destination`;
  }

  const pickup = originPoint
    ? `&pickup[latitude]=${originPoint.lat}&pickup[longitude]=${originPoint.lng}`
    : origin?.trim()
      ? `&pickup[address]=${enc(origin)}`
      : "";
  return `https://lyft.com/ride?id=lyft${pickup}&destination[address]=${dest}`;
}

export interface GeoPoint {
  lat: number;
  lon: number;
  label: string;
}

import { apiHeadersAsync } from "./ai";
import { API_BASE } from "./apiBase";
const MAPS_TIMEOUT_MS = 8000;
const GEOCODE_CACHE_MS = 12 * 60 * 60 * 1000;
const GEOCODE_NEGATIVE_CACHE_MS = 60 * 1000;

type GeoCacheEntry = { ts: number; result: GeoPoint | null };
const GEOCODE_CACHE_STORAGE_KEY = "fasti-geocode-cache-v1";
const geoCache = new Map<string, GeoCacheEntry>();
// Share a single in-flight request across concurrent identical lookups (e.g. several
// weather chips for the same place on one screen) instead of firing one network call each.
const geoInflight = new Map<string, Promise<GeoPoint | null>>();

// An address's coordinates don't change, so persist successful geocodes across launches.
// This removes the cold-start geocode round-trip that made weather/commute chips slow.
(function loadGeoCache() {
  try {
    if (typeof localStorage === "undefined") return;
    const parsed = JSON.parse(localStorage.getItem(GEOCODE_CACHE_STORAGE_KEY) || "{}") as Record<string, GeoCacheEntry>;
    const now = Date.now();
    for (const [k, v] of Object.entries(parsed)) {
      if (v?.result && now - v.ts < GEOCODE_CACHE_MS) geoCache.set(k, v);
    }
  } catch { /* ignore */ }
})();

let geoPersistTimer: ReturnType<typeof setTimeout> | null = null;
function persistGeoCache() {
  if (typeof localStorage === "undefined" || geoPersistTimer) return;
  geoPersistTimer = setTimeout(() => {
    geoPersistTimer = null;
    try {
      const obj: Record<string, GeoCacheEntry> = {};
      for (const [k, v] of geoCache) if (v.result) obj[k] = v; // only persist resolved hits
      localStorage.setItem(GEOCODE_CACHE_STORAGE_KEY, JSON.stringify(obj));
    } catch { /* ignore */ }
  }, 1000);
}

/** Geocode an address string to coordinates via the backend (OSM Nominatim).
 * When a nearby device coordinate is available, pass it so ambiguous places
 * like "1500 McGill college" resolve near the user instead of across the map. */
export async function geocode(query: string, near?: LatLng | null): Promise<GeoPoint | null> {
  const clean = query.trim();
  if (!clean) return null;
  const literal = parseLatLng(clean);
  if (literal) return { lat: literal.lat, lon: literal.lng, label: clean };

  const key = `${clean.toLowerCase()}@${near ? `${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : "anywhere"}`;
  const hit = geoCache.get(key);
  if (hit) {
    const ttl = hit.result ? GEOCODE_CACHE_MS : GEOCODE_NEGATIVE_CACHE_MS;
    if (Date.now() - hit.ts < ttl) return hit.result;
    geoCache.delete(key);
  }

  const pending = geoInflight.get(key);
  if (pending) return pending;
  const promise = (async () => {
    const result = await backendGeocode(clean, near) || await fallbackGeocode(clean, near);
    geoCache.set(key, { ts: Date.now(), result });
    persistGeoCache();
    return result;
  })().finally(() => geoInflight.delete(key));
  geoInflight.set(key, promise);
  return promise;
}

async function backendGeocode(query: string, near?: LatLng | null): Promise<GeoPoint | null> {
  try {
    const params = new URLSearchParams({ q: query });
    if (near && Number.isFinite(near.lat) && Number.isFinite(near.lng)) {
      params.set("lat", String(near.lat));
      params.set("lng", String(near.lng));
    }
    const res = await fetchWithTimeout(`${API_BASE}/api/geocode?${params.toString()}`, { headers: await apiHeadersAsync() });
    if (!res.ok) return null;
    const data = await res.json();
    return data.result || null;
  } catch {
    return null;
  }
}

async function openMeteoGeocode(query: string, near?: LatLng | null): Promise<GeoPoint | null> {
  try {
    const params = new URLSearchParams({
      name: query,
      count: "6",
      language: "en",
      format: "json",
    });
    const res = await fetchWithTimeout(`https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`);
    if (!res.ok) return null;
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const valid = results
      .map((r: any) => ({
        lat: Number(r.latitude),
        lon: Number(r.longitude),
        label: [r.name, r.admin1, r.country_code || r.country].filter(Boolean).join(", "),
      }))
      .filter((r: GeoPoint) => Number.isFinite(r.lat) && Number.isFinite(r.lon));
    if (!valid.length) return null;
    return near
      ? valid.sort((a: GeoPoint, b: GeoPoint) => roughDistance(near, a) - roughDistance(near, b))[0]
      : valid[0];
  } catch {
    return null;
  }
}

function fallbackGeocode(query: string, near?: LatLng | null): Promise<GeoPoint | null> {
  // Open-Meteo's geocoder is good for cities/known places, but not street
  // addresses or room codes. Avoid returning a broad city match for "H-820"
  // or "1500 McGill College Ave" when the backend geocoder is unavailable.
  if (/\d/.test(query)) return Promise.resolve(null);
  return openMeteoGeocode(query, near);
}

export async function reverseGeocodeRegion(point: LatLng): Promise<string | null> {
  try {
    const params = new URLSearchParams({ lat: String(point.lat), lng: String(point.lng) });
    const res = await fetchWithTimeout(`${API_BASE}/api/reverse-geocode?${params.toString()}`, { headers: await apiHeadersAsync() });
    if (!res.ok) return null;
    const data = await res.json();
    const code = data?.result?.countryCode;
    return typeof code === "string" ? code : null;
  } catch {
    return null;
  }
}

export interface LiveCommute {
  normalMin: number;
  liveMin: number;
  delayMin: number;
  distanceKm: number | null;
  mode: string;
  summary?: string | null;
}

/** Live, traffic-aware travel time via the backend (Google Directions). Plus+ only —
 * the server rejects free-tier callers, so this returns null for them. */
export async function liveDirections(from: string, to: string, mode: CommuteMethod = "car"): Promise<LiveCommute | null> {
  const cleanFrom = from.trim();
  const cleanTo = to.trim();
  if (!cleanFrom || !cleanTo) return null;
  const travelMode = (mode === "uber" || mode === "lyft") ? "car" : mode;
  try {
    const res = await fetchWithTimeout(`${API_BASE}/api/directions?from=${encodeURIComponent(cleanFrom)}&to=${encodeURIComponent(cleanTo)}&mode=${encodeURIComponent(travelMode)}`, { headers: await apiHeadersAsync() });
    if (!res.ok) return null;
    const data = await res.json();
    return data.result || null;
  } catch {
    return null;
  }
}

/** Open a URL in the system maps app / browser. Safe on web + native. */
export function openExternal(url: string) {
  try {
    const win = window.open(url, "_blank");
    if (!win) window.location.href = url;
  } catch {
    window.location.href = url;
  }
}

function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), MAPS_TIMEOUT_MS);
  return fetch(input, { ...init, signal: controller.signal }).finally(() => globalThis.clearTimeout(timer));
}

function roughDistance(a: LatLng, b: { lat: number; lon: number }): number {
  const dx = a.lat - b.lat;
  const dy = a.lng - b.lon;
  return dx * dx + dy * dy;
}
