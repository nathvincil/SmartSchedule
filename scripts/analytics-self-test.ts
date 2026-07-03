import assert from "node:assert/strict";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const { buildAnalyticsDashboard } = await import("../server.ts");

function iso(minutesAgo: number): string {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
}

function event(overrides: Record<string, unknown> = {}) {
  return {
    id: `test_${Math.random().toString(36).slice(2)}`,
    name: "screen_view",
    category: "event",
    feature: "app",
    screen: "today",
    target: "",
    path: "/app",
    sessionId: "session_a",
    hasInstallId: true,
    installHash: "install_a",
    subjectHash: "subject_a",
    email: "a@example.com",
    emailHash: "email_a",
    tier: "free",
    authSource: "firebase",
    platform: "ios",
    appVersion: "1.0.0",
    locale: "en-US",
    country: "US",
    timezone: "America/Toronto",
    viewport: "390x844",
    referrer: "",
    userAgentHash: "ua",
    ipHash: "ip_a",
    createdAt: iso(10),
    meta: {},
    ...overrides,
  };
}

const heavyUserEvents = Array.from({ length: 24 }, (_, index) => event({
  id: `heavy_${index}`,
  createdAt: iso(index + 1),
}));

const dashboard = buildAnalyticsDashboard([
  ...heavyUserEvents,
  event({
    id: "owner_excluded",
    email: "essoussena@gmail.com",
    emailHash: "owner_hash",
    sessionId: "owner_session",
    createdAt: iso(1),
  }),
  event({
    id: "paywall_view",
    name: "paywall_view",
    category: "growth",
    feature: "paywall",
    screen: "paywall",
    target: "plus",
    createdAt: iso(2),
  }),
  event({
    id: "paywall_skip",
    name: "paywall_skip",
    category: "growth",
    feature: "paywall",
    screen: "paywall",
    target: "continue_free",
    createdAt: iso(2),
  }),
  event({
    id: "paywall_cancel_string",
    name: "paywall_purchase_error",
    category: "growth",
    feature: "paywall",
    screen: "paywall",
    target: "plus",
    createdAt: iso(2),
    meta: { errorCode: "1", error: "Purchase cancelled" },
  }),
  event({
    id: "paywall_product_error",
    name: "paywall_purchase_error",
    category: "growth",
    feature: "paywall",
    screen: "paywall",
    target: "pro",
    createdAt: iso(2),
    meta: { errorCode: "product_unavailable", error: "The App Store could not find this subscription item.", picked: "pro", interval: "yearly", billingMode: "revenuecat" },
  }),
  event({
    id: "paywall_restore_empty",
    name: "paywall_restore_empty",
    category: "growth",
    feature: "paywall",
    screen: "paywall",
    target: "restore",
    createdAt: iso(2),
  }),
  event({
    id: "paywall_manage_failed",
    name: "paywall_manage_failed",
    category: "growth",
    feature: "paywall",
    screen: "paywall",
    target: "manage_subscription",
    createdAt: iso(2),
  }),
  event({
    id: "review_prompt",
    name: "review_prompt_view",
    category: "growth",
    feature: "review_prompt",
    screen: "review_prompt",
    target: "automatic",
    createdAt: iso(2),
  }),
  event({
    id: "money_entry",
    name: "money_entry_saved",
    category: "feature",
    feature: "money",
    screen: "money",
    target: "create",
    createdAt: iso(2),
  }),
  event({
    id: "anonymous_ios_install",
    sessionId: "session_b",
    hasInstallId: true,
    installHash: "install_b",
    subjectHash: "subject_ip_b",
    email: "",
    emailHash: "",
    authSource: "ip",
    platform: "ios",
    country: "CA",
    timezone: "America/Vancouver",
    ipHash: "ip_b",
    createdAt: iso(2),
  }),
  event({
    id: "anonymous_web_gate",
    sessionId: "session_web_gate",
    hasInstallId: true,
    installHash: "install_web_gate",
    subjectHash: "",
    email: "",
    emailHash: "",
    authSource: "ip",
    platform: "web",
    feature: "web_access_gate",
    screen: "web_access_gate",
    country: "CA",
    timezone: "America/Toronto",
    ipHash: "ip_web_gate",
    createdAt: iso(2),
  }),
  event({
    id: "signed_web_pro",
    sessionId: "session_web_pro",
    hasInstallId: true,
    installHash: "install_web_pro",
    subjectHash: "subject_web_pro",
    email: "web@example.com",
    emailHash: "email_web",
    authSource: "firebase",
    platform: "web",
    tier: "pro",
    feature: "home",
    screen: "home",
    country: "GB",
    timezone: "Europe/London",
    ipHash: "ip_web_pro",
    createdAt: iso(2),
  }),
  event({
    id: "synthetic_smoke",
    sessionId: "codex-smoke-session",
    hasInstallId: true,
    installHash: "install_smoke",
    subjectHash: "subject_smoke",
    email: "",
    emailHash: "",
    authSource: "install",
    platform: "smoke",
    country: "US",
    timezone: "America/New_York",
    createdAt: iso(3),
  }),
  event({
    id: "ip_only",
    sessionId: "session_ip",
    hasInstallId: false,
    installHash: "install_ip_fallback",
    subjectHash: "",
    email: "",
    emailHash: "",
    authSource: "ip",
    platform: "ios",
    country: "FR",
    timezone: "Europe/Paris",
    ipHash: "ip_only",
    createdAt: iso(4),
  }),
], 30);

