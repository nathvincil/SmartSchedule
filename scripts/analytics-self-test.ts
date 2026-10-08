import assert from "node:assert/strict";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  buildAnalyticsDashboard,
  buildTrackingHealth,
  buildScheduleUploadSummary,
  scheduleUploadAnalyticsEventId,
  subscriptionOutcomeFromWebhook,
} = await import("../server.ts");

const webhook = { id: "fixture-webhook", product_id: "fasti_plus_monthly", app_user_id: "fixture-user", original_app_user_id: "fixture-anonymous", aliases: ["fixture-user", "fixture-alias"], store: "APP_STORE", original_transaction_id: "fixture-transaction", event_timestamp_ms: Date.now(), purchased_at_ms: Date.now() - 1000, expiration_at_ms: Date.now() + 86400000, environment: "PRODUCTION", period_type: "TRIAL", price: 0 };
const receipt = subscriptionOutcomeFromWebhook(webhook, "INITIAL_PURCHASE")!;
assert.ok(receipt);
assert.equal(receipt.userIds.length, 3, "account aliases are preserved as hashes");
assert.equal(receipt.price, 0, "zero-price trials are valid lifecycle records");
assert.equal(receipt.id, subscriptionOutcomeFromWebhook(webhook, "INITIAL_PURCHASE")!.id, "webhook retries use the same document");
assert.equal(receipt.transaction, subscriptionOutcomeFromWebhook({ ...webhook, id: "renewal", app_user_id: "fixture-alias" }, "RENEWAL")!.transaction);
assert.notEqual(receipt.transaction, subscriptionOutcomeFromWebhook({ ...webhook, store: "PLAY_STORE" }, "INITIAL_PURCHASE")!.transaction);
assert.ok(!JSON.stringify(receipt).includes("fixture-user"));
assert.ok(!JSON.stringify(receipt).includes("fixture-transaction"));
assert.equal(subscriptionOutcomeFromWebhook({ ...webhook, id: undefined }, "INITIAL_PURCHASE"), null);
assert.equal(subscriptionOutcomeFromWebhook({ ...webhook, product_id: "theme_pack" }, "NON_RENEWING_PURCHASE"), null);
assert.equal(subscriptionOutcomeFromWebhook({ ...webhook, event_timestamp_ms: "invalid" }, "INITIAL_PURCHASE"), null);
assert.equal(subscriptionOutcomeFromWebhook({ ...webhook, environment: "SANDBOX" }, "INITIAL_PURCHASE")!.environment, "SANDBOX");

function iso(minutesAgo: number): string {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
}

function secondsAgo(seconds: number): string {
  return new Date(Date.now() - seconds * 1_000).toISOString();
}

