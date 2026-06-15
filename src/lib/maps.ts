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
  const o = origin ? enc(origin) : "";
  const appleMode = method === "walk" ? "w" : method === "transit" ? "r" : method === "bike" ? "b" : "d";
  const googleMode = method === "walk" ? "walking" : method === "transit" ? "transit" : method === "bike" ? "bicycling" : "driving";
  return target === "apple"
    ? `https://maps.apple.com/?daddr=${enc(destination)}${origin ? `&saddr=${o}` : ""}&dirflg=${appleMode}`
    : `https://www.google.com/maps/dir/?api=1&destination=${enc(destination)}${origin ? `&origin=${o}` : ""}&travelmode=${googleMode}`;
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

import { apiHeaders } from "./ai";

const API_BASE = (import.meta as any).env?.VITE_API_BASE?.replace(/\/$/, "") || "";
const MAPS_TIMEOUT_MS = 8000;

/** Geocode an address string to coordinates via the backend (OSM Nominatim).
 * When a nearby device coordinate is available, pass it so ambiguous places
 * like "1500 McGill college" resolve near the user instead of across the map. */
export async function geocode(query: string, near?: LatLng | null): Promise<GeoPoint | null> {
  try {
    const params = new URLSearchParams({ q: query });
    if (near && Number.isFinite(near.lat) && Number.isFinite(near.lng)) {
      params.set("lat", String(near.lat));
      params.set("lng", String(near.lng));
    }
    const res = await fetchWithTimeout(`${API_BASE}/api/geocode?${params.toString()}`, { headers: apiHeaders() });
    if (!res.ok) return null;
    const data = await res.json();
    return data.result || null;
  } catch {
    return null;
  }
}

export async function reverseGeocodeRegion(point: LatLng): Promise<string | null> {
  try {
    const params = new URLSearchParams({ lat: String(point.lat), lng: String(point.lng) });
    const res = await fetchWithTimeout(`${API_BASE}/api/reverse-geocode?${params.toString()}`, { headers: apiHeaders() });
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
  try {
    const res = await fetchWithTimeout(`${API_BASE}/api/directions?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&mode=${encodeURIComponent(mode)}`, { headers: apiHeaders() });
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
  const timer = window.setTimeout(() => controller.abort(), MAPS_TIMEOUT_MS);
  return fetch(input, { ...init, signal: controller.signal }).finally(() => window.clearTimeout(timer));
}
