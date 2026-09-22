/**
 * Generates web/portal-fixture.mock.json — a realistic fake dashboard payload
 * for previewing the admin analytics UI locally without production data:
 *
 *   npm run portal:fixture
 *   npx serve web   (or any static server)
 *   open http://localhost:3000/portal.html?role=admin&mockdash=1
 *
 * The fixture is gitignored and excluded from Firebase hosting deploys.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { buildSubscriptionOutcomes, type SubscriptionOutcomeEvent } from "../src/lib/subscriptionOutcomes";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const { buildAnalyticsDashboard, buildRevenueSummary, buildAdminFinanceSnapshot, buildAlerts, classifyAnalyticsEnvironments } = await import("../server.ts");

const now = Date.now();
const DAY = 86_400_000;
const iso = (daysAgo: number, hourOffset = 12) => new Date(now - daysAgo * DAY + (hourOffset - 12) * 3_600_000).toISOString();

let seq = 0;
function event(overrides: Record<string, unknown> = {}) {
  seq += 1;
  return {
    id: `fx_${seq}`,
    name: "screen_view",
    category: "event",
    feature: "app",
    screen: "today",
    target: "",
    path: "/app",
    sessionId: `session_${seq}`,
    hasInstallId: true,
    installHash: "install_x",
    subjectHash: "",
    email: "",
    emailHash: "",
    tier: "free",
    authSource: "install",
    platform: "ios",
    appVersion: "1.6.2 (37)",
    appMarketingVersion: "1.6.2",
    appBuild: "37",
    locale: "en-CA",
    country: "CA",
    timezone: "America/Toronto",
    viewport: "390x844",
    referrer: "",
    userAgentHash: "ua",
    ipHash: `ip_${seq}`,
    createdAt: iso(1),
    meta: {},
    ...overrides,
  };
}

const events: Record<string, unknown>[] = [];
const pick = <T,>(arr: T[], i: number) => arr[i % arr.length];

// ~36 users over 45 days with varied journeys
for (let u = 0; u < 36; u++) {
  const firstDay = 44 - u; // staggered signups, oldest first (left-censor guard: day 44/43 users get censored)
  const install = `install_u${u}`;
  const email = u % 3 === 0 ? `user${u}@example.com` : "";
  const tier = u === 2 || u === 11 ? "plus" : u === 5 ? "pro" : "free";
  const base = { installHash: install, subjectHash: email ? `subject_u${u}` : "", email, emailHash: email ? `eh_u${u}` : "", tier, authSource: email ? "firebase" : "install", sessionId: `s_u${u}_0` };
  const utm = u % 6 === 0 ? { utm_source: "instagram", utm_medium: "social" } : u % 7 === 0 ? { utm_source: "tiktok", utm_medium: "social" } : {};
  events.push(event({ ...base, name: "app_open", category: "lifecycle", createdAt: iso(firstDay, 9), meta: utm }));
  // ~75% complete onboarding
  if (u % 4 !== 3) events.push(event({ ...base, name: "onboarding_complete", category: "growth", createdAt: iso(firstDay, 10), meta: utm }));
  // ~55% reach first value within 72h
  if (u % 9 !== 2 && u % 4 !== 3 && u % 5 !== 4) {
    events.push(event({ ...base, name: "event_created", category: "feature", feature: "calendar", createdAt: iso(firstDay, 11) }));
  }
  // some import journeys, a few stuck
  if (u % 5 === 0) {
    events.push(event({ ...base, name: "import_started", category: "growth", feature: "import", createdAt: iso(firstDay, 13) }));
    if (u % 10 !== 5) events.push(event({ ...base, name: "import_ready", category: "growth", feature: "import", createdAt: iso(firstDay, 14) }));
  }
  // returns on later days (more for payers / low u)
  const returnDays = u % 3 === 0 ? [1, 2, 7, 14] : u % 3 === 1 ? [1, 7] : [];
  for (const rd of returnDays) {
    const day = firstDay - rd;
    if (day < 0) continue;
    events.push(event({ ...base, sessionId: `s_u${u}_${rd}`, name: "app_open", category: "lifecycle", createdAt: iso(day, 19) }));
    if (u % 2 === 0) events.push(event({ ...base, sessionId: `s_u${u}_${rd}`, name: pick(["event_saved", "money_entry_saved", "workspace_item_saved", "event_tasks_saved"], u + rd), category: "feature", feature: pick(["calendar", "money", "workspace", "tasks"], u + rd), createdAt: iso(day, 20) }));
  }
}
// payer gone quiet: plus user (u=11) last seen 10 days ago is covered above (no recent returns)
// faded regular: user with many active days then silence
for (let d = 40; d > 20; d -= 3) events.push(event({ installHash: "install_faded", tier: "free", sessionId: `s_faded_${d}`, name: "app_open", category: "lifecycle", createdAt: iso(d) }));

// paywall traffic in the last 2 weeks
for (let i = 0; i < 24; i++) {
  const install = `install_u${(i * 3) % 36}`;
  const day = 1 + (i % 13);
  const plan = i % 4 === 0 ? "pro" : "plus";
  const interval = i % 3 === 0 ? "yearly" : "monthly";
  const base = { installHash: install, sessionId: `pw_${i}`, category: "growth", feature: "paywall", screen: "paywall", createdAt: iso(day, 18), meta: { picked: plan, interval, billingMode: "revenuecat", tier: "free" } };
  events.push(event({ ...base, name: "paywall_view", target: plan }));
  if (i % 5 === 4) events.push(event({ ...base, name: "paywall_skip", target: "continue_free" }));
  if (i % 3 === 0) {
    events.push(event({ ...base, name: "paywall_cta_click", target: plan }));
    events.push(event({ ...base, name: "paywall_purchase_start", target: plan }));
    if (i % 6 === 0) events.push(event({ ...base, name: "paywall_purchase_success", target: plan }));
    else if (i === 3) events.push(event({ ...base, name: "paywall_purchase_error", target: plan, meta: { ...base.meta, errorCode: "product_unavailable", error: "The App Store could not find this subscription item." } }));
    else if (i === 9) events.push(event({ ...base, name: "paywall_purchase_error", target: plan, meta: { ...base.meta, errorCode: "network", error: "Network unavailable during purchase." } }));
  }
}

// review prompt + misc growth
events.push(event({ installHash: "install_u0", name: "review_prompt_view", category: "growth", feature: "review_prompt", createdAt: iso(3) }));
events.push(event({ installHash: "install_u0", name: "review_prompt_requested", category: "growth", feature: "review_prompt", createdAt: iso(3) }));

// Server-authenticated upload receipts. Repeated uploads from the same account
// deliberately share identity so the dashboard exercises people vs upload counts.
events.push(event({
  id: "fx_upload_alex_1",
  name: "schedule_upload_received",
  category: "growth",
  feature: "import",
  screen: "import",
  target: "schedule",
  subjectHash: "subject_upload_alex",
  email: "alex@example.com",
  emailHash: "email_upload_alex",
  authSource: "firebase",
  platform: "ios",
  createdAt: iso(2, 10),
  meta: { status: "done", mode: "schedule", sourceKind: "file", durable: true, identifiedAccount: true },
}));
events.push(event({
  id: "fx_upload_alex_2",
  name: "schedule_upload_received",
  category: "growth",
  feature: "import",
  screen: "import",
  target: "syllabus",
  subjectHash: "subject_upload_alex",
  email: "alex@example.com",
  emailHash: "email_upload_alex",
  authSource: "firebase",
  platform: "web",
  createdAt: iso(1, 14),
  meta: { status: "done", mode: "syllabus", sourceKind: "file", durable: true, identifiedAccount: true },
}));
events.push(event({
  id: "fx_upload_anonymous",
  name: "schedule_upload_received",
  category: "growth",
  feature: "import",
  screen: "import",
  target: "schedule",
  installHash: "install_upload_anonymous",
  subjectHash: "subject_upload_anonymous",
  email: "",
  emailHash: "",
  authSource: "install",
  platform: "android",
  createdAt: iso(1, 9),
  meta: { status: "processing", mode: "schedule", sourceKind: "file", durable: true, identifiedAccount: false },
}));

// marketing site traffic
for (let i = 0; i < 60; i++) {
  const source = i % 4 === 0 ? { utm_source: "instagram", utm_medium: "social" } : i % 5 === 0 ? { utm_source: "tiktok", utm_medium: "social" } : {};
  const day = i % 20;
  const sid = `site_${i}`;
  events.push(event({ name: "site_page_view", category: "site", feature: "marketing", screen: "marketing", platform: "web", authSource: "ip", installHash: "", hasInstallId: false, sessionId: sid, path: i % 3 === 0 ? "/android-beta" : "/", createdAt: iso(day, 15), meta: source, ipHash: `sip_${i}` }));
  if (i % 4 === 0) events.push(event({ name: "site_cta_click", category: "site", feature: "marketing", screen: "marketing", platform: "web", authSource: "ip", installHash: "", hasInstallId: false, sessionId: sid, target: "hero_download", createdAt: iso(day, 15), meta: source, ipHash: `sip_${i}` }));
}

const entitlement = (overrides: Record<string, unknown> = {}) => ({
  id: `rc_${Math.random().toString(36).slice(2)}`,
  appUserIdHash: `rcu_${Math.random().toString(36).slice(2)}`,
  tier: "plus" as const,
  productId: "fasti_plus_monthly",
  store: "app_store",
  environment: "SANDBOX",
  expiresAt: new Date(now + 20 * DAY).toISOString(),
  source: "revenuecat" as const,
  lastEventType: "INITIAL_PURCHASE",
  updatedAt: new Date(now - 2 * DAY).toISOString(),
  ...overrides,
});
const entitlements = [
  entitlement({ environment: "PRODUCTION", appUserIdHash: "rcu_prod_plus" }),
  entitlement({ environment: "PRODUCTION", appUserIdHash: "rcu_prod_pro", tier: "pro", productId: "fasti_pro_yearly", expiresAt: new Date(now + 200 * DAY).toISOString() }),
  entitlement({ environment: "PRODUCTION", appUserIdHash: "rcu_prod_cancel", lastEventType: "CANCELLATION", expiresAt: new Date(now + 8 * DAY).toISOString() }),
  entitlement({ appUserIdHash: "rcu_sb_1" }),
  entitlement({ appUserIdHash: "rcu_sb_2", tier: "pro", productId: "fasti_pro_monthly" }),
  entitlement({ appUserIdHash: "rcu_sb_3", expiresAt: new Date(now - 1 * DAY).toISOString(), lastEventType: "EXPIRATION" }),
];

// Wire a few installs to their RevenueCat identity so the sandbox/real classifier
// has something to join, and hand-tag a couple of anonymous testers.
// Map RECENT installs (firstDay = 44 - u, so high u = within the 30-day window)
// so the segment split is visible in the default view.
const rcByInstall: Record<string, string> = {
  install_u33: "rcu_prod_pro",  // real Pro payer (PRODUCTION join)
  install_u30: "rcu_sb_1",      // sandbox tester (SANDBOX join)
  install_u35: "rcu_sb_2",      // sandbox tester (SANDBOX join)
};
for (const e of events) {
  const rc = rcByInstall[String((e as any).installHash)];
  if (rc) (e as any).rcUserHash = rc;
  // every 9th install is a client-tagged sandbox tester with no entitlement at all
  if (/^install_u(\d+)$/.test(String((e as any).installHash)) && Number(String((e as any).installHash).slice(9)) % 9 === 4) {
    (e as any).environment = "sandbox";
  }
}

const classifier = classifyAnalyticsEnvironments(events as any, entitlements as any);
const revenue = buildRevenueSummary(entitlements as any, [], now, new Date(now - 30 * DAY).toISOString());
// Synthetic lifecycle history exercises mature, pending, cancellation and
// missing-data states independently of the older entitlement snapshots.
const fixtureTrial = (id: string, ago: number): SubscriptionOutcomeEvent => ({ id, userIds: [id], transaction: id, type: "INITIAL_PURCHASE", environment: "PRODUCTION", at: now - ago * DAY, purchasedAt: now - ago * DAY, expiresAt: now - (ago - 7) * DAY, period: "TRIAL", trialConversion: false, cancelReason: "", price: 0 });
const lifecycle = [fixtureTrial("trial-paid", 12), fixtureTrial("trial-cancelled", 12), fixtureTrial("trial-pending", 2)];
lifecycle.push({ ...lifecycle[0], id: "renewed", type: "RENEWAL", at: now - 5 * DAY, period: "NORMAL", trialConversion: true, price: 4.99 });
lifecycle.push({ ...lifecycle[1], id: "cancelled", type: "CANCELLATION", at: now - 11.5 * DAY, cancelReason: "UNSUBSCRIBE" });
revenue.subscriptionOutcomes = { ...buildSubscriptionOutcomes(lifecycle, now - 30 * DAY, now), available: true, truncated: false };
const webDir = join(dirname(fileURLToPath(import.meta.url)), "..", "web");

// One fixture per segment/platform so the preview toggle re-fetches faithful
// data (mockApi in portal.js picks the file by ?segment=&platform=).
for (const segment of ["real", "sandbox", "all"] as const) {
  for (const platform of ["all", "android", "ios", "web"] as const) {
    const dashboard = buildAnalyticsDashboard(events as any, 30, {
      truncated: false,
      segment,
      platform,
      envOf: classifier.ofEvent,
      envOfKey: classifier.ofKey,
    });
    dashboard.revenue = revenue;
    dashboard.finance = buildAdminFinanceSnapshot({ config: undefined as any, expenses: [], updatedAt: new Date(now).toISOString() }, dashboard, now);
    dashboard.alerts = buildAlerts(dashboard, revenue);
    const base = segment === "real" ? "portal-fixture" : `portal-fixture.${segment}`;
    const file = `/${base}${platform === "all" ? "" : `.${platform}`}.mock.json`.slice(1);
    writeFileSync(join(webDir, file), JSON.stringify(dashboard, null, 1));
    console.log(`  ${segment.padEnd(7)} ${platform.padEnd(7)} → ${file} (users: ${dashboard.users.length}, real ${dashboard.segments.real.users} / sandbox ${dashboard.segments.sandbox.users} / unknown ${dashboard.segments.unknown.users})`);
  }
}
console.log(`fixtures written to ${webDir} — events: ${events.length}, MRR: CA$${revenue.estMrr}, payers: ${revenue.productionActive}`);
process.exit(0);
