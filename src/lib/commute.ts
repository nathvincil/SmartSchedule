import { geocode, parseLatLng, type LatLng } from "./maps";
import type { CommuteMethod } from "./types";

export const COMMUTE_METHODS: Record<CommuteMethod, { label: string; emoji: string; kmh: number; overheadMin: number; rideShare?: boolean }> = {
  walk: { label: "Walk", emoji: "🚶", kmh: 4.8, overheadMin: 1 },
  bike: { label: "Bike", emoji: "🚲", kmh: 15, overheadMin: 2 },
  transit: { label: "Transit", emoji: "🚌", kmh: 18, overheadMin: 8 }, // includes wait/walk overhead
  car: { label: "Car", emoji: "🚗", kmh: 32, overheadMin: 4 }, // urban average incl. parking
  uber: { label: "Uber", emoji: "🚘", kmh: 32, overheadMin: 11, rideShare: true }, // includes pickup wait
  lyft: { label: "Lyft", emoji: "🚕", kmh: 32, overheadMin: 11, rideShare: true },
};

export const METHOD_ORDER: CommuteMethod[] = ["walk", "bike", "transit", "car", "uber", "lyft"];

export interface CommutePoint {
  lat: number;
  lon: number;
  label: string;
}

function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  return haversineKm(a, b);
}

/** Road distance is longer than straight-line; rough multiplier. */
const ROUTE_FACTOR = 1.35;

export function travelMinutes(km: number, method: CommuteMethod): number {
  const m = COMMUTE_METHODS[method];
  return Math.round((km / m.kmh) * 60 + m.overheadMin);
}

export interface CommuteEstimate {
  km: number;
  byMethod: Record<CommuteMethod, number>; // minutes
}

/** The same route-distance and per-method estimate used by the async geocoder,
 * exposed for callers that already have coordinates (for example a widget snapshot). */
export function estimateCommuteBetweenPoints(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
): CommuteEstimate {
  const routeKm = haversineKm(from, to) * ROUTE_FACTOR;
  const byMethod = {} as Record<CommuteMethod, number>;
  for (const method of METHOD_ORDER) byMethod[method] = travelMinutes(routeKm, method);
  return { km: Math.round(routeKm * 10) / 10, byMethod };
}

// A successful estimate is a haversine distance — it effectively never changes, so it can be
// cached for a long time. A failure (geocode/network blip) MUST NOT be cached permanently, or a
// single transient error would pin a route to "unavailable" until the app restarts. We keep
// negative results only briefly so the next refresh retries.
const cache = new Map<string, { est: CommuteEstimate | null; ts: number }>();
const POSITIVE_TTL_MS = 12 * 60 * 60 * 1000;
const NEGATIVE_TTL_MS = 45 * 1000;

/** Estimate travel between two place strings for every method. Cached (failures retried). */
export async function estimateCommute(from: string, to: string): Promise<CommuteEstimate | null> {
  const key = `${from.trim().toLowerCase()}=>${to.trim().toLowerCase()}`;
  const hit = cache.get(key);
  if (hit) {
    const ttl = hit.est ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS;
    if (Date.now() - hit.ts < ttl) return hit.est;
    cache.delete(key);
  }
  const fromPoint = parseLatLng(from);
  const toPoint = parseLatLng(to);
  const [a, b] = await Promise.all([
    resolveGeo(from, toPoint),
    resolveGeo(to, fromPoint),
  ]);
  if (!a || !b) {
    cache.set(key, { est: null, ts: Date.now() }); // short-lived negative cache → retryable
    return null;
  }
  const est = estimateCommuteBetweenPoints(a, b);
  cache.set(key, { est, ts: Date.now() });
  return est;
}

/** Pick the fastest method that fits within the available gap (else the overall fastest). */
export function fastestWithin(est: CommuteEstimate, gapMin: number): CommuteMethod {
  const fitting = METHOD_ORDER.filter((m) => est.byMethod[m] <= gapMin);
  if (fitting.length) return fitting.sort((a, b) => est.byMethod[a] - est.byMethod[b])[0];
  return METHOD_ORDER.slice().sort((a, b) => est.byMethod[a] - est.byMethod[b])[0];
}

function resolveGeo(value: string, near?: LatLng | null): Promise<CommutePoint | null> {
  const point = parseLatLng(value);
  if (point) return Promise.resolve({ lat: point.lat, lon: point.lng, label: value });
  return geocode(value, near);
}

export function resolveCommutePoint(value: string, near?: LatLng | null): Promise<CommutePoint | null> {
  return resolveGeo(value, near);
}
