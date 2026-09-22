import { ALL_ACCENTS, ACCENT_META, type Accent } from "./tiers";
import { apiHeaders } from "./ai";
import { API_BASE, fetchWithTimeout } from "./apiBase";
import type { WhatsNewDestination, WhatsNewItem } from "./whatsNew";

const VALID_TABS = new Set<WhatsNewDestination["tab"]>([
  "home", "calendar", "assistant", "settings", "courses", "money", "people",
]);
const VALID_SETTINGS_FOCUSES = new Set<NonNullable<WhatsNewDestination["settingsFocus"]>>(["themes", "widgets"]);

function cleanText(value: unknown, max: number): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function finiteNumber(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function isAccent(value: unknown): value is Accent {
  return typeof value === "string" && (ALL_ACCENTS as readonly string[]).includes(value);
}

function safeDestination(value: unknown, visualTheme?: Accent): WhatsNewDestination {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const tab = VALID_TABS.has(raw.tab as WhatsNewDestination["tab"]) ? raw.tab as WhatsNewDestination["tab"] : "home";
  const destination: WhatsNewDestination = { tab };
  if (tab !== "settings") return destination;
  const settingsSection = cleanText(raw.settingsSection, 80);
  const settingsFocus = VALID_SETTINGS_FOCUSES.has(raw.settingsFocus as NonNullable<WhatsNewDestination["settingsFocus"]>)
    ? raw.settingsFocus as NonNullable<WhatsNewDestination["settingsFocus"]>
    : undefined;
  if (settingsSection) destination.settingsSection = settingsSection;
  if (settingsFocus) destination.settingsFocus = settingsFocus;
  if (isAccent(raw.settingsTheme)) destination.settingsTheme = raw.settingsTheme;
  else if (visualTheme) destination.settingsTheme = visualTheme;
  return destination;
}

/** Validate the server response at the client boundary. Remote content is
 * admin-authored, but it is still untrusted network data and must never be able
 * to crash the discovery sheet or navigate to an arbitrary URL. */
export function parseRemoteWhatsNewItem(value: unknown): WhatsNewItem | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const id = cleanText(raw.id, 120);
  const kind = raw.kind === "theme" || raw.kind === "deal" || raw.kind === "new" ? raw.kind : null;
  const publishedAt = finiteNumber(raw.publishedAt);
  if (!id || !kind || publishedAt == null || publishedAt <= 0) return null;
  const visualTheme = isAccent(raw.visualTheme) ? raw.visualTheme : undefined;
  const fallbackAccent = visualTheme ? ACCENT_META[visualTheme].colors[0] : "#8b5cf6";
  const accentRaw = cleanText(raw.accent, 32);
  const accent = /^#[0-9a-f]{6}$/i.test(accentRaw) ? accentRaw : fallbackAccent;
  const expiresAt = finiteNumber(raw.expiresAt);
  return {
    id,
    kind,
    publishedAt,
    ...(expiresAt != null && expiresAt > publishedAt ? { expiresAt } : {}),
    title: cleanText(raw.title, 120) || "What's new",
    body: cleanText(raw.body, 320),
    action: cleanText(raw.action, 80) || "Explore",
    destination: safeDestination(raw.destination, visualTheme),
    accent,
    ...(visualTheme ? { visualTheme } : {}),
    ...(raw.isDailyTheme === true ? { isDailyTheme: true } : {}),
  };
}

export async function fetchRemoteWhatsNew(): Promise<WhatsNewItem[]> {
  const response = await fetchWithTimeout(`${API_BASE}/api/whats-new`, {
    headers: apiHeaders(),
  }, 8_000);
  if (!response.ok) throw new Error(`What's New request failed (${response.status})`);
  const payload = await response.json() as { items?: unknown };
  if (!Array.isArray(payload?.items)) return [];
  return payload.items
    .map(parseRemoteWhatsNewItem)
    .filter((item): item is WhatsNewItem => item !== null)
    .sort((a, b) => b.publishedAt - a.publishedAt);
}
