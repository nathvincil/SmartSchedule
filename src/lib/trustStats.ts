import { API_BASE, fetchWithTimeout } from "./apiBase";
import { isPublicTrustStats, publicTrustStatsResponse, type PublicTrustStats } from "./publicStats";

const CACHE_KEY = "fasti-trust-stats-v1";
export const TRUST_STATS_TTL_MS = 15 * 60 * 1000;

type CachedTrustStats = { cachedAt: number; value: PublicTrustStats };
type StorageLike = Pick<Storage, "getItem" | "setItem">;
type FetchLike = (input: string, init?: RequestInit, timeoutMs?: number) => Promise<Response>;

export type TrustStatsClientOptions = {
  fetcher?: FetchLike;
  storage?: StorageLike | null;
  now?: () => number;
  ttlMs?: number;
};

function browserStorage(): StorageLike | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; }
  catch { return null; }
}

function readCached(storage: StorageLike | null, now: number, ttlMs: number): CachedTrustStats | null {
  if (!storage) return null;
  try {
    const parsed = JSON.parse(storage.getItem(CACHE_KEY) || "null") as CachedTrustStats | null;
    if (!parsed || !Number.isFinite(parsed.cachedAt) || now - parsed.cachedAt >= ttlMs || !isPublicTrustStats(parsed.value)) return null;
    return { cachedAt: parsed.cachedAt, value: publicTrustStatsResponse(parsed.value as unknown as Record<string, unknown>) };
  } catch {
    return null;
  }
}

function writeCached(storage: StorageLike | null, entry: CachedTrustStats): void {
  if (!storage) return;
  try { storage.setItem(CACHE_KEY, JSON.stringify(entry)); }
  catch { /* storage unavailable */ }
}

/** A small fail-closed client: stale/error/malformed data means no trust line. */
export function createTrustStatsClient(options: TrustStatsClientOptions = {}) {
  const fetcher = options.fetcher || fetchWithTimeout;
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  const now = options.now || Date.now;
  const ttlMs = Math.max(1, options.ttlMs || TRUST_STATS_TTL_MS);
  let memory: CachedTrustStats | null = null;

  return async function getTrustStats(): Promise<PublicTrustStats | null> {
    const currentTime = now();
    if (memory && currentTime - memory.cachedAt < ttlMs) return memory.value;
    const persisted = readCached(storage, currentTime, ttlMs);
    if (persisted) {
      memory = persisted;
      return persisted.value;
    }
    try {
      const response = await fetcher(`${API_BASE}/api/stats/public`, { method: "GET" }, 8_000);
      if (!response.ok) return null;
      const raw = await response.json();
      if (!isPublicTrustStats(raw)) return null;
      const entry = { cachedAt: currentTime, value: publicTrustStatsResponse(raw as Record<string, unknown>) };
      memory = entry;
      writeCached(storage, entry);
      return entry.value;
    } catch {
      return null;
    }
  };
}

export const getTrustStats = createTrustStatsClient();

export function visibleScheduleImportCount(stats: PublicTrustStats | null): number | null {
  return stats && stats.schedulesImportedThisMonth > 0 ? stats.schedulesImportedThisMonth : null;
}
