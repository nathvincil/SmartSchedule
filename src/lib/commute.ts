import { geocode, parseLatLng, type LatLng } from "./maps";
import type { CommuteMethod } from "./types";

export const COMMUTE_METHODS: Record<CommuteMethod, { label: string; emoji: string; kmh: number; overheadMin: number; rideShare?: boolean }> = {
  walk: { label: "Walk", emoji: "🚶", kmh: 4.8, overheadMin: 1 },
  bike: { label: "Bike", emoji: "🚲", kmh: 15, overheadMin: 2 },
  transit: { label: "Transit", emoji: "🚌", kmh: 18, overheadMin: 8 }, // includes wait/walk overhead
  car: { label: "Car", emoji: "🚗", kmh: 32, overheadMin: 4 }, // urban average incl. parking
  uber: { label: "Uber", emoji: "🚕", kmh: 32, overheadMin: 11, rideShare: true }, // includes pickup wait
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

const cache = new Map<string, CommuteEstimate | null>();

/** Estimate travel between two place strings for every method. Cached. */
export async function estimateCommute(from: string, to: string): Promise<CommuteEstimate | null> {
  const key = `${from.trim().toLowerCase()}=>${to.trim().toLowerCase()}`;
  if (cache.has(key)) return cache.get(key)!;
  const fromPoint = parseLatLng(from);
  const toPoint = parseLatLng(to);
  const [a, b] = await Promise.all([
    resolveGeo(from, toPoint),
    resolveGeo(to, fromPoint),
  ]);
  if (!a || !b) {
    return null;
  }
  const km = haversineKm(a, b) * ROUTE_FACTOR;
  const byMethod = {} as Record<CommuteMethod, number>;
  for (const m of METHOD_ORDER) byMethod[m] = travelMinutes(km, m);
  const est: CommuteEstimate = { km: Math.round(km * 10) / 10, byMethod };
  cache.set(key, est);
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
