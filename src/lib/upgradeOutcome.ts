import { trackAnalyticsEvent } from "./analytics";
import { upgradeIntentOwner } from "./upgradeIntentIdentity";

export type UpgradeFeature = "import" | "calendarSync" | "planner";
type Intent = { id: string; feature: UpgradeFeature; at: number; owner: string; unlocked?: boolean };
const KEY = "fasti-upgrade-intents-v1";
function read(includeAnonymous = false): Intent[] {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(data) ? data.filter((row) => row && (row.owner === upgradeIntentOwner() || includeAnonymous && row.owner === "anonymous") && typeof row.id === "string" && ["import", "calendarSync", "planner"].includes(row.feature) && Number.isFinite(row.at) && Date.now() - row.at >= 0 && Date.now() - row.at < 86400000).slice(-3) : [];
  } catch { return []; }
}
function write(rows: Intent[]) { try { localStorage.setItem(KEY, JSON.stringify(rows)); } catch { /* analytics never blocks a task */ } }
export function startUpgradeIntent(feature: UpgradeFeature): string {
  const rows = read();
  const existing = rows.find((row) => row.feature === feature && !row.unlocked);
  if (existing) return existing.id;
  const intent = { id: crypto.randomUUID(), feature, at: Date.now(), owner: upgradeIntentOwner() };
  write([...rows.filter((row) => row.feature !== feature), intent]);
  trackAnalyticsEvent({ name: "upgrade_intent_started", feature, meta: { intentId: intent.id } });
  return intent.id;
}
export function unlockUpgradeIntent(id?: string) {
  if (!id) return;
  // A purchase may require signing in. Only the exact callback's intent may
  // cross anonymous → signed-in; never transfer another signed-in account.
  const rows = read(true);
  const found = rows.find((row) => row.id === id);
  if (!found || found.unlocked) return;
  write(rows.map((row) => row.id === id ? { ...row, owner: upgradeIntentOwner(), at: Date.now(), unlocked: true } : row));
  trackAnalyticsEvent({ name: "upgrade_intent_unlocked", feature: found.feature, meta: { intentId: id } });
}
export function completeUpgradeIntent(feature: UpgradeFeature) {
  const rows = read();
  const intent = rows.find((row) => row.feature === feature && row.unlocked);
  if (!intent) return;
  write(rows.filter((row) => row.id !== intent.id));
  trackAnalyticsEvent({ name: "upgrade_action_completed", feature, meta: { intentId: intent.id } });
}
