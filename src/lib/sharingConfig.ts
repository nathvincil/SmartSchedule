import { API_BASE, fetchWithTimeout } from "./apiBase";
import { apiHeadersAsync } from "./ai";
import { useStore } from "./store";
import type { SharingConfig } from "./types";

const SHARING_CONFIG_CACHE_MS = 86_400_000;

export const DISABLED_SHARING_CONFIG: SharingConfig = {
  ok: true,
  sharing: {
    enabled: false,
    chat: false,
    groups: false,
    proposals: false,
    plannerChat: false,
    icsFeed: false,
  },
  limits: {
    maxRecipientsPerShare: 0,
    maxEventsPerShare: 0,
    maxActiveSharesFree: 0,
  },
};

let cache: { at: number; config: SharingConfig } | null = null;

function positiveInt(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function normalizeSharingConfig(value: unknown): SharingConfig {
  const raw = value && typeof value === "object" ? value as Partial<SharingConfig> : {};
  const sharing = raw.sharing && typeof raw.sharing === "object" ? raw.sharing as Partial<SharingConfig["sharing"]> : {};
  const limits = raw.limits && typeof raw.limits === "object" ? raw.limits as Partial<SharingConfig["limits"]> : {};
  return {
    ok: true,
    sharing: {
      enabled: sharing.enabled === true,
      chat: sharing.chat === true,
      groups: sharing.groups === true,
      proposals: sharing.proposals === true,
      plannerChat: sharing.plannerChat === true,
      icsFeed: sharing.icsFeed === true,
    },
    limits: {
      maxRecipientsPerShare: positiveInt(limits.maxRecipientsPerShare, DISABLED_SHARING_CONFIG.limits.maxRecipientsPerShare),
      maxEventsPerShare: positiveInt(limits.maxEventsPerShare, DISABLED_SHARING_CONFIG.limits.maxEventsPerShare),
      maxActiveSharesFree: positiveInt(limits.maxActiveSharesFree, DISABLED_SHARING_CONFIG.limits.maxActiveSharesFree),
    },
  };
}

export function shouldShowPeopleHub(config: SharingConfig | null | undefined): boolean {
  return config?.sharing.enabled === true;
}

export async function fetchSharingConfig(force = false): Promise<SharingConfig | null> {
  if (!force && cache && Date.now() - cache.at < SHARING_CONFIG_CACHE_MS) return cache.config;
  const store = useStore.getState();
  if (!force && store.sharingConfig && store.sharingConfigFetchedAt && Date.now() - store.sharingConfigFetchedAt < SHARING_CONFIG_CACHE_MS) {
    cache = { at: store.sharingConfigFetchedAt, config: store.sharingConfig };
    return store.sharingConfig;
  }
  const res = await fetchWithTimeout(`${API_BASE}/api/config`, {
    headers: await apiHeadersAsync(),
  }, 12_000);
  if (!res.ok) return null;
  const config = normalizeSharingConfig(await res.json());
  cache = { at: Date.now(), config };
  useStore.getState().setSharingConfig(config, cache.at);
  return config;
}

export function cachedSharingConfig(): SharingConfig | null {
  return cache?.config || null;
}

export const __sharingConfigInternalsForTests = {
  cacheMs: SHARING_CONFIG_CACHE_MS,
  clearCache: () => { cache = null; useStore.getState().setSharingConfig(null, null); },
  primeCache: (config: SharingConfig, at = Date.now()) => {
    cache = { at, config };
    useStore.getState().setSharingConfig(config, at);
  },
};