function daysAgo(days: number, minutes = 0): string {
  return new Date(Date.now() - days * 86_400_000 - minutes * 60_000).toISOString();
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
    appMarketingVersion: "1.0.0",
    appBuild: "1",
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

assert.equal(
  scheduleUploadAnalyticsEventId("same-job"),
  scheduleUploadAnalyticsEventId("same-job"),
  "a retry of the same upload job must address the same analytics record",
);
assert.notEqual(
  scheduleUploadAnalyticsEventId("same-job"),
  scheduleUploadAnalyticsEventId("another-job"),
  "different upload jobs must not share an analytics record",
);

const uploadEvents = [
  event({
    id: "upload_alice_done",
    name: "schedule_upload_received",
    email: "alice@example.com",
    subjectHash: "alice_subject",
    installHash: "alice_install",
    createdAt: iso(5),
    meta: { status: "done", mode: "schedule", sourceKind: "file", identifiedAccount: true },
  }),
  event({
    id: "upload_alice_failed",
    name: "schedule_upload_received",
    email: "alice@example.com",
    subjectHash: "alice_subject",
    installHash: "alice_install",
    createdAt: iso(4),
    meta: { status: "error", mode: "syllabus", sourceKind: "file", identifiedAccount: true },
  }),
  event({
    id: "upload_anonymous_processing",
    name: "schedule_upload_received",
    email: "",
    authSource: "install",
    subjectHash: "anonymous_subject",
    installHash: "anonymous_install",
    createdAt: iso(3),
    meta: { status: "processing", mode: "schedule", sourceKind: "text", identifiedAccount: false },
  }),
];
const uploadSummary = buildScheduleUploadSummary(uploadEvents as any);
assert.equal(uploadSummary.uploads, 3);
assert.equal(uploadSummary.uniqueUploaders, 2);
assert.equal(uploadSummary.identifiedUploaders, 1);
assert.equal(uploadSummary.anonymousUploaders, 1);
assert.equal(uploadSummary.completed, 1);
assert.equal(uploadSummary.failed, 1);
assert.equal(uploadSummary.processing, 1);
assert.equal(uploadSummary.queueFallbacks, 0);
assert.equal(uploadSummary.recoveredFallbacks, 0);
assert.equal(uploadSummary.uploaders.find((row) => row.email === "alice@example.com")?.uploads, 2);

const historicalQueueFallback = [
  event({
    id: "upload_queue_handoff_failed",
    name: "schedule_upload_received",
    feature: "import",
    screen: "import",
    createdAt: secondsAgo(20),
    meta: { status: "error", mode: "schedule", sourceKind: "file", durable: true, identifiedAccount: true },
  }),
  event({
    id: "upload_direct_fallback_done",
    name: "schedule_upload_received",
    feature: "import",
    screen: "import",
    createdAt: secondsAgo(18),
    meta: { status: "done", mode: "schedule", sourceKind: "file", durable: false, identifiedAccount: true },
  }),
];
const historicalFallbackSummary = buildScheduleUploadSummary(historicalQueueFallback as any);
assert.equal(historicalFallbackSummary.uploads, 1, "a historical queue failure and its direct fallback must count once");
assert.equal(historicalFallbackSummary.completed, 1);
assert.equal(historicalFallbackSummary.failed, 0, "a recovered infrastructure fallback is not a user-facing failure");
assert.equal(historicalFallbackSummary.queueFallbacks, 1);
assert.equal(historicalFallbackSummary.recoveredFallbacks, 1);
assert.equal(historicalFallbackSummary.uploaders[0]?.uploads, 1);
assert.equal(historicalFallbackSummary.uploaders[0]?.recoveredFallbacks, 1);

const laterManualRetrySummary = buildScheduleUploadSummary([
  event({
    id: "upload_real_failure",
    name: "schedule_upload_received",
    createdAt: iso(3),
    meta: { status: "error", mode: "schedule", sourceKind: "file", durable: true, identifiedAccount: true },
  }),
  event({
    id: "upload_later_manual_retry",
    name: "schedule_upload_received",
    createdAt: iso(2),
    meta: { status: "done", mode: "schedule", sourceKind: "file", durable: false, identifiedAccount: true },
  }),
] as any);
assert.equal(laterManualRetrySummary.uploads, 2, "a later retry remains a separate attempt");
assert.equal(laterManualRetrySummary.completed, 1);
assert.equal(laterManualRetrySummary.failed, 1);
assert.equal(laterManualRetrySummary.queueFallbacks, 0);

const explicitFallbackSummary = buildScheduleUploadSummary([
  event({
    id: "upload_single_receipt_fallback",
    name: "schedule_upload_received",
    createdAt: iso(2),
    meta: { status: "done", mode: "schedule", sourceKind: "file", durable: false, queueFallback: true, identifiedAccount: true },
  }),
] as any);
assert.equal(explicitFallbackSummary.uploads, 1, "new clients preserve one receipt throughout fallback");
assert.equal(explicitFallbackSummary.completed, 1);
assert.equal(explicitFallbackSummary.failed, 0);
assert.equal(explicitFallbackSummary.queueFallbacks, 1);
assert.equal(explicitFallbackSummary.recoveredFallbacks, 1);

const fallbackDashboard = buildAnalyticsDashboard(historicalQueueFallback as any, 30);
assert.equal(fallbackDashboard.scheduleUploads.uploads, 1);
assert.equal(fallbackDashboard.funnels.growthSignals.importsStarted.events, 1);
assert.equal(fallbackDashboard.funnels.growthSignals.importsReady.events, 1);
assert.equal(fallbackDashboard.productMetrics.periods.monthly.uploads, 1);
assert.equal(
  fallbackDashboard.productMetrics.featureUsage.features.find((row) => row.key === "import")?.events,
  1,
  "feature usage must not retain the duplicate failed queue receipt",
);

const uploadDashboard = buildAnalyticsDashboard([
  ...uploadEvents,
  event({
    id: "upload_internal_owner",
    name: "schedule_upload_received",
    email: "essoussena@gmail.com",
    subjectHash: "internal_subject",
    installHash: "internal_install",
    meta: { status: "done", mode: "schedule", sourceKind: "file", identifiedAccount: true },
  }),
] as any, 30);
assert.equal(uploadDashboard.scheduleUploads.uploads, 3, "internal owner uploads must stay excluded");
assert.equal(uploadDashboard.funnels.growthSignals.importsStarted.events, 3, "authoritative server uploads replace client starts");
assert.equal(uploadDashboard.funnels.growthSignals.importsReady.events, 1, "completed server uploads are authoritative");
assert.equal(uploadDashboard.importCompletion.num, 1);
assert.equal(uploadDashboard.importCompletion.den, 2);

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
    installHash: "owner_install",
    subjectHash: "owner_subject",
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
    id: "anonymous_web_trial",
    name: "app_open",
    category: "lifecycle",
    sessionId: "session_web_trial",
    hasInstallId: true,
    installHash: "install_web_trial",
    subjectHash: "",
    email: "",
    emailHash: "",
    authSource: "ip",
    platform: "web",
    feature: "app",
    screen: "home",
    country: "CA",
    timezone: "America/Toronto",
    ipHash: "ip_web_trial",
    createdAt: iso(2),
  }),
  event({
    id: "anonymous_web_ip_only",
    sessionId: "session_web_ip_only",
    hasInstallId: false,
    installHash: "install_web_ip_fallback",
    subjectHash: "",
    email: "",
    emailHash: "",
    authSource: "ip",
    platform: "web",
    country: "CA",
    timezone: "America/Toronto",
    ipHash: "ip_web_only",
    createdAt: iso(2),
  }),
  event({
    id: "marketing_site_view",
    name: "site_page_view",
    category: "site",
    sessionId: "session_marketing_site",
    hasInstallId: true,
    installHash: "install_marketing_site",
    subjectHash: "subject_marketing_site",
    email: "visitor@example.com",
    emailHash: "email_marketing_site",
    authSource: "firebase",
    platform: "web",
    feature: "marketing",
    screen: "marketing",
    path: "/pricing",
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

assert.equal(dashboard.overview.users, 4, "signed-in and stable anonymous product users should count on native and Web");
assert.equal(dashboard.overview.knownUsers, 2, "signed-in native and signed-in web users should count once");
assert.equal(dashboard.overview.anonymousUsers, 2, "stable anonymous native and Web installs should count once");
assert.equal(dashboard.overview.events, 36, "owner, synthetic smoke, marketing-site, and IP-only Web traffic are excluded");
assert.deepEqual(dashboard.breakdowns.platforms, [
  { label: "ios", count: 2 },
  { label: "web", count: 2 },
]);
assert.deepEqual(dashboard.breakdowns.countries, [
  { label: "CA", count: 2 },
  { label: "GB", count: 1 },
  { label: "US", count: 1 },
]);
assert.equal(dashboard.users.find((user) => user.email === "a@example.com")?.events, 32);
assert.equal(dashboard.users.some((user) => user.id === "install:install_web_trial"), true);
assert.equal(dashboard.users.some((user) => user.id === "install:install_web_ip_fallback"), false);
assert.equal(dashboard.users.some((user) => user.email === "visitor@example.com"), false);
assert.equal(dashboard.site.overview.pageViews, 1, "marketing Web signals stay in the separate site aggregate");
assert.equal(dashboard.users.some((user) => user.email === "essoussena@gmail.com"), false);
assert.equal(dashboard.users.some((user) => user.platform === "smoke"), false);
assert.equal(dashboard.users.some((user) => user.country === "FR"), false);
assert.deepEqual(dashboard.funnels.paywall.views, { events: 1, users: 1 });
assert.deepEqual(dashboard.funnels.paywall.skips, { events: 1, users: 1 });
assert.deepEqual(dashboard.funnels.paywall.purchasesCancelled, { events: 1, users: 1 });
assert.deepEqual(dashboard.funnels.paywall.restoreEmpty, { events: 1, users: 1 });
assert.deepEqual(dashboard.funnels.paywall.errors, { events: 1, users: 1 });
assert.equal(dashboard.funnels.paywall.latestErrors.length, 2);
assert.equal(dashboard.funnels.paywall.latestErrors.some((event) => event.errorCode === "product_unavailable"), true);
assert.equal(dashboard.funnels.paywall.latestErrors.some((event) => event.errorCode === "manage_subscription_failed"), true);
assert.deepEqual(dashboard.funnels.reviewPrompt.views, { events: 1, users: 1 });
assert.deepEqual(dashboard.funnels.growthSignals.moneyEntriesSaved, { events: 1, users: 1 });

// ── decision layer ────────────────────────────────────────────────────────────
assert.equal(dashboard.coverage.truncated, false, "coverage should not be truncated");
assert.ok(dashboard.coverage.days >= 1, "coverage days should be at least 1");
assert.ok(Array.isArray(dashboard.dataNotes) && dashboard.dataNotes.length >= 3, "dataNotes should always ship");
assert.equal(dashboard.paywallFunnel.steps.find((step) => step.key === "viewed")?.users, 1);
const viewToCta = dashboard.paywallFunnel.rates.find((rate) => rate.from === "viewed");
assert.equal(viewToCta?.rate, null, "paywall rate must be withheld below the n>=20 gate");
assert.equal(viewToCta?.insufficientN, true, "paywall rate below gate must be flagged insufficient");
assert.equal(dashboard.paywallFunnel.skip.rate, null, "skip rate must be gated at tiny n");
assert.equal(dashboard.paywallFunnel.frictions.topErrorCodes.some((row) => row.code === "product_unavailable"), true);
assert.equal(dashboard.paywallFunnel.successEventCount, 0);
assert.equal(dashboard.verdict.activated.insufficientN, true, "activation % must be gated below n=10");
assert.equal(dashboard.tierUsage.length, 3, "tierUsage covers free/plus/pro");
const moneyFamily = dashboard.tierUsage.find((row) => row.tier === "free")?.families.find((family) => family.family === "money");
assert.equal(moneyFamily?.users, 1, "one free user saved a money entry");
assert.equal(dashboard.users.find((user) => user.email === "web@example.com")?.tier, "pro", "user rows carry latest observed tier");
assert.ok(dashboard.review.prompted === 1, "review prompt view counted");
assert.ok(dashboard.trackingHealth, "dashboard exposes tracking health");
assert.equal(dashboard.trackingHealth.unknownEvents, 0, "current fixture event names are fully mapped");
assert.equal(dashboard.trackingHealth.legacyEvents, 0, "current fixture has no legacy billing events");
assert.ok(dashboard.trackingHealth.identityCoveragePct! >= 90, "qualified product events retain stable identity coverage");
assert.ok(dashboard.tierUsage.some((tier) => tier.families.some((family) => family.family === "study")), "study replaces the retired workspace label in admin taxonomy");

const cutoffDashboard = buildAnalyticsDashboard([
  event({ id: "cutoff_inside", email: "cutoff@example.com", emailHash: "cutoff", subjectHash: "cutoff", installHash: "cutoff", createdAt: "2026-10-05T17:00:00.000Z" }),
  event({ id: "cutoff_end_of_day", email: "cutoff@example.com", emailHash: "cutoff", subjectHash: "cutoff", installHash: "cutoff", createdAt: "2026-10-06T03:59:59.000Z" }),
  event({ id: "cutoff_future", email: "future@example.com", emailHash: "future", subjectHash: "future", installHash: "future", createdAt: "2026-10-06T04:00:00.000Z" }),
], 14, { segment: "all", throughDay: "2026-10-05" });
assert.equal(cutoffDashboard.throughDay, "2026-10-05", "report cutoff is an explicit Toronto calendar day");
assert.equal(cutoffDashboard.rangeStartDay, "2026-09-22", "14-day range includes exactly 14 calendar dates");
assert.equal(cutoffDashboard.overview.events, 2, "events after the local cutoff are excluded while cutoff-day late events remain included");
assert.equal(cutoffDashboard.overview.users, 1, "post-cutoff identities cannot affect report counts");

const onboardingCatalog = buildTrackingHealth([
  ...["onboarding_feature_page_completed", "onboarding_feature_pages_skipped", "onboarding_preview_date_selected", "onboarding_preview_view_changed"]
    .map((name, index) => event({ id: `catalog_${index}`, name })),
], { uploads: 0, processing: 0, queueFallbacks: 0 });
assert.equal(onboardingCatalog.unknownEvents, 0, "all currently emitted onboarding/preview events are mapped in tracking health");

const sourceConsistency = buildAnalyticsDashboard([
  event({ id: "site_first_touch", name: "site_page_view", category: "site", feature: "marketing", sessionId: "site_session", email: "", subjectHash: "", installHash: "", hasInstallId: false, meta: { firstTouchedAt: "2026-10-01T00:00:00Z", firstLanding: "/", first_utm_source: "search", first_utm_medium: "organic", first_utm_campaign: "fall", utm_source: "retarget", utm_medium: "paid", utm_campaign: "later" } }),
  event({ id: "site_cta_click_a", name: "site_cta_click", category: "site", feature: "marketing", sessionId: "site_session", email: "", subjectHash: "", installHash: "", hasInstallId: false, meta: { firstTouchedAt: "2026-10-01T00:00:00Z", first_utm_source: "search", first_utm_medium: "organic", utm_source: "retarget", utm_medium: "paid" } }),
  event({ id: "site_cta_click_b", name: "site_cta_click", category: "site", feature: "marketing", sessionId: "site_session", email: "", subjectHash: "", installHash: "", hasInstallId: false, meta: { firstTouchedAt: "2026-10-01T00:00:00Z", first_utm_source: "search", first_utm_medium: "organic", utm_source: "retarget", utm_medium: "paid" } }),
  event({ id: "site_direct_first", name: "site_visit", category: "site", feature: "marketing", sessionId: "direct_session", email: "", subjectHash: "", installHash: "", hasInstallId: false, meta: { firstTouchedAt: "2026-10-01T00:00:00Z", firstLanding: "/", utm_source: "later_campaign", utm_medium: "paid" } }),
], 30, { segment: "all" });
const searchAcquisition = sourceConsistency.acquisition.rows.find((row) => row.source === "search / organic");
assert.equal(searchAcquisition?.visits, 1, "first-touch UTMs consistently label site sessions");
assert.equal(searchAcquisition?.ctaSessions, 1, "repeat CTA taps in one session count once for the CTA session rate");
assert.equal(sourceConsistency.acquisition.rows.some((row) => row.source === "unattributed"), true, "a later campaign cannot overwrite an explicitly untagged first touch");

const studyLoopDashboard = buildAnalyticsDashboard([
  event({ id: "study_impression", name: "study_companion_impression", createdAt: "2026-10-05T17:00:00.000Z", meta: { lessonCount: 2, dueCardCount: 3 } }),
  event({ id: "study_action", name: "study_companion_action", createdAt: "2026-10-05T17:01:00.000Z", meta: { action: "generate_lesson" } }),
  event({ id: "study_generated", name: "workspace_flashcards_generated", createdAt: "2026-10-05T17:02:00.000Z", meta: { count: 3, preview: true, generationFlow: "lesson_review" } }),
  event({ id: "study_completed", name: "workspace_flashcard_session_completed", createdAt: "2026-10-05T17:05:00.000Z", meta: { reviewedCount: 4, correctCount: 3, accuracyPct: 75, kind: "review" } }),
  event({ id: "study_materials_open", name: "study_materials_notification_opened", createdAt: "2026-10-05T17:06:00.000Z" }),
  event({ id: "study_source_added", name: "workspace_source_added", createdAt: "2026-10-05T17:07:00.000Z" }),
  event({ id: "study_source_ready", name: "workspace_source_ready", createdAt: "2026-10-05T17:08:00.000Z" }),
], 30, { segment: "all", throughDay: "2026-10-05" });
assert.equal(studyLoopDashboard.studyLoop.impressions.users, 1, "study prompt impressions count distinct users");
assert.equal(studyLoopDashboard.studyLoop.actionUsersAfterImpression, 1, "study prompt action users are intersected with in-range viewers");
assert.equal(studyLoopDashboard.studyLoop.actionRate.rate, null, "study prompt rates are withheld for small cohorts");
assert.equal(studyLoopDashboard.studyLoop.generateActions, 1);
assert.equal(studyLoopDashboard.studyLoop.generated.previewEvents, 1);
assert.equal(studyLoopDashboard.studyLoop.generated.lessonReviewEvents, 1);
assert.equal(studyLoopDashboard.studyLoop.sessions.reviewedCards, 4);
assert.equal(studyLoopDashboard.studyLoop.sessions.accuracyPct, 75);
assert.equal(studyLoopDashboard.studyLoop.materialsNotificationOpens.events, 1);
assert.equal(studyLoopDashboard.studyLoop.courseMaterials.added.events, 1);
assert.equal(studyLoopDashboard.studyLoop.courseMaterials.ready.events, 1);

const studyCatalog = buildTrackingHealth([
  ...["study_companion_impression", "study_companion_action", "study_materials_notification_opened", "study_flashcards_notification_opened"]
    .map((name, index) => event({ id: `study_catalog_${index}`, name })),
], { uploads: 0, processing: 0, queueFallbacks: 0 });
assert.equal(studyCatalog.unknownEvents, 0, "study-loop events are mapped in tracking health");

const trackingHealth = buildTrackingHealth([
  event({ id: "health_current", name: "app_open" }),
  event({ id: "health_legacy", name: "purchase_started" }),
  event({ id: "health_unknown", name: "retired_workspace_metric" }),
], { uploads: 0, processing: 0, queueFallbacks: 0 });
assert.equal(trackingHealth.legacyEvents, 1, "legacy billing events are visible separately from current events");
assert.equal(trackingHealth.unknownEvents, 1, "unmapped event names are counted");
assert.equal(trackingHealth.staleEventNames[0]?.label, "retired_workspace_metric");
assert.equal(trackingHealth.status, "watch", "legacy and unmapped telemetry needs review but does not make the stream critical");

const platformMetricsEvents = [
  event({ id: "platform_android_open", email: "android@example.com", emailHash: "android", subjectHash: "android", installHash: "android", platform: "android", name: "app_open", category: "lifecycle", feature: "app" }),
  event({ id: "platform_android_onboarding", email: "android@example.com", emailHash: "android", subjectHash: "android", installHash: "android", platform: "android", name: "onboarding_completed", category: "growth", feature: "onboarding" }),
  event({ id: "platform_android_upload", email: "android@example.com", emailHash: "android", subjectHash: "android", installHash: "android", platform: "android", name: "schedule_upload_received", category: "growth", feature: "import", meta: { status: "done", mode: "schedule", sourceKind: "file" } }),
  event({ id: "platform_ios_open", email: "ios@example.com", emailHash: "ios", subjectHash: "ios", installHash: "ios", platform: "ios", name: "app_open", category: "lifecycle", feature: "app" }),
  event({ id: "platform_web_open", email: "web2@example.com", emailHash: "web2", subjectHash: "web2", installHash: "web2", platform: "web", name: "app_open", category: "lifecycle", feature: "app" }),
  event({ id: "platform_web_trial_open", email: "", emailHash: "", subjectHash: "", authSource: "ip", installHash: "web_trial", hasInstallId: true, platform: "web", name: "app_open", category: "lifecycle", feature: "app" }),
  event({ id: "platform_web_trial_onboarding", email: "", emailHash: "", subjectHash: "", authSource: "ip", installHash: "web_trial", hasInstallId: true, platform: "web", name: "onboarding_completed", category: "growth", feature: "onboarding" }),
  event({ id: "platform_web_site_view", email: "", emailHash: "", subjectHash: "", authSource: "ip", installHash: "web_marketing", hasInstallId: true, platform: "web", name: "site_page_view", category: "site", feature: "marketing" }),
];
const allPlatformMetrics = buildAnalyticsDashboard(platformMetricsEvents as any, 30, { segment: "all", platform: "all" });
assert.equal(allPlatformMetrics.productMetrics.platform, "all");
assert.equal(allPlatformMetrics.productMetrics.periods.daily.newUsers, 4, "all-platform daily acquisition counts unique new users");
assert.equal(allPlatformMetrics.productMetrics.periods.daily.activeUsers, 4, "all-platform daily active users count unique users");
assert.equal(allPlatformMetrics.productMetrics.periods.daily.onboardingFinished, 2, "onboarding completion counts distinct finishers");
assert.equal(allPlatformMetrics.productMetrics.periods.daily.uploads, 1, "uploads count server upload receipts");
assert.equal(allPlatformMetrics.productMetrics.featureUsage.mostUsed?.label, "Schedule import", "most-used feature is ranked by unique users");
const androidPlatformMetrics = buildAnalyticsDashboard(platformMetricsEvents as any, 30, { segment: "all", platform: "android" });
assert.equal(androidPlatformMetrics.overview.users, 1, "Android filter excludes iOS and Web users");
assert.equal(androidPlatformMetrics.productMetrics.periods.daily.newUsers, 1, "Android acquisition is platform-scoped");
assert.equal(androidPlatformMetrics.productMetrics.periods.daily.activeUsers, 1, "Android DAU is platform-scoped");
assert.equal(androidPlatformMetrics.productMetrics.periods.daily.onboardingFinished, 1, "Android onboarding completion is platform-scoped");
assert.equal(androidPlatformMetrics.productMetrics.periods.daily.uploads, 1, "Android uploads are platform-scoped");
const webPlatformMetrics = buildAnalyticsDashboard(platformMetricsEvents as any, 30, { segment: "all", platform: "web" });
assert.equal(webPlatformMetrics.overview.users, 2, "Web includes signed-in and stable anonymous free-trial users");
assert.equal(webPlatformMetrics.overview.knownUsers, 1);
assert.equal(webPlatformMetrics.overview.anonymousUsers, 1);
assert.equal(webPlatformMetrics.productMetrics.periods.daily.newUsers, 2, "Web acquisition is platform-scoped");
assert.equal(webPlatformMetrics.productMetrics.periods.daily.activeUsers, 2, "Web active users include anonymous free-trial installs");
assert.equal(webPlatformMetrics.productMetrics.periods.daily.onboardingFinished, 1, "Web onboarding is wired to the common product funnel");
assert.equal(webPlatformMetrics.site.overview.pageViews, 1, "Web marketing activity remains separately visible");

const unknownPurchaseCodeDashboard = buildAnalyticsDashboard([
  event({
    id: "unknown_purchase_error",
    name: "paywall_purchase_error",
    category: "growth",
    feature: "paywall",
    screen: "paywall",
    target: "plus",
    meta: { errorCode: "unknown", error: "The App Store could not find this subscription product." },
  }),
], 30);
assert.equal(unknownPurchaseCodeDashboard.paywallFunnel.frictions.topErrorCodes[0]?.code, "product_unavailable", "literal unknown purchase codes should be classified from the message");

const versionFiltered = buildAnalyticsDashboard([
  event({ id: "old_build", installHash: "install_old", subjectHash: "subject_old", email: "old@example.com", emailHash: "old_hash", sessionId: "old_session", appVersion: "1.6.1 (33)", appMarketingVersion: "1.6.1", appBuild: "33" }),
  event({ id: "new_build", installHash: "install_new", subjectHash: "subject_new", email: "new@example.com", emailHash: "new_hash", sessionId: "new_session", appVersion: "1.6.2 (37)", appMarketingVersion: "1.6.2", appBuild: "37" }),
], 30, { minBuild: 37 });
assert.equal(versionFiltered.versionFilter.productEventsBefore, 2);
assert.equal(versionFiltered.versionFilter.productEventsAfter, 1);
assert.equal(versionFiltered.overview.users, 1);
assert.equal(versionFiltered.users[0]?.email, "new@example.com");

const onboardingEvidenceEvents = [
  event({
    id: "onboarding_coverage_old",
    sessionId: "onboarding_coverage_old",
    installHash: "onboarding_coverage_old",
    subjectHash: "onboarding_coverage_old",
    emailHash: "onboarding_coverage_old",
    ipHash: "onboarding_coverage_old",
    createdAt: daysAgo(6),
  }),
  ...Array.from({ length: 6 }, (_, index) => {
    const id = `onboarding_evidence_${index}`;
    const base = {
      sessionId: `${id}_session`,
      installHash: `${id}_install`,
      subjectHash: `${id}_subject`,
      email: `${id}@example.com`,
      emailHash: `${id}_email`,
      ipHash: `${id}_ip`,
      createdAt: daysAgo(1, index * 5),
    };
    return [
      event({ ...base, id: `${id}_open`, name: "app_open", category: "lifecycle", feature: "app", screen: "onboarding" }),
      ...(index < 4 ? [event({ ...base, id: `${id}_legacy_complete`, name: "onboarding_complete", category: "growth", feature: "onboarding", screen: "onboarding" })] : []),
      event({ ...base, id: `${id}_paywall`, name: "paywall_view", category: "growth", feature: "paywall", screen: "paywall", target: "plus" }),
    ];
  }).flat(),
];
const onboardingEvidenceDashboard = buildAnalyticsDashboard(onboardingEvidenceEvents, 30);
assert.equal(onboardingEvidenceDashboard.paywallFunnel.steps.find((step) => step.key === "viewed")?.users, 6);
assert.equal(onboardingEvidenceDashboard.activation.steps.find((step) => step.key === "onboarded")?.num, 6, "paywall views prove users reached/passed onboarding even when legacy completion undercounted");
assert.equal(onboardingEvidenceDashboard.funnels.growthSignals.onboardingCompleted.users, 4, "historical unsourced paywall views do not inflate explicit onboarding-complete telemetry");

// ── revenue summary (entitlement truth) ──────────────────────────────────────
const { buildRevenueSummary, buildAlerts } = await import("../server.ts");
const nowMs = Date.now();
const inDays = (days: number) => new Date(nowMs + days * 86_400_000).toISOString();
const entitlement = (overrides: Record<string, unknown> = {}) => ({
  id: `rc_${Math.random().toString(36).slice(2)}`,
  appUserIdHash: `hash_${Math.random().toString(36).slice(2)}`,
  tier: "plus" as const,
  productId: "fasti_plus_monthly",
  store: "app_store",
  environment: "PRODUCTION",
  expiresAt: inDays(20),
  source: "revenuecat" as const,
  lastEventType: "INITIAL_PURCHASE",
  updatedAt: new Date(nowMs - 3_600_000).toISOString(),
  ...overrides,
});
const revenue = buildRevenueSummary([
  entitlement({ appUserIdHash: "prod_plus_monthly" }),
  entitlement({ appUserIdHash: "prod_pro_yearly", tier: "pro", productId: "fasti_pro_yearly", expiresAt: inDays(300) }),
  entitlement({ appUserIdHash: "prod_cancelled", lastEventType: "CANCELLATION", expiresAt: inDays(9) }),
  entitlement({ appUserIdHash: "prod_expired", lastEventType: "EXPIRATION", expiresAt: inDays(-5) }),
  entitlement({ appUserIdHash: "prod_unknown_expiry", expiresAt: "" }),
  entitlement({ appUserIdHash: "sandbox_user", environment: "SANDBOX" }),
], [], nowMs, new Date(nowMs - 30 * 86_400_000).toISOString());
assert.equal(revenue.productionActive, 3, "monthly plus + yearly pro + cancelled-but-active count as active");
assert.equal(revenue.sandboxActive, 1, "sandbox rows are walled off");
assert.equal(revenue.unknownExpiry, 1, "missing expiry is bucketed, never inferred");
assert.equal(revenue.estMrr, 23.98, "MRR = 6.99 (plus mo) + 10.00 (pro yr) + 6.99 (cancelled still active)");
assert.equal(revenue.cancelledActive.length, 1, "cancellation with future expiry is upcoming churn");
assert.equal(revenue.payersPlus, 2);
assert.equal(revenue.payersPro, 1);
assert.equal(revenue.newProduction, 3, "initial purchases updated in window (excluding sandbox; unknown-expiry still counts as purchased)");
assert.ok(revenue.nextRenewal && revenue.nextRenewal.amount === 6.99, "next renewal is the earliest non-cancelled active sub");

// ── alerts ────────────────────────────────────────────────────────────────────
const alerts = buildAlerts(dashboard, revenue);
assert.ok(alerts.some((alert) => alert.code === "production_churn" && alert.severity === "red"), "cancelled payer must fire a red alert at any n");
assert.ok(alerts.some((alert) => alert.code === "event_mismatch"), "success events (0) vs production purchases (2) must flag a mismatch");
const emptyRevenue = buildRevenueSummary([], [], nowMs, new Date(nowMs - 30 * 86_400_000).toISOString());
const quietAlerts = buildAlerts({ ...dashboard, paywallFunnel: { ...dashboard.paywallFunnel, successEventCount: 0 }, funnels: { ...dashboard.funnels, paywall: { ...dashboard.funnels.paywall, errors: { events: 0, users: 0 } } } }, emptyRevenue);
assert.ok(quietAlerts.length >= 1, "alert strip never renders empty");

const manageOnlyPaywallDashboard = buildAnalyticsDashboard([
  ...Array.from({ length: 10 }, (_, index) => event({
    id: `manage_only_start_${index}`,
    name: "paywall_purchase_start",
    category: "growth",
    feature: "paywall",
    screen: "paywall",
    target: "plus",
    createdAt: iso(index + 1),
  })),
  ...Array.from({ length: 3 }, (_, index) => event({
    id: `manage_only_failure_${index}`,
    name: "paywall_manage_failed",
    category: "growth",
    feature: "paywall",
    screen: "paywall",
    target: "manage_subscription",
    createdAt: iso(index + 20),
  })),
], 30);
assert.deepEqual(manageOnlyPaywallDashboard.funnels.paywall.errors, { events: 0, users: 0 }, "manage-subscription failures must not inflate purchase-attempt errors");
assert.equal(manageOnlyPaywallDashboard.funnels.paywall.latestErrors.length, 3, "manage failures still stay visible in diagnostics");
assert.equal(manageOnlyPaywallDashboard.paywallFunnel.frictions.topErrorCodes.length, 0, "manage failures must not become checkout top-error codes");
const manageOnlyAlerts = buildAlerts(manageOnlyPaywallDashboard, emptyRevenue);
assert.equal(manageOnlyAlerts.some((alert) => alert.code === "paywall_errors" && alert.severity === "red"), false, "manage failures alone must not fire a purchase-attempt error-rate alert");

// ── sandbox vs real separation ──────────────────────────────────────────────
const { classifyAnalyticsEnvironments } = await import("../server.ts");

// One identity's rcUserHash must match the entitlement's appUserIdHash to join.
const SANDBOX_RC = "rc_hash_sandbox";
const PROD_RC = "rc_hash_prod";
const segEvents = [
  // sandbox tester, identified purely by the RevenueCat join (no client tag)
  event({ id: "sb_join", sessionId: "sb", installHash: "sb", subjectHash: "sb_subj", email: "sb@example.com", emailHash: "sb_e", ipHash: "sb", rcUserHash: SANDBOX_RC, name: "app_open", category: "lifecycle" }),
  event({ id: "sb_join2", sessionId: "sb", installHash: "sb", subjectHash: "sb_subj", email: "sb@example.com", emailHash: "sb_e", ipHash: "sb", rcUserHash: SANDBOX_RC, name: "event_created", category: "feature" }),
  // real payer, identified by the RevenueCat production join
  event({ id: "prod_join", sessionId: "pr", installHash: "pr", subjectHash: "pr_subj", email: "pr@example.com", emailHash: "pr_e", ipHash: "pr", rcUserHash: PROD_RC, name: "app_open", category: "lifecycle" }),
  // sandbox tester identified only by the client-declared build tag (anonymous, no entitlement)
  event({ id: "tag_only", sessionId: "tg", installHash: "tg", subjectHash: "", email: "", emailHash: "", authSource: "ip", ipHash: "tg", environment: "sandbox", name: "app_open", category: "lifecycle" }),
  // developer debug login → sandbox by email
  event({ id: "debug_login", sessionId: "dbg", installHash: "dbg", subjectHash: "dbg_subj", email: "essoussena+dev@example.com", emailHash: "dbg_e", ipHash: "dbg", name: "app_open", category: "lifecycle" }),
  // an ordinary anonymous user with no signal → unknown (kept in "real")
  event({ id: "unknown_user", sessionId: "uk", installHash: "uk", subjectHash: "", email: "", emailHash: "", authSource: "ip", ipHash: "uk", name: "app_open", category: "lifecycle" }),
] as any[];
const segEntitlements = [
  { id: "e_sb", appUserIdHash: SANDBOX_RC, tier: "plus", productId: "fasti_plus_monthly", store: "app_store", environment: "SANDBOX", expiresAt: inDays(20), source: "revenuecat", lastEventType: "INITIAL_PURCHASE", updatedAt: iso(1) },
  { id: "e_pr", appUserIdHash: PROD_RC, tier: "pro", productId: "fasti_pro_yearly", store: "app_store", environment: "PRODUCTION", expiresAt: inDays(200), source: "revenuecat", lastEventType: "INITIAL_PURCHASE", updatedAt: iso(1) },
] as any[];

// Note: DEBUG_PRO_EMAILS is env-configurable; the debug login only classifies as
// sandbox when that email is registered. Assert the three signals that are
// unconditional here (rc join both directions + client tag), and that segment
// filtering routes events accordingly.
const classifier = classifyAnalyticsEnvironments(segEvents, segEntitlements);
assert.equal(classifier.ofKey("email:sb@example.com"), "sandbox", "rcUserHash joining a SANDBOX entitlement → sandbox");
assert.equal(classifier.ofKey("email:pr@example.com"), "production", "rcUserHash joining a PRODUCTION entitlement → production");
assert.equal(classifier.ofKey("install:tg"), "sandbox", "client environment=sandbox tag alone classifies sandbox");
assert.equal(classifier.ofKey("install:uk"), "unknown", "no signal stays unknown (and is kept in the real segment)");

const realDash = buildAnalyticsDashboard(segEvents, 30, { segment: "real", envOf: classifier.ofEvent, envOfKey: classifier.ofKey });
assert.equal(realDash.segments.active, "real");
assert.equal(realDash.segments.sandbox.users, 2, "two confirmed sandbox identities (rc join + client tag)");
assert.equal(realDash.segments.real.users, 1, "one confirmed production payer");
assert.ok(realDash.users.every((u) => u.environment !== "sandbox"), "real segment hides every sandbox user");
assert.ok(!realDash.users.some((u) => u.email === "sb@example.com"), "the sandbox payer is excluded from the real segment");

const sandboxDash = buildAnalyticsDashboard(segEvents, 30, { segment: "sandbox", envOf: classifier.ofEvent, envOfKey: classifier.ofKey });
assert.ok(sandboxDash.users.length >= 1 && sandboxDash.users.every((u) => u.environment === "sandbox"), "sandbox segment shows only sandbox users");
assert.ok(sandboxDash.users.some((u) => u.email === "sb@example.com"), "the sandbox payer appears in the sandbox segment");

const allDash = buildAnalyticsDashboard(segEvents, 30, { segment: "all", envOf: classifier.ofEvent, envOfKey: classifier.ofKey });
assert.ok(allDash.users.some((u) => u.environment === "sandbox") && allDash.users.some((u) => u.environment === "production"), "all segment keeps both");

// An internal tester often starts anonymously before signing in. Once that
// install hash is registered, the pre-login events must leave acquisition and
// activation completely instead of looking like a real new app user.
const testIdentityDashboard = buildAnalyticsDashboard([
  event({ id: "test_prelogin", email: "", emailHash: "", authSource: "ip", subjectHash: "", installHash: "internal_install", hasInstallId: true, sessionId: "internal_anonymous", createdAt: iso(4) }),
  event({ id: "real_user", email: "real@example.com", emailHash: "real", installHash: "real_install", sessionId: "real", createdAt: iso(4) }),
], 30, { testIdentityKeys: new Set(["install:internal_install"]) });
assert.equal(testIdentityDashboard.overview.users, 1, "registered internal test install excludes anonymous pre-login activity");
assert.equal(testIdentityDashboard.users[0]?.email, "real@example.com", "only the real identity remains after test-install filtering");
assert.ok(testIdentityDashboard.dataNotes.some((note) => note.includes("App Store Connect First-Time Downloads")), "dashboard identifies the authoritative download metric");

// Runtime probes are operational telemetry, not a product feature or a user
// activity signal. They remain available under Android health diagnostics.
const runtimeOnlyDashboard = buildAnalyticsDashboard([
  event({
    id: "runtime_probe",
    name: "runtime_frame_sample",
    category: "performance",
    feature: "runtime",
    screen: "android",
    platform: "android",
    email: "",
    authSource: "ip",
    meta: { surface: "theme_shop", droppedFrames: 4, maxFrameGapMs: 52 },
  }),
] as any, 30);
assert.equal(runtimeOnlyDashboard.overview.users, 0, "runtime-only probes do not create dashboard users");
assert.equal(runtimeOnlyDashboard.productMetrics.featureUsage.features.length, 0, "runtime probes do not enter product feature rankings");
assert.equal(runtimeOnlyDashboard.androidActivity.last7d.activeUsers, 0, "runtime probes do not count as Android active users");
assert.equal(runtimeOnlyDashboard.androidActivity.last7d.runtime.frameSamples, 1, "runtime probes remain visible in Android health diagnostics");

const markedTestTrafficDashboard = buildAnalyticsDashboard([
  event({ id: "automated_fixture", meta: { analyticsTest: true } }),
  event({ id: "real_activity", subjectHash: "real_activity_subject", installHash: "real_activity_install", email: "real@example.com" }),
] as any, 30);
assert.equal(markedTestTrafficDashboard.overview.users, 1, "explicitly marked automated test traffic is excluded from users");

// Feature-discovery nudges: computeFeatureNudges is the pure decision function behind
// GET /api/me/feature-nudges — a user who's never opened an area should be nudged
// toward it, and never toward one they've already found on their own.
{
  const { computeFeatureNudges, computeUnderusedFeatureNudges, DISCOVERABLE_FEATURES } = await import("../server.ts");
  const usedNone = computeFeatureNudges(new Set());
  assert.deepEqual([...usedNone].sort(), [...DISCOVERABLE_FEATURES].sort(), "a brand-new user gets nudged toward every discoverable area");
  const usedSome = computeFeatureNudges(new Set(["people", "money"]));
  assert.deepEqual(usedSome.sort(), ["assistant", "courses", "import", "webapp"], "already-visited areas are never re-nudged");
  assert.deepEqual(computeFeatureNudges(new Set(DISCOVERABLE_FEATURES)), [], "a user who's opened everything gets no nudges");
  assert.deepEqual(
    computeUnderusedFeatureNudges(new Map([["people", 1], ["money", 2], ["assistant", 3], ["webapp", 1]])),
    ["people", "money"],
    "barely-used concrete areas are suggested while the web destination is excluded",
  );
}

// Dashboard's featureAdoption breakdown — the "who hasn't found this yet" view the
// portal surfaces to justify/target the nudges.
{
  const uidA = event({ subjectHash: "adopt_a", email: "", emailHash: "", screen: "people", feature: "people", createdAt: iso(5) });
  const uidB = event({ subjectHash: "adopt_b", email: "", emailHash: "", screen: "money", feature: "money", createdAt: iso(5) });
  const uidC = event({ subjectHash: "adopt_c", email: "", emailHash: "", screen: "home", feature: "home", createdAt: iso(5) });
  const adoptionDash = buildAnalyticsDashboard([uidA, uidB, uidC], 30);
  const byLabel = Object.fromEntries(adoptionDash.featureAdoption.features.map((f: any) => [f.label, f.count]));
  assert.equal(byLabel.people, 1, "exactly one distinct user has ever opened People");
  assert.equal(byLabel.money, 1, "exactly one distinct user has ever opened Money");
  assert.equal(byLabel.assistant, 0, "nobody in this fixture has opened the Assistant");
  assert.equal(adoptionDash.featureAdoption.totalUsers, 3, "denominator is all qualified users in range, not just adopters");
}

{
  const version = "schedule-trust-v1";
  const signals = ["inline_upgrade_viewed", "inline_upgrade_viewed", "inline_upgrade_selected", "share_claim_succeeded", "schedule_update_reviewed", "schedule_update_applied"];
  const cohort = signals.map((name) => event({ name, meta: { experienceVersion: version } }));
  cohort.push(event({ name: "share_recipient_activated", platform: "android", subjectHash: "recipient", installHash: "recipient-install", emailHash: "recipient-email", meta: { experienceVersion: version } }));
  cohort.push(event({ name: "import_accepted", meta: { experienceVersion: "older-experience" } }));
  const report = buildAnalyticsDashboard(cohort as any, 30, { segment: "all", platform: "all" });
  const current = report.funnels.experiences.find((item: any) => item.version === version)!;
  assert.equal(current.inlineOfferViewers, 1, "repeated views count one user");
  assert.equal(current.inlineOfferSelectors, 1);
  assert.equal(current.shareClaimants, 1);
  assert.equal(current.shareActivated, 1, "loading is distinct from claiming");
  assert.equal(current.importsAccepted, 0, "other experience is not attributed to this version");
  assert.equal(current.updateAppliers, 1);
  const ios = buildAnalyticsDashboard(cohort as any, 30, { segment: "all", platform: "ios" }).funnels.experiences.find((item: any) => item.version === version)!;
  assert.equal(ios.shareActivated, 0, "experience counts respect dashboard platform filters");
}
console.log("analytics self-test passed");
process.exit(0);