assert.equal(dashboard.overview.users, 3, "signed-in native, anonymous native, and signed-in web users should count");
assert.equal(dashboard.overview.knownUsers, 2, "signed-in native and signed-in web users should count once");
assert.equal(dashboard.overview.anonymousUsers, 1, "anonymous install should be counted once");
assert.equal(dashboard.overview.events, 35, "owner, synthetic smoke, and anonymous web-gate traffic are excluded");
assert.deepEqual(dashboard.breakdowns.platforms, [
  { label: "ios", count: 2 },
  { label: "web", count: 1 },
]);
assert.deepEqual(dashboard.breakdowns.countries, [
  { label: "CA", count: 1 },
  { label: "GB", count: 1 },
  { label: "US", count: 1 },
]);
assert.equal(dashboard.users.find((user) => user.email === "a@example.com")?.events, 32);
assert.equal(dashboard.users.some((user) => user.id === "install:install_web_gate"), false);
assert.equal(dashboard.breakdowns.features.some((item) => item.label === "web_access_gate"), false);
assert.equal(dashboard.users.some((user) => user.email === "essoussena@gmail.com"), false);
assert.equal(dashboard.users.some((user) => user.platform === "smoke"), false);
assert.equal(dashboard.users.some((user) => user.country === "FR"), false);
assert.deepEqual(dashboard.funnels.paywall.views, { events: 1, users: 1 });
assert.deepEqual(dashboard.funnels.paywall.skips, { events: 1, users: 1 });
assert.deepEqual(dashboard.funnels.paywall.purchasesCancelled, { events: 1, users: 1 });
assert.deepEqual(dashboard.funnels.paywall.restoreEmpty, { events: 1, users: 1 });
assert.deepEqual(dashboard.funnels.paywall.errors, { events: 2, users: 1 });
assert.equal(dashboard.funnels.paywall.latestErrors.length, 2);
assert.equal(dashboard.funnels.paywall.latestErrors.some((event) => event.errorCode === "product_unavailable"), true);
assert.deepEqual(dashboard.funnels.reviewPrompt.views, { events: 1, users: 1 });
assert.deepEqual(dashboard.funnels.growthSignals.moneyEntriesSaved, { events: 1, users: 1 });

console.log("analytics self-test passed");
process.exit(0);
