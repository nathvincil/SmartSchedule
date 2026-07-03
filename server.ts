/**
 * Fasti API server
 * ────────────────────────
 * Planning features run through a private server-side provider.
 * Credentials + project come from your existing cloud setup.
 * Auth uses Application Default Credentials (gcloud auth application-default login)
 * or a service-account key via GOOGLE_APPLICATION_CREDENTIALS.
 *
 * The web/mobile client only calls this proxy,
 * so no cloud credentials ever ship inside the app bundle.
 */
import "dotenv/config";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import cors from "cors";
import multer from "multer";
import sharp from "sharp";
import { GoogleGenAI as PlanningProviderClient, Type } from "@google/genai";
import { Firestore, FieldValue } from "@google-cloud/firestore";
import { Storage } from "@google-cloud/storage";
import { CloudTasksClient } from "@google-cloud/tasks";
import { OAuth2Client } from "google-auth-library";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { extractMoneyAppChangesFromText, mergePlannerAppChangesFromText, wantsPlannerAppMutation } from "./src/lib/plannerAppRepair";
import { formatPlannerDate, normalizePlannerCalendarChanges, repairCalendarChangesFromMessage } from "./src/lib/plannerDateGuard";
import { assistantRequestTimeoutMs } from "./src/lib/plannerRequestBudget";
import type { PlannerAppChange } from "./src/lib/types";

const PORT = Number(process.env.PORT || 8787);
const PROJECT = process.env.GOOGLE_CLOUD_PROJECT || "ai-studio-applet-webapp-b5618";
const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || PROJECT;
const LOCATION = process.env.GOOGLE_CLOUD_LOCATION || "us-central1";
const VERTEX_LOCATION = process.env.VERTEX_LOCATION || process.env.GOOGLE_VERTEX_LOCATION || LOCATION;
const EXTRACT_QUEUE = process.env.EXTRACT_QUEUE || "smartschedule-extract";
const EXTRACT_BUCKET = process.env.EXTRACT_BUCKET || `${PROJECT}-extract-jobs`;
const SERVICE_URL = (process.env.SERVICE_URL || "").replace(/\/$/, "");
const EXTRACT_WORKER_KEY = (process.env.EXTRACT_WORKER_KEY || "").trim();
const REVENUECAT_SECRET_API_KEY = (process.env.REVENUECAT_SECRET_API_KEY || "").trim();
const REVENUECAT_WEBHOOK_SECRET = (process.env.REVENUECAT_WEBHOOK_SECRET || process.env.REVENUECAT_WEBHOOK_AUTHORIZATION || "").trim();
const PARTNER_COMMISSION_HOLD_DAYS = Math.max(0, Number(process.env.PARTNER_COMMISSION_HOLD_DAYS || 30));
const ALLOW_IN_MEMORY_QUOTA_FALLBACK = process.env.ALLOW_IN_MEMORY_QUOTA_FALLBACK === "1";
const MODEL = process.env.PLANNING_MODEL || process.env.VERTEX_MODEL || "gemini-2.5-flash";
// Upload extraction is the product moat — accuracy matters more than cost/latency.
// It runs an ADAPTIVE two-tier pipeline that routes by how hard the input is:
//   • Tier 1 (fast): a quick FAST_MODEL read — generic extract + (for images) a grid
//     reconstruction, run in parallel. Cheap text and clean timetable screenshots that
//     two independent fast reads agree on at high confidence are accepted here (~flash speed).
//   • Tier 2 (quality): anything uncertain — the reads disagree, low confidence, a messy
//     photo/grid — escalates to an EXTRACT_MODEL ("pro") audit that re-reads the source and
//     corrects. So the strong model is spent ONLY where the fast tier wasn't sure.
// Set EXTRACT_FAST_MODEL=gemini-2.5-pro to force the all-pro (max-quality) behavior.
const EXTRACT_MODEL = process.env.EXTRACT_MODEL || "gemini-2.5-pro";
const EXTRACT_GRID_MODEL = process.env.EXTRACT_GRID_MODEL || EXTRACT_MODEL;
const EXTRACT_FALLBACK_MODEL = process.env.EXTRACT_FALLBACK_MODEL || "gemini-2.5-flash";
const EXTRACT_FAST_MODEL = process.env.EXTRACT_FAST_MODEL || "gemini-2.5-flash";
const EXTRACT_PROMPT_STYLE = (process.env.EXTRACT_PROMPT_STYLE || "full").toLowerCase();
const EXTRACT_COMPLETE_CONFIDENCE = Math.max(0, Math.min(1, Number(process.env.EXTRACT_COMPLETE_CONFIDENCE || 0.93)));
const EXTRACT_PASS1_HEDGE_MS = Math.max(0, Number(process.env.EXTRACT_PASS1_HEDGE_MS || 0));
const EXTRACT_PASS1_HEDGE_MODEL = process.env.EXTRACT_PASS1_HEDGE_MODEL || EXTRACT_FAST_MODEL;
const EXTRACT_TRACE = process.env.EXTRACT_TRACE === "1";
const AI_REQUEST_TIMEOUT_MS = Math.max(10_000, Number(process.env.AI_REQUEST_TIMEOUT_MS || 60_000));
const ASSISTANT_REQUEST_TIMEOUT_MS = Math.max(3_000, Math.min(15_000, Number(process.env.ASSISTANT_REQUEST_TIMEOUT_MS || 15_000)));
const ASSISTANT_COMPLEX_REQUEST_TIMEOUT_MS = Math.max(ASSISTANT_REQUEST_TIMEOUT_MS, Math.min(60_000, Number(process.env.ASSISTANT_COMPLEX_REQUEST_TIMEOUT_MS || 45_000)));
const EXTRACT_FAST_TIMEOUT_MS = Math.max(8_000, Number(process.env.EXTRACT_FAST_TIMEOUT_MS || 28_000));
const EXTRACT_STRONG_TIMEOUT_MS = Math.max(12_000, Number(process.env.EXTRACT_STRONG_TIMEOUT_MS || 45_000));
const GOOGLE_FETCH_TIMEOUT_MS = Math.max(3_000, Number(process.env.GOOGLE_FETCH_TIMEOUT_MS || 9_000));

// Cap the longest image edge before it reaches the model. Gemini tiles/downscales
// large images internally, so a 4000px phone photo just costs many extra tiles
// (latency + token cost) for no added accuracy. Resizing to a sane max keeps
// schedule text fully legible while cutting per-pass latency roughly in line with
// the pixel reduction — the speedup with no extraction-quality loss. Tunable/escapable
// via env (IMAGE_MAX_DIM=0 disables it entirely).
const IMAGE_MAX_DIM = Number(process.env.IMAGE_MAX_DIM ?? 1600);

/** Normalize an upload for the model: fix EXIF rotation and downscale oversized
 *  images. No-op for non-images, already-small model-friendly images, or on error
 *  (we fall back to the original bytes so a prep failure never blocks extraction).
 *  Re-encoding also converts odd formats (e.g. HEIC) to JPEG the model accepts. */
async function prepImageBuffer(buf: Buffer, mimetype: string): Promise<{ data: Buffer; mimeType: string }> {
  if (!IMAGE_MAX_DIM || !mimetype.startsWith("image/")) return { data: buf, mimeType: mimetype };
  try {
    const img = sharp(buf, { failOn: "none" }).rotate();
    const meta = await img.metadata();
    const longest = Math.max(meta.width || 0, meta.height || 0);
    const friendly = mimetype === "image/jpeg" || mimetype === "image/png" || mimetype === "image/webp";
    if (longest && longest <= IMAGE_MAX_DIM && friendly) return { data: buf, mimeType: mimetype };
    const out = await img
      .resize({ width: IMAGE_MAX_DIM, height: IMAGE_MAX_DIM, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
    return { data: out, mimeType: "image/jpeg" };
  } catch (e: any) {
    console.warn("[extract] image prep skipped:", e?.message || e);
    return { data: buf, mimeType: mimetype };
  }
}

const TEXT_UPLOAD_RE = /\.(txt|csv|ics|md|markdown|json)$/i;
function isTextUpload(file: Express.Multer.File): boolean {
  return file.mimetype.startsWith("text/") || TEXT_UPLOAD_RE.test(file.originalname || "");
}

function decodeTextUpload(file: Express.Multer.File): string {
  return file.buffer.toString("utf8").replace(/^\uFEFF/, "").trim();
}

let planningProvider: PlanningProviderClient | null = null;
function aiClient(): PlanningProviderClient {
  if (!planningProvider) {
    planningProvider = new PlanningProviderClient({
      vertexai: true,
      project: PROJECT,
      location: VERTEX_LOCATION,
    });
  }
  return planningProvider;
}

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1); // Cloud Run terminates TLS behind one trusted proxy hop.

// ── CORS: allow the native app shells + local dev origins only (browsers).
// Native fetches send no Origin (or a capacitor:// scheme) — those are allowed.
const WEB_ORIGINS = (process.env.WEB_ORIGINS || process.env.WEB_ORIGIN || "https://getfasti.com,https://www.getfasti.com,https://ai-studio-applet-webapp-b5618.web.app,https://ai-studio-applet-webapp-b5618.firebaseapp.com")
  .split(",")
  .map((origin) => {
    const trimmed = origin.trim().replace(/\/$/, "");
    try {
      return new URL(trimmed).origin;
    } catch {
      return trimmed;
    }
  })
  .filter(Boolean);
const ALLOWED_ORIGINS = new Set([
  "capacitor://localhost", "ionic://localhost",
  "http://localhost", "https://localhost",
  "http://localhost:5000", "http://localhost:5173", "http://localhost:4173", "http://localhost:8787",
  "http://127.0.0.1:5000", "http://127.0.0.1:5173", "http://127.0.0.1:4173", "http://127.0.0.1:8787",
  ...WEB_ORIGINS,
]);
app.use(
  cors({
    origin: (origin, cb) => cb(null, !origin || ALLOWED_ORIGINS.has(origin)),
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-SS-Key",
      "X-SS-Install",
      "X-SS-Tier",
      "X-SS-RevenueCat-User",
      "X-SS-Partner-Ref",
      "X-SS-Persona",
      "X-SS-Admin",
      "X-SS-Version",
      "X-SS-Entitlement-Key",
      "X-SS-Entitlement-Tier",
      "X-SS-Job-Key",
    ],
  }),
);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, fieldSize: 80 * 1024, fields: 8, files: 1 },
});

// ── App-key gate. The client sends a shared key in X-SS-Key. This filters out
// random internet traffic; rate limiting + the Cloud Run max-instances ceiling
// are what actually bound abuse (a client-embedded key is, by nature, extractable).
const APP_KEY = process.env.APP_API_KEY || process.env.VITE_APP_API_KEY || "";
const FEEDBACK_ADMIN_KEY = process.env.FEEDBACK_ADMIN_KEY || process.env.ADMIN_VIEW_KEY || "";
const ALLOW_UNAUTHENTICATED_API = process.env.ALLOW_UNAUTHENTICATED_API === "1";
const TRUST_CLIENT_INSTALL_ID = process.env.TRUST_CLIENT_INSTALL_ID === "1";
const SERVER_TIER_OVERRIDE_KEY = process.env.SERVER_TIER_OVERRIDE_KEY || "";
const PUBLIC_API_PATHS = new Set([
  "/api/health",
  "/api/analytics/site",
  // The marketing-site Android beta form cannot carry the app-embedded API key.
  // Keep the reward claim endpoint protected; only the signup intake is public.
  "/api/beta/android",
]);
if (!APP_KEY && !ALLOW_UNAUTHENTICATED_API) console.error("[security] APP_API_KEY not set — protected API routes will fail closed");
if (!APP_KEY && ALLOW_UNAUTHENTICATED_API) console.warn("[security] ALLOW_UNAUTHENTICATED_API=1 — protected API routes are open for local/dev only");
if (!FEEDBACK_ADMIN_KEY) console.warn("[feedback] FEEDBACK_ADMIN_KEY not set — admin feedback inbox disabled");
if (!process.env.GOOGLE_MAPS_API_KEY) console.warn("[maps] GOOGLE_MAPS_API_KEY not set — /api/directions live traffic disabled");
app.use((req, res, next) => {
  if (req.method === "OPTIONS" || PUBLIC_API_PATHS.has(req.path)) return next();
  if (req.path === "/api/billing/revenuecat/webhook") return next();
  if (req.path.startsWith("/api/portal/")) return next();
  if (req.path.startsWith("/api/internal/")) return next();
  if (!APP_KEY) {
    if (ALLOW_UNAUTHENTICATED_API) return next();
    return res.status(503).json({ error: "api_key_not_configured" });
  }
  if (safeSecretEqual(req.get("x-ss-key"), APP_KEY)) return next();
  return res.status(401).json({ error: "unauthorized" });
});
app.use(express.json({ limit: "12mb" }));

// ── In-memory sliding-window rate limiter (per IP). Per-instance, which is fine
// as a guard given max-instances caps the fleet; tighten the expensive AI routes.
function rateLimit(opts: { windowMs: number; max: number }) {
  const hits = new Map<string, number[]>();
  setInterval(() => {
    const cutoff = Date.now() - opts.windowMs;
    for (const [k, arr] of hits) {
      const kept = arr.filter((t) => t > cutoff);
      if (kept.length) hits.set(k, kept); else hits.delete(k);
    }
  }, opts.windowMs).unref();
  return (req: any, res: any, next: any) => {
    const id = requestIp(req);
    const now = Date.now();
    const arr = (hits.get(id) || []).filter((t) => now - t < opts.windowMs);
    if (arr.length >= opts.max) {
      res.set("Retry-After", String(Math.ceil(opts.windowMs / 1000)));
      return res.status(429).json({ error: "rate_limited" });
    }
    arr.push(now);
    hits.set(id, arr);
    next();
  };
}
// Broad ceiling for everything, then a tighter budget for the costly AI routes.
// NB: 15/min was far too low — a single active session fires several AI calls
// (recommend, links, diagnose) on load, which starved the user's own import
// upload and returned 429 ("upload stuck forever"). Cheap job-status polls are
// already exempted from aiLimit (see aiRateLimit); abuse stays bounded by this
// global ceiling plus the Cloud Run max-instances cap.
app.use(rateLimit({ windowMs: 60_000, max: 240 }));
const aiLimit = rateLimit({ windowMs: 60_000, max: 45 });
const billingLimit = rateLimit({ windowMs: 60_000, max: 20 });
const betaLimit = rateLimit({ windowMs: 60_000, max: 20 });

const AI_ROUTE_PATHS = ["/api/extract", "/api/extract/jobs", "/api/syllabus", "/api/transcribe", "/api/assistant", "/api/gameplan", "/api/checkin", "/api/diagnose", "/api/recommend", "/api/links"];
type ServerTier = "free" | "plus" | "pro";
type QuotaBucket = "uploads" | "planner" | "auto";
type QuotaRecord = { month: string; uploads: number; planner: number; auto: number };
type QuotaChargeMeta = { key: string; bucket: QuotaBucket; month: string; tier?: ServerTier; limit?: number };
type TrustedRequestContext = {
  tier: ServerTier;
  subject: string;
  source: "firebase" | "revenuecat" | "override" | "ip" | "install";
  email?: string;
  debug?: boolean;
  webAccess?: boolean;
};
function tierHasWebAccess(tier: ServerTier): boolean {
  return tier === "pro";
}
type FeedbackEntry = {
  id: string;
  message: string;
  email: string;
  createdAt: string;
  installId: string;
  installHash: string;
  tier: ServerTier;
  persona: string;
  appVersion: string;
  platform: string;
  page: string;
  status: "new";
};
type PortalRole = "partner" | "admin";
type PortalUserRecord = {
  email: string;
  displayName: string;
  role: PortalRole;
  status: "active" | "pending" | "inactive";
  referralCode: string;
  referralPath: string;
  niche: string;
  country: string;
  commissionRate: number;
  commissionMonths: number;
  currentTier: string;
  notes: string;
  metrics: {
    clicksToday: number;
    clicks7d: number;
    clicks30d: number;
    visits30d: number;
    signups30d: number;
    imports30d: number;
    paid30d: number;
    activePaid: number;
    attributedMrr: number;
    nextTierDelta: number;
  };
  payouts: {
    estimatedNext: number;
    pending: number;
    confirmed: number;
    paidOut: number;
  };
  assets: Array<{ title: string; type: string; value: string }>;
  createdAt: string;
  updatedAt: string;
};
type PortalAuth = {
  uid: string;
  email: string;
  displayName: string;
  role: PortalRole | null;
  isAdmin: boolean;
  hasAccess: boolean;
  profile: PortalUserRecord | null;
};
type PartnerReferralEventRecord = {
  id: string;
  partnerEmail: string;
  referralCode: string;
  kind: "click" | "visit" | "redeem" | "signup";
  path: string;
  ipHash: string;
  userAgentHash: string;
  createdAt: string;
};
type PartnerAttributionRecord = {
  id: string;
  partnerEmail: string;
  referralCode: string;
  installHash?: string;
  appUserIdHash?: string;
  source: "web" | "redeem" | "status" | "webhook";
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string;
};
type PartnerLedgerStatus = "pending" | "confirmed" | "paid" | "void" | "ignored";
type PartnerLedgerRecord = {
  id: string;
  partnerEmail: string;
  referralCode: string;
  customerHash: string;
  appUserIdHash: string;
  revenueEventId: string;
  transactionId: string;
  originalTransactionId: string;
  eventType: string;
  productId: string;
  tier: ServerTier;
  store: string;
  environment: string;
  currency: string;
  grossRevenue: number;
  netRevenue: number;
  commissionRate: number;
  commissionMonths: number;
  shareAmount: number;
  monthlyEquivalent: number;
  status: PartnerLedgerStatus;
  purchasedAt: string;
  expirationAt: string;
  confirmedAt: string;
  createdAt: string;
  updatedAt: string;
  voidedAt?: string;
  voidReason?: string;
};
type PartnerComputedDashboard = {
  metrics: PortalUserRecord["metrics"];
  payouts: PortalUserRecord["payouts"];
  revenue: { recent: PartnerLedgerRecord[]; updatedAt: string };
  paidRolling60: number;
};
type ServerEntitlementRecord = {
  id: string;
  appUserIdHash: string;
  tier: ServerTier;
  productId: string;
  store: string;
  environment: string;
  expiresAt: string;
  source: "revenuecat";
  lastEventType: string;
  updatedAt: string;
};
type AndroidBetaSignupRecord = {
  id: string;
  email: string;
  emailHash: string;
  emailExactHash?: string;
  playEmail: string;
  playEmailHash: string;
  playEmailExactHash?: string;
  name: string;
  country: string;
  device: string;
  androidVersion: string;
  testerType: string;
  notes: string;
  installHash: string;
  status: "signed_up" | "claimed";
  position: number;
  target: number;
  proGrantDays: number;
  claimCodeHash: string;
  createdAt: string;
  updatedAt: string;
  claimedAt?: string;
  claimedUidHash?: string;
};
type AnalyticsMeta = Record<string, string | number | boolean>;
type AnalyticsEventRecord = {
  id: string;
  name: string;
  category: string;
  feature: string;
  screen: string;
  target: string;
  path: string;
  sessionId: string;
  hasInstallId?: boolean;
  installHash: string;
  subjectHash: string;
  email: string;
  emailHash: string;
  tier: ServerTier;
  authSource: TrustedRequestContext["source"];
  platform: string;
  appVersion: string;
  locale: string;
  country: string;
  timezone: string;
  viewport: string;
  referrer: string;
  userAgentHash: string;
  ipHash: string;
  createdAt: string;
  meta: AnalyticsMeta;
};
type AnalyticsCount = { label: string; count: number };
type AnalyticsFunnelMetric = { events: number; users: number };
type AnalyticsPaywallError = {
  createdAt: string;
  name: string;
  target: string;
  error: string;
  errorCode: string;
  billingMode: string;
  plan: string;
  interval: string;
  user: string;
  country: string;
  timezone: string;
  platform: string;
  appVersion: string;
};
type AnalyticsRetentionPoint = { users: number; rate: number | null; mature: boolean };
type AnalyticsRetentionCohort = {
  cohortDate: string;
  users: number;
  d0: AnalyticsRetentionPoint;
  d1: AnalyticsRetentionPoint;
  d7: AnalyticsRetentionPoint;
  d14: AnalyticsRetentionPoint;
  d30: AnalyticsRetentionPoint;
};
type AnalyticsDashboard = {
  rangeDays: number;
  overview: {
    events: number;
    clicks: number;
    sessions: number;
    users: number;
    knownUsers: number;
    anonymousUsers: number;
    activeToday: number;
    active7d: number;
    avgEventsPerSession: number;
  };
  series: Array<{ date: string; events: number; clicks: number; sessions: number; users: number }>;
  breakdowns: {
    features: AnalyticsCount[];
    screens: AnalyticsCount[];
    clicks: AnalyticsCount[];
    countries: AnalyticsCount[];
    timezones: AnalyticsCount[];
    platforms: AnalyticsCount[];
    paths: AnalyticsCount[];
  };
  site: {
    overview: {
      visitors: number;
      sessions: number;
      pageViews: number;
      visits: number;
      ctaClicks: number;
      outboundClicks: number;
      scrollEvents: number;
    };
    pages: AnalyticsCount[];
    sources: AnalyticsCount[];
    campaigns: AnalyticsCount[];
    referrers: AnalyticsCount[];
    ctas: AnalyticsCount[];
    outbound: AnalyticsCount[];
    devices: AnalyticsCount[];
    recent: AnalyticsEventRecord[];
  };
  funnels: {
    paywall: {
      views: AnalyticsFunnelMetric;
      skips: AnalyticsFunnelMetric;
      navigations: AnalyticsFunnelMetric;
      ctaClicks: AnalyticsFunnelMetric;
      purchasesStarted: AnalyticsFunnelMetric;
      purchasesSucceeded: AnalyticsFunnelMetric;
      purchasesCancelled: AnalyticsFunnelMetric;
      restoreEmpty: AnalyticsFunnelMetric;
      errors: AnalyticsFunnelMetric;
      latestErrors: AnalyticsPaywallError[];
    };
    reviewPrompt: {
      views: AnalyticsFunnelMetric;
      requested: AnalyticsFunnelMetric;
      manualRequests: AnalyticsFunnelMetric;
      storeNavigations: AnalyticsFunnelMetric;
    };
    growthSignals: {
      onboardingCompleted: AnalyticsFunnelMetric;
      importsStarted: AnalyticsFunnelMetric;
      importsReady: AnalyticsFunnelMetric;
      eventsCreated: AnalyticsFunnelMetric;
      eventTasksSaved: AnalyticsFunnelMetric;
      moneyEntriesSaved: AnalyticsFunnelMetric;
      moneyGoalsSaved: AnalyticsFunnelMetric;
      workProfilesSaved: AnalyticsFunnelMetric;
      workspaceCoursesSaved: AnalyticsFunnelMetric;
      workspaceItemsSaved: AnalyticsFunnelMetric;
      workspaceSourcesAdded: AnalyticsFunnelMetric;
    };
  };
  retention: {
    intervals: Array<"d0" | "d1" | "d7" | "d14" | "d30">;
    summary: {
      d1: AnalyticsRetentionPoint;
      d7: AnalyticsRetentionPoint;
      d14: AnalyticsRetentionPoint;
      d30: AnalyticsRetentionPoint;
    };
    cohorts: AnalyticsRetentionCohort[];
  };
  users: Array<{
    id: string;
    email: string;
    anonymous: boolean;
    lastSeen: string;
    firstSeen: string;
    events: number;
    clicks: number;
    sessions: number;
    screens: number;
    country: string;
    timezone: string;
    platform: string;
    tier: ServerTier;
    topFeature: string;
  }>;
  recent: AnalyticsEventRecord[];
  // ── decision layer (dashboard revamp) ─────────────────────────────────────
  coverage: { start: string; end: string; days: number; truncated: boolean };
  verdict: {
    newInstalls: AnalyticsDeltaMetric;
    activated: AnalyticsGatedRate & { delta: AnalyticsDeltaMetric };
    w1Return: AnalyticsGatedRate;
    wau: AnalyticsDeltaMetric;
  };
  activation: {
    steps: Array<{ key: string; label: string; num: number; den: number; rate: number | null; insufficientN: boolean }>;
    biggestLeak: string;
    medianTtvMin: number | null;
    stuckUsers: Array<{ id: string; email: string; kind: "no_value" | "import_stuck"; lastSeen: string }>;
  };
  paywallFunnel: {
    steps: Array<{ key: string; label: string; users: number }>;
    rates: Array<{ from: string; to: string } & AnalyticsGatedRate>;
    skip: AnalyticsGatedRate;
    planMix: Array<{ plan: string; interval: string; users: number }>;
    frictions: { cancelledUsers: number; restoreEmptyUsers: number; errorUsers: number; topErrorCodes: Array<{ code: string; count: number; lastSeen: string }> };
    successEventCount: number;
    yearlySwitchCount: number;
  };
  atRisk: Array<{ id: string; email: string; flag: "payer_quiet" | "faded" | "never_activated" | "import_stuck"; note: string; lastSeen: string; tier: ServerTier; activeDays: number; topFeature: string }>;
  retentionWeekly: {
    cohorts: Array<{ weekStart: string; users: number; d1: AnalyticsRetentionPoint; d7: AnalyticsRetentionPoint; d14: AnalyticsRetentionPoint; d30: AnalyticsRetentionPoint }>;
    note: string;
  };
  tierUsage: Array<{ tier: ServerTier; total: number; families: Array<{ family: string; users: number }> }>;
  acquisition: {
    rows: Array<{ source: string; visits: number; ctaClicks: number; ctaRate: number | null; installs: number | null }>;
    unattributedInstalls: number;
    pullThrough: AnalyticsGatedRate;
  };
  importCompletion: AnalyticsGatedRate;
  review: { prompted: number; requested: number; manualRequests: number; storeOpens: number };
  appOpenPulse: { last24h: number; prior7dMean: number };
  dataNotes: string[];
  // filled by the endpoint (needs Firestore reads beyond the event log)
  revenue?: AnalyticsRevenueSummary;
  alerts?: AnalyticsAlert[];
};
type AnalyticsGatedRate = { num: number; den: number; rate: number | null; insufficientN: boolean };
type AnalyticsDeltaMetric = { current: number; previous: number | null; deltaAbs: number | null; deltaPct: number | null };
type AnalyticsRevenueSubRow = {
  tier: ServerTier;
  interval: "monthly" | "yearly" | "unknown";
  store: string;
  environment: "production" | "sandbox";
  status: "active" | "cancelled_active" | "billing_grace" | "unknown_expiry" | "inactive";
  lastEventType: string;
  expiresAt: string;
  daysLeft: number | null;
  monthlyValue: number | null;
};
type AnalyticsRevenueSummary = {
  productionActive: number;
  payersPlus: number;
  payersPro: number;
  sandboxActive: number;
  unknownExpiry: number;
  unpriced: number;
  estMrr: number;
  byTierInterval: { plusMonthly: number; plusYearly: number; proMonthly: number; proYearly: number };
  cancelledActive: AnalyticsRevenueSubRow[];
  subs: AnalyticsRevenueSubRow[];
  sandboxSubs: AnalyticsRevenueSubRow[];
  newProduction: number;
  churnedProduction: number;
  nextRenewal: { at: string; amount: number | null; tier: ServerTier } | null;
  partnerNetRevenue: number;
  notes: string[];
};
type AnalyticsAlert = { severity: "red" | "amber" | "grey"; code: string; text: string };

// NB: free uploads was 2/month — so testing (and any real user) hit the cap almost
// immediately and every further import returned 429 quota_exceeded, which the app
// surfaced as an endless "uploading…". Raised for the pre-launch/testing phase so the
// core feature is actually usable. TUNE THESE FOR MONETIZATION BEFORE LAUNCH (and keep
// src/lib/tiers.ts uploadsPerMonth in sync with the free value shown in-app).
const SERVER_QUOTAS: Record<ServerTier, Record<QuotaBucket, number>> = {
  free: { uploads: 20, planner: 30, auto: 60 },
  plus: { uploads: 60, planner: 300, auto: 240 },
  pro: { uploads: 200, planner: 800, auto: 600 },
};
const quotaHits = new Map<string, QuotaRecord>();
const revenueCatTierCache = new Map<string, { tier: ServerTier; expiresAt: number }>();
const serverEntitlementMemory = new Map<string, ServerEntitlementRecord>();
const androidBetaMemory = new Map<string, AndroidBetaSignupRecord>();
const partnerReferralEventMemory = new Map<string, PartnerReferralEventRecord>();
const partnerAttributionMemory = new Map<string, PartnerAttributionRecord>();
const partnerLedgerMemory = new Map<string, PartnerLedgerRecord>();
const debugEntitlementMemory = new Map<string, ServerTier>();
const analyticsMemory = new Map<string, AnalyticsEventRecord>();

// Firestore-backed counters give the quota REAL cross-instance enforcement
// (the in-memory map is per-instance and resets on cold start). Uses the
// dedicated `smartschedule` database via ADC; falls back to in-memory if
// Firestore is unreachable so a transient outage never blocks legitimate use.
const FIRESTORE_DB = process.env.FIRESTORE_DATABASE || "smartschedule";
let firestore: Firestore | null | undefined;
function quotaStore(): Firestore | null {
  if (firestore !== undefined) return firestore;
  try {
    firestore = new Firestore({ projectId: PROJECT, databaseId: FIRESTORE_DB });
  } catch (e: any) {
    firestore = null;
    console.warn("[quota] Firestore init failed — using in-memory guard:", e?.message || e);
  }
  return firestore;
}

const feedbackMemory = new Map<string, FeedbackEntry>();
const portalMemory = new Map<string, PortalUserRecord>();
const oauthClient = new OAuth2Client();
const CEO_EMAILS = new Set(
  ["essoussena@gmail.com", "getfasti.support@gmail.com", ...(process.env.PORTAL_ADMIN_EMAILS || "").split(",")]
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean),
);
const DEBUG_PRO_EMAILS = new Set(
  ["essoussena@gmail.com", ...(process.env.DEBUG_PRO_EMAILS || "").split(",")]
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean),
);
const FIREBASE_CERT_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
let firebaseCertCache: { certs: Record<string, string>; expiresAt: number } | null = null;

function feedbackStore(): Firestore | null {
  return quotaStore();
}

function portalStore(): Firestore | null {
  return quotaStore();
}

type QuotaCheck = { ok: boolean; remaining: number };

async function consumeFirestoreQuota(key: string, bucket: QuotaBucket, limit: number, month: string): Promise<QuotaCheck> {
  const fs = quotaStore();
  if (!fs) throw new Error("firestore unavailable");
  const ref = fs.collection("ai_usage").doc(key);
  return fs.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = (snap.exists ? snap.data() : null) || {};
    const used = typeof (data as any)[bucket] === "number" ? (data as any)[bucket] : 0;
    if (used >= limit) return { ok: false, remaining: 0 };
    tx.set(ref, { month, [bucket]: used + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { ok: true, remaining: Math.max(0, limit - (used + 1)) };
  });
}

/** Reserve extra upload units (e.g. one image held 2 schedules) without ever
 * allowing the aggregate charge to exceed the caller's authoritative tier cap. */
async function addUploadUsage(req: Request, extra: number): Promise<boolean> {
  const amount = Math.max(0, Math.floor(extra));
  if (!amount) return true;
  const meta = (req as any).ssQuota as QuotaChargeMeta | undefined;
  if (!meta) return false;
  const limit = meta.limit ?? SERVER_QUOTAS[meta.tier || "free"].uploads;
  const fs = quotaStore();
  if (fs) {
    try {
      return await fs.runTransaction(async (tx) => {
        const ref = fs.collection("ai_usage").doc(meta.key);
        const snap = await tx.get(ref);
        const data = (snap.exists ? snap.data() : null) || {};
        const used = typeof (data as any).uploads === "number" ? (data as any).uploads : 0;
        if (used + amount > limit) return false;
        tx.set(ref, { month: meta.month, uploads: used + amount, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        return true;
      });
    } catch {
      if (!ALLOW_IN_MEMORY_QUOTA_FALLBACK) return false;
    }
  }
  if (!ALLOW_IN_MEMORY_QUOTA_FALLBACK) return false;
  const record = quotaHits.get(meta.key) || { month: meta.month, uploads: 0, planner: 0, auto: 0 };
  if (record.uploads + amount > limit) return false;
  record.uploads += amount;
  quotaHits.set(meta.key, record);
  return true;
}

/** Refund upload usage when extraction fails or produces nothing usable. */
async function refundUploadUsage(req: Request, count = 1): Promise<void> {
  await adjustUploadUsage(req, -Math.max(0, count));
}

async function adjustUploadUsage(req: Request, delta: number): Promise<void> {
  await adjustQuotaUsage(req, "uploads", delta);
}

async function refundQuotaUsage(req: Request, bucket: QuotaBucket, count = 1): Promise<void> {
  await adjustQuotaUsage(req, bucket, -Math.max(0, count));
}

async function adjustQuotaUsage(req: Request, bucket: QuotaBucket, delta: number): Promise<void> {
  if (delta === 0) return;
  const meta = (req as any).ssQuota as QuotaChargeMeta | undefined;
  const month = meta?.month || quotaMonth();
  const key = meta?.key || quotaUsageKey(month, (await trustedRequestContext(req)).subject);
  const fs = quotaStore();
  if (fs) {
    try {
      const ref = fs.collection("ai_usage").doc(key);
      if (delta > 0) {
        await ref.set({ month, [bucket]: FieldValue.increment(delta), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      } else {
        await fs.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          const data = (snap.exists ? snap.data() : null) || {};
          const used = typeof (data as any)[bucket] === "number" ? (data as any)[bucket] : 0;
          tx.set(ref, { month, [bucket]: Math.max(0, used + delta), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        });
      }
      return;
    } catch {
      if (!ALLOW_IN_MEMORY_QUOTA_FALLBACK) return;
    }
  }
  if (!ALLOW_IN_MEMORY_QUOTA_FALLBACK) return;
  const rec = quotaHits.get(key);
  if (rec) rec[bucket] = Math.max(0, rec[bucket] + delta);
}

function consumeMemoryQuota(key: string, bucket: QuotaBucket, limit: number, month: string): QuotaCheck {
  const record = quotaHits.get(key) || { month, uploads: 0, planner: 0, auto: 0 };
  if (record[bucket] >= limit) return { ok: false, remaining: 0 };
  record[bucket] += 1;
  quotaHits.set(key, record);
  return { ok: true, remaining: Math.max(0, limit - record[bucket]) };
}

function quotaMonth(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function secondsUntilNextMonth(now = new Date()): number {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return Math.max(60, Math.ceil((next.getTime() - now.getTime()) / 1000));
}

function hashId(raw: string): string {
  return createHash("sha256").update(raw).digest("hex").slice(0, 24);
}

function normalizeServerTier(raw: string | undefined): ServerTier {
  return raw === "plus" || raw === "pro" ? raw : "free";
}

function higherServerTier(a: ServerTier, b: ServerTier): ServerTier {
  const rank: Record<ServerTier, number> = { free: 0, plus: 1, pro: 2 };
  return rank[b] > rank[a] ? b : a;
}

function revenueCatDateMillis(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function revenueCatAccessIsActive(value: any): boolean {
  if (!value || typeof value !== "object") return false;
  if (value.is_active === true || value.isActive === true) return true;
  if (value.is_active === false || value.isActive === false) return false;
  const expires =
    value.expires_date ||
    value.expiresDate ||
    value.expiration_date ||
    value.expirationDate ||
    value.expires_at ||
    value.expiresAt;
  if (!expires) return true;
  const ts = revenueCatDateMillis(expires);
  return ts !== null && ts > Date.now();
}

function revenueCatEntitlementIsActive(value: any): boolean {
  return revenueCatAccessIsActive(value);
}

function revenueCatValueProductId(key: string, value: any): string {
  return cleanPortalText(
    value?.product_identifier ||
    value?.productIdentifier ||
    value?.product_id ||
    value?.productId ||
    key,
    160,
  );
}

/** Resolve a signed-in Firebase uid against RevenueCat on the server. RevenueCat
 * uses that uid as app_user_id because the mobile SDK logs in with the same value.
 * A secret server key is required; public SDK keys are deliberately rejected. */
async function revenueCatTierForAppUserId(appUserId: string): Promise<ServerTier | null> {
  if (!REVENUECAT_SECRET_API_KEY || /^(appl_|goog_|test_)/.test(REVENUECAT_SECRET_API_KEY)) return null;
  const cached = revenueCatTierCache.get(appUserId);
  if (cached && cached.expiresAt > Date.now()) return cached.tier;
  try {
    const response = await fetchWithServerTimeout(
      `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`,
      { headers: { Authorization: `Bearer ${REVENUECAT_SECRET_API_KEY}`, Accept: "application/json" } },
      6000,
    );
    if (response.status === 404) {
      revenueCatTierCache.set(appUserId, { tier: "free", expiresAt: Date.now() + 60_000 });
      return "free";
    }
    if (!response.ok) return null;
    const payload: any = await response.json();
    const subscriber = payload?.subscriber || {};
    const entitlements = subscriber?.entitlements || {};
    const entries = Object.entries(entitlements);
    const active = (name: string) => entries.some(([key, value]) => key.toLowerCase() === name.toLowerCase() && revenueCatEntitlementIsActive(value));
    let tier: ServerTier = active(process.env.VITE_RC_ENTITLEMENT_PRO || "Pro")
      ? "pro"
      : active(process.env.VITE_RC_ENTITLEMENT_PLUS || "Plus")
        ? "plus"
        : "free";
    for (const [key, value] of entries) {
      if (!revenueCatEntitlementIsActive(value)) continue;
      tier = higherServerTier(tier, productTier(revenueCatValueProductId(key, value)));
      if (tier === "free") tier = "plus"; // unknown active entitlement still represents paid access
    }
    for (const [key, value] of Object.entries(subscriber?.subscriptions || {})) {
      if (!revenueCatAccessIsActive(value)) continue;
      tier = higherServerTier(tier, productTier(revenueCatValueProductId(key, value)));
    }
    revenueCatTierCache.set(appUserId, { tier, expiresAt: Date.now() + (tier === "free" ? 60_000 : 5 * 60_000) });
    return tier;
  } catch (error: any) {
    console.warn("[billing] RevenueCat server lookup failed:", error?.message || error);
    return null;
  }
}

function serverEntitlementCollection() {
  const fs = quotaStore();
  return fs ? fs.collection("server_entitlements") : null;
}

function serverEntitlementDocToRecord(id: string, raw: any): ServerEntitlementRecord {
  return {
    id,
    appUserIdHash: cleanPortalText(raw?.appUserIdHash, 80),
    tier: normalizeServerTier(raw?.tier),
    productId: cleanPortalText(raw?.productId, 160),
    store: cleanPortalText(raw?.store, 80),
    environment: cleanPortalText(raw?.environment, 80),
    expiresAt: raw?.expiresAt ? timestampToIso(raw.expiresAt) : "",
    source: "revenuecat",
    lastEventType: cleanPortalText(raw?.lastEventType, 80),
    updatedAt: timestampToIso(raw?.updatedAt),
  };
}

function activeServerEntitlementTier(record: ServerEntitlementRecord | null): ServerTier | null {
  if (!record || record.tier === "free") return null;
  if (!record.expiresAt) return record.tier;
  const expires = Date.parse(record.expiresAt);
  if (!Number.isFinite(expires)) return record.tier;
  return expires > Date.now() ? record.tier : null;
}

async function serverEntitlementTierForAppUserId(appUserId: string): Promise<ServerTier | null> {
  const clean = cleanPortalText(appUserId, 200);
  if (!clean) return null;
  const id = `rc_${appUserHash(clean)}`;
  const col = serverEntitlementCollection();
  if (!col) return activeServerEntitlementTier(serverEntitlementMemory.get(id) || null);
  const snap = await col.doc(id).get();
  return snap.exists ? activeServerEntitlementTier(serverEntitlementDocToRecord(snap.id, snap.data())) : null;
}

async function saveServerEntitlement(record: ServerEntitlementRecord): Promise<void> {
  const col = serverEntitlementCollection();
  if (!col) {
    serverEntitlementMemory.set(record.id, record);
    return;
  }
  await col.doc(record.id).set(record, { merge: true });
}

/** All RevenueCat entitlement rows (tiny collection) for the admin dashboard. */
async function listServerEntitlements(limit = 1000): Promise<ServerEntitlementRecord[]> {
  const col = serverEntitlementCollection();
  if (!col) return [...serverEntitlementMemory.values()];
  const snap = await col.limit(limit).get();
  return snap.docs.map((doc) => serverEntitlementDocToRecord(doc.id, doc.data()));
}

/** Recent partner-attributed revenue rows for the admin dashboard footnote. */
async function listRecentPartnerLedger(limit = 500): Promise<PartnerLedgerRecord[]> {
  const col = portalLedgerCollection();
  if (!col) return [...partnerLedgerMemory.values()];
  const snap = await col.orderBy("purchasedAt", "desc").limit(limit).get();
  return snap.docs.map((doc) => ledgerDocToRecord(doc.id, doc.data()));
}

function debugEntitlementCollection() {
  const fs = quotaStore();
  return fs ? fs.collection("debug_entitlements") : null;
}

function debugEntitlementDocId(email: string): string {
  return `email_${hashId(normalizeEmail(email))}`;
}

async function debugTierForEmail(email: string): Promise<ServerTier | null> {
  const clean = normalizeEmail(email);
  if (!DEBUG_PRO_EMAILS.has(clean)) return null;
  const id = debugEntitlementDocId(clean);
  const col = debugEntitlementCollection();
  if (!col) return debugEntitlementMemory.get(id) || "pro";
  try {
    const snap = await col.doc(id).get();
    return snap.exists ? normalizeServerTier(snap.data()?.tier) : "pro";
  } catch (e: any) {
    console.warn("[billing] debug entitlement lookup failed:", e?.message || e);
    return "pro";
  }
}

async function saveDebugTierForEmail(email: string, tier: ServerTier): Promise<void> {
  const clean = normalizeEmail(email);
  if (!DEBUG_PRO_EMAILS.has(clean)) throw new Error("debug_entitlement_forbidden");
  const id = debugEntitlementDocId(clean);
  debugEntitlementMemory.set(id, tier);
  const col = debugEntitlementCollection();
  if (!col) return;
  await col.doc(id).set({
    email: clean,
    tier,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}

function safeSecretEqual(actual: unknown, expected: string): boolean {
  const left = Buffer.from(String(actual ?? ""));
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function tierFromFirebaseClaims(payload: any): ServerTier | null {
  const direct = normalizeServerTier(
    payload?.fastiTier ||
    payload?.subscriptionTier ||
    payload?.tier ||
    payload?.plan,
  );
  if (direct !== "free") return direct;
  const entitlements = payload?.entitlements || payload?.revenueCatEntitlements || payload?.claims?.entitlements;
  if (entitlements && typeof entitlements === "object") {
    const active = (key: string) => {
      const value = entitlements[key] ?? entitlements[key.toLowerCase()] ?? entitlements[key.toUpperCase()];
      return value === true || value === "active" || value?.active === true;
    };
    if (active("Pro")) return "pro";
    if (active("Plus")) return "plus";
  }
  return null;
}

function requestIp(req: Request): string {
  return String(req.ip || req.get("x-forwarded-for") || "unknown").split(",")[0].trim().slice(0, 160) || "unknown";
}

function quotaSubjectForRequest(req: Request, uid?: string): { subject: string; source: TrustedRequestContext["source"] } {
  if (uid) return { subject: `uid:${uid}`, source: "firebase" };
  if (TRUST_CLIENT_INSTALL_ID) {
    const install = String(req.get("x-ss-install") || "").trim().slice(0, 160);
    if (install) return { subject: `install:${install}`, source: "install" };
  }
  return { subject: `ip:${requestIp(req)}`, source: "ip" };
}

function quotaUsageKey(month: string, subject: string): string {
  return `${month}_${hashId(subject)}`;
}

async function trustedRequestContext(req: Request): Promise<TrustedRequestContext> {
  const overrideKey = req.get("x-ss-entitlement-key");
  if (SERVER_TIER_OVERRIDE_KEY && safeSecretEqual(overrideKey, SERVER_TIER_OVERRIDE_KEY)) {
    const fallback = quotaSubjectForRequest(req);
    return {
      tier: normalizeServerTier(req.get("x-ss-entitlement-tier") || req.get("x-ss-tier")),
      subject: `override:${hashId(String(overrideKey || ""))}:${fallback.subject}`,
      source: "override",
    };
  }

  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (token) {
    try {
      const verified = await verifyFirebaseIdToken(token);
      const debugTier = verified.email ? await debugTierForEmail(verified.email) : null;
      const tier = debugTier || verified.tier || await serverEntitlementTierForAppUserId(verified.uid) || await revenueCatTierForAppUserId(verified.uid) || "free";
      return {
        tier,
        subject: quotaSubjectForRequest(req, verified.uid).subject,
        source: "firebase",
        email: verified.email,
        debug: debugTier !== null,
        webAccess: tierHasWebAccess(tier),
      };
    } catch (e: any) {
      console.warn("[auth] ignoring untrusted entitlement token:", e?.message || e);
    }
  }

  // RevenueCat anonymous customer ids contain 128+ bits of random entropy and act
  // as bearer identifiers for users who purchase before creating an account. Only
  // accept that random form here; predictable/signed-in ids must use Firebase above.
  const revenueCatUser = String(req.get("x-ss-revenuecat-user") || "").trim();
  if (/^\$RCAnonymousID:[A-Za-z0-9-]{24,160}$/.test(revenueCatUser)) {
    const tier = await serverEntitlementTierForAppUserId(revenueCatUser) || await revenueCatTierForAppUserId(revenueCatUser);
    if (tier === "plus" || tier === "pro") {
      return { tier, subject: `rc:${revenueCatUser}`, source: "revenuecat" };
    }
  } else if (revenueCatUser) {
    // A non-anonymous RC id is the user's Firebase uid (the mobile SDK logs in with it).
    // The header alone can't grant a tier, but the server-WRITTEN webhook entitlement
    // cache (keyed by that uid) is trustworthy. Honor a cache HIT so a paying, signed-in
    // user whose Firebase bearer token momentarily failed to attach (cold launch /
    // getIdToken 3s timeout) still gets their paid quota instead of dropping to Free and
    // hitting "Upload limit reached". Cache-only on purpose: never hit the live RC API for
    // a caller-supplied predictable id (that would be a spoof/cost/griefing surface). The
    // subject is unified with the Firebase path so tokenless and authenticated requests
    // from the same user share one quota bucket instead of splitting it.
    const tier = await serverEntitlementTierForAppUserId(revenueCatUser);
    if (tier === "plus" || tier === "pro") {
      return { tier, subject: quotaSubjectForRequest(req, revenueCatUser).subject, source: "revenuecat" };
    }
  }

  // The app bundle and local storage are user-controlled, so X-SS-Tier is only a
  // UI hint and can never grant paid server quota. Anonymous callers receive the
  // Free cap; signed-in users are resolved above from claims/RevenueCat.
  const fallback = quotaSubjectForRequest(req);
  return { tier: "free", subject: fallback.subject, source: fallback.source };
}

function cleanPortalText(value: unknown, max = 240): string {
  return String(value ?? "").trim().slice(0, max);
}

function normalizeEmail(value: unknown): string {
  return cleanPortalText(value, 320).toLowerCase();
}

const ANALYTICS_EXCLUDED_EMAILS = new Set(
  ["essoussena@gmail.com", ...(process.env.ANALYTICS_EXCLUDED_EMAILS || "").split(",")]
    .map((value) => normalizeEmail(value))
    .filter(Boolean),
);

function cleanReferralCodeValue(raw: unknown, max = 64): string {
  return String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, max);
}

function timestampToIso(value: any): string {
  if (!value) return isoNow();
  if (typeof value?.toDate === "function") return value.toDate().toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : isoNow();
}

function isoFromMs(value: unknown): string {
  const ms = Number(value);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : "";
}

function addMonthsIso(iso: string, months: number): string {
  const date = new Date(iso || Date.now());
  if (!Number.isFinite(date.getTime())) return isoNow();
  date.setUTCMonth(date.getUTCMonth() + Math.max(0, Math.floor(months) || 0));
  return date.toISOString();
}

function addDaysIso(iso: string, days: number): string {
  const date = new Date(iso || Date.now());
  if (!Number.isFinite(date.getTime())) return isoNow();
  date.setUTCDate(date.getUTCDate() + (Math.floor(days) || 0));
  return date.toISOString();
}

function daysAgoIso(days: number): string {
  return addDaysIso(isoNow(), -Math.max(0, days));
}

function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function eventInWindow(iso: string, sinceIso: string): boolean {
  const ts = Date.parse(iso || "");
  const since = Date.parse(sinceIso || "");
  return Number.isFinite(ts) && Number.isFinite(since) && ts >= since;
}

function installHashFromRequest(req: Request): string {
  return hashId((req.get("x-ss-install") || req.ip || req.get("x-forwarded-for") || "unknown").slice(0, 160));
}

function revenueCatUserFromRequest(req: Request): string {
  return String(req.get("x-ss-revenuecat-user") || "").trim().slice(0, 200);
}

function appUserHash(appUserId: string): string {
  return hashId(`rc:${appUserId}`);
}

function customerHashForAppUser(appUserId: string): string {
  return hashId(`customer:${appUserId}`);
}

function productTier(productId: string): ServerTier {
  const id = productId.toLowerCase();
  const tokens = id.split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.includes("pro")) return "pro";
  if (tokens.includes("plus")) return "plus";
  return "free";
}

function productInterval(productId: string): "monthly" | "yearly" | "unknown" {
  const id = productId.toLowerCase();
  if (id.includes("year") || id.includes("annual")) return "yearly";
  if (id.includes("month")) return "monthly";
  return "unknown";
}

function monthlyEquivalent(amount: number, productId: string): number {
  const interval = productInterval(productId);
  if (interval === "yearly") return roundMoney(amount / 12);
  return roundMoney(amount);
}

function portalReferralEventCollection() {
  const fs = portalStore();
  return fs ? fs.collection("partner_referral_events") : null;
}

function portalAttributionCollection() {
  const fs = portalStore();
  return fs ? fs.collection("partner_attributions") : null;
}

function portalLedgerCollection() {
  const fs = portalStore();
  return fs ? fs.collection("partner_revenue_ledger") : null;
}

function referralEventDocToRecord(id: string, raw: any): PartnerReferralEventRecord {
  return {
    id,
    partnerEmail: normalizeEmail(raw?.partnerEmail),
    referralCode: cleanReferralCodeValue(raw?.referralCode),
    kind: ["click", "visit", "redeem", "signup"].includes(raw?.kind) ? raw.kind : "visit",
    path: cleanPortalText(raw?.path, 400),
    ipHash: cleanPortalText(raw?.ipHash, 80),
    userAgentHash: cleanPortalText(raw?.userAgentHash, 80),
    createdAt: timestampToIso(raw?.createdAt),
  };
}

function attributionDocToRecord(id: string, raw: any): PartnerAttributionRecord {
  return {
    id,
    partnerEmail: normalizeEmail(raw?.partnerEmail),
    referralCode: cleanReferralCodeValue(raw?.referralCode),
    installHash: cleanPortalText(raw?.installHash, 80) || undefined,
    appUserIdHash: cleanPortalText(raw?.appUserIdHash, 80) || undefined,
    source: ["web", "redeem", "status", "webhook"].includes(raw?.source) ? raw.source : "web",
    createdAt: timestampToIso(raw?.createdAt),
    updatedAt: timestampToIso(raw?.updatedAt),
    lastSeenAt: timestampToIso(raw?.lastSeenAt),
  };
}

function ledgerDocToRecord(id: string, raw: any): PartnerLedgerRecord {
  return {
    id,
    partnerEmail: normalizeEmail(raw?.partnerEmail),
    referralCode: cleanReferralCodeValue(raw?.referralCode),
    customerHash: cleanPortalText(raw?.customerHash, 80),
    appUserIdHash: cleanPortalText(raw?.appUserIdHash, 80),
    revenueEventId: cleanPortalText(raw?.revenueEventId, 140),
    transactionId: cleanPortalText(raw?.transactionId, 160),
    originalTransactionId: cleanPortalText(raw?.originalTransactionId, 160),
    eventType: cleanPortalText(raw?.eventType, 80),
    productId: cleanPortalText(raw?.productId, 160),
    tier: normalizeServerTier(raw?.tier),
    store: cleanPortalText(raw?.store, 80),
    environment: cleanPortalText(raw?.environment, 80),
    currency: cleanPortalText(raw?.currency, 16) || "USD",
    grossRevenue: roundMoney(Number(raw?.grossRevenue) || 0),
    netRevenue: roundMoney(Number(raw?.netRevenue) || 0),
    commissionRate: Number(raw?.commissionRate) || 0,
    commissionMonths: Number(raw?.commissionMonths) || 0,
    shareAmount: roundMoney(Number(raw?.shareAmount) || 0),
    monthlyEquivalent: roundMoney(Number(raw?.monthlyEquivalent) || 0),
    status: ["pending", "confirmed", "paid", "void", "ignored"].includes(raw?.status) ? raw.status : "pending",
    purchasedAt: timestampToIso(raw?.purchasedAt),
    expirationAt: raw?.expirationAt ? timestampToIso(raw.expirationAt) : "",
    confirmedAt: raw?.confirmedAt ? timestampToIso(raw.confirmedAt) : "",
    createdAt: timestampToIso(raw?.createdAt),
    updatedAt: timestampToIso(raw?.updatedAt),
    voidedAt: raw?.voidedAt ? timestampToIso(raw.voidedAt) : undefined,
    voidReason: cleanPortalText(raw?.voidReason, 80) || undefined,
  };
}

/** Canonical Fasti creator-partner tier ladder (matches fasti_creator_partner_platform_plan.md).
 *  Qualification is the count of new paid subscribers in the rolling 60-day window. */
const FASTI_TIERS: Array<{ name: string; minPaid: number; rate: number; months: number }> = [
  { name: "Starter", minPaid: 0, rate: 25, months: 3 },
  { name: "Growth", minPaid: 10, rate: 30, months: 3 },
  { name: "Pro Partner", minPaid: 25, rate: 30, months: 6 },
  { name: "Elite", minPaid: 50, rate: 35, months: 6 },
];

/** Derive tier, commission rate/duration, and the gap to the next tier from a
 *  rolling-60-day paid-subscriber count, so the dashboard always reflects the plan
 *  without admins hand-entering rates. */
function deriveTierInfo(paidRolling60: number): {
  tier: string; rate: number; months: number; nextTier: string | null; nextTierDelta: number;
} {
  const paid = Math.max(0, Math.floor(paidRolling60) || 0);
  let idx = 0;
  for (let i = 0; i < FASTI_TIERS.length; i++) {
    if (paid >= FASTI_TIERS[i].minPaid) idx = i;
  }
  const current = FASTI_TIERS[idx];
  const next = FASTI_TIERS[idx + 1] || null;
  return {
    tier: current.name,
    rate: current.rate,
    months: current.months,
    nextTier: next ? next.name : null,
    nextTierDelta: next ? Math.max(0, next.minPaid - paid) : 0,
  };
}

function defaultPortalAssets(referralCode: string, referralPath: string): Array<{ title: string; type: string; value: string }> {
  const origin = "https://getfasti.com";
  const fullLink = `${origin}${referralPath}`;
  return [
    { title: "Referral link", type: "link", value: fullLink },
    { title: "Promo code", type: "code", value: referralCode },
    { title: "Partner application email", type: "email", value: "getfasti.support@gmail.com" },
  ];
}

function defaultPortalRecord(email: string, patch?: Partial<PortalUserRecord>): PortalUserRecord {
  const local = email.split("@")[0] || "partner";
  const referralCode = cleanPortalText(patch?.referralCode, 64) || `FASTI-${local.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 10) || "PARTNER"}`;
  const referralPath = cleanPortalText(patch?.referralPath, 128) || `/creators.html?ref=${encodeURIComponent(referralCode)}`;
  return {
    email,
    displayName: cleanPortalText(patch?.displayName, 120) || local,
    role: patch?.role === "admin" ? "admin" : "partner",
    status: patch?.status === "pending" || patch?.status === "inactive" ? patch.status : "active",
    referralCode,
    referralPath,
    niche: cleanPortalText(patch?.niche, 120) || "Creator partner",
    country: cleanPortalText(patch?.country, 80) || "",
    commissionRate: typeof patch?.commissionRate === "number" ? patch.commissionRate : 25,
    commissionMonths: typeof patch?.commissionMonths === "number" ? patch.commissionMonths : 3,
    currentTier: cleanPortalText(patch?.currentTier, 80) || "Starter",
    notes: cleanPortalText(patch?.notes, 2000),
    metrics: {
      clicksToday: Number(patch?.metrics?.clicksToday) || 0,
      clicks7d: Number(patch?.metrics?.clicks7d) || 0,
      clicks30d: Number(patch?.metrics?.clicks30d) || 0,
      visits30d: Number(patch?.metrics?.visits30d) || 0,
      signups30d: Number(patch?.metrics?.signups30d) || 0,
      imports30d: Number(patch?.metrics?.imports30d) || 0,
      paid30d: Number(patch?.metrics?.paid30d) || 0,
      activePaid: Number(patch?.metrics?.activePaid) || 0,
      attributedMrr: Number(patch?.metrics?.attributedMrr) || 0,
      nextTierDelta: Number(patch?.metrics?.nextTierDelta) || 0,
    },
    payouts: {
      estimatedNext: Number(patch?.payouts?.estimatedNext) || 0,
      pending: Number(patch?.payouts?.pending) || 0,
      confirmed: Number(patch?.payouts?.confirmed) || 0,
      paidOut: Number(patch?.payouts?.paidOut) || 0,
    },
    assets: Array.isArray(patch?.assets) && patch.assets.length ? patch.assets.map((asset) => ({
      title: cleanPortalText(asset?.title, 80),
      type: cleanPortalText(asset?.type, 40),
      value: cleanPortalText(asset?.value, 400),
    })) : defaultPortalAssets(referralCode, referralPath),
    createdAt: patch?.createdAt || isoNow(),
    updatedAt: isoNow(),
  };
}

async function firebaseCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (firebaseCertCache && firebaseCertCache.expiresAt > now + 10_000) return firebaseCertCache.certs;
  const res = await fetchWithServerTimeout(FIREBASE_CERT_URL, undefined, GOOGLE_FETCH_TIMEOUT_MS);
  if (!res.ok) throw new Error("firebase_certs_unavailable");
  const certs = await res.json() as Record<string, string>;
  const cacheControl = res.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAge = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 60 * 60 * 1000;
  firebaseCertCache = { certs, expiresAt: now + maxAge };
  return certs;
}

async function verifyFirebaseIdToken(idToken: string): Promise<{ uid: string; email?: string; name: string; tier: ServerTier | null }> {
  const certs = await firebaseCerts();
  const ticket = await oauthClient.verifySignedJwtWithCertsAsync(
    idToken,
    certs,
    FIREBASE_PROJECT_ID,
    [`https://securetoken.google.com/${FIREBASE_PROJECT_ID}`],
  );
  const payload = ticket.getPayload();
  const email = normalizeEmail(payload?.email);
  if (!payload?.sub) throw new Error("invalid_firebase_token");
  if ((payload as any).email_verified === false) throw new Error("firebase_email_not_verified");
  return {
    uid: payload.sub,
    email: email || undefined,
    name: cleanPortalText(payload.name || payload.email, 120) || email || payload.sub,
    tier: tierFromFirebaseClaims(payload),
  };
}

function portalCollection() {
  const fs = portalStore();
  return fs ? fs.collection("partner_portal_users") : null;
}

function portalDocToRecord(email: string, raw: any): PortalUserRecord {
  return defaultPortalRecord(email, {
    ...raw,
    email,
    createdAt:
      typeof raw?.createdAt?.toDate === "function"
        ? raw.createdAt.toDate().toISOString()
        : cleanPortalText(raw?.createdAt, 64) || isoNow(),
    updatedAt:
      typeof raw?.updatedAt?.toDate === "function"
        ? raw.updatedAt.toDate().toISOString()
        : cleanPortalText(raw?.updatedAt, 64) || isoNow(),
  });
}

async function getPortalRecord(email: string): Promise<PortalUserRecord | null> {
  const key = normalizeEmail(email);
  const fsCol = portalCollection();
  if (!fsCol) return portalMemory.get(key) || null;
  const snap = await fsCol.doc(key).get();
  return snap.exists ? portalDocToRecord(key, snap.data()) : null;
}

async function savePortalRecord(email: string, patch: Partial<PortalUserRecord>): Promise<PortalUserRecord> {
  const key = normalizeEmail(email);
  const existing = await getPortalRecord(key);
  const next = defaultPortalRecord(key, existing ? { ...existing, ...patch } : patch);
  const fsCol = portalCollection();
  if (!fsCol) {
    portalMemory.set(key, next);
    return next;
  }
  await fsCol.doc(key).set({
    ...next,
    email: key,
    updatedAt: FieldValue.serverTimestamp(),
    createdAt: existing ? next.createdAt : FieldValue.serverTimestamp(),
  }, { merge: true });
  return next;
}

async function listPortalRecords(): Promise<PortalUserRecord[]> {
  const fsCol = portalCollection();
  if (!fsCol) return [...portalMemory.values()].sort((a, b) => a.email.localeCompare(b.email));
  const snap = await fsCol.get();
  return snap.docs.map((doc) => portalDocToRecord(doc.id, doc.data())).sort((a, b) => a.email.localeCompare(b.email));
}

async function ensureCeoPortalRecord(email: string, displayName = "CEO"): Promise<PortalUserRecord> {
  const existing = await getPortalRecord(email);
  if (existing && existing.role === "admin") return existing;
  return savePortalRecord(email, { displayName, role: "admin", status: "active", currentTier: "CEO", commissionRate: 0, commissionMonths: 0 });
}

function portalRecordMatchesReferralCode(record: PortalUserRecord, code: string): boolean {
  const clean = cleanReferralCodeValue(code);
  if (!clean) return false;
  if (cleanReferralCodeValue(record.referralCode) === clean) return true;
  try {
    const path = new URL(record.referralPath, "https://getfasti.com");
    return cleanReferralCodeValue(path.searchParams.get("ref") || path.searchParams.get("partner")) === clean;
  } catch {
    return false;
  }
}

async function findPortalRecordByReferralCode(code: string): Promise<PortalUserRecord | null> {
  const clean = cleanReferralCodeValue(code);
  if (!clean) return null;
  const partners = await listPortalRecords();
  return partners.find((partner) => partner.status === "active" && portalRecordMatchesReferralCode(partner, clean)) || null;
}

async function recordPartnerReferralEvent(partner: PortalUserRecord, req: Request, kind: PartnerReferralEventRecord["kind"], path = ""): Promise<void> {
  const id = `pre_${Date.now().toString(36)}_${randomBytes(6).toString("hex")}`;
  const record: PartnerReferralEventRecord = {
    id,
    partnerEmail: partner.email,
    referralCode: cleanReferralCodeValue(partner.referralCode),
    kind,
    path: cleanPortalText(path || req.body?.path || req.get("referer") || "", 400),
    ipHash: hashId(`ip:${requestIp(req)}`),
    userAgentHash: hashId(`ua:${req.get("user-agent") || ""}`),
    createdAt: isoNow(),
  };
  const col = portalReferralEventCollection();
  if (!col) {
    partnerReferralEventMemory.set(record.id, record);
    return;
  }
  await col.doc(record.id).set({ ...record, createdAt: FieldValue.serverTimestamp() });
}

async function findAttributionByInstallHash(installHash: string): Promise<PartnerAttributionRecord | null> {
  if (!installHash) return null;
  const col = portalAttributionCollection();
  if (!col) return [...partnerAttributionMemory.values()].find((entry) => entry.installHash === installHash) || null;
  const snap = await col.where("installHash", "==", installHash).limit(1).get();
  return snap.empty ? null : attributionDocToRecord(snap.docs[0].id, snap.docs[0].data());
}

async function upsertPartnerAttribution(
  partner: PortalUserRecord,
  req: Request,
  source: PartnerAttributionRecord["source"],
  explicitAppUserId?: string,
): Promise<PartnerAttributionRecord> {
  const appUserId = cleanPortalText(explicitAppUserId || revenueCatUserFromRequest(req), 200);
  const installHash = installHashFromRequest(req);
  const hashedAppUser = appUserId ? appUserHash(appUserId) : "";
  const id = hashedAppUser ? `rc_${hashedAppUser}` : `install_${installHash}`;
  const existing = hashedAppUser
    ? await getAttributionByAppUserHash(hashedAppUser)
    : await findAttributionByInstallHash(installHash);
  const now = isoNow();
  const record: PartnerAttributionRecord = {
    id,
    partnerEmail: existing?.partnerEmail || partner.email,
    referralCode: existing?.referralCode || cleanReferralCodeValue(partner.referralCode),
    installHash,
    appUserIdHash: hashedAppUser || existing?.appUserIdHash,
    source,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    lastSeenAt: now,
  };
  const col = portalAttributionCollection();
  if (!col) {
    partnerAttributionMemory.set(record.id, record);
    if (hashedAppUser) partnerAttributionMemory.set(`install_${installHash}`, { ...record, id: `install_${installHash}` });
    return record;
  }
  await col.doc(record.id).set(record, { merge: true });
  if (hashedAppUser) {
    await col.doc(`install_${installHash}`).set({ ...record, id: `install_${installHash}` }, { merge: true });
  }
  return record;
}

async function getAttributionByAppUserHash(hash: string): Promise<PartnerAttributionRecord | null> {
  if (!hash) return null;
  const id = `rc_${hash}`;
  const col = portalAttributionCollection();
  if (!col) return partnerAttributionMemory.get(id) || null;
  const snap = await col.doc(id).get();
  return snap.exists ? attributionDocToRecord(snap.id, snap.data()) : null;
}

async function linkPartnerAttributionFromRequest(req: Request, source: PartnerAttributionRecord["source"] = "status"): Promise<PartnerAttributionRecord | null> {
  const appUserId = revenueCatUserFromRequest(req);
  const partnerRef = cleanReferralCodeValue(req.get("x-ss-partner-ref") || req.body?.partnerRef || req.query?.partnerRef);
  let partner = partnerRef ? await findPortalRecordByReferralCode(partnerRef) : null;
  if (!partner) {
    const existing = await findAttributionByInstallHash(installHashFromRequest(req));
    if (!existing) return null;
    partner = await getPortalRecord(existing.partnerEmail);
  }
  if (!partner) return null;
  return upsertPartnerAttribution(partner, req, source, appUserId);
}

async function findAttributionForRevenueCatUser(appUserId: string, aliases: string[] = []): Promise<PartnerAttributionRecord | null> {
  const candidates = Array.from(new Set([appUserId, ...aliases].map((value) => cleanPortalText(value, 200)).filter(Boolean)));
  for (const candidate of candidates) {
    const byUser = await getAttributionByAppUserHash(appUserHash(candidate));
    if (byUser) return byUser;
  }
  return null;
}

async function listPartnerReferralEvents(partnerEmail: string): Promise<PartnerReferralEventRecord[]> {
  const email = normalizeEmail(partnerEmail);
  const col = portalReferralEventCollection();
  if (!col) return [...partnerReferralEventMemory.values()].filter((entry) => entry.partnerEmail === email);
  const snap = await col.where("partnerEmail", "==", email).get();
  return snap.docs.map((doc) => referralEventDocToRecord(doc.id, doc.data()));
}

async function listPartnerAttributions(partnerEmail: string): Promise<PartnerAttributionRecord[]> {
  const email = normalizeEmail(partnerEmail);
  const col = portalAttributionCollection();
  if (!col) return [...partnerAttributionMemory.values()].filter((entry) => entry.partnerEmail === email);
  const snap = await col.where("partnerEmail", "==", email).get();
  return snap.docs.map((doc) => attributionDocToRecord(doc.id, doc.data()));
}

async function listPartnerLedger(partnerEmail: string): Promise<PartnerLedgerRecord[]> {
  const email = normalizeEmail(partnerEmail);
  const col = portalLedgerCollection();
  if (!col) return [...partnerLedgerMemory.values()].filter((entry) => entry.partnerEmail === email);
  const snap = await col.where("partnerEmail", "==", email).get();
  return snap.docs.map((doc) => ledgerDocToRecord(doc.id, doc.data()));
}

function effectiveLedgerStatus(row: PartnerLedgerRecord, now = Date.now()): PartnerLedgerStatus {
  if (row.status === "pending" && row.confirmedAt && Date.parse(row.confirmedAt) <= now) return "confirmed";
  return row.status;
}

async function computePartnerDashboard(profile: PortalUserRecord): Promise<PartnerComputedDashboard> {
  const [events, attributions, ledger] = await Promise.all([
    listPartnerReferralEvents(profile.email),
    listPartnerAttributions(profile.email),
    listPartnerLedger(profile.email),
  ]);
  const now = Date.now();
  const today = new Date().toISOString().slice(0, 10);
  const since7 = daysAgoIso(7);
  const since30 = daysAgoIso(30);
  const since60 = daysAgoIso(60);
  const activeRows = ledger.filter((row) => {
    const status = effectiveLedgerStatus(row, now);
    return status !== "void" && status !== "ignored" && row.shareAmount >= 0;
  });
  const paid30Customers = new Set(activeRows.filter((row) => eventInWindow(row.purchasedAt, since30)).map((row) => row.customerHash));
  const paid60Customers = new Set(activeRows.filter((row) => eventInWindow(row.purchasedAt, since60)).map((row) => row.customerHash));
  const currentByCustomer = new Map<string, PartnerLedgerRecord>();
  for (const row of activeRows) {
    const expires = Date.parse(row.expirationAt || "");
    const purchased = Date.parse(row.purchasedAt || "");
    const inferredActive = productInterval(row.productId) === "yearly" ? purchased + 370 * 86_400_000 : purchased + 40 * 86_400_000;
    const activeUntil = Number.isFinite(expires) ? expires : inferredActive;
    if (!Number.isFinite(activeUntil) || activeUntil < now) continue;
    const prev = currentByCustomer.get(row.customerHash);
    if (!prev || Date.parse(row.purchasedAt) > Date.parse(prev.purchasedAt)) currentByCustomer.set(row.customerHash, row);
  }
  const payoutRows = ledger.filter((row) => row.shareAmount > 0);
  const payouts = payoutRows.reduce((sum, row) => {
    const status = effectiveLedgerStatus(row, now);
    if (status === "paid") sum.paidOut += row.shareAmount;
    else if (status === "confirmed") sum.confirmed += row.shareAmount;
    else if (status === "pending") sum.pending += row.shareAmount;
    return sum;
  }, { estimatedNext: 0, pending: 0, confirmed: 0, paidOut: 0 });
  payouts.estimatedNext = roundMoney(payouts.pending + payouts.confirmed);
  payouts.pending = roundMoney(payouts.pending);
  payouts.confirmed = roundMoney(payouts.confirmed);
  payouts.paidOut = roundMoney(payouts.paidOut);
  const metrics: PortalUserRecord["metrics"] = {
    clicksToday: events.filter((entry) => entry.createdAt.startsWith(today)).length,
    clicks7d: events.filter((entry) => eventInWindow(entry.createdAt, since7)).length,
    clicks30d: events.filter((entry) => eventInWindow(entry.createdAt, since30)).length,
    visits30d: events.filter((entry) => eventInWindow(entry.createdAt, since30)).length,
    signups30d: attributions.filter((entry) => eventInWindow(entry.createdAt, since30)).length,
    imports30d: profile.metrics.imports30d || 0,
    paid30d: paid30Customers.size,
    activePaid: currentByCustomer.size,
    attributedMrr: roundMoney([...currentByCustomer.values()].reduce((sum, row) => sum + row.monthlyEquivalent, 0)),
    nextTierDelta: 0,
  };
  const recent = ledger
    .slice()
    .sort((a, b) => Date.parse(b.purchasedAt) - Date.parse(a.purchasedAt))
    .slice(0, 20)
    .map((row) => ({ ...row, status: effectiveLedgerStatus(row, now) }));
  return {
    metrics,
    payouts,
    revenue: { recent, updatedAt: isoNow() },
    paidRolling60: paid60Customers.size,
  };
}

function revenueCatWebhookAuthorized(req: Request): boolean {
  if (!REVENUECAT_WEBHOOK_SECRET) return false;
  const authorization = req.get("authorization") || "";
  const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1] || authorization;
  const alt = req.get("x-revenuecat-authorization") || req.get("x-revenuecat-secret") || "";
  return safeSecretEqual(bearer, REVENUECAT_WEBHOOK_SECRET) || safeSecretEqual(alt, REVENUECAT_WEBHOOK_SECRET);
}

function normalizeFraction(value: unknown): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n <= 1) return n;
  if (n <= 100) return n / 100;
  return null;
}

function revenueCatEvent(body: any): any {
  return body?.event && typeof body.event === "object" ? body.event : body;
}

function revenueCatEventType(event: any): string {
  return cleanPortalText(event?.type || event?.event_type || "", 80).toUpperCase();
}

function revenueCatAppUserId(event: any): string {
  return cleanPortalText(event?.app_user_id || event?.original_app_user_id || event?.subscriber_id || "", 200);
}

function revenueCatAliases(event: any): string[] {
  const raw = Array.isArray(event?.aliases) ? event.aliases : [];
  return raw
    .map((alias: any) => typeof alias === "string" ? alias : alias?.app_user_id || alias?.id || "")
    .concat([event?.original_app_user_id, event?.transferred_from, event?.transferred_to].flat().filter(Boolean))
    .map((alias: any) => cleanPortalText(alias, 200))
    .filter(Boolean);
}

function revenueCatEventId(event: any): string {
  return cleanPortalText(
    event?.id ||
    event?.event_id ||
    `${event?.transaction_id || event?.original_transaction_id || "unknown"}_${event?.type || "event"}_${event?.event_timestamp_ms || event?.purchased_at_ms || Date.now()}`,
    180,
  );
}

function revenueCatPurchasedAt(event: any): string {
  return isoFromMs(event?.purchased_at_ms) || isoFromMs(event?.event_timestamp_ms) || isoNow();
}

function revenueCatExpirationAt(event: any): string {
  return isoFromMs(event?.expiration_at_ms);
}

function revenueCatProductId(event: any): string {
  return cleanPortalText(event?.product_id || event?.product_identifier || event?.new_product_id || "", 160);
}

function revenueCatGrossRevenue(event: any): number {
  const value = event?.price_in_purchased_currency ?? event?.price ?? event?.amount_paid ?? event?.proceeds;
  const n = Number(value);
  return roundMoney(Number.isFinite(n) ? n : 0);
}

function revenueCatNetRevenue(event: any): number {
  const gross = revenueCatGrossRevenue(event);
  const takehome = normalizeFraction(event?.takehome_percentage ?? event?.take_home_percentage);
  if (takehome !== null) return roundMoney(gross * takehome);
  const storeCommission = normalizeFraction(event?.commission_percentage);
  const tax = normalizeFraction(event?.tax_percentage);
  if (storeCommission !== null || tax !== null) {
    return roundMoney(gross * Math.max(0, 1 - (storeCommission || 0) - (tax || 0)));
  }
  return gross;
}

function isPositiveRevenueCatEvent(type: string): boolean {
  return ["INITIAL_PURCHASE", "RENEWAL", "NON_RENEWING_PURCHASE", "PRODUCT_CHANGE"].includes(type);
}

function isVoidRevenueCatEvent(type: string): boolean {
  return ["REFUND", "CHARGEBACK", "SUBSCRIPTION_REVOKED"].includes(type);
}

function isEntitlementClearingRevenueCatEvent(type: string): boolean {
  return ["EXPIRATION", "REFUND", "CHARGEBACK", "SUBSCRIPTION_REVOKED"].includes(type);
}

function fallbackExpirationForProduct(productId: string, purchasedAt: string): string {
  const interval = productInterval(productId);
  if (interval === "yearly") return addMonthsIso(purchasedAt, 12);
  if (interval === "monthly") return addMonthsIso(purchasedAt, 1);
  return "";
}

async function applyServerEntitlementFromRevenueCatEvent(event: any, type: string): Promise<"granted" | "cleared" | "ignored"> {
  const appUserId = revenueCatAppUserId(event);
  if (!appUserId) return "ignored";
  const id = `rc_${appUserHash(appUserId)}`;
  const now = isoNow();
  const productId = revenueCatProductId(event);
  if (isEntitlementClearingRevenueCatEvent(type)) {
    const record: ServerEntitlementRecord = {
      id,
      appUserIdHash: appUserHash(appUserId),
      tier: "free",
      productId,
      store: cleanPortalText(event?.store || "", 80),
      environment: cleanPortalText(event?.environment || "", 80),
      expiresAt: now,
      source: "revenuecat",
      lastEventType: type,
      updatedAt: now,
    };
    await saveServerEntitlement(record);
    revenueCatTierCache.set(appUserId, { tier: "free", expiresAt: Date.now() + 60_000 });
    return "cleared";
  }
  if (!isPositiveRevenueCatEvent(type)) return "ignored";
  const tier = productTier(productId);
  if (tier === "free") return "ignored";
  const purchasedAt = revenueCatPurchasedAt(event);
  const expiresAt = revenueCatExpirationAt(event) || fallbackExpirationForProduct(productId, purchasedAt);
  const record: ServerEntitlementRecord = {
    id,
    appUserIdHash: appUserHash(appUserId),
    tier,
    productId,
    store: cleanPortalText(event?.store || "", 80),
    environment: cleanPortalText(event?.environment || "", 80),
    expiresAt,
    source: "revenuecat",
    lastEventType: type,
    updatedAt: now,
  };
  await saveServerEntitlement(record);
  const expiresMs = Date.parse(expiresAt || "");
  revenueCatTierCache.set(appUserId, { tier, expiresAt: Number.isFinite(expiresMs) ? expiresMs : Date.now() + 5 * 60_000 });
  return "granted";
}

async function firstLedgerPurchaseForCustomer(partnerEmail: string, customerHash: string): Promise<string | null> {
  const rows = (await listPartnerLedger(partnerEmail))
    .filter((row) => row.customerHash === customerHash && row.shareAmount >= 0 && !["void", "ignored"].includes(row.status))
    .sort((a, b) => Date.parse(a.purchasedAt) - Date.parse(b.purchasedAt));
  return rows[0]?.purchasedAt || null;
}

async function savePartnerLedgerFromRevenueCatEvent(attribution: PartnerAttributionRecord, partner: PortalUserRecord, event: any): Promise<PartnerLedgerRecord> {
  const type = revenueCatEventType(event);
  const appUserId = revenueCatAppUserId(event);
  const appHash = appUserHash(appUserId);
  const customerHash = customerHashForAppUser(appUserId);
  const productId = revenueCatProductId(event);
  const purchasedAt = revenueCatPurchasedAt(event);
  const expirationAt = revenueCatExpirationAt(event);
  const grossRevenue = revenueCatGrossRevenue(event);
  const netRevenue = revenueCatNetRevenue(event);
  const computed = await computePartnerDashboard(partner);
  const tierInfo = deriveTierInfo(computed.paidRolling60);
  const commissionRate = partner.commissionRate > 0 ? partner.commissionRate : tierInfo.rate;
  const commissionMonths = partner.commissionMonths > 0 ? partner.commissionMonths : tierInfo.months;
  const firstPurchaseAt = await firstLedgerPurchaseForCustomer(partner.email, customerHash) || purchasedAt;
  const commissionEndsAt = addMonthsIso(firstPurchaseAt, commissionMonths);
  const inCommissionWindow = commissionMonths > 0 && Date.parse(purchasedAt) <= Date.parse(commissionEndsAt);
  const shareAmount = inCommissionWindow ? roundMoney(netRevenue * commissionRate / 100) : 0;
  const id = `rc_${hashId(revenueCatEventId(event))}`;
  const status: PartnerLedgerStatus = grossRevenue > 0 && shareAmount > 0 ? "pending" : "ignored";
  const record: PartnerLedgerRecord = {
    id,
    partnerEmail: partner.email,
    referralCode: attribution.referralCode || cleanReferralCodeValue(partner.referralCode),
    customerHash,
    appUserIdHash: appHash,
    revenueEventId: revenueCatEventId(event),
    transactionId: cleanPortalText(event?.transaction_id || event?.transaction_identifier || "", 160),
    originalTransactionId: cleanPortalText(event?.original_transaction_id || event?.original_transaction_identifier || "", 160),
    eventType: type,
    productId,
    tier: productTier(productId),
    store: cleanPortalText(event?.store || "", 80),
    environment: cleanPortalText(event?.environment || "", 80),
    currency: cleanPortalText(event?.currency || event?.currency_code || event?.price_currency || "", 16) || "USD",
    grossRevenue,
    netRevenue,
    commissionRate,
    commissionMonths,
    shareAmount,
    monthlyEquivalent: monthlyEquivalent(netRevenue, productId),
    status,
    purchasedAt,
    expirationAt,
    confirmedAt: addDaysIso(purchasedAt, PARTNER_COMMISSION_HOLD_DAYS),
    createdAt: isoNow(),
    updatedAt: isoNow(),
  };
  const col = portalLedgerCollection();
  if (!col) {
    partnerLedgerMemory.set(record.id, record);
    return record;
  }
  await col.doc(record.id).set(record, { merge: true });
  return record;
}

async function voidPartnerLedgerForRevenueCatEvent(event: any): Promise<number> {
  const ids = Array.from(new Set([
    cleanPortalText(event?.transaction_id || event?.transaction_identifier || "", 160),
    cleanPortalText(event?.original_transaction_id || event?.original_transaction_identifier || "", 160),
  ].filter(Boolean)));
  if (!ids.length) return 0;
  const col = portalLedgerCollection();
  let voided = 0;
  if (!col) {
    for (const row of partnerLedgerMemory.values()) {
      if (ids.includes(row.transactionId) || ids.includes(row.originalTransactionId)) {
        partnerLedgerMemory.set(row.id, { ...row, status: "void", voidedAt: isoNow(), voidReason: revenueCatEventType(event), updatedAt: isoNow() });
        voided += 1;
      }
    }
    return voided;
  }
  const seen = new Set<string>();
  for (const id of ids) {
    for (const field of ["transactionId", "originalTransactionId"]) {
      const snap = await col.where(field, "==", id).get();
      for (const doc of snap.docs) {
        if (seen.has(doc.id)) continue;
        seen.add(doc.id);
        await doc.ref.set({
          status: "void",
          voidedAt: isoNow(),
          voidReason: revenueCatEventType(event),
          updatedAt: isoNow(),
        }, { merge: true });
        voided += 1;
      }
    }
  }
  return voided;
}

async function portalAuthFromRequest(req: Request): Promise<PortalAuth> {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) throw new Error("missing_bearer_token");
  const verified = await verifyFirebaseIdToken(token);
  if (!verified.email) throw new Error("firebase_email_required");
  const isAdminEmail = CEO_EMAILS.has(verified.email);
  if (isAdminEmail) {
    const profile = await ensureCeoPortalRecord(verified.email, verified.name);
    return { uid: verified.uid, email: verified.email, displayName: verified.name, role: "admin", isAdmin: true, hasAccess: true, profile };
  }
  const profile = await getPortalRecord(verified.email);
  const role = profile?.status === "active" ? profile.role : null;
  const hasAccess = !!role;
  return { uid: verified.uid, email: verified.email, displayName: verified.name, role, isAdmin: role === "admin", hasAccess, profile };
}

async function requirePortalUser(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = await portalAuthFromRequest(req);
    (res.locals as any).portalAuth = auth;
    return next();
  } catch (e: any) {
    return res.status(401).json({ error: "portal_auth_failed", message: e?.message || "Authentication failed" });
  }
}

async function requirePortalAccess(req: Request, res: Response, next: NextFunction) {
  await requirePortalUser(req, res, () => {});
  const auth = (res.locals as any).portalAuth as PortalAuth | undefined;
  if (!auth) return;
  if (!auth.hasAccess) return res.status(403).json({ error: "portal_not_invited", message: "This account is not approved for the partner portal yet." });
  return next();
}

async function requirePortalAdmin(req: Request, res: Response, next: NextFunction) {
  await requirePortalAccess(req, res, () => {});
  const auth = (res.locals as any).portalAuth as PortalAuth | undefined;
  if (!auth) return;
  if (!auth.isAdmin) return res.status(403).json({ error: "portal_admin_only" });
  return next();
}

function requireFeedbackAdmin(req: Request, res: Response, next: NextFunction) {
  if (!FEEDBACK_ADMIN_KEY) return res.status(503).json({ error: "feedback_admin_not_configured" });
  if (safeSecretEqual(req.get("x-ss-admin"), FEEDBACK_ADMIN_KEY)) return next();
  return res.status(401).json({ error: "unauthorized_admin" });
}

function cleanFeedbackText(value: unknown, max = 4000): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function isoNow(): string {
  return new Date().toISOString();
}

function feedbackCollection() {
  const fs = feedbackStore();
  return fs ? fs.collection("feedback") : null;
}

function feedbackDocToEntry(id: string, raw: any): FeedbackEntry {
  const createdAtRaw = raw?.createdAt;
  const createdAt =
    typeof createdAtRaw?.toDate === "function"
      ? createdAtRaw.toDate().toISOString()
      : typeof createdAtRaw === "string"
        ? createdAtRaw
        : isoNow();
  return {
    id,
    message: cleanFeedbackText(raw?.message, 4000),
    email: cleanFeedbackText(raw?.email, 240),
    createdAt,
    installId: cleanFeedbackText(raw?.installId, 160),
    installHash: cleanFeedbackText(raw?.installHash, 64),
    tier: normalizeServerTier(raw?.tier),
    persona: cleanFeedbackText(raw?.persona, 64) || "general",
    appVersion: cleanFeedbackText(raw?.appVersion, 64),
    platform: cleanFeedbackText(raw?.platform, 64),
    page: cleanFeedbackText(raw?.page, 80),
    status: "new",
  };
}

async function saveFeedback(entry: Omit<FeedbackEntry, "id">): Promise<FeedbackEntry> {
  const fsCol = feedbackCollection();
  if (!fsCol) {
    const id = `feedback_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
    const stored = { id, ...entry };
    feedbackMemory.set(id, stored);
    return stored;
  }
  const ref = fsCol.doc();
  await ref.set({
    ...entry,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { id: ref.id, ...entry };
}

async function listFeedback(limit = 200): Promise<FeedbackEntry[]> {
  const fsCol = feedbackCollection();
  if (!fsCol) {
    return [...feedbackMemory.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  }
  const snap = await fsCol.orderBy("createdAt", "desc").limit(Math.max(1, Math.min(limit, 500))).get();
  return snap.docs.map((doc) => feedbackDocToEntry(doc.id, doc.data()));
}

async function summarizeFeedbackWithAI(entries: FeedbackEntry[]): Promise<{ summary: string; sentiment: string; themes: string[] }> {
  const sample = entries.slice(0, 80).map((entry, idx) => ({
    n: idx + 1,
    createdAt: entry.createdAt,
    tier: entry.tier,
    platform: entry.platform,
    message: entry.message,
  }));
  const response = await generateContentWithTimeout({
    model: MODEL,
    contents: [
      {
        role: "user",
        parts: [{
          text:
            `You are summarizing app feedback for the Fasti product owner.\n` +
            `Return compact JSON with keys: summary, sentiment, themes.\n` +
            `sentiment must be one of: very_positive, positive, mixed, negative, very_negative.\n` +
            `themes must be an array of 3-6 short issue/opportunity labels.\n` +
            `Focus on repeated patterns, not one-off noise.\n\n` +
            `Feedback entries:\n${JSON.stringify(sample)}`,
        }],
      },
    ],
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          sentiment: { type: Type.STRING },
          themes: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ["summary", "sentiment", "themes"],
      },
    },
  });
  return safeJsonParse(response.text, {
    summary: "Feedback volume is high, but the AI summary could not be generated.",
    sentiment: "mixed",
    themes: [],
  });
}

async function buildFeedbackFixPrompt(entries: FeedbackEntry[]): Promise<{ prompt: string }> {
  const sample = entries.slice(0, 100).map((entry, idx) => ({
    n: idx + 1,
    createdAt: entry.createdAt,
    tier: entry.tier,
    platform: entry.platform,
    message: entry.message,
  }));
  const response = await generateContentWithTimeout({
    model: MODEL,
    contents: [
      {
        role: "user",
        parts: [{
          text:
            `You are preparing a handoff prompt for a coding AI agent.\n` +
            `Based on the feedback below, write a single prompt the product owner can paste into an AI coding agent.\n` +
            `The prompt must:\n` +
            `1. Group likely issues into clear problem areas.\n` +
            `2. Prioritize them in order of user pain and likely product impact.\n` +
            `3. Call out quick wins, regression risks, and suggested verification.\n` +
            `4. Be concrete and action-oriented, not vague.\n` +
            `5. Avoid mentioning that you are an AI.\n\n` +
            `Feedback entries:\n${JSON.stringify(sample)}`,
        }],
      },
    ],
    config: {
      temperature: 0.4,
    },
  });
  return { prompt: (response.text || "").trim() || "Review recent user feedback, group issues by theme, prioritize by user impact, propose fixes, and include validation steps." };
}

function analyticsCollection() {
  const fs = quotaStore();
  return fs ? fs.collection("analytics_events") : null;
}

function cleanAnalyticsName(value: unknown, max = 80): string {
  return cleanPortalText(value, max).replace(/[^\w:.-]/g, "_");
}

function cleanAnalyticsMeta(value: unknown): AnalyticsMeta {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: AnalyticsMeta = {};
  for (const [rawKey, rawValue] of Object.entries(value as Record<string, unknown>).slice(0, 18)) {
    const key = cleanAnalyticsName(rawKey, 48);
    if (!key || rawValue == null) continue;
    if (typeof rawValue === "boolean") out[key] = rawValue;
    else if (typeof rawValue === "number" && Number.isFinite(rawValue)) out[key] = Math.round(rawValue * 1000) / 1000;
    else out[key] = cleanPortalText(rawValue, 160);
  }
  return out;
}

function analyticsDocToRecord(id: string, raw: any): AnalyticsEventRecord {
  return {
    id,
    name: cleanAnalyticsName(raw?.name),
    category: cleanAnalyticsName(raw?.category, 48) || "event",
    feature: cleanPortalText(raw?.feature, 80),
    screen: cleanPortalText(raw?.screen, 80),
    target: cleanPortalText(raw?.target, 140),
    path: cleanPortalText(raw?.path, 240),
    sessionId: cleanPortalText(raw?.sessionId, 100),
    hasInstallId: raw?.hasInstallId === true ? true : raw?.hasInstallId === false ? false : undefined,
    installHash: cleanPortalText(raw?.installHash, 80),
    subjectHash: cleanPortalText(raw?.subjectHash, 80),
    email: normalizeEmail(raw?.email),
    emailHash: cleanPortalText(raw?.emailHash, 80),
    tier: normalizeServerTier(raw?.tier),
    authSource: ["firebase", "revenuecat", "override", "ip", "install"].includes(raw?.authSource) ? raw.authSource : "ip",
    platform: cleanPortalText(raw?.platform, 48),
    appVersion: cleanPortalText(raw?.appVersion, 64),
    locale: cleanPortalText(raw?.locale, 48),
    country: cleanPortalText(raw?.country, 32).toUpperCase(),
    timezone: cleanPortalText(raw?.timezone, 80),
    viewport: cleanPortalText(raw?.viewport, 40),
    referrer: cleanPortalText(raw?.referrer, 240),
    userAgentHash: cleanPortalText(raw?.userAgentHash, 80),
    ipHash: cleanPortalText(raw?.ipHash, 80),
    createdAt: timestampToIso(raw?.createdAtIso || raw?.createdAt),
    meta: cleanAnalyticsMeta(raw?.meta),
  };
}

function analyticsContextFromBody(body: any) {
  const context = body?.context && typeof body.context === "object" ? body.context : {};
  return {
    appVersion: cleanPortalText(context.appVersion, 64),
    platform: cleanPortalText(context.platform, 48),
    locale: cleanPortalText(context.locale, 48),
    country: cleanPortalText(context.country, 32).toUpperCase(),
    timezone: cleanPortalText(context.timezone, 80),
    viewport: cleanPortalText(context.viewport, 40),
    referrer: cleanPortalText(context.referrer, 240),
    userAgent: cleanPortalText(context.userAgent, 300),
  };
}

async function saveAnalyticsBatch(req: Request): Promise<{ saved: number }> {
  const events = Array.isArray(req.body?.events) ? req.body.events.slice(0, 30) : [];
  if (!events.length) return { saved: 0 };
  const trusted = await trustedRequestContext(req);
  const context = analyticsContextFromBody(req.body);
  const installId = cleanPortalText(req.get("x-ss-install") || "", 180);
  const sessionId = cleanPortalText(req.body?.sessionId, 100) || `server_${Date.now().toString(36)}`;
  const subjectHash = hashId(trusted.subject || `ip:${requestIp(req)}`);
  const email = normalizeEmail(trusted.email);
  if (email && ANALYTICS_EXCLUDED_EMAILS.has(email)) return { saved: 0 };
  const shared = {
    sessionId,
    installHash: hashId(`install:${installId || requestIp(req)}`),
    subjectHash,
    email,
    emailHash: email ? hashId(`email:${email}`) : "",
    tier: trusted.tier,
    authSource: trusted.source,
    platform: context.platform,
    appVersion: context.appVersion,
    locale: context.locale,
    country: context.country,
    timezone: context.timezone,
    viewport: context.viewport,
    referrer: context.referrer,
    userAgentHash: context.userAgent ? hashId(`ua:${context.userAgent}`) : "",
    ipHash: hashId(`ip:${requestIp(req)}`),
  };
  const now = isoNow();
  const records = events.map((event: any, idx: number): AnalyticsEventRecord => ({
    id: `ae_${Date.now().toString(36)}_${idx}_${randomBytes(4).toString("hex")}`,
    name: cleanAnalyticsName(event?.name) || "event",
    category: cleanAnalyticsName(event?.category, 48) || "event",
    feature: cleanPortalText(event?.feature, 80),
    screen: cleanPortalText(event?.screen, 80),
    target: cleanPortalText(event?.target, 140),
    path: cleanPortalText(event?.path, 240),
    createdAt: timestampToIso(event?.at) || now,
    meta: cleanAnalyticsMeta(event?.meta),
    hasInstallId: !!installId,
    ...shared,
  }));
  const col = analyticsCollection();
  if (!col) {
    for (const record of records) analyticsMemory.set(record.id, record);
    return { saved: records.length };
  }
  const batch = quotaStore()!.batch();
  for (const record of records) {
    batch.set(col.doc(record.id), {
      ...record,
      createdAtIso: record.createdAt,
      createdAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();
  return { saved: records.length };
}

async function listAnalyticsEvents(days = 30, limit = 5000): Promise<AnalyticsEventRecord[]> {
  const safeDays = Math.max(1, Math.min(Math.round(days) || 30, 240));
  const safeLimit = Math.max(100, Math.min(Math.round(limit) || 5000, 10000));
  const since = daysAgoIso(safeDays);
  const col = analyticsCollection();
  if (!col) {
    return [...analyticsMemory.values()]
      .filter((entry) => eventInWindow(entry.createdAt, since))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, safeLimit);
  }
  const snap = await col
    .where("createdAtIso", ">=", since)
    .orderBy("createdAtIso", "desc")
    .limit(safeLimit)
    .get();
  return snap.docs.map((doc) => analyticsDocToRecord(doc.id, doc.data()));
}

function analyticsUserKey(event: AnalyticsEventRecord): string {
  return analyticsPersonKey(event) || `unattributed:${event.sessionId || event.ipHash || event.id}`;
}

function analyticsPersonKey(event: AnalyticsEventRecord): string | null {
  const email = normalizeEmail(event.email);
  if (email) return `email:${email}`;
  if (event.subjectHash && event.authSource !== "ip") return `subject:${event.subjectHash}`;
  if (event.installHash && event.hasInstallId !== false) return `install:${event.installHash}`;
  return null;
}

function isExcludedAnalyticsEvent(event: AnalyticsEventRecord): boolean {
  const email = normalizeEmail(event.email);
  return !!email && ANALYTICS_EXCLUDED_EMAILS.has(email);
}

function isSyntheticAnalyticsEvent(event: AnalyticsEventRecord): boolean {
  const platform = event.platform.toLowerCase().trim();
  const session = event.sessionId.toLowerCase();
  const version = event.appVersion.toLowerCase();
  return platform === "smoke" ||
    platform === "e2e" ||
    platform === "playwright" ||
    platform === "puppeteer" ||
    platform.includes("smoke") ||
    session.includes("smoke") ||
    version.includes("smoke");
}

function isQualifiedProductAnalyticsEvent(event: AnalyticsEventRecord): boolean {
  const platform = event.platform.toLowerCase().trim();
  if (platform !== "web") return true;
  if (normalizeEmail(event.email)) return true;
  return event.authSource === "firebase" || event.authSource === "revenuecat" || event.authSource === "override";
}

function topCounts(values: string[], limit = 8): AnalyticsCount[] {
  const counts = new Map<string, number>();
  for (const raw of values) {
    const label = cleanPortalText(raw || "unknown", 140) || "unknown";
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit);
}

function distinctUsers(events: AnalyticsEventRecord[]): Set<string> {
  const users = new Set<string>();
  for (const event of events) {
    const key = analyticsPersonKey(event);
    if (key) users.add(key);
  }
  return users;
}

function analyticsMetric(events: AnalyticsEventRecord[]): AnalyticsFunnelMetric {
  return { events: events.length, users: distinctUsers(events).size };
}

function eventsNamed(events: AnalyticsEventRecord[], names: string | string[]): AnalyticsEventRecord[] {
  const wanted = new Set(Array.isArray(names) ? names : [names]);
  return events.filter((event) => wanted.has(event.name));
}

function analyticsMetaText(event: AnalyticsEventRecord, key: string, max = 160): string {
  return cleanPortalText(event.meta?.[key], max);
}

function isSiteAnalyticsEvent(event: AnalyticsEventRecord): boolean {
  return event.category === "site" || event.feature === "marketing" || event.name.startsWith("site_");
}

function isPublicSiteAnalyticsInput(event: any): boolean {
  const name = cleanAnalyticsName(event?.name);
  const category = cleanAnalyticsName(event?.category, 48);
  const feature = cleanPortalText(event?.feature, 80);
  return category === "site" || feature === "marketing" || name.startsWith("site_");
}

function analyticsReferrerHost(raw: string): string {
  const value = cleanPortalText(raw, 240);
  if (!value) return "";
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return value.replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "");
  }
}

function analyticsTrafficSource(event: AnalyticsEventRecord): string {
  const source = analyticsMetaText(event, "utm_source", 80) || analyticsMetaText(event, "last_utm_source", 80) || analyticsMetaText(event, "first_utm_source", 80);
  const medium = analyticsMetaText(event, "utm_medium", 80) || analyticsMetaText(event, "last_utm_medium", 80) || analyticsMetaText(event, "first_utm_medium", 80);
  if (source && medium) return `${source} / ${medium}`;
  if (source) return source;
  const partner = analyticsMetaText(event, "ref", 80) || analyticsMetaText(event, "partner", 80) || analyticsMetaText(event, "last_ref", 80);
  if (partner) return `partner:${partner}`;
  if (analyticsMetaText(event, "click_id_google", 40) || analyticsMetaText(event, "last_click_id_google", 40)) return "google paid";
  if (analyticsMetaText(event, "click_id_meta", 40) || analyticsMetaText(event, "last_click_id_meta", 40)) return "meta paid";
  if (analyticsMetaText(event, "click_id_tiktok", 40) || analyticsMetaText(event, "last_click_id_tiktok", 40)) return "tiktok paid";
  const refHost = analyticsMetaText(event, "referrerHost", 120) || analyticsReferrerHost(event.referrer);
  return refHost || "direct";
}

function analyticsCampaign(event: AnalyticsEventRecord): string {
  return analyticsMetaText(event, "utm_campaign", 120) ||
    analyticsMetaText(event, "last_utm_campaign", 120) ||
    analyticsMetaText(event, "first_utm_campaign", 120) ||
    "none";
}

function analyticsDeviceLabel(event: AnalyticsEventRecord): string {
  const viewport = event.viewport || "";
  const width = Number(viewport.split("x")[0]);
  if (Number.isFinite(width) && width > 0) {
    if (width < 640) return "mobile web";
    if (width < 1024) return "tablet web";
    return "desktop web";
  }
  return event.platform || "web";
}

function isAnalyticsPurchaseCancelError(event: AnalyticsEventRecord): boolean {
  if (event.name !== "paywall_purchase_error") return false;
  const code = analyticsMetaText(event, "errorCode", 80).toLowerCase();
  const error = analyticsMetaText(event, "error", 260).toLowerCase();
  const haystack = `${code} ${error}`;
  return !!(
    code === "1" ||
    code === "purchase_cancelled" ||
    code === "purchase_cancelled_error" ||
    /\b(user\s*)?cancell?ed\b/.test(haystack)
  );
}

function paywallErrorDiagnostic(event: AnalyticsEventRecord): AnalyticsPaywallError {
  const error =
    analyticsMetaText(event, "error", 260) ||
    (event.name === "paywall_manage_failed" ? "Could not open subscription management" : event.name);
  return {
    createdAt: event.createdAt,
    name: event.name,
    target: cleanPortalText(event.target, 120),
    error,
    errorCode: analyticsMetaText(event, "errorCode", 80),
    billingMode: analyticsMetaText(event, "billingMode", 40),
    plan: analyticsMetaText(event, "picked", 40) || cleanPortalText(event.target, 40),
    interval: analyticsMetaText(event, "interval", 40),
    user: normalizeEmail(event.email) || "Anonymous",
    country: cleanPortalText(event.country, 40),
    timezone: cleanPortalText(event.timezone, 80),
    platform: cleanPortalText(event.platform, 40),
    appVersion: cleanPortalText(event.appVersion, 40),
  };
}

type AnalyticsDashboardUser = AnalyticsDashboard["users"][number];

function topUserAttributeCounts(users: AnalyticsDashboardUser[], picker: (user: AnalyticsDashboardUser) => string, limit = 8): AnalyticsCount[] {
  const counts = new Map<string, number>();
  for (const user of users) {
    const label = cleanPortalText(picker(user) || "unknown", 140) || "unknown";
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit);
}

// All analytics day-bucketing is pinned to one timezone (the owner's) so daily
// series, cohorts, delta windows, and "today" agree with each other. en-CA
// formatting yields YYYY-MM-DD.
const ANALYTICS_TZ = "America/Toronto";
const analyticsDayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: ANALYTICS_TZ, year: "numeric", month: "2-digit", day: "2-digit" });
function analyticsDayKey(iso: string): string {
  const date = new Date(iso);
  return analyticsDayFmt.format(Number.isFinite(date.getTime()) ? date : new Date());
}

function addDaysKey(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return dateKey;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetweenKeys(a: string, b: string): number {
  const av = Date.parse(`${a}T12:00:00Z`);
  const bv = Date.parse(`${b}T12:00:00Z`);
  if (!Number.isFinite(av) || !Number.isFinite(bv)) return 0;
  return Math.round((bv - av) / 86_400_000);
}

function retentionPoint(returned: number, total: number, mature: boolean): AnalyticsRetentionPoint {
  return {
    users: mature ? returned : 0,
    rate: mature && total ? Math.round((returned / total) * 1000) / 10 : null,
    mature,
  };
}

function buildAnalyticsRetention(allEvents: AnalyticsEventRecord[], rangeDays: number, todayKey: string): AnalyticsDashboard["retention"] {
  const offsets = { d0: 0, d1: 1, d7: 7, d14: 14, d30: 30 } as const;
  const byUser = new Map<string, { first: string; days: Set<string> }>();
  for (const event of allEvents) {
    const key = analyticsPersonKey(event);
    if (!key) continue;
    const day = analyticsDayKey(event.createdAt);
    const row = byUser.get(key) || { first: day, days: new Set<string>() };
    if (day < row.first) row.first = day;
    row.days.add(day);
    byUser.set(key, row);
  }
  const rangeStart = addDaysKey(todayKey, -Math.max(0, rangeDays - 1));
  const cohortUsers = new Map<string, Array<{ days: Set<string> }>>();
  for (const row of byUser.values()) {
    if (row.first < rangeStart || row.first > todayKey) continue;
    const list = cohortUsers.get(row.first) || [];
    list.push({ days: row.days });
    cohortUsers.set(row.first, list);
  }
  const matureSummary: Record<"d1" | "d7" | "d14" | "d30", { users: number; returned: number }> = {
    d1: { users: 0, returned: 0 },
    d7: { users: 0, returned: 0 },
    d14: { users: 0, returned: 0 },
    d30: { users: 0, returned: 0 },
  };
  const cohorts: AnalyticsRetentionCohort[] = [...cohortUsers.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, 45)
    .map(([cohortDate, users]) => {
      const total = users.length;
      const point = (key: keyof typeof offsets) => {
        const offset = offsets[key];
        const mature = daysBetweenKeys(cohortDate, todayKey) >= offset;
        const target = addDaysKey(cohortDate, offset);
        const returned = key === "d0"
          ? total
          : users.filter((user) => user.days.has(target)).length;
        if (key !== "d0" && mature) {
          matureSummary[key].users += total;
          matureSummary[key].returned += returned;
        }
        return retentionPoint(returned, total, mature);
      };
      return {
        cohortDate,
        users: total,
        d0: point("d0"),
        d1: point("d1"),
        d7: point("d7"),
        d14: point("d14"),
        d30: point("d30"),
      };
    });
  return {
    intervals: ["d0", "d1", "d7", "d14", "d30"],
    summary: {
      d1: retentionPoint(matureSummary.d1.returned, matureSummary.d1.users, matureSummary.d1.users > 0),
      d7: retentionPoint(matureSummary.d7.returned, matureSummary.d7.users, matureSummary.d7.users > 0),
      d14: retentionPoint(matureSummary.d14.returned, matureSummary.d14.users, matureSummary.d14.users > 0),
      d30: retentionPoint(matureSummary.d30.returned, matureSummary.d30.users, matureSummary.d30.users > 0),
    },
    cohorts,
  };
}

// ── decision-layer helpers ─────────────────────────────────────────────────
// Every rate ships as {num, den, rate|null}: below the sample-size gate the
// percentage is never serialized, so neither the UI nor the AI can quote it.
function gatedRate(num: number, den: number, gate: number): AnalyticsGatedRate {
  const sufficient = den >= gate;
  return { num, den, rate: sufficient && den > 0 ? Math.round((num / den) * 1000) / 10 : null, insufficientN: !sufficient };
}

// Delta chips compare complete days only (both windows exclude today) so a
// half-elapsed day never reads as a decline. Relative % needs a base of ≥5 —
// a 1→2 change must never render "+100%".
function deltaMetric(current: number, cmpCurrent: number, cmpPrevious: number, computable: boolean): AnalyticsDeltaMetric {
  if (!computable) return { current, previous: null, deltaAbs: null, deltaPct: null };
  return {
    current,
    previous: cmpPrevious,
    deltaAbs: cmpCurrent - cmpPrevious,
    deltaPct: cmpPrevious >= 5 ? Math.round(((cmpCurrent - cmpPrevious) / cmpPrevious) * 1000) / 10 : null,
  };
}

function medianOf(values: number[]): number | null {
  if (values.length < 3) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Monday of the ISO week containing the given day key. */
function isoWeekStartKey(dayKey: string): string {
  const date = new Date(`${dayKey}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return dayKey;
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

// List-price CAD; keep in sync with src/lib/tiers.ts. Yearly is expressed as a
// per-month equivalent for MRR (59.99/12, 119.99/12).
const TIER_PRICE_CAD: Record<"plus" | "pro", { monthly: number; yearlyPerMonth: number; yearlyFull: number }> = {
  plus: { monthly: 6.99, yearlyPerMonth: 5.0, yearlyFull: 59.99 },
  pro: { monthly: 13.99, yearlyPerMonth: 10.0, yearlyFull: 119.99 },
};

const POSITIVE_SUB_STATUSES = new Set(["active", "cancelled_active", "billing_grace"]);

/**
 * Subscription truth from RevenueCat entitlements. Sandbox (TestFlight) rows
 * are hard-walled from every money number: they surface only as a separate
 * count. Expiry is trusted as recorded — no optimistic inference — because an
 * inflated MRR is worse than an unknown one.
 */
export function buildRevenueSummary(
  rows: ServerEntitlementRecord[],
  ledger: PartnerLedgerRecord[],
  nowMs: number,
  sinceIso: string,
): AnalyticsRevenueSummary {
  const freshest = new Map<string, ServerEntitlementRecord>();
  for (const row of rows) {
    const key = row.appUserIdHash || row.id;
    const prev = freshest.get(key);
    if (!prev || (Date.parse(row.updatedAt || "") || 0) > (Date.parse(prev.updatedAt || "") || 0)) freshest.set(key, row);
  }
  const classified: Array<AnalyticsRevenueSubRow & { updatedAt: string }> = [];
  for (const row of freshest.values()) {
    const tier = row.tier !== "free" ? row.tier : productTier(row.productId);
    if (tier === "free") continue; // never carried a paid product — not a subscription row
    const interval = productInterval(row.productId);
    const environment = String(row.environment || "").toUpperCase() === "PRODUCTION" ? "production" : "sandbox";
    const lastEventType = String(row.lastEventType || "").toUpperCase();
    const expiresMs = row.expiresAt ? Date.parse(row.expiresAt) : NaN;
    let status: AnalyticsRevenueSubRow["status"];
    if (lastEventType === "EXPIRATION") status = "inactive";
    else if (!Number.isFinite(expiresMs)) status = "unknown_expiry";
    else if (expiresMs > nowMs) status = lastEventType === "CANCELLATION" ? "cancelled_active" : "active";
    else if (lastEventType === "BILLING_ISSUE" && expiresMs + 3 * 86_400_000 > nowMs) status = "billing_grace";
    else status = "inactive";
    classified.push({
      tier,
      interval,
      store: row.store || "unknown",
      environment,
      status,
      lastEventType,
      expiresAt: row.expiresAt || "",
      daysLeft: Number.isFinite(expiresMs) ? Math.max(0, Math.ceil((expiresMs - nowMs) / 86_400_000)) : null,
      monthlyValue: (tier === "plus" || tier === "pro") && interval !== "unknown"
        ? (interval === "monthly" ? TIER_PRICE_CAD[tier].monthly : TIER_PRICE_CAD[tier].yearlyPerMonth)
        : null,
      updatedAt: row.updatedAt || "",
    });
  }
  const production = classified.filter((row) => row.environment === "production");
  const sandbox = classified.filter((row) => row.environment === "sandbox");
  const activeProd = production.filter((row) => POSITIVE_SUB_STATUSES.has(row.status));
  const byTierInterval = { plusMonthly: 0, plusYearly: 0, proMonthly: 0, proYearly: 0 };
  let estMrr = 0;
  let unpriced = 0;
  for (const row of activeProd) {
    if (row.monthlyValue == null) unpriced += 1;
    else estMrr += row.monthlyValue;
    if (row.tier === "plus" && row.interval === "monthly") byTierInterval.plusMonthly += 1;
    if (row.tier === "plus" && row.interval === "yearly") byTierInterval.plusYearly += 1;
    if (row.tier === "pro" && row.interval === "monthly") byTierInterval.proMonthly += 1;
    if (row.tier === "pro" && row.interval === "yearly") byTierInterval.proYearly += 1;
  }
  const inWindow = (iso: string) => !!iso && iso >= sinceIso;
  const renewCandidates = activeProd
    .filter((row) => row.status === "active" && row.expiresAt)
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
  const next = renewCandidates[0] || null;
  const stripUpdatedAt = ({ updatedAt: _updatedAt, ...rest }: AnalyticsRevenueSubRow & { updatedAt: string }): AnalyticsRevenueSubRow => rest;
  const statusOrder: Record<AnalyticsRevenueSubRow["status"], number> = { cancelled_active: 0, billing_grace: 1, unknown_expiry: 2, active: 3, inactive: 4 };
  const subs = production
    .filter((row) => row.status !== "inactive")
    .sort((a, b) => statusOrder[a.status] - statusOrder[b.status] || a.expiresAt.localeCompare(b.expiresAt))
    .slice(0, 12)
    .map(stripUpdatedAt);
  const notes = [
    "Est. MRR is list-price CAD before store fees and taxes.",
    "lastEventType is last-writer-wins from RevenueCat webhooks; new/churned counts are approximate.",
  ];
  if (sandbox.length) notes.push(`${sandbox.length} sandbox (TestFlight) entitlement(s) excluded from all money numbers.`);
  return {
    productionActive: activeProd.length,
    payersPlus: activeProd.filter((row) => row.tier === "plus").length,
    payersPro: activeProd.filter((row) => row.tier === "pro").length,
    sandboxActive: sandbox.filter((row) => POSITIVE_SUB_STATUSES.has(row.status)).length,
    unknownExpiry: production.filter((row) => row.status === "unknown_expiry").length,
    unpriced,
    estMrr: roundMoney(estMrr),
    byTierInterval,
    cancelledActive: production.filter((row) => row.status === "cancelled_active").map(stripUpdatedAt),
    subs,
    sandboxSubs: sandbox.filter((row) => row.status !== "inactive").slice(0, 8).map(stripUpdatedAt),
    newProduction: production.filter((row) => row.lastEventType === "INITIAL_PURCHASE" && inWindow(row.updatedAt)).length,
    churnedProduction: production.filter((row) => (row.lastEventType === "CANCELLATION" || row.lastEventType === "EXPIRATION") && inWindow(row.updatedAt)).length,
    nextRenewal: next
      ? {
          at: next.expiresAt,
          amount: next.tier === "plus" || next.tier === "pro"
            ? (next.interval === "monthly" ? TIER_PRICE_CAD[next.tier].monthly : next.interval === "yearly" ? TIER_PRICE_CAD[next.tier].yearlyFull : null)
            : null,
          tier: next.tier,
        }
      : null,
    partnerNetRevenue: roundMoney(ledger
      .filter((row) => String(row.environment || "").toUpperCase() === "PRODUCTION")
      .filter((row) => row.status === "pending" || row.status === "confirmed" || row.status === "paid")
      .filter((row) => inWindow(row.purchasedAt))
      .reduce((sum, row) => sum + (Number(row.netRevenue) || 0), 0)),
    notes,
  };
}

/**
 * Rule-based alerts. Rates only gate rate-based rules — a single production
 * cancellation is a fact worth a red row at any sample size.
 */
export function buildAlerts(dashboard: AnalyticsDashboard, revenue: AnalyticsRevenueSummary): AnalyticsAlert[] {
  const alerts: AnalyticsAlert[] = [];
  for (const row of revenue.cancelledActive.slice(0, 3)) {
    alerts.push({
      severity: "red",
      code: "production_churn",
      text: `A ${row.tier} payer cancelled — access ends ${row.daysLeft != null ? `in ${row.daysLeft}d` : "soon"}. Reach out before they're gone.`,
    });
  }
  if (revenue.churnedProduction > revenue.cancelledActive.length) {
    alerts.push({ severity: "red", code: "production_churn", text: `${revenue.churnedProduction} production subscription(s) churned in this window.` });
  }
  const startEvents = dashboard.funnels.paywall.purchasesStarted.events;
  const errorEvents = dashboard.funnels.paywall.errors.events;
  const topCode = dashboard.paywallFunnel.frictions.topErrorCodes[0]?.code || "";
  if (startEvents >= 10 && errorEvents / startEvents > 0.2) {
    alerts.push({ severity: "red", code: "paywall_errors", text: `Paywall errors are ${Math.round((errorEvents / startEvents) * 100)}% of purchase attempts (${errorEvents}/${startEvents})${topCode ? ` — top code: ${topCode}` : ""}.` });
  } else if (errorEvents > 0 && startEvents < 10) {
    alerts.push({ severity: "grey", code: "paywall_errors", text: `${errorEvents} paywall purchase error(s) (n=${startEvents} starts — too few for a rate)${topCode ? ` — top code: ${topCode}` : ""}.` });
  }
  if (dashboard.appOpenPulse.last24h === 0 && dashboard.appOpenPulse.prior7dMean >= 3) {
    alerts.push({ severity: "red", code: "instrumentation_dead", text: "No app opens recorded in 24h — the app or analytics pipeline may be broken." });
  }
  for (const row of dashboard.atRisk.filter((entry) => entry.flag === "payer_quiet").slice(0, 2)) {
    alerts.push({ severity: "amber", code: "payer_quiet", text: `Payer inactive 7+ days (inferred from event tier) — check in: ${row.email || row.id}` });
  }
  const act = dashboard.verdict.activated;
  const newPrev = dashboard.verdict.newInstalls.previous;
  const actPrev = act.delta.previous;
  if (newPrev != null && actPrev != null && dashboard.verdict.newInstalls.current >= 8 && newPrev >= 8 && act.den > 0) {
    const currentRate = act.num / act.den;
    const previousRate = actPrev / newPrev;
    if (previousRate - currentRate >= 0.15) {
      alerts.push({ severity: "amber", code: "activation_drop", text: `Activation fell ${Math.round((previousRate - currentRate) * 100)} points vs the previous window (${act.num}/${act.den} now).` });
    }
  }
  const wau = dashboard.verdict.wau;
  if (wau.previous != null && wau.current >= 0 && wau.previous >= 10 && wau.current <= 0.7 * wau.previous) {
    alerts.push({ severity: "amber", code: "wau_down", text: `Weekly active users dropped to ${wau.current} from ${wau.previous}.` });
  }
  if (dashboard.paywallFunnel.successEventCount !== revenue.newProduction) {
    alerts.push({
      severity: "grey",
      code: "event_mismatch",
      text: `${dashboard.paywallFunnel.successEventCount} purchase-success events vs ${revenue.newProduction} production purchases in RevenueCat — the difference is TestFlight sandbox. Trust entitlements.`,
    });
  }
  const severityRank = { red: 0, amber: 1, grey: 2 } as const;
  const sorted = alerts.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]).slice(0, 5);
  if (!sorted.length) {
    sorted.push({ severity: "grey", code: "all_clear", text: `No alerts. Biggest open question: ${dashboard.activation.biggestLeak || "collect more data"}.` });
  }
  return sorted;
}

export function buildAnalyticsDashboard(allEvents: AnalyticsEventRecord[], rangeDays: number, opts: { truncated?: boolean } = {}): AnalyticsDashboard {
  const safeDays = Math.max(1, Math.min(Math.round(rangeDays) || 30, 180));
  const now = Date.now();
  const todayKey = analyticsDayKey(new Date(now).toISOString());
  const rangeSince = daysAgoIso(safeDays);
  const analyticsEvents = allEvents.filter((event) => !isSyntheticAnalyticsEvent(event) && !isExcludedAnalyticsEvent(event));
  const qualifiedAnalyticsEvents = analyticsEvents.filter(isQualifiedProductAnalyticsEvent);
  const events = qualifiedAnalyticsEvents.filter((event) => eventInWindow(event.createdAt, rangeSince));
  const siteEvents = analyticsEvents
    .filter(isSiteAnalyticsEvent)
    .filter((event) => eventInWindow(event.createdAt, rangeSince));
  const sitePageViews = eventsNamed(siteEvents, "site_page_view");
  const siteVisits = eventsNamed(siteEvents, "site_visit");
  const siteCtaClicks = eventsNamed(siteEvents, "site_cta_click");
  const siteOutboundClicks = eventsNamed(siteEvents, "site_outbound_click");
  const siteScrollEvents = eventsNamed(siteEvents, "site_scroll_depth");
  const since7 = daysAgoIso(7);
  const sessions = new Set(events.map((event) => event.sessionId).filter(Boolean));
  const users = distinctUsers(events);
  const clicks = events.filter((event) => event.category === "click" || event.name === "ui_click");
  const knownUsers = new Set(events.filter((event) => event.email).map((event) => event.email));
  const anonymousUsers = new Set(events
    .filter((event) => !event.email)
    .map(analyticsPersonKey)
    .filter((key): key is string => !!key));
  const series = Array.from({ length: safeDays }, (_, i) => {
    const date = addDaysKey(todayKey, -(safeDays - 1 - i));
    const dayEvents = events.filter((event) => analyticsDayKey(event.createdAt) === date);
    return {
      date,
      events: dayEvents.length,
      clicks: dayEvents.filter((event) => event.category === "click" || event.name === "ui_click").length,
      sessions: new Set(dayEvents.map((event) => event.sessionId).filter(Boolean)).size,
      users: distinctUsers(dayEvents).size,
    };
  });
  const userMap = new Map<string, AnalyticsDashboard["users"][number] & { featureCounts: Map<string, number>; screenSet: Set<string>; sessionSet: Set<string> }>();
  for (const event of events) {
    const key = analyticsPersonKey(event);
    if (!key) continue;
    const existing = userMap.get(key);
    const row = existing || {
      id: key,
      email: event.email,
      anonymous: !event.email,
      lastSeen: event.createdAt,
      firstSeen: event.createdAt,
      events: 0,
      clicks: 0,
      sessions: 0,
      screens: 0,
      country: event.country,
      timezone: event.timezone,
      platform: event.platform,
      tier: event.tier,
      topFeature: "",
      featureCounts: new Map<string, number>(),
      screenSet: new Set<string>(),
      sessionSet: new Set<string>(),
    };
    row.email = row.email || event.email;
    row.anonymous = !row.email;
    row.events += 1;
    if (event.category === "click" || event.name === "ui_click") row.clicks += 1;
    const eventAt = Date.parse(event.createdAt);
    if (eventAt > Date.parse(row.lastSeen)) {
      row.lastSeen = event.createdAt;
      row.country = event.country || row.country;
      row.timezone = event.timezone || row.timezone;
      row.platform = event.platform || row.platform;
      row.tier = event.tier;
    }
    if (Date.parse(event.createdAt) < Date.parse(row.firstSeen)) row.firstSeen = event.createdAt;
    row.country = row.country || event.country;
    row.timezone = row.timezone || event.timezone;
    row.platform = row.platform || event.platform;
    if (event.feature) row.featureCounts.set(event.feature, (row.featureCounts.get(event.feature) || 0) + 1);
    if (event.screen) row.screenSet.add(event.screen);
    if (event.sessionId) row.sessionSet.add(event.sessionId);
    userMap.set(key, row);
  }
  const allUserRows = [...userMap.values()].map((row) => {
    const topFeature = [...row.featureCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    return {
      id: row.id,
      email: row.email,
      anonymous: row.anonymous,
      lastSeen: row.lastSeen,
      firstSeen: row.firstSeen,
      events: row.events,
      clicks: row.clicks,
      sessions: row.sessionSet.size,
      screens: row.screenSet.size,
      country: row.country,
      timezone: row.timezone,
      platform: row.platform,
      tier: row.tier,
      topFeature,
    };
  }).sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen));
  const userRows = allUserRows.slice(0, 60);
  const metric = (names: string | string[]) => analyticsMetric(eventsNamed(events, names));
  const paywallPurchaseErrors = eventsNamed(events, "paywall_purchase_error");
  const paywallCancelLikeErrors = paywallPurchaseErrors.filter(isAnalyticsPurchaseCancelError);
  const paywallOperationalErrors = [
    ...paywallPurchaseErrors.filter((event) => !isAnalyticsPurchaseCancelError(event)),
    ...eventsNamed(events, "paywall_manage_failed"),
  ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const paywallCancelled = [
    ...eventsNamed(events, "paywall_purchase_cancelled"),
    ...paywallCancelLikeErrors,
  ];
  const paywallRestoreEmpty = eventsNamed(events, "paywall_restore_empty");

  // ── decision layer ────────────────────────────────────────────────────────
  // Identity aggregation over the FULL fetched window (not just the display
  // range) so first-seen, retention, and previous-window deltas are computed
  // from one consistent per-person view.
  const productEvents = qualifiedAnalyticsEvents.filter((event) => !isSiteAnalyticsEvent(event));
  const CORE_VALUE_EVENTS = new Set(["event_created", "event_saved", "import_ready", "workspace_item_saved", "workspace_course_saved", "money_entry_saved"]);
  type IdentityAgg = {
    id: string; email: string; firstMs: number; lastMs: number; firstDay: string;
    activeDays: Set<string>; onboardedMs: number | null; firstValueMs: number | null;
    importStarted: boolean; importReady: boolean; tier: ServerTier; tierMs: number;
    sourceLabel: string; sourceMs: number;
  };
  const identityMap = new Map<string, IdentityAgg>();
  for (const event of productEvents) {
    const key = analyticsPersonKey(event);
    if (!key) continue;
    const at = Date.parse(event.createdAt);
    if (!Number.isFinite(at)) continue;
    let row = identityMap.get(key);
    if (!row) {
      row = { id: key, email: event.email || "", firstMs: at, lastMs: at, firstDay: "", activeDays: new Set(), onboardedMs: null, firstValueMs: null, importStarted: false, importReady: false, tier: event.tier, tierMs: at, sourceLabel: "", sourceMs: 0 };
      identityMap.set(key, row);
    }
    row.email = row.email || event.email || "";
    if (at < row.firstMs) row.firstMs = at;
    if (at > row.lastMs) row.lastMs = at;
    row.activeDays.add(analyticsDayKey(event.createdAt));
    if (event.name === "onboarding_complete") row.onboardedMs = row.onboardedMs == null ? at : Math.min(row.onboardedMs, at);
    if (CORE_VALUE_EVENTS.has(event.name)) row.firstValueMs = row.firstValueMs == null ? at : Math.min(row.firstValueMs, at);
    if (event.name === "import_started") row.importStarted = true;
    if (event.name === "import_ready") row.importReady = true;
    if (at >= row.tierMs) { row.tier = event.tier; row.tierMs = at; }
    const source = analyticsTrafficSource(event);
    if (source && source !== "direct" && (row.sourceMs === 0 || at < row.sourceMs)) { row.sourceLabel = source; row.sourceMs = at; }
  }
  for (const row of identityMap.values()) row.firstDay = analyticsDayKey(new Date(row.firstMs).toISOString());
  const identities = [...identityMap.values()];

  // Coverage of the fetched (non-synthetic) event log — everything downstream
  // must be honest about how much history actually exists.
  let coverageStartMs = Number.POSITIVE_INFINITY;
  let coverageEndMs = 0;
  for (const event of analyticsEvents) {
    const at = Date.parse(event.createdAt);
    if (!Number.isFinite(at)) continue;
    if (at < coverageStartMs) coverageStartMs = at;
    if (at > coverageEndMs) coverageEndMs = at;
  }
  const hasCoverage = analyticsEvents.length > 0 && Number.isFinite(coverageStartMs);
  const coverageStartDay = hasCoverage ? analyticsDayKey(new Date(coverageStartMs).toISOString()) : todayKey;
  const coverage = {
    start: hasCoverage ? new Date(coverageStartMs).toISOString() : "",
    end: hasCoverage ? new Date(coverageEndMs).toISOString() : "",
    days: hasCoverage ? daysBetweenKeys(coverageStartDay, todayKey) + 1 : 0,
    truncated: !!opts.truncated,
  };

  // Window boundaries. Display window includes today; delta-comparison windows
  // use complete days only.
  const yesterdayKey = addDaysKey(todayKey, -1);
  const rangeStartKey = addDaysKey(todayKey, -(safeDays - 1));
  const cmpCurStartKey = addDaysKey(todayKey, -safeDays);
  const cmpPrevStartKey = addDaysKey(todayKey, -2 * safeDays);
  const cmpPrevEndKey = addDaysKey(todayKey, -safeDays - 1);
  // First 2 days of coverage are left-censored: users first seen there may
  // simply predate the event log, so they can't be called "new installs".
  const leftCensorCutKey = addDaysKey(coverageStartDay, 2);
  const deltasComputable = hasCoverage && !coverage.truncated && safeDays <= 90 && coverageStartDay <= cmpPrevStartKey;

  const eligibleNew = identities.filter((row) => row.firstDay >= leftCensorCutKey);
  const inFirstDayWindow = (rows: IdentityAgg[], from: string, to: string) => rows.filter((row) => row.firstDay >= from && row.firstDay <= to);
  const newInstallRows = inFirstDayWindow(eligibleNew, rangeStartKey, todayKey);
  const newCmpCur = inFirstDayWindow(eligibleNew, cmpCurStartKey, yesterdayKey);
  const newCmpPrev = inFirstDayWindow(eligibleNew, cmpPrevStartKey, cmpPrevEndKey);
  const activatedOf = (rows: IdentityAgg[]) => rows.filter((row) => row.firstValueMs != null && row.firstValueMs - row.firstMs <= 72 * 3_600_000);
  const activatedRows = activatedOf(newInstallRows);

  // W1 return: window-based (any activity on days 1–7 after first-seen), only
  // for users old enough for the window to have fully elapsed.
  const w1Eligible = eligibleNew.filter((row) => row.firstDay >= rangeStartKey && row.firstDay <= addDaysKey(todayKey, -8));
  const w1Returned = w1Eligible.filter((row) => {
    for (let day = 1; day <= 7; day++) if (row.activeDays.has(addDaysKey(row.firstDay, day))) return true;
    return false;
  });

  const activeBetween = (row: IdentityAgg, from: string, to: string) => {
    for (const day of row.activeDays) if (day >= from && day <= to) return true;
    return false;
  };
  const wauCurrent = identities.filter((row) => activeBetween(row, addDaysKey(todayKey, -7), yesterdayKey)).length;
  const wauPrevious = identities.filter((row) => activeBetween(row, addDaysKey(todayKey, -14), addDaysKey(todayKey, -8))).length;
  const wauComputable = hasCoverage && !coverage.truncated && coverageStartDay <= addDaysKey(todayKey, -14);

  const verdict: AnalyticsDashboard["verdict"] = {
    newInstalls: deltaMetric(newInstallRows.length, newCmpCur.length, newCmpPrev.length, deltasComputable),
    activated: {
      ...gatedRate(activatedRows.length, newInstallRows.length, 10),
      delta: deltaMetric(activatedRows.length, activatedOf(newCmpCur).length, activatedOf(newCmpPrev).length, deltasComputable),
    },
    w1Return: gatedRate(w1Returned.length, w1Eligible.length, 10),
    wau: deltaMetric(wauCurrent, wauCurrent, wauPrevious, wauComputable),
  };

  // Activation funnel: strict subsets so each bar answers "of the previous
  // step, how many made it here".
  const stepOnboarded = newInstallRows.filter((row) => row.onboardedMs != null);
  const stepFirstValue = activatedOf(stepOnboarded);
  const returnEligible = stepFirstValue.filter((row) => row.firstDay <= addDaysKey(todayKey, -2));
  const stepReturned = returnEligible.filter((row) => {
    for (const day of row.activeDays) if (day > row.firstDay) return true;
    return false;
  });
  const activationSteps = [
    { key: "installed", label: "New installs", ...gatedRate(newInstallRows.length, newInstallRows.length, 1) },
    { key: "onboarded", label: "Completed onboarding", ...gatedRate(stepOnboarded.length, newInstallRows.length, 10) },
    { key: "first_value", label: "First value within 72h", ...gatedRate(stepFirstValue.length, stepOnboarded.length, 10) },
    { key: "returned", label: "Came back a later day", ...gatedRate(stepReturned.length, returnEligible.length, 10) },
  ];
  let biggestLeak = "";
  let biggestDrop = 0;
  for (const step of activationSteps.slice(1)) {
    const drop = step.den - step.num;
    if (drop > biggestDrop) { biggestDrop = drop; biggestLeak = `${step.label.toLowerCase()} (lost ${drop} of ${step.den})`; }
  }
  const stuckUsers = identities
    .filter((row) => (row.onboardedMs != null && row.firstValueMs == null) || (row.importStarted && !row.importReady))
    .sort((a, b) => b.lastMs - a.lastMs)
    .slice(0, 10)
    .map((row) => ({
      id: row.id,
      email: row.email,
      kind: (row.importStarted && !row.importReady ? "import_stuck" : "no_value") as "no_value" | "import_stuck",
      lastSeen: new Date(row.lastMs).toISOString(),
    }));
  const activation: AnalyticsDashboard["activation"] = {
    steps: activationSteps,
    biggestLeak,
    medianTtvMin: (() => {
      const median = medianOf(stepFirstValue.map((row) => (row.firstValueMs! - row.firstMs) / 60_000));
      return median == null ? null : Math.round(median);
    })(),
    stuckUsers,
  };

  // Paywall funnel: distinct people per step (retries inflate raw events).
  const stepUsers = (names: string | string[]) => new Set(eventsNamed(events, names).map(analyticsUserKey));
  const paywallViewers = stepUsers("paywall_view");
  const paywallCta = stepUsers("paywall_cta_click");
  const paywallStarted = stepUsers("paywall_purchase_start");
  const paywallSucceeded = stepUsers(["paywall_purchase_success", "paywall_yearly_switch_success"]);
  const paywallSkipped = stepUsers("paywall_skip");
  const planMixCounts = new Map<string, Set<string>>();
  const planMixSource = eventsNamed(events, "paywall_purchase_start");
  for (const event of planMixSource.length ? planMixSource : eventsNamed(events, "paywall_cta_click")) {
    const plan = cleanPortalText(event.meta?.picked, 20) || cleanPortalText(event.target, 20) || "unknown";
    const interval = cleanPortalText(event.meta?.interval, 20) || "unknown";
    const key = `${plan}|${interval}`;
    const set = planMixCounts.get(key) || new Set<string>();
    set.add(analyticsUserKey(event));
    planMixCounts.set(key, set);
  }
  const errorCodeCounts = new Map<string, { count: number; lastSeen: string }>();
  for (const event of paywallOperationalErrors) {
    const code = cleanPortalText(event.meta?.errorCode, 60) || "unknown";
    const entry = errorCodeCounts.get(code) || { count: 0, lastSeen: "" };
    entry.count += 1;
    if (event.createdAt > entry.lastSeen) entry.lastSeen = event.createdAt;
    errorCodeCounts.set(code, entry);
  }
  const paywallFunnel: AnalyticsDashboard["paywallFunnel"] = {
    steps: [
      { key: "viewed", label: "Saw the paywall", users: paywallViewers.size },
      { key: "cta", label: "Tapped subscribe", users: paywallCta.size },
      { key: "started", label: "Started purchase", users: paywallStarted.size },
      { key: "succeeded", label: "Purchase succeeded", users: paywallSucceeded.size },
    ],
    rates: [
      { from: "viewed", to: "cta", ...gatedRate(paywallCta.size, paywallViewers.size, 20) },
      { from: "cta", to: "started", ...gatedRate(paywallStarted.size, paywallCta.size, 20) },
      { from: "started", to: "succeeded", ...gatedRate(paywallSucceeded.size, paywallStarted.size, 20) },
    ],
    skip: gatedRate(paywallSkipped.size, paywallViewers.size, 20),
    planMix: [...planMixCounts.entries()]
      .map(([key, set]) => ({ plan: key.split("|")[0], interval: key.split("|")[1], users: set.size }))
      .sort((a, b) => b.users - a.users)
      .slice(0, 6),
    frictions: {
      cancelledUsers: new Set(paywallCancelled.map(analyticsUserKey)).size,
      restoreEmptyUsers: new Set(paywallRestoreEmpty.map(analyticsUserKey)).size,
      errorUsers: new Set(paywallOperationalErrors.map(analyticsUserKey)).size,
      topErrorCodes: [...errorCodeCounts.entries()]
        .map(([code, entry]) => ({ code, ...entry }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 3),
    },
    successEventCount: eventsNamed(events, ["paywall_purchase_success", "paywall_yearly_switch_success"]).length,
    yearlySwitchCount: eventsNamed(events, "paywall_yearly_switch_success").length,
  };

  // Who to email this week. Flag priority: paying-but-quiet > faded regular >
  // onboarded-but-never-activated > stuck import.
  const userRowById = new Map(allUserRows.map((row) => [row.id, row]));
  const flagRank = { payer_quiet: 0, faded: 1, never_activated: 2, import_stuck: 3 } as const;
  const atRisk: AnalyticsDashboard["atRisk"] = [];
  for (const row of identities) {
    const silentDays = daysBetweenKeys(analyticsDayKey(new Date(row.lastMs).toISOString()), todayKey);
    let flag: AnalyticsDashboard["atRisk"][number]["flag"] | null = null;
    let note = "";
    if ((row.tier === "plus" || row.tier === "pro") && silentDays >= 7) {
      flag = "payer_quiet";
      note = `${row.tier} (inferred) · silent ${silentDays}d`;
    } else if (row.activeDays.size >= 3 && silentDays >= 14) {
      flag = "faded";
      note = `${row.activeDays.size} active days · silent ${silentDays}d`;
    } else if (row.onboardedMs != null && row.firstValueMs == null) {
      flag = "never_activated";
      note = "onboarded but never created anything";
    } else if (row.importStarted && !row.importReady) {
      flag = "import_stuck";
      note = "started an import that never finished";
    }
    if (!flag) continue;
    atRisk.push({
      id: row.id,
      email: row.email,
      flag,
      note,
      lastSeen: new Date(row.lastMs).toISOString(),
      tier: row.tier,
      activeDays: row.activeDays.size,
      topFeature: userRowById.get(row.id)?.topFeature || "",
    });
  }
  atRisk.sort((a, b) => flagRank[a.flag] - flagRank[b.flag] || Date.parse(b.lastSeen) - Date.parse(a.lastSeen));

  // Weekly retention cohorts (exact-day return, per-user maturity, heat gated
  // at cohort n≥5 — tiny cohorts stay grey fractions).
  const weeklyCohortMap = new Map<string, IdentityAgg[]>();
  for (const row of eligibleNew) {
    const week = isoWeekStartKey(row.firstDay);
    const list = weeklyCohortMap.get(week) || [];
    list.push(row);
    weeklyCohortMap.set(week, list);
  }
  const weeklyPoint = (rows: IdentityAgg[], offset: number): AnalyticsRetentionPoint => {
    const matureRows = rows.filter((row) => daysBetweenKeys(row.firstDay, todayKey) >= offset);
    const returned = matureRows.filter((row) => row.activeDays.has(addDaysKey(row.firstDay, offset))).length;
    return {
      users: returned,
      rate: matureRows.length >= 5 ? Math.round((returned / matureRows.length) * 1000) / 10 : null,
      mature: matureRows.length > 0,
    };
  };
  const retentionWeekly: AnalyticsDashboard["retentionWeekly"] = {
    cohorts: [...weeklyCohortMap.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 12)
      .map(([weekStart, rows]) => ({
        weekStart,
        users: rows.length,
        d1: weeklyPoint(rows, 1),
        d7: weeklyPoint(rows, 7),
        d14: weeklyPoint(rows, 14),
        d30: weeklyPoint(rows, 30),
      })),
    note: "Cohorts under 5 users show returned counts without a percentage — treat them as anecdotes.",
  };

  // Feature adoption by latest-observed tier (billing truth lives in
  // dashboard.revenue; event tier is a good-enough segmentation signal).
  const FAMILY_EVENTS: Array<{ family: string; names: string[] }> = [
    { family: "calendar", names: ["event_created", "event_saved"] },
    { family: "tasks", names: ["event_tasks_saved"] },
    { family: "import", names: ["import_started", "import_ready"] },
    { family: "workspace", names: ["workspace_course_saved", "workspace_item_saved", "workspace_source_added"] },
    { family: "money", names: ["money_entry_saved", "money_goal_saved", "money_work_profile_saved"] },
  ];
  const familyByName = new Map<string, string>();
  for (const entry of FAMILY_EVENTS) for (const name of entry.names) familyByName.set(name, entry.family);
  const familiesByIdentity = new Map<string, Set<string>>();
  for (const event of events) {
    if (isSiteAnalyticsEvent(event)) continue;
    const family = familyByName.get(event.name);
    if (!family) continue;
    const key = analyticsPersonKey(event);
    if (!key) continue;
    const set = familiesByIdentity.get(key) || new Set<string>();
    set.add(family);
    familiesByIdentity.set(key, set);
  }
  const identityInRange = identities.filter((row) => activeBetween(row, rangeStartKey, todayKey));
  const tierUsage: AnalyticsDashboard["tierUsage"] = (["free", "plus", "pro"] as ServerTier[]).map((tier) => {
    const members = identityInRange.filter((row) => row.tier === tier);
    return {
      tier,
      total: members.length,
      families: FAMILY_EVENTS.map(({ family }) => ({
        family,
        users: members.filter((row) => familiesByIdentity.get(row.id)?.has(family)).length,
      })),
    };
  });

  // Acquisition: site sessions → CTA per source, with honest install
  // attribution (only utm/ref-tagged installs are attributed; the rest are an
  // explicit "unattributed" bucket, not a guess).
  const siteSessionEvents = [...sitePageViews, ...siteVisits];
  const bySource = new Map<string, { visits: Set<string>; cta: number }>();
  for (const event of siteSessionEvents) {
    const source = analyticsTrafficSource(event) || "direct";
    const entry = bySource.get(source) || { visits: new Set<string>(), cta: 0 };
    entry.visits.add(event.sessionId || event.id);
    bySource.set(source, entry);
  }
  for (const event of siteCtaClicks) {
    const source = analyticsTrafficSource(event) || "direct";
    const entry = bySource.get(source) || { visits: new Set<string>(), cta: 0 };
    entry.cta += 1;
    bySource.set(source, entry);
  }
  const attributedInstallCount = newInstallRows.filter((row) => row.sourceLabel).length;
  const totalSiteSessions = new Set(siteSessionEvents.map((event) => event.sessionId || event.id)).size;
  const acquisition: AnalyticsDashboard["acquisition"] = {
    rows: [...bySource.entries()]
      .map(([source, entry]) => ({
        source,
        visits: entry.visits.size,
        ctaClicks: entry.cta,
        ctaRate: gatedRate(entry.cta, entry.visits.size, 20).rate,
        installs: attributedInstallCount > 0 ? newInstallRows.filter((row) => row.sourceLabel === source).length : null,
      }))
      .sort((a, b) => b.visits - a.visits)
      .slice(0, 8),
    unattributedInstalls: newInstallRows.length - attributedInstallCount,
    pullThrough: gatedRate(newInstallRows.length, totalSiteSessions, 20),
  };

  const importStartUsers = new Set(eventsNamed(events, "import_started").map(analyticsUserKey));
  const importReadyUsers = new Set(eventsNamed(events, "import_ready").map(analyticsUserKey));

  const appOpens24h = eventsNamed(events, "app_open").filter((event) => Date.parse(event.createdAt) >= now - 86_400_000).length;
  const appOpensPrior7d = eventsNamed(qualifiedAnalyticsEvents, "app_open").filter((event) => {
    const day = analyticsDayKey(event.createdAt);
    return day >= addDaysKey(todayKey, -7) && day <= yesterdayKey;
  }).length;

  const dataNotes = [
    hasCoverage ? `Event log covers ${coverage.days} day(s) (${coverageStartDay} → ${todayKey})${coverage.truncated ? " — fetch cap reached, older events are missing" : ""}.` : "No analytics events recorded yet.",
    "paywall_purchase_success events include TestFlight sandbox purchases; production truth comes from RevenueCat entitlements (see revenue).",
    "Analytics identity (email/install) and RevenueCat identity (appUserIdHash) are separate keyspaces — reconcile only at aggregate level.",
    "Below each sample-size gate, percentages are withheld on purpose; counts are still shown.",
  ];
  if ((users.size || 0) < 50) dataNotes.push(`Only ${users.size} users in range — differences under n=50 are noise, not signal.`);

  return {
    rangeDays: safeDays,
    overview: {
      events: events.length,
      clicks: clicks.length,
      sessions: sessions.size,
      users: users.size,
      knownUsers: knownUsers.size,
      anonymousUsers: anonymousUsers.size,
      activeToday: distinctUsers(events.filter((event) => analyticsDayKey(event.createdAt) === todayKey)).size,
      active7d: distinctUsers(events.filter((event) => eventInWindow(event.createdAt, since7))).size,
      avgEventsPerSession: sessions.size ? Math.round((events.length / sessions.size) * 10) / 10 : 0,
    },
    series,
    breakdowns: {
      features: topCounts(events.map((event) => event.feature || event.name), 10),
      screens: topCounts(events.filter((event) => event.name === "screen_view").map((event) => event.screen || event.feature), 10),
      clicks: topCounts(clicks.map((event) => event.target || event.feature || event.name), 12),
      countries: topUserAttributeCounts(allUserRows, (user) => user.country || "unknown", 10),
      timezones: topUserAttributeCounts(allUserRows, (user) => user.timezone || "unknown", 10),
      platforms: topUserAttributeCounts(allUserRows, (user) => user.platform || "unknown", 8),
      paths: topCounts(events.map((event) => event.path || "unknown"), 10),
    },
    site: {
      overview: {
        visitors: distinctUsers(siteEvents).size,
        sessions: new Set(siteEvents.map((event) => event.sessionId).filter(Boolean)).size,
        pageViews: sitePageViews.length,
        visits: siteVisits.length,
        ctaClicks: siteCtaClicks.length,
        outboundClicks: siteOutboundClicks.length,
        scrollEvents: siteScrollEvents.length,
      },
      pages: topCounts(sitePageViews.map((event) => event.path || analyticsMetaText(event, "landingPage", 240) || "unknown"), 12),
      sources: topCounts(sitePageViews.map(analyticsTrafficSource), 12),
      campaigns: topCounts(sitePageViews.map(analyticsCampaign), 12),
      referrers: topCounts(sitePageViews.map((event) => analyticsMetaText(event, "referrerHost", 120) || analyticsReferrerHost(event.referrer) || "direct"), 12),
      ctas: topCounts(siteCtaClicks.map((event) => event.target || analyticsMetaText(event, "kind", 80) || "unknown"), 12),
      outbound: topCounts(siteOutboundClicks.map((event) => analyticsMetaText(event, "href", 220) || event.target || "unknown"), 12),
      devices: topCounts(siteEvents.map(analyticsDeviceLabel), 8),
      recent: siteEvents.slice(0, 80),
    },
    funnels: {
      paywall: {
        views: metric("paywall_view"),
        skips: metric("paywall_skip"),
        navigations: metric("paywall_navigate"),
        ctaClicks: metric("paywall_cta_click"),
        purchasesStarted: metric("paywall_purchase_start"),
        purchasesSucceeded: metric(["paywall_purchase_success", "paywall_yearly_switch_success"]),
        purchasesCancelled: analyticsMetric(paywallCancelled),
        restoreEmpty: analyticsMetric(paywallRestoreEmpty),
        errors: analyticsMetric(paywallOperationalErrors),
        latestErrors: paywallOperationalErrors.slice(0, 20).map(paywallErrorDiagnostic),
      },
      reviewPrompt: {
        views: metric("review_prompt_view"),
        requested: metric("review_prompt_requested"),
        manualRequests: metric("review_manual_request"),
        storeNavigations: metric("review_store_open"),
      },
      growthSignals: {
        onboardingCompleted: metric("onboarding_complete"),
        importsStarted: metric("import_started"),
        importsReady: metric("import_ready"),
        eventsCreated: metric(["event_created", "event_saved"]),
        eventTasksSaved: metric("event_tasks_saved"),
        moneyEntriesSaved: metric("money_entry_saved"),
        moneyGoalsSaved: metric("money_goal_saved"),
        workProfilesSaved: metric("money_work_profile_saved"),
        workspaceCoursesSaved: metric("workspace_course_saved"),
        workspaceItemsSaved: metric("workspace_item_saved"),
        workspaceSourcesAdded: metric("workspace_source_added"),
      },
    },
    retention: buildAnalyticsRetention(qualifiedAnalyticsEvents, safeDays, todayKey),
    users: userRows,
    recent: events.slice(0, 100),
    coverage,
    verdict,
    activation,
    paywallFunnel,
    atRisk: atRisk.slice(0, 10),
    retentionWeekly,
    tierUsage,
    acquisition,
    importCompletion: gatedRate(importReadyUsers.size, importStartUsers.size, 10),
    review: {
      prompted: eventsNamed(events, "review_prompt_view").length,
      requested: eventsNamed(events, "review_prompt_requested").length,
      manualRequests: eventsNamed(events, "review_manual_request").length,
      storeOpens: eventsNamed(events, "review_store_open").length,
    },
    appOpenPulse: { last24h: appOpens24h, prior7dMean: Math.round((appOpensPrior7d / 7) * 10) / 10 },
    dataNotes,
  };
}

async function answerAnalyticsQuestionWithAI(question: string, dashboard: AnalyticsDashboard): Promise<{ answer: string }> {
  const q = cleanPortalText(question, 1200);
  if (!q) throw new Error("analytics_question_required");
  const compact = {
    dataNotes: dashboard.dataNotes,
    coverage: dashboard.coverage,
    alerts: dashboard.alerts || [],
    revenue: dashboard.revenue || null,
    verdict: dashboard.verdict,
    activation: dashboard.activation,
    paywallFunnel: dashboard.paywallFunnel,
    atRisk: dashboard.atRisk.map((row) => ({ ...row, email: row.email ? "known-user" : "anonymous", id: undefined })),
    retentionWeekly: dashboard.retentionWeekly,
    tierUsage: dashboard.tierUsage,
    acquisition: dashboard.acquisition,
    importCompletion: dashboard.importCompletion,
    review: dashboard.review,
    overview: dashboard.overview,
    series: dashboard.series,
    topFeatures: dashboard.breakdowns.features,
    topScreens: dashboard.breakdowns.screens,
    topClicks: dashboard.breakdowns.clicks,
    topCountries: dashboard.breakdowns.countries,
    topPlatforms: dashboard.breakdowns.platforms,
    marketingTraffic: {
      overview: dashboard.site.overview,
      pages: dashboard.site.pages,
      sources: dashboard.site.sources,
      campaigns: dashboard.site.campaigns,
      ctas: dashboard.site.ctas,
      outbound: dashboard.site.outbound,
      devices: dashboard.site.devices,
      recent: dashboard.site.recent.slice(0, 25).map((event) => ({
        name: event.name,
        target: event.target,
        path: event.path,
        source: analyticsTrafficSource(event),
        campaign: analyticsCampaign(event),
        createdAt: event.createdAt,
      })),
    },
    funnels: dashboard.funnels,
    retention: dashboard.retention,
    users: dashboard.users.slice(0, 25).map((user) => ({
      anonymous: user.anonymous,
      email: user.email || "",
      events: user.events,
      clicks: user.clicks,
      sessions: user.sessions,
      country: user.country,
      timezone: user.timezone,
      platform: user.platform,
      topFeature: user.topFeature,
      lastSeen: user.lastSeen,
    })),
  };
  const response = await generateContentWithTimeout({
    model: MODEL,
    contents: [
      {
        role: "user",
        parts: [{
          text:
            `You are Fasti's product growth strategist. Answer the owner with direct, practical strategy advice from the analytics data.\n` +
            `Use the data, call out uncertainty when volume is small, and suggest next actions or experiments.\n` +
            `Grounding rules (non-negotiable):\n` +
            `- Any rate serialized with rate:null or insufficientN:true is below its sample-size gate — quote the counts (x of y), never invent the percentage, never claim a trend from it.\n` +
            `- Sandbox/TestFlight purchases are NOT revenue; production truth is the revenue object. paywall_purchase_success events include sandbox.\n` +
            `- With fewer than ~50 users, differences are usually noise — prefer the largest ABSOLUTE count gap when recommending what to fix.\n` +
            `- The dataNotes and alerts arrays are authoritative caveats; respect them.\n` +
            `Avoid exposing raw identifiers unless the question asks about user follow-up; prefer segments and behavior patterns.\n\n` +
            `Question: ${q}\n\n` +
            `Analytics dashboard JSON:\n${JSON.stringify(compact)}`,
        }],
      },
    ],
    config: { temperature: 0.45 },
  }, 45_000);
  return { answer: cleanPortalText(response.text || "", 5000) || "I could not generate an analytics answer right now." };
}

function quotaBucket(path: string): QuotaBucket | null {
  if (path === "/api/extract" || path === "/api/extract/jobs" || path === "/api/syllabus") return "uploads";
  if (path === "/api/transcribe" || path === "/api/assistant" || path === "/api/gameplan" || path === "/api/checkin") return "planner";
  if (path === "/api/diagnose" || path === "/api/recommend" || path === "/api/links") return "auto";
  return null;
}

const JSON_BODY_LIMITS: Record<string, number> = {
  "/api/assistant": 180_000,
  "/api/gameplan": 220_000,
  "/api/checkin": 180_000,
  "/api/diagnose": 160_000,
  "/api/recommend": 160_000,
  "/api/links": 160_000,
};

/** The real request path. `app.use([paths], …)` strips the mount prefix from
 * req.path, so middleware must read it from originalUrl instead. */
function routePath(req: Request): string {
  return (req.originalUrl || req.path).split("?")[0];
}

function jsonPayloadGuard(req: Request, res: Response, next: NextFunction) {
  const max = JSON_BODY_LIMITS[routePath(req)];
  if (!max) return next();
  const size = Buffer.byteLength(JSON.stringify(req.body ?? {}), "utf8");
  if (size > max) {
    return res.status(413).json({
      error: "payload_too_large",
      limit: max,
      message: "Request is too large for this planning route",
    });
  }
  next();
}

function extractJobStatusIsCheapPoll(req: Request): boolean {
  return req.method === "GET" && /^\/api\/extract\/jobs\/[^/]+$/.test(routePath(req));
}

function aiRateLimit(req: Request, res: Response, next: NextFunction) {
  if (extractJobStatusIsCheapPoll(req)) return next();
  return aiLimit(req, res, next);
}

// Monthly quotas mirror the product tiers and add a separate budget for automatic
// AI helpers. The subject is trusted Firebase uid when present, otherwise IP
// (client-provided install ids are intentionally not trusted in production).
async function serverQuotaGuard(req: Request, res: Response, next: NextFunction) {
  const bucket = quotaBucket(routePath(req));
  if (!bucket) return next();
  const trusted = await trustedRequestContext(req);
  const tier = trusted.tier;
  const month = quotaMonth();
  const key = quotaUsageKey(month, trusted.subject);
  const limit = SERVER_QUOTAS[tier][bucket];

  // Starting the same durable job is idempotent. A retry after a timeout must be
  // able to retrieve the existing job even when the user is now exactly at quota,
  // and it must not consume/refund another unit.
  if (bucket === "uploads" && routePath(req) === "/api/extract/jobs" && req.method === "POST" && req.get("x-ss-job-key")) {
    try {
      const existing = await extractJobStore().doc(extractJobId(req)).get();
      const job = existing.exists ? existing.data() as ExtractJobRecord : null;
      if (job?.quota?.key === key) {
        (req as any).ssQuota = job.quota;
        (req as any).ssQuotaReused = true;
        res.locals.ssQuota = job.quota;
        return next();
      }
    } catch {
      // Continue through the normal atomic quota charge.
    }
  }

  let result: QuotaCheck;
  try {
    result = await consumeFirestoreQuota(key, bucket, limit, month);
  } catch {
    if (!ALLOW_IN_MEMORY_QUOTA_FALLBACK) {
      return res.status(503).json({ error: "quota_store_unavailable", message: "Usage verification is temporarily unavailable" });
    }
    result = consumeMemoryQuota(key, bucket, limit, month);
  }

  if (!result.ok) {
    res.set("Retry-After", String(secondsUntilNextMonth()));
    return res.status(429).json({
      error: "quota_exceeded",
      quota: bucket,
      tier,
      limit,
      message: `${bucket} monthly limit reached for ${tier}`,
    });
  }
  res.set("X-SS-Quota-Remaining", String(result.remaining));
  const meta = { key, bucket, month, tier, limit } satisfies QuotaChargeMeta;
  res.locals.ssQuota = meta;
  (req as any).ssQuota = meta;
  next();
}

setInterval(() => {
  const current = quotaMonth();
  for (const [key, record] of quotaHits) {
    if (record.month !== current || !key.startsWith(`${current}_`)) quotaHits.delete(key);
  }
}, 6 * 60 * 60 * 1000).unref();

app.use(AI_ROUTE_PATHS, aiRateLimit, jsonPayloadGuard, serverQuotaGuard);

// Monthly service usage is independent from local/cloud data. Resetting app data
// must never replenish AI quota, otherwise clearing storage becomes a quota bypass.
app.post("/api/quota/reset", async (req, res) => {
  return res.status(403).json({ error: "quota_reset_disabled", message: "Monthly usage cannot be reset by the app" });
});

app.post("/api/portal/track", rateLimit({ windowMs: 60_000, max: 60 }), async (req, res) => {
  try {
    const code = cleanReferralCodeValue(req.body?.referralCode || req.body?.ref || req.query?.ref);
    const partner = await findPortalRecordByReferralCode(code);
    if (!partner) return res.json({ ok: true, tracked: false });
    await recordPartnerReferralEvent(
      partner,
      req,
      req.body?.kind === "click" ? "click" : "visit",
      cleanPortalText(req.body?.path || req.get("referer") || "", 400),
    );
    return res.json({ ok: true, tracked: true });
  } catch (e: any) {
    console.warn("[portal] referral track failed:", e?.message || e);
    return res.json({ ok: true, tracked: false });
  }
});

app.post("/api/analytics/site", rateLimit({ windowMs: 60_000, max: 120 }), async (req, res) => {
  try {
    const rawEvents = Array.isArray(req.body?.events) ? req.body.events.slice(0, 20) : [];
    const events = rawEvents
      .filter(isPublicSiteAnalyticsInput)
      .map((event: any) => ({
        ...event,
        category: "site",
        feature: cleanPortalText(event?.feature, 80) || "marketing",
        screen: cleanPortalText(event?.screen, 80) || "marketing",
      }));
    if (!events.length) return res.json({ ok: true, saved: 0 });

    (req as any).body = {
      ...req.body,
      context: {
        ...(req.body?.context && typeof req.body.context === "object" ? req.body.context : {}),
        platform: "web",
      },
      events,
    };
    const result = await saveAnalyticsBatch(req);
    return res.json({ ok: true, ...result });
  } catch (e: any) {
    console.warn("[analytics] site track failed:", e?.message || e);
    return res.status(500).json({ error: "analytics_site_track_failed" });
  }
});

app.post("/api/analytics/track", rateLimit({ windowMs: 60_000, max: 180 }), async (req, res) => {
  try {
    const result = await saveAnalyticsBatch(req);
    return res.json({ ok: true, ...result });
  } catch (e: any) {
    console.warn("[analytics] track failed:", e?.message || e);
    return res.status(500).json({ error: "analytics_track_failed" });
  }
});

app.post("/api/feedback", async (req, res) => {
  try {
    const message = cleanFeedbackText(req.body?.message, 4000);
    const email = cleanFeedbackText(req.body?.email, 240);
    const platform = cleanFeedbackText(req.body?.platform, 64);
    const page = cleanFeedbackText(req.body?.page, 80);
    const appVersion = cleanFeedbackText(req.get("x-ss-version") || req.body?.appVersion, 64);
    if (message.length < 8) {
      return res.status(400).json({ error: "feedback_too_short", message: "Please share a bit more detail." });
    }
    const installId = (req.get("x-ss-install") || req.ip || req.get("x-forwarded-for") || "unknown").slice(0, 160);
    const trusted = await trustedRequestContext(req);
    const entry = await saveFeedback({
      message,
      email,
      createdAt: isoNow(),
      installId,
      installHash: hashId(installId),
      tier: trusted.tier,
      persona: cleanFeedbackText(req.get("x-ss-persona"), 64) || "general",
      appVersion,
      platform,
      page,
      status: "new",
    });
    return res.json({ ok: true, id: entry.id });
  } catch (e: any) {
    console.error("[feedback] submit failed:", e?.message || e);
    return res.status(500).json({ error: "feedback_submit_failed" });
  }
});

app.get("/api/feedback/admin", requireFeedbackAdmin, async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 100, 250));
    const entries = await listFeedback(limit);
    return res.json({ ok: true, count: entries.length, entries });
  } catch (e: any) {
    console.error("[feedback] list failed:", e?.message || e);
    return res.status(500).json({ error: "feedback_list_failed" });
  }
});

app.post("/api/feedback/admin/summary", requireFeedbackAdmin, async (_req, res) => {
  try {
    const entries = await listFeedback(150);
    if (entries.length <= 10) {
      return res.json({
        ok: true,
        count: entries.length,
        summary: null,
        sentiment: null,
        themes: [],
        message: "Need more than 10 feedback entries before AI summary runs.",
      });
    }
    const summary = await summarizeFeedbackWithAI(entries);
    return res.json({ ok: true, count: entries.length, ...summary });
  } catch (e: any) {
    console.error("[feedback] summary failed:", e?.message || e);
    return res.status(500).json({ error: "feedback_summary_failed" });
  }
});

app.post("/api/feedback/admin/priorities", requireFeedbackAdmin, async (_req, res) => {
  try {
    const entries = await listFeedback(150);
    if (!entries.length) return res.status(400).json({ error: "no_feedback" });
    const result = await buildFeedbackFixPrompt(entries);
    return res.json({ ok: true, count: entries.length, ...result });
  } catch (e: any) {
    console.error("[feedback] priorities failed:", e?.message || e);
    return res.status(500).json({ error: "feedback_priorities_failed" });
  }
});

app.get("/api/portal/session", requirePortalUser, async (_req, res) => {
  const auth = (res.locals as any).portalAuth as PortalAuth;
  return res.json({
    ok: true,
    user: {
      email: auth.email,
      displayName: auth.displayName,
      role: auth.role,
      isAdmin: auth.isAdmin,
      hasAccess: auth.hasAccess,
      profile: auth.profile,
    },
  });
});

app.get("/api/portal/dashboard", requirePortalAccess, async (_req, res) => {
  const auth = (res.locals as any).portalAuth as PortalAuth;
  const profile = auth.profile || defaultPortalRecord(auth.email, { displayName: auth.displayName, role: auth.role || "partner" });
  const computed = await computePartnerDashboard(profile);
  // Plan-driven tier: derive from rolling-60-day paid subscribers so rate/duration
  // and the "N more to next tier" message always match the published ladder.
  // Admin-stored rate/month values win when explicitly set, so manual overrides
  // remain possible without letting manual metric fields become source-of-truth.
  const rolling60Paid = computed.paidRolling60;
  const tierInfo = deriveTierInfo(rolling60Paid);
  const effectiveRate = profile.commissionRate > 0 ? profile.commissionRate : tierInfo.rate;
  const effectiveMonths = profile.commissionMonths > 0 ? profile.commissionMonths : tierInfo.months;
  const effectiveTier = profile.currentTier && profile.currentTier !== "Starter" ? profile.currentTier : tierInfo.tier;
  computed.metrics.nextTierDelta = tierInfo.nextTierDelta;
  return res.json({
    ok: true,
    dashboard: {
      overview: computed.metrics,
      payouts: computed.payouts,
      revenue: computed.revenue,
      profile: { ...profile, metrics: computed.metrics, payouts: computed.payouts, currentTier: effectiveTier, commissionRate: effectiveRate, commissionMonths: effectiveMonths },
      tiers: FASTI_TIERS,
      milestones: {
        tier: effectiveTier,
        nextTier: tierInfo.nextTier,
        nextTierDelta: tierInfo.nextTierDelta,
        commissionRate: effectiveRate,
        commissionMonths: effectiveMonths,
      },
    },
  });
});

app.get("/api/portal/admin/partners", requirePortalAdmin, async (_req, res) => {
  try {
    const rawPartners = await listPortalRecords();
    const partners = await Promise.all(rawPartners.map(async (partner) => {
      const computed = await computePartnerDashboard(partner);
      const tierInfo = deriveTierInfo(computed.paidRolling60);
      computed.metrics.nextTierDelta = tierInfo.nextTierDelta;
      const currentTier = partner.currentTier && partner.currentTier !== "Starter" ? partner.currentTier : tierInfo.tier;
      const commissionRate = partner.commissionRate > 0 ? partner.commissionRate : tierInfo.rate;
      const commissionMonths = partner.commissionMonths > 0 ? partner.commissionMonths : tierInfo.months;
      return { ...partner, metrics: computed.metrics, payouts: computed.payouts, currentTier, commissionRate, commissionMonths };
    }));
    return res.json({
      ok: true,
      partners,
      summary: {
        total: partners.length,
        active: partners.filter((partner) => partner.status === "active").length,
        admins: partners.filter((partner) => partner.role === "admin").length,
        pending: roundMoney(partners.reduce((sum, partner) => sum + (partner.payouts?.pending || 0), 0)),
        confirmed: roundMoney(partners.reduce((sum, partner) => sum + (partner.payouts?.confirmed || 0), 0)),
        paidOut: roundMoney(partners.reduce((sum, partner) => sum + (partner.payouts?.paidOut || 0), 0)),
      },
    });
  } catch (e: any) {
    console.error("[portal] list partners failed:", e?.message || e);
    return res.status(500).json({ error: "portal_partner_list_failed" });
  }
});

app.post("/api/portal/admin/partners", requirePortalAdmin, async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);
    if (!email) return res.status(400).json({ error: "partner_email_required" });
    const saved = await savePortalRecord(email, {
      displayName: cleanPortalText(req.body?.displayName, 120),
      role: req.body?.role === "admin" ? "admin" : "partner",
      status: req.body?.status === "pending" || req.body?.status === "inactive" ? req.body.status : "active",
      referralCode: cleanPortalText(req.body?.referralCode, 64),
      referralPath: cleanPortalText(req.body?.referralPath, 128),
      niche: cleanPortalText(req.body?.niche, 120),
      country: cleanPortalText(req.body?.country, 80),
      commissionRate: Number(req.body?.commissionRate) || 0,
      commissionMonths: Number(req.body?.commissionMonths) || 0,
      currentTier: cleanPortalText(req.body?.currentTier, 80),
      notes: cleanPortalText(req.body?.notes, 2000),
      metrics: {
        clicksToday: Number(req.body?.metrics?.clicksToday) || 0,
        clicks7d: Number(req.body?.metrics?.clicks7d) || 0,
        clicks30d: Number(req.body?.metrics?.clicks30d) || 0,
        visits30d: Number(req.body?.metrics?.visits30d) || 0,
        signups30d: Number(req.body?.metrics?.signups30d) || 0,
        imports30d: Number(req.body?.metrics?.imports30d) || 0,
        paid30d: Number(req.body?.metrics?.paid30d) || 0,
        activePaid: Number(req.body?.metrics?.activePaid) || 0,
        attributedMrr: Number(req.body?.metrics?.attributedMrr) || 0,
        nextTierDelta: Number(req.body?.metrics?.nextTierDelta) || 0,
      },
      payouts: {
        estimatedNext: Number(req.body?.payouts?.estimatedNext) || 0,
        pending: Number(req.body?.payouts?.pending) || 0,
        confirmed: Number(req.body?.payouts?.confirmed) || 0,
        paidOut: Number(req.body?.payouts?.paidOut) || 0,
      },
      assets: Array.isArray(req.body?.assets) ? req.body.assets : undefined,
    });
    return res.json({ ok: true, partner: saved });
  } catch (e: any) {
    console.error("[portal] save partner failed:", e?.message || e);
    return res.status(500).json({ error: "portal_partner_save_failed" });
  }
});

app.get("/api/portal/admin/feedback", requirePortalAdmin, async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 100, 250));
    const entries = await listFeedback(limit);
    return res.json({ ok: true, count: entries.length, entries });
  } catch (e: any) {
    console.error("[portal] feedback list failed:", e?.message || e);
    return res.status(500).json({ error: "portal_feedback_list_failed" });
  }
});

app.post("/api/portal/admin/feedback/summary", requirePortalAdmin, async (_req, res) => {
  try {
    const entries = await listFeedback(150);
    if (entries.length <= 10) {
      return res.json({
        ok: true,
        count: entries.length,
        summary: null,
        sentiment: null,
        themes: [],
        message: "Need more than 10 feedback entries before AI summary runs.",
      });
    }
    const summary = await summarizeFeedbackWithAI(entries);
    return res.json({ ok: true, count: entries.length, ...summary });
  } catch (e: any) {
    console.error("[portal] feedback summary failed:", e?.message || e);
    return res.status(500).json({ error: "portal_feedback_summary_failed" });
  }
});

app.post("/api/portal/admin/feedback/priorities", requirePortalAdmin, async (_req, res) => {
  try {
    const entries = await listFeedback(150);
    if (!entries.length) return res.status(400).json({ error: "no_feedback" });
    const result = await buildFeedbackFixPrompt(entries);
    return res.json({ ok: true, count: entries.length, ...result });
  } catch (e: any) {
    console.error("[portal] feedback priorities failed:", e?.message || e);
    return res.status(500).json({ error: "portal_feedback_priorities_failed" });
  }
});

/** One dashboard payload: event analytics + entitlement revenue + alerts.
 * Fetches up to 2× the range (capped) so previous-window deltas are honest,
 * and marks truncation when the event cap was hit. */
async function composeAdminAnalyticsDashboard(days: number, limit = 6000): Promise<AnalyticsDashboard> {
  const fetchDays = Math.max(days + 31, Math.min(days * 2, 180));
  const [events, entitlements, ledger] = await Promise.all([
    listAnalyticsEvents(fetchDays, limit),
    listServerEntitlements().catch((e) => { console.warn("[portal] entitlements read failed:", e?.message || e); return []; }),
    listRecentPartnerLedger().catch((e) => { console.warn("[portal] ledger read failed:", e?.message || e); return []; }),
  ]);
  const dashboard = buildAnalyticsDashboard(events, days, { truncated: events.length >= limit });
  dashboard.revenue = buildRevenueSummary(entitlements, ledger, Date.now(), daysAgoIso(days));
  dashboard.alerts = buildAlerts(dashboard, dashboard.revenue);
  return dashboard;
}

app.get("/api/portal/admin/analytics", requirePortalAdmin, async (req, res) => {
  try {
    const days = Math.max(1, Math.min(Number(req.query.days) || 30, 180));
    const dashboard = await composeAdminAnalyticsDashboard(days, Number(req.query.limit) || 6000);
    return res.json({ ok: true, dashboard });
  } catch (e: any) {
    console.error("[portal] analytics dashboard failed:", e?.message || e);
    return res.status(500).json({ error: "portal_analytics_failed" });
  }
});

app.post("/api/portal/admin/analytics/ask", requirePortalAdmin, async (req, res) => {
  try {
    const days = Math.max(1, Math.min(Number(req.body?.days) || 30, 180));
    const dashboard = await composeAdminAnalyticsDashboard(days);
    const answer = await answerAnalyticsQuestionWithAI(req.body?.question, dashboard);
    return res.json({ ok: true, ...answer });
  } catch (e: any) {
    console.error("[portal] analytics AI failed:", e?.message || e);
    return res.status(500).json({ error: "portal_analytics_ai_failed", message: e?.message || "Analytics AI failed" });
  }
});

const LANG_NAMES: Record<string, string> = {
  en: "English",
  es: "Spanish",
  fr: "French",
  de: "German",
  pt: "Portuguese",
};
const langName = (l: unknown) => LANG_NAMES[String(l || "en")] || "English";

// ── Persona steering: the client sends X-SS-Persona; we tailor the AI's framing
// so the app feels personal to each kind of user (not just students).
const PERSONA_DESC: Record<string, string> = {
  student: "a full-time student — think classes, lectures, study blocks, exams, and assignment deadlines",
  studentJob: "a student who also works a job — balance classes and study with shifts, hours, and pay",
  professional: "a working professional — think meetings, deadlines, focus time, and protecting work–life balance",
  freelancer: "a freelancer / self-employed person — irregular hours, multiple clients and income streams, and managing their own time",
  parent: "someone balancing family and household life alongside work — kids' activities, errands, appointments, and limited free time",
  general: "someone juggling a busy personal schedule across work, life, and downtime",
};
function personaLine(req: Request): string {
  const p = String(req.get("x-ss-persona") || "general");
  const desc = PERSONA_DESC[p] || PERSONA_DESC.general;
  return `The person you're helping is ${desc}. Tailor your tone, examples, and suggestions to their world (avoid student-specific assumptions unless that fits them).`;
}

function safeJsonParse<T = any>(text: string | undefined | null, fallback: T): T {
  if (!text) return fallback;
  try {
    const cleaned = text.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
    return JSON.parse(cleaned) as T;
  } catch {
    // try to locate the first {...} or [...] block
    const match = text.match(/[\[{][\s\S]*[\]}]/);
    if (match) {
      try {
        return JSON.parse(match[0]) as T;
      } catch {
        /* fall through */
      }
    }
    return fallback;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function withOperationTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}_timeout`)), timeoutMs);
    (timer as any).unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function generateContentWithTimeout(args: any, timeoutMs = AI_REQUEST_TIMEOUT_MS): Promise<any> {
  return withOperationTimeout(aiClient().models.generateContent(args), timeoutMs, "ai_generate_content");
}

/**
 * Run generateContent with retries and model fallback. Tries each model in
 * `models` up to `attempts` times before moving to the next, so a transient
 * error or an overloaded strong model never breaks an upload.
 */
async function generateRobust(
  base: { contents: any; config: any },
  models: string[],
  attemptsOrOptions: number | {
    attempts?: number;
    timeoutMs?: number | ((model: string) => number);
  } = 2,
): Promise<any> {
  const attempts = typeof attemptsOrOptions === "number" ? attemptsOrOptions : attemptsOrOptions.attempts ?? 2;
  const timeoutMs = typeof attemptsOrOptions === "number" ? undefined : attemptsOrOptions.timeoutMs;
  let lastErr: any;
  for (const model of models) {
    for (let i = 0; i < attempts; i++) {
      try {
        const modelTimeout = typeof timeoutMs === "function" ? timeoutMs(model) : timeoutMs;
        const r = await generateContentWithTimeout({ ...base, model }, modelTimeout);
        if (r && typeof r.text === "string" && r.text.trim()) return r;
        lastErr = new Error("empty model response");
      } catch (e: any) {
        lastErr = e;
        console.warn(`[ai] ${model} attempt ${i + 1} failed:`, e?.message || e);
      }
      await sleep(350 * (i + 1));
    }
  }
  throw lastErr || new Error("generation failed");
}

function extractionModelTimeout(model: string): number {
  return model === EXTRACT_FAST_MODEL || model === EXTRACT_FALLBACK_MODEL
    ? EXTRACT_FAST_TIMEOUT_MS
    : EXTRACT_STRONG_TIMEOUT_MS;
}

function cloneGenerationBase(base: { contents: any; config: any }): { contents: any; config: any } {
  return JSON.parse(JSON.stringify(base));
}

async function generateOneModel(base: { contents: any; config: any }, model: string, timeoutMs?: number): Promise<any> {
  const response = await generateContentWithTimeout({ ...cloneGenerationBase(base), model }, timeoutMs);
  if (response && typeof response.text === "string" && response.text.trim()) return response;
  throw new Error("empty model response");
}

async function generateHedged(
  base: { contents: any; config: any },
  primaryModel: string,
  hedgeModel: string,
  hedgeAfterMs: number,
  timeoutMs: number | ((model: string) => number),
): Promise<any> {
  if (!hedgeAfterMs) {
    return generateRobust(base, [primaryModel, hedgeModel], { attempts: 1, timeoutMs });
  }
  const modelTimeout = (model: string) => typeof timeoutMs === "function" ? timeoutMs(model) : timeoutMs;
  let done = false;
  const hedgeState: { promise: Promise<any> | null } = { promise: null };
  const primaryPromise = generateOneModel(base, primaryModel, modelTimeout(primaryModel));
  const startHedge = () => {
    if (done) return new Promise<any>(() => {});
    hedgeState.promise ||= generateOneModel(base, hedgeModel, modelTimeout(hedgeModel));
    return hedgeState.promise;
  };
  const hedgeTrigger = Promise.race([
    sleep(hedgeAfterMs),
    primaryPromise.catch(() => undefined),
  ]).then(startHedge);
  try {
    return await Promise.any([primaryPromise, hedgeTrigger]);
  } catch (e: any) {
    const reasons = Array.isArray(e?.errors) ? e.errors.map((err: any) => err?.message || String(err)).join("; ") : e?.message || e;
    console.warn(`[ai] hedged ${primaryModel}/${hedgeModel} failed:`, reasons);
    throw e;
  } finally {
    done = true;
    primaryPromise.catch(() => {});
    const pendingHedge = hedgeState.promise;
    if (pendingHedge) pendingHedge.catch(() => {});
  }
}

async function transcribeScheduleAudio(file: Express.Multer.File, todayISO: string): Promise<string> {
  const response = await generateRobust(
    {
      contents: [{
        role: "user",
        parts: [
          { inlineData: { mimeType: file.mimetype || "audio/webm", data: file.buffer.toString("base64") } },
          {
            text: `Today is ${todayISO}. Transcribe this audio exactly enough for a planner schedule import.
Capture dates, weekdays, times, AM/PM, course/work titles, locations, recurrence words, and reminders. If the speaker gives schedule instructions, preserve them as plain text. Return only the transcript.`,
          },
        ],
      }],
      config: { temperature: 0 },
    },
    [EXTRACT_FAST_MODEL, EXTRACT_MODEL, EXTRACT_FALLBACK_MODEL],
  );
  return String(response.text || "").trim();
}

async function transcribePlannerAudio(file: Express.Multer.File, todayISO: string): Promise<string> {
  const response = await generateRobust(
    {
      contents: [{
        role: "user",
        parts: [
          { inlineData: { mimeType: file.mimetype || "audio/webm", data: file.buffer.toString("base64") } },
          {
            text: `Today is ${todayISO}. Transcribe this voice message for a planner chat.
Return ONLY what the user said, as plain text. Preserve dates, times, names, punctuation, and corrections. Do not extract events, do not create a schedule, and do not add commentary.`,
          },
        ],
      }],
      config: { temperature: 0 },
    },
    [EXTRACT_FAST_MODEL, EXTRACT_MODEL, EXTRACT_FALLBACK_MODEL],
  );
  return String(response.text || "").trim();
}

// ── Deterministic post-processing so the model's output can never reach the app malformed
const CATEGORIES = ["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"];
const RECURRENCES = ["none", "daily", "weekly", "biweekly", "monthly"];
const CATEGORY_SYNONYMS: Record<string, string> = {
  class: "school", lecture: "school", lab: "school", course: "school", study: "school", exam: "school", midterm: "school", quiz: "school", tutorial: "school", seminar: "school",
  job: "work", shift: "work", meeting: "work", interview: "work", call: "work",
  gym: "fitness", workout: "fitness", sport: "fitness", training: "fitness", run: "fitness", practice: "fitness",
  doctor: "health", dentist: "health", therapy: "health", appointment: "personal", errand: "personal", chore: "personal",
  party: "social", dinner: "social", friends: "social", date: "social", hangout: "social",
  deadline: "project", assignment: "project", milestone: "project", submission: "project", homework: "project",
};

function clampEnum(v: unknown, allowed: string[], fallback: string, synonyms?: Record<string, string>): string {
  const x = String(v ?? "").toLowerCase().trim();
  if (allowed.includes(x)) return x;
  if (synonyms && synonyms[x]) return synonyms[x];
  return fallback;
}

/** Coerce any time-ish string ("9:35", "9.35", "1 pm", "13h05", "0935") to 24h "HH:mm", or null. */
function normalizeTime(t: unknown): string | null {
  if (t == null) return null;
  let s = String(t).trim().toLowerCase();
  if (!s) return null;
  const mer = /p\.?m\.?/.test(s) ? "pm" : /a\.?m\.?/.test(s) ? "am" : null;
  s = s.replace(/[ap]\.?m\.?/g, "").replace(/\s+/g, "");
  const m = /^(\d{1,2})(?:[:.h]?(\d{2}))?$/.exec(s);
  if (!m) return null;
  let hh = parseInt(m[1], 10);
  const mm = m[2] != null ? parseInt(m[2], 10) : 0;
  if (isNaN(hh) || isNaN(mm) || mm > 59) return null;
  if (mer === "pm" && hh < 12) hh += 12;
  if (mer === "am" && hh === 12) hh = 0;
  if (hh > 23) return null;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function normalizeDate(d: unknown, todayISO: string): string | null {
  if (!d) return null;
  const s = String(d).trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day, 12));
    if (parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day) {
      return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
    return null;
  }
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  void todayISO;
  return null;
}

const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const fromMin = (m: number) => { const x = Math.min(Math.max(m, 0), 23 * 60 + 59); return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };

const WEEKDAY_INDEX: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

function isoAddDays(dateISO: string, days: number): string {
  const d = new Date(`${dateISO}T12:00:00Z`);
  if (isNaN(d.getTime())) return dateISO;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dateForWeekday(weekStart: string | null, weekday: unknown): string | null {
  if (!weekStart) return null;
  const key = String(weekday ?? "").toLowerCase().trim();
  const idx = WEEKDAY_INDEX[key];
  if (idx == null) return null;
  const start = new Date(`${weekStart}T12:00:00Z`);
  if (isNaN(start.getTime())) return null;
  const startIdx = start.getUTCDay();
  return isoAddDays(weekStart, idx - startIdx);
}

/**
 * Validate + repair the model's raw events so nothing malformed reaches the app:
 * fixes time format, invalid dates, bad categories/recurrence, end-before-start,
 * drops untitled rows, and de-duplicates. Lowers confidence where it had to guess.
 */
function normalizeEvents(raw: any, todayISO: string): any[] {
  if (!Array.isArray(raw)) return [];
  const out: any[] = [];
  const seen = new Set<string>();
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const title = String(e.title ?? "").trim();
    if (!title) continue;
    const date = normalizeDate(e.date, todayISO);
    if (!date) continue;
    const reminder = e.reminder === true;
    const explicitAllDay = e.allDay === true && !reminder;
    const rawStart = normalizeTime(e.start);
    const rawEnd = normalizeTime(e.end);
    if (!explicitAllDay && !reminder && !rawStart) continue;
    const start = rawStart || "00:00";
    let end = explicitAllDay ? "23:59" : rawEnd;
    let conf = typeof e.confidence === "number" ? Math.max(0, Math.min(1, e.confidence)) : 0.6;
    if (reminder) end = end || start;
    else if (!end) { end = fromMin(toMin(start) + 60); conf = Math.min(conf, 0.5); }
    else if (toMin(end) <= toMin(start)) { end = fromMin(toMin(start) + 60); conf = Math.min(conf, 0.55); }
    const allDay = explicitAllDay || (!reminder && start === "00:00" && toMin(end) >= 23 * 60 + 45);
    const ev: any = {
      title,
      category: clampEnum(e.category, CATEGORIES, "other", CATEGORY_SYNONYMS),
      date, start, end,
      allDay,
      reminder,
      recurrence: clampEnum(e.recurrence, RECURRENCES, "none"),
      confidence: Math.round(conf * 100) / 100,
    };
    const loc = e.location ? String(e.location).trim() : "";
    const notes = e.notes ? String(e.notes).trim() : "";
    if (loc) ev.location = loc;
    if (notes) ev.notes = notes;
    if (typeof e.reminderLeadMinutes === "number") ev.reminderLeadMinutes = e.reminderLeadMinutes;
    const key = `${ev.date}|${ev.start}|${ev.end}|${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ev);
  }
  out.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  return out;
}

function normalizeGridEvents(grid: any, todayISO: string): any[] {
  if (!grid || typeof grid !== "object" || grid.isCalendarGrid === false) return [];
  const weekStart = normalizeDate(grid.weekStart, todayISO);
  const visibleDates = new Map<string, string>();
  for (const d of Array.isArray(grid.visibleDays) ? grid.visibleDays : []) {
    const wd = String(d?.weekday ?? "").toLowerCase().trim();
    const date = normalizeDate(d?.date, todayISO);
    if (wd && date) visibleDates.set(wd, date);
  }
  const rawBlocks = Array.isArray(grid.blocks) ? grid.blocks : [];
  const out: any[] = [];
  const seen = new Set<string>();
  for (const b of rawBlocks) {
    if (!b || typeof b !== "object") continue;
    const title = String(b.title || b.blockText || "").replace(/\s+/g, " ").trim();
    if (!title) continue;
    const weekdayKey = String(b.weekday ?? "").toLowerCase().trim();
    const date =
      normalizeDate(b.date, todayISO) ||
      visibleDates.get(weekdayKey) ||
      dateForWeekday(weekStart, weekdayKey);
    const start = normalizeTime(b.start);
    const end = normalizeTime(b.end);
    if (!date || !start || !end || toMin(end) <= toMin(start)) continue;
    let conf = typeof b.confidence === "number" ? Math.max(0, Math.min(1, b.confidence)) : 0.82;
    if (!normalizeDate(b.date, todayISO)) conf = Math.min(conf, 0.78);
    const ev: any = {
      title,
      category: "school",
      date,
      start,
      end,
      recurrence: "none",
      confidence: Math.round(conf * 100) / 100,
    };
    const loc = b.location ? String(b.location).trim() : "";
    const blockText = b.blockText ? String(b.blockText).replace(/\s+/g, " ").trim() : "";
    if (loc) ev.location = loc;
    if (blockText && blockText !== title) ev.notes = `Imported from calendar block: ${blockText}`;
    const key = `${date}|${start}|${end}|${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ev);
  }
  out.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  return out;
}

function eventSetSignature(events: any[]): string {
  return events.map((e) => `${e.date}|${e.start}|${e.end}|${String(e.title).toLowerCase()}`).sort().join("\n");
}

function concreteGridOccurrences(events: any[]): any[] {
  return events.map((e) => ({ ...e, recurrence: "none" }));
}

type AcademicBlock = {
  x: number;
  y: number;
  width: number;
  height: number;
  col: number;
  start: string;
  end: string;
};

function mondayForWeek(dateISO: string): string {
  const d = new Date(`${dateISO}T12:00:00Z`);
  if (isNaN(d.getTime())) return dateISO;
  const day = d.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

function roundToQuarter(mins: number): number {
  return Math.round(mins / 15) * 15;
}

function eventLooksAcademic(e: any): boolean {
  return /\b(LEC|TUT|LAB|SEM|REC)\b/i.test(String(e?.title || ""));
}

async function detectAcademicBlocks(buf: Buffer, mimetype: string, events: any[]): Promise<AcademicBlock[] | null> {
  if (!mimetype.startsWith("image/") || events.length < 5 || !events.some(eventLooksAcademic)) return null;
  let raw: Buffer;
  let width = 0;
  let height = 0;
  try {
    const img = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    raw = img.data;
    width = img.info.width;
    height = img.info.height;
  } catch {
    return null;
  }
  if (!width || !height || width * height > 8_000_000) return null;
  const isGreenBlock = (idx: number) => {
    const r = raw[idx], g = raw[idx + 1], b = raw[idx + 2];
    return yForIndex(idx, width) > 220 && g > 95 && g > r * 1.28 && g > b * 1.18 && r < 120 && b < 150;
  };
  const visited = new Uint8Array(width * height);
  const blocks: { x1: number; y1: number; x2: number; y2: number; area: number }[] = [];
  const q: number[] = [];
  for (let p = 0; p < width * height; p++) {
    if (visited[p]) continue;
    const idx = p * 3;
    if (!isGreenBlock(idx)) continue;
    visited[p] = 1;
    q.length = 0;
    q.push(p);
    let x1 = width, y1 = height, x2 = 0, y2 = 0, area = 0;
    for (let qi = 0; qi < q.length; qi++) {
      const cur = q[qi];
      const x = cur % width;
      const y = Math.floor(cur / width);
      area++;
      if (x < x1) x1 = x;
      if (x + 1 > x2) x2 = x + 1;
      if (y < y1) y1 = y;
      if (y + 1 > y2) y2 = y + 1;
      const neigh = [cur - 1, cur + 1, cur - width, cur + width];
      for (const n of neigh) {
        if (n < 0 || n >= width * height || visited[n]) continue;
        const nx = n % width;
        if ((n === cur - 1 && nx !== x - 1) || (n === cur + 1 && nx !== x + 1)) continue;
        if (isGreenBlock(n * 3)) {
          visited[n] = 1;
          q.push(n);
        }
      }
    }
    if (area > 2500 && x2 - x1 > 60 && y2 - y1 > 40) blocks.push({ x1, y1, x2, y2, area });
  }
  if (blocks.length !== events.length) return null;
  const cols = Array.from(new Set(blocks.map((b) => b.x1))).sort((a, b) => a - b);
  if (cols.length < 5 || cols.length > 7) return null;
  const starts = events.map((e) => normalizeTime(e.start)).filter(Boolean) as string[];
  if (!starts.length) return null;
  const earliestStart = Math.min(...starts.map(toMin));
  const earliestY = Math.min(...blocks.map((b) => b.y1));
  const colGaps = cols.slice(1).map((x, i) => x - cols[i]).filter((gap) => gap > 40);
  colGaps.sort((a, b) => a - b);
  const columnPitch = colGaps[Math.floor(colGaps.length / 2)] || 0;
  const detectedHourPx = detectHourSpacing(raw, width, height);
  const hourPx = detectedHourPx && (!columnPitch || detectedHourPx >= columnPitch * 0.8) ? detectedHourPx : columnPitch;
  if (!hourPx) return null;
  const pxPerMinute = hourPx / 60;
  return blocks.map((b) => {
    const start = roundToQuarter(earliestStart + (b.y1 - earliestY) / pxPerMinute);
    const end = roundToQuarter(earliestStart + (b.y2 - earliestY) / pxPerMinute);
    const col = cols.reduce((best, x, i) => Math.abs(x - b.x1) < Math.abs(cols[best] - b.x1) ? i : best, 0);
    return { x: b.x1, y: b.y1, width: b.x2 - b.x1, height: b.y2 - b.y1, col, start: fromMin(start), end: fromMin(Math.max(end, start + 15)) };
  });
}

function yForIndex(idx: number, width: number): number {
  return Math.floor(idx / 3 / width);
}

function detectHourSpacing(raw: Buffer, width: number, height: number): number | null {
  const peaks: number[] = [];
  let run: { score: number; y: number }[] = [];
  for (let y = Math.floor(height * 0.1); y < height - 20; y++) {
    let score = 0;
    for (let x = Math.floor(width * 0.05); x < width; x += 2) {
      const idx = (y * width + x) * 3;
      const r = raw[idx], g = raw[idx + 1], b = raw[idx + 2];
      if (Math.abs(r - g) < 6 && Math.abs(g - b) < 10 && r >= 185 && r <= 238) score++;
    }
    if (score > width * 0.3) {
      run.push({ score, y });
    } else if (run.length) {
      peaks.push(run.reduce((best, p) => p.score > best.score ? p : best, run[0]).y);
      run = [];
    }
  }
  if (run.length) peaks.push(run.reduce((best, p) => p.score > best.score ? p : best, run[0]).y);
  const diffs = peaks.flatMap((a, i) => peaks.slice(i + 1).map((b) => b - a)).filter((d) => d >= 80 && d <= 260);
  if (!diffs.length) return null;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}

async function repairAcademicGridFromImage(buf: Buffer, mimetype: string, events: any[], todayISO: string): Promise<any[]> {
  const blocks = await detectAcademicBlocks(buf, mimetype, events);
  if (!blocks) return events;
  const monday = mondayForWeek(todayISO);
  const rankedBlocks = [...blocks].sort((a, b) => toMin(a.start) - toMin(b.start) || a.col - b.col || a.y - b.y);
  const rankedEvents = events.map((event, i) => ({ event, i })).sort((a, b) =>
    toMin(a.event.start) - toMin(b.event.start) ||
    String(a.event.date || "").localeCompare(String(b.event.date || "")) ||
    String(a.event.title || "").localeCompare(String(b.event.title || "")),
  );
  const out = [...events];
  for (let i = 0; i < Math.min(rankedBlocks.length, rankedEvents.length); i++) {
    const block = rankedBlocks[i];
    const target = rankedEvents[i];
    out[target.i] = {
      ...target.event,
      date: isoAddDays(monday, block.col),
      start: block.start,
      end: block.end,
      confidence: Math.min(typeof target.event.confidence === "number" ? target.event.confidence : 1, 0.94),
    };
  }
  out.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  return out;
}

const APP_EVENT_KIND_POLICY = `Fasti event-kind policy:
- A normal timed event has allDay=false and reminder=false. It appears as a time block and must have a real start/end.
- An all-day event has allDay=true and reminder=false. Use it for birthdays, holidays, all-day deadlines, travel days, conferences, "all day" plans, and anything that belongs in the day header. Set start="00:00" and end="23:59".
- A reminder/to-do has reminder=true. It appears in the reminder/header area, never as a big timeline block. Use it for "remind me to...", tasks, nudges, due-date reminders, bring/buy/call/pay/check items, and reminders without a duration. If a time is given, set start=end to that time; if no time is given or the user says all-day reminder, set start=end="00:00".
- Never represent all-day items or reminders as a 00:00-23:59 timed block. Use the allDay/reminder booleans instead.
- For deadlines with a specific due time, prefer reminder=true at that time unless the user asks for a work session.`;

const FASTI_APP_MODEL_POLICY = `Fasti app model:
- The calendar has three surfaces: timed timeline blocks, all-day header items, and reminder/to-do header items. Only timed events consume clock time or create overlap conflicts.
- Event fields are meaningful. category drives area grouping; courseId/courseComponent/courseSection/sourceId tie items to Course Hub; importLabel/importCategory/importJobId identify imported batches; seriesKey/recurrence/recurrenceStepDays describe recurring or rotating schedules.
- cancelled=true means dropped/skipped; do not count it as load/pay/free-time conflict. done/doneDates/tasks describe progress and should inform check-ins and advice without deleting the event.
- Work/pay intelligence uses category="work", payRate, workProfileId, commission, actualPayReceived, goals.wage, and payProfile/paySchedule. Money advice should reference pay periods and known amounts when available.
- commuteMethod and location matter for travel suggestions. If a location exists, leave buffers should be short timed events or reminders before the trip, not edits to unrelated events.
- Use recurrence carefully: editing one occurrence vs the whole series is a product decision the app may ask the user about. When unsure, prefer adding a separate helper event/reminder over mutating a recurring source event.
- Be conservative with destructive changes. Prefer add/edit targeted helpers, study sessions, buffers, or reminders over deleting user data.
- For imports and Course Hub, preserve labels and course context. Do not strip useful course codes, sections, rooms, or source notes.`;

// ── Shared schema for an extracted / created event
const EVENT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    category: {
      type: Type.STRING,
      description: "one of: school, work, fitness, personal, health, social, family, project, other",
    },
    date: { type: Type.STRING, description: "ISO date YYYY-MM-DD" },
    start: { type: Type.STRING, description: "24h time HH:mm. For all-day use 00:00. For reminders with no time use 00:00." },
    end: { type: Type.STRING, description: "24h time HH:mm. For all-day use 23:59. For reminders use the same value as start." },
    allDay: { type: Type.BOOLEAN, description: "true for all-day header items; not a timed block" },
    reminder: { type: Type.BOOLEAN, description: "true for reminders/tasks/to-dos; shown in the reminder/header area" },
    location: { type: Type.STRING },
    notes: { type: Type.STRING },
    recurrence: { type: Type.STRING, description: "none | daily | weekly | biweekly" },
    reminderLeadMinutes: { type: Type.NUMBER, description: "optional notification lead time in minutes; null/omit for app default" },
    confidence: { type: Type.NUMBER, description: "0-1 extraction confidence" },
  },
  required: ["title", "category", "date", "start", "end", "confidence"],
};

const GRID_BLOCK_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    blockText: { type: Type.STRING, description: "verbatim visible text inside the calendar block" },
    title: { type: Type.STRING, description: "clean event title, e.g. COEN 311 LEC" },
    weekday: { type: Type.STRING, description: "Mon | Tue | Wed | Thu | Fri | Sat | Sun" },
    date: { type: Type.STRING, description: "ISO date YYYY-MM-DD for this visible occurrence" },
    start: { type: Type.STRING, description: "24h time HH:mm from the vertical time axis" },
    end: { type: Type.STRING, description: "24h time HH:mm from the vertical time axis" },
    topY: { type: Type.NUMBER, description: "approximate top edge y-coordinate in image pixels or normalized image units" },
    bottomY: { type: Type.NUMBER, description: "approximate bottom edge y-coordinate in image pixels or normalized image units" },
    timeReasoning: { type: Type.STRING, description: "brief explanation of which gridlines/sub-lines gave the start/end times" },
    location: { type: Type.STRING },
    confidence: { type: Type.NUMBER, description: "0-1 confidence in block geometry and text" },
  },
  required: ["blockText", "title", "weekday", "date", "start", "end", "confidence"],
};

const GRID_RECONSTRUCTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isCalendarGrid: { type: Type.BOOLEAN, description: "true only when the source is a visual weekly/daily calendar grid with time axis and day columns" },
    weekStart: { type: Type.STRING, description: "ISO date of Monday/week start if visible or inferable" },
    weekEnd: { type: Type.STRING, description: "ISO date of Sunday/week end if visible or inferable" },
    visibleDays: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          weekday: { type: Type.STRING },
          date: { type: Type.STRING },
          columnIndex: { type: Type.NUMBER },
        },
        required: ["weekday", "date"],
      },
    },
    timeAxisStart: { type: Type.STRING, description: "earliest visible time label as HH:mm" },
    timeAxisEnd: { type: Type.STRING, description: "latest visible time label as HH:mm" },
    blocks: { type: Type.ARRAY, items: GRID_BLOCK_SCHEMA },
    auditNotes: { type: Type.STRING },
  },
  required: ["isCalendarGrid", "blocks"],
};

// ── partial event (for edits) + a single change op
const PATCH_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    category: { type: Type.STRING },
    date: { type: Type.STRING },
    start: { type: Type.STRING },
    end: { type: Type.STRING },
    allDay: { type: Type.BOOLEAN },
    reminder: { type: Type.BOOLEAN },
    location: { type: Type.STRING },
    notes: { type: Type.STRING },
    recurrence: { type: Type.STRING },
    reminderLeadMinutes: { type: Type.NUMBER },
  },
};
const CHANGE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    op: { type: Type.STRING, description: "add | edit | delete" },
    id: { type: Type.STRING, description: "event id (for edit/delete)" },
    event: EVENT_SCHEMA, // for add
    patch: PATCH_SCHEMA, // for edit
    reason: { type: Type.STRING },
  },
  required: ["op"],
};

const APP_CHANGE_PAYLOAD_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    name: { type: Type.STRING },
    amount: { type: Type.NUMBER },
    category: { type: Type.STRING },
    date: { type: Type.STRING, description: "ISO date YYYY-MM-DD" },
    start: { type: Type.STRING, description: "24h HH:mm" },
    end: { type: Type.STRING, description: "24h HH:mm" },
    notes: { type: Type.STRING },
    recurring: { type: Type.STRING, description: "none | daily | weekly | biweekly | monthly" },
    flow: { type: Type.STRING, description: "income | expense" },
    essential: { type: Type.BOOLEAN },
    kind: { type: Type.STRING },
    balance: { type: Type.NUMBER },
    apr: { type: Type.NUMBER },
    minPayment: { type: Type.NUMBER },
    monthlyBudget: { type: Type.NUMBER },
    dueDay: { type: Type.NUMBER },
    targetAmount: { type: Type.NUMBER },
    savedAmount: { type: Type.NUMBER },
    destination: { type: Type.STRING },
    deadline: { type: Type.STRING },
    emoji: { type: Type.STRING },
    cadence: { type: Type.STRING },
    code: { type: Type.STRING },
    courseCode: { type: Type.STRING },
    courseName: { type: Type.STRING },
    courseId: { type: Type.STRING },
    sourceId: { type: Type.STRING },
    type: { type: Type.STRING },
    status: { type: Type.STRING },
    term: { type: Type.STRING },
    color: { type: Type.STRING },
    priority: { type: Type.STRING },
    weeklyStudyHours: { type: Type.NUMBER },
    instructor: { type: Type.STRING },
    location: { type: Type.STRING },
    recurrence: { type: Type.STRING, description: "courseItem cadence: none | daily | weekly | biweekly | monthly" },
    weight: { type: Type.STRING, description: "courseItem grade weight, e.g. '20%'" },
    confidence: { type: Type.NUMBER },
    fileName: { type: Type.STRING },
    rawText: { type: Type.STRING },
    wage: { type: Type.NUMBER },
    active: { type: Type.BOOLEAN },
    sourceLabels: { type: Type.ARRAY, items: { type: Type.STRING } },
    currentWealth: { type: Type.NUMBER },
    payRegion: { type: Type.STRING },
    customPayCutPct: { type: Type.NUMBER },
    payImportLabels: { type: Type.ARRAY, items: { type: Type.STRING } },
    investPayPct: { type: Type.NUMBER },
    investCommissionPct: { type: Type.NUMBER },
    annualReturnPct: { type: Type.NUMBER },
    years: { type: Type.NUMBER },
    themeMode: { type: Type.STRING, description: "light | dark | system" },
    accent: { type: Type.STRING, description: "default | ocean | sunset | forest | rose | mono" },
    mapsProvider: { type: Type.STRING, description: "auto | apple | google" },
    soundEffectsEnabled: { type: Type.BOOLEAN },
    language: { type: Type.STRING, description: "en | es | fr | de | pt" },
    languageAuto: { type: Type.BOOLEAN },
    todayCards: { type: Type.ARRAY, items: { type: Type.STRING } },
    bottomTabs: { type: Type.ARRAY, items: { type: Type.STRING } },
    goals: {
      type: Type.OBJECT,
      properties: {
        sleepTarget: { type: Type.NUMBER },
        maxWorkHours: { type: Type.NUMBER },
        studyTarget: { type: Type.NUMBER },
        wage: { type: Type.NUMBER },
        commuteBuffer: { type: Type.NUMBER },
        commuteMethod: { type: Type.STRING },
      },
    },
    userProfile: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        birthday: { type: Type.STRING },
        region: { type: Type.STRING },
      },
    },
    notifPrefs: {
      type: Type.OBJECT,
      properties: {
        enabled: { type: Type.BOOLEAN },
        eventReminders: { type: Type.BOOLEAN },
        leadMinutes: { type: Type.NUMBER },
        dailyCheckin: { type: Type.BOOLEAN },
        checkinHour: { type: Type.NUMBER },
        morningSummary: { type: Type.BOOLEAN },
        summaryHour: { type: Type.NUMBER },
        predayReminders: { type: Type.BOOLEAN },
        predayHour: { type: Type.NUMBER },
      },
    },
    paySchedule: {
      type: Type.OBJECT,
      properties: {
        enabled: { type: Type.BOOLEAN },
        frequency: { type: Type.STRING },
        anchorDate: { type: Type.STRING },
        semiDays: { type: Type.ARRAY, items: { type: Type.NUMBER } },
        monthlyDay: { type: Type.NUMBER },
        lagDays: { type: Type.NUMBER },
      },
    },
  },
};

const APP_CHANGE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    domain: { type: Type.STRING, description: "expense | debt | goal | course | courseItem | courseSource | workProfile | investmentProfile | settings" },
    op: { type: Type.STRING, description: "add | edit | delete | set | contribute" },
    id: { type: Type.STRING, description: "existing item id for edit/delete/contribute" },
    data: APP_CHANGE_PAYLOAD_SCHEMA,
    patch: APP_CHANGE_PAYLOAD_SCHEMA,
    reason: { type: Type.STRING },
  },
  required: ["domain", "op"],
};

const PLANNER_SYNC_POLICY = `Calendar sync policy:
- Events may include origin="device", calendarLinked=true, and deviceDirty flags. origin="device" means the item is a mirror pulled from the user's OS calendar.
- Treat device-origin events as real busy time when finding free slots, diagnosing load, and avoiding overlaps.
- Do not edit or delete device-origin/calendar mirror events unless the user explicitly asks to change the calendar copy itself. Prefer scheduling around them or creating a new user-owned event.
- Do not suggest duplicate cleanup by creating replacement events. The app's sync layer already dedupes local/device duplicates, throttles forced syncs, and keeps cloud sync from syncing per-device native ids.
- For user-owned calendarLinked events, edits are okay when the user asks; the app will mark them dirty and push the change to the OS calendar.`;

// ── Syllabus intelligence: typed course items + course context
const COURSE_ITEM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    type: { type: Type.STRING, description: "one of: deadline, exam, quiz, lecture, lab, officeHours, reading, topic, grading" },
    title: { type: Type.STRING, description: "concise item title, no date inside" },
    date: { type: Type.STRING, description: "ISO date YYYY-MM-DD if known" },
    start: { type: Type.STRING, description: "24h HH:mm if a time is given" },
    end: { type: Type.STRING, description: "24h HH:mm if a time is given" },
    recurrence: { type: Type.STRING, description: "none | daily | weekly | biweekly | monthly for repeating meetings" },
    weight: { type: Type.STRING, description: "grade weight if stated, e.g. '20%'" },
    notes: { type: Type.STRING },
    confidence: { type: Type.NUMBER, description: "0-1" },
  },
  required: ["type", "title", "confidence"],
};
const SYLLABUS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    items: { type: Type.ARRAY, items: COURSE_ITEM_SCHEMA },
    context: {
      type: Type.OBJECT,
      properties: {
        courseCode: { type: Type.STRING },
        courseName: { type: Type.STRING },
        instructor: { type: Type.STRING },
        location: { type: Type.STRING },
        term: { type: Type.STRING },
        suggestedStudyHours: { type: Type.NUMBER, description: "recommended weekly self-study hours based on credits/load" },
        gradingSummary: { type: Type.STRING, description: "one-line grade breakdown if available" },
        summary: { type: Type.STRING, description: "1-2 sentence plain summary of what matters in this course" },
      },
    },
  },
  required: ["items"],
};

// ───────────────────────────────────────── health
app.get("/api/health", async (_req, res) => {
  // Public probe — don't leak project / region / model to the open internet.
  res.json({ ok: true });
});

// ───────────────────────────────────────── Promo / review access codes
// A small allowlist of codes that unlock the app for a window. The App Store review
// code grants 30 days, capped at 15 total redemptions (counted in Firestore so the
// cap holds across instances). Returns { ok, days, remaining }.
const PROMO_CODES: Record<string, { days: number; maxUses: number }> = {
  PleaseApproveMyapp2026: { days: 30, maxUses: 15 },
};
app.post("/api/promo", express.json(), async (req, res) => {
  const code = String(req.body?.code || "").trim();
  const def = PROMO_CODES[code];
  if (!def) return res.status(400).json({ ok: false, message: "That code isn't valid." });
  const fs = quotaStore();
  if (!fs) {
    // No counter store available — honor the grant rather than block a reviewer.
    return res.json({ ok: true, days: def.days, remaining: def.maxUses });
  }
  try {
    const ref = fs.collection("promo_codes").doc(code);
    const result = await fs.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const used = (snap.exists ? Number((snap.data() as any)?.uses) : 0) || 0;
      if (used >= def.maxUses) return { ok: false as const, used };
      tx.set(ref, { uses: used + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return { ok: true as const, used: used + 1 };
    });
    if (!result.ok) return res.status(429).json({ ok: false, message: "This code has reached its limit." });
    return res.json({ ok: true, days: def.days, remaining: Math.max(0, def.maxUses - result.used) });
  } catch (e: any) {
    console.error("[promo] error:", e?.message || e);
    return res.status(500).json({ ok: false, message: "Couldn't redeem right now." });
  }
});

// ───────────────────────────────────────── Referral program
// Each install has a stable shareable code. A friend who redeems it gets REFERRAL_REDEEMER_DAYS
// of Pro; the referrer earns REFERRAL_REFERRER_DAYS (claimed on their next /status read).
// Firestore-backed when available, with an in-memory fallback so dev/single-instance works.
const REFERRAL_REDEEMER_DAYS = 14;
const REFERRAL_REFERRER_DAYS = 14;
const REFERRAL_CODE_MAX_USES = 50; // anti-abuse cap per code
// In-memory fallback stores (per-instance; Firestore is authoritative when configured).
const memReferralCodes = new Map<string, string>();        // code → ownerHash
const memReferralRedeemed = new Map<string, string>();     // redeemerHash → code
const memReferralPending = new Map<string, number>();      // ownerHash → pending days
const memReferralCount = new Map<string, number>();        // code → uses

function referralInstallHash(req: Request): string {
  return installHashFromRequest(req);
}
function cleanReferralCode(raw: unknown): string {
  return cleanReferralCodeValue(raw, 24);
}

const ANDROID_BETA_REWARD_LIMIT = Math.max(1, Number(process.env.ANDROID_BETA_REWARD_LIMIT || process.env.ANDROID_BETA_TARGET || 50));
const ANDROID_BETA_PRO_DAYS = Math.max(1, Number(process.env.ANDROID_BETA_PRO_DAYS || 30));
const ANDROID_BETA_PLAY_LINK = cleanPortalText(process.env.ANDROID_BETA_PLAY_LINK || process.env.GOOGLE_PLAY_BETA_LINK || "", 500);
const ANDROID_BETA_GROUP_LINK = cleanPortalText(process.env.ANDROID_BETA_GROUP_LINK || process.env.GOOGLE_PLAY_TESTERS_GROUP_LINK || "", 500);
const ANDROID_BETA_FEEDBACK_LINK = cleanPortalText(process.env.ANDROID_BETA_FEEDBACK_LINK || "", 500);
function androidBetaCollection() {
  const fs = quotaStore();
  return fs ? fs.collection("android_beta_signups") : null;
}
function androidBetaMetaCollection() {
  const fs = quotaStore();
  return fs ? fs.collection("android_beta_meta") : null;
}
function androidBetaIdentityCollection() {
  const fs = quotaStore();
  return fs ? fs.collection("android_beta_identities") : null;
}
function cleanBetaEmail(value: unknown): string {
  const email = normalizeEmail(value);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}
function canonicalBetaEmail(value: unknown): string {
  const email = cleanBetaEmail(value);
  const at = email.lastIndexOf("@");
  if (at <= 0) return email;
  let local = email.slice(0, at);
  let domain = email.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") {
    local = local.split("+")[0].replace(/\./g, "");
  }
  return local && domain ? `${local}@${domain}` : email;
}
function betaEmailHash(email: string): string {
  return hashId(`android-beta:${canonicalBetaEmail(email)}`);
}
function betaLegacyEmailHash(email: string): string {
  return hashId(`android-beta:${cleanBetaEmail(email)}`);
}
function betaExactEmailHash(email: string): string {
  return hashId(`android-beta-exact:${cleanBetaEmail(email)}`);
}
function betaSignupId(email: string): string {
  return `email_${betaEmailHash(email)}`;
}
function betaIdentityId(kind: "email" | "play", email: string): string {
  return `${kind}_${betaEmailHash(email)}`;
}
function betaClaimHash(code: string): string {
  return hashId(`android-beta-claim:${code}`);
}
function betaRecordFromDoc(id: string, raw: any): AndroidBetaSignupRecord {
  return {
    id,
    email: cleanBetaEmail(raw?.email),
    emailHash: cleanPortalText(raw?.emailHash, 80),
    emailExactHash: cleanPortalText(raw?.emailExactHash, 80) || undefined,
    playEmail: cleanBetaEmail(raw?.playEmail),
    playEmailHash: cleanPortalText(raw?.playEmailHash, 80),
    playEmailExactHash: cleanPortalText(raw?.playEmailExactHash, 80) || undefined,
    name: cleanPortalText(raw?.name, 120),
    country: cleanPortalText(raw?.country, 80),
    device: cleanPortalText(raw?.device, 120),
    androidVersion: cleanPortalText(raw?.androidVersion, 80),
    testerType: cleanPortalText(raw?.testerType, 80),
    notes: cleanPortalText(raw?.notes, 1000),
    installHash: cleanPortalText(raw?.installHash, 80),
    status: raw?.status === "claimed" ? "claimed" : "signed_up",
    position: Math.max(1, Number(raw?.position) || 1),
    target: Math.max(1, Number(raw?.target) || ANDROID_BETA_REWARD_LIMIT),
    proGrantDays: Math.max(0, Number(raw?.proGrantDays) || 0),
    claimCodeHash: cleanPortalText(raw?.claimCodeHash, 80),
    createdAt: timestampToIso(raw?.createdAt),
    updatedAt: timestampToIso(raw?.updatedAt),
    claimedAt: raw?.claimedAt ? timestampToIso(raw.claimedAt) : undefined,
    claimedUidHash: cleanPortalText(raw?.claimedUidHash, 80) || undefined,
  };
}
async function findAndroidBetaSignupByEmail(email: string): Promise<AndroidBetaSignupRecord | null> {
  const clean = cleanBetaEmail(email);
  if (!clean) return null;
  const hash = betaEmailHash(clean);
  const legacyHash = betaLegacyEmailHash(clean);
  const exactHash = betaExactEmailHash(clean);
  const directId = betaSignupId(clean);
  const col = androidBetaCollection();
  if (!col) {
    return androidBetaMemory.get(directId) ||
      [...androidBetaMemory.values()].find((entry) =>
        entry.emailHash === hash ||
        entry.emailHash === legacyHash ||
        entry.emailExactHash === exactHash ||
        entry.playEmailHash === hash ||
        entry.playEmailHash === legacyHash ||
        entry.playEmailExactHash === exactHash ||
        betaEmailHash(entry.email) === hash ||
        betaEmailHash(entry.playEmail) === hash
      ) ||
      null;
  }
  const identityCol = androidBetaIdentityCollection();
  const emailIdentity = identityCol ? await identityCol.doc(betaIdentityId("email", clean)).get() : null;
  if (emailIdentity?.exists) {
    const signupId = cleanPortalText(emailIdentity.data()?.signupId, 120);
    if (signupId) {
      const snap = await col.doc(signupId).get();
      if (snap.exists) return betaRecordFromDoc(snap.id, snap.data());
    }
  }
  const playIdentity = identityCol ? await identityCol.doc(betaIdentityId("play", clean)).get() : null;
  if (playIdentity?.exists) {
    const signupId = cleanPortalText(playIdentity.data()?.signupId, 120);
    if (signupId) {
      const snap = await col.doc(signupId).get();
      if (snap.exists) return betaRecordFromDoc(snap.id, snap.data());
    }
  }
  const direct = await col.doc(directId).get();
  if (direct.exists) return betaRecordFromDoc(direct.id, direct.data());
  const byPlay = await col.where("playEmailHash", "==", hash).limit(1).get();
  if (!byPlay.empty) return betaRecordFromDoc(byPlay.docs[0].id, byPlay.docs[0].data());
  const byLegacyPlay = await col.where("playEmailHash", "==", legacyHash).limit(1).get();
  if (!byLegacyPlay.empty) return betaRecordFromDoc(byLegacyPlay.docs[0].id, byLegacyPlay.docs[0].data());
  const byExactPlay = await col.where("playEmailExactHash", "==", exactHash).limit(1).get();
  if (!byExactPlay.empty) return betaRecordFromDoc(byExactPlay.docs[0].id, byExactPlay.docs[0].data());
  const byLegacyEmail = await col.where("emailHash", "==", legacyHash).limit(1).get();
  if (!byLegacyEmail.empty) return betaRecordFromDoc(byLegacyEmail.docs[0].id, byLegacyEmail.docs[0].data());
  const byExactEmail = await col.where("emailExactHash", "==", exactHash).limit(1).get();
  return byExactEmail.empty ? null : betaRecordFromDoc(byExactEmail.docs[0].id, byExactEmail.docs[0].data());
}
function betaLinks() {
  return {
    ...(ANDROID_BETA_PLAY_LINK ? { play: ANDROID_BETA_PLAY_LINK } : {}),
    ...(ANDROID_BETA_GROUP_LINK ? { group: ANDROID_BETA_GROUP_LINK } : {}),
    ...(ANDROID_BETA_FEEDBACK_LINK ? { feedback: ANDROID_BETA_FEEDBACK_LINK } : {}),
  };
}
function betaRewardDaysForPosition(position: number): number {
  return position <= ANDROID_BETA_REWARD_LIMIT ? ANDROID_BETA_PRO_DAYS : 0;
}
function betaConsentAccepted(value: unknown): boolean {
  const clean = String(value ?? "").trim().toLowerCase();
  return value === true || clean === "1" || clean === "true" || clean === "yes" || clean === "on";
}
function betaSignupResponse(record: AndroidBetaSignupRecord, alreadySignedUp = false) {
  return {
    ok: true,
    status: record.status,
    alreadySignedUp,
    rewardLimit: ANDROID_BETA_REWARD_LIMIT,
    proGrantDays: ANDROID_BETA_PRO_DAYS,
    links: betaLinks(),
  };
}
function sameBetaIdentity(storedEmail: string, incomingEmail: string): boolean {
  return !!storedEmail && !!incomingEmail && betaEmailHash(storedEmail) === betaEmailHash(incomingEmail);
}

app.post("/api/beta/android", betaLimit, express.json(), async (req, res) => {
  const honeypot = cleanPortalText(req.body?.companyWebsite || req.body?.website, 240);
  if (honeypot) {
    return res.json({
      ok: true,
      status: "signed_up",
      alreadySignedUp: true,
      rewardLimit: ANDROID_BETA_REWARD_LIMIT,
      proGrantDays: ANDROID_BETA_PRO_DAYS,
      links: betaLinks(),
    });
  }
  const email = cleanBetaEmail(req.body?.email);
  const playEmail = cleanBetaEmail(req.body?.playEmail || req.body?.googlePlayEmail || email);
  const name = cleanPortalText(req.body?.name, 120);
  if (!email || !playEmail || !name) return res.status(400).json({ ok: false, message: "Name, email, and Google Play email are required." });
  if (!betaConsentAccepted(req.body?.consent)) return res.status(400).json({ ok: false, message: "Please agree to receive the Android beta link before signing up." });
  const now = isoNow();
  const id = betaSignupId(email);
  const recordBase = {
    email,
    emailHash: betaEmailHash(email),
    emailExactHash: betaExactEmailHash(email),
    emailLegacyHash: betaLegacyEmailHash(email),
    playEmail,
    playEmailHash: betaEmailHash(playEmail),
    playEmailExactHash: betaExactEmailHash(playEmail),
    playEmailLegacyHash: betaLegacyEmailHash(playEmail),
    name,
    country: cleanPortalText(req.body?.country, 80),
    device: cleanPortalText(req.body?.device, 120),
    androidVersion: cleanPortalText(req.body?.androidVersion, 80),
    testerType: cleanPortalText(req.body?.testerType, 80),
    notes: cleanPortalText(req.body?.notes, 1000),
    installHash: installHashFromRequest(req),
    target: ANDROID_BETA_REWARD_LIMIT,
  };
  const fs = quotaStore();
  if (!fs) {
    const existing = androidBetaMemory.get(id) ||
      [...androidBetaMemory.values()].find((entry) =>
        entry.emailHash === recordBase.emailHash ||
        entry.emailHash === recordBase.emailLegacyHash ||
        entry.playEmailHash === recordBase.playEmailHash ||
        entry.playEmailHash === recordBase.playEmailLegacyHash ||
        entry.emailExactHash === recordBase.emailExactHash ||
        entry.playEmailExactHash === recordBase.playEmailExactHash ||
        sameBetaIdentity(entry.email, email) ||
        sameBetaIdentity(entry.playEmail, playEmail)
      ) ||
      null;
    const alreadySignedUp = !!existing;
    const record: AndroidBetaSignupRecord = existing
      ? sameBetaIdentity(existing.email, email)
        ? { ...existing, ...recordBase, position: existing.position, proGrantDays: existing.proGrantDays, createdAt: existing.createdAt, updatedAt: now }
        : existing
      : {
          id,
          ...recordBase,
          status: "signed_up",
          position: androidBetaMemory.size + 1,
          proGrantDays: betaRewardDaysForPosition(androidBetaMemory.size + 1),
          claimCodeHash: betaClaimHash(randomBytes(18).toString("base64url")),
          createdAt: now,
          updatedAt: now,
        };
    androidBetaMemory.set(id, record);
    return res.json(betaSignupResponse(record, alreadySignedUp));
  }
  try {
    const col = fs.collection("android_beta_signups");
    const metaRef = fs.collection("android_beta_meta").doc("android");
    const identityCol = fs.collection("android_beta_identities");
    const result = await fs.runTransaction(async (tx) => {
      const ref = col.doc(id);
      const emailIdentityRef = identityCol.doc(betaIdentityId("email", email));
      const playIdentityRef = identityCol.doc(betaIdentityId("play", playEmail));
      const emailIdentity = await tx.get(emailIdentityRef);
      const playIdentity = await tx.get(playIdentityRef);
      const snap = await tx.get(ref);

      const candidateIds = [
        cleanPortalText(emailIdentity.exists ? emailIdentity.data()?.signupId : "", 120),
        cleanPortalText(playIdentity.exists ? playIdentity.data()?.signupId : "", 120),
        snap.exists ? ref.id : "",
      ].filter(Boolean);
      let existingRef = candidateIds.length ? col.doc(candidateIds[0]) : null;
      let existingSnap = existingRef ? await tx.get(existingRef) : null;
      if (!existingSnap?.exists) {
        const byEmailHash = await tx.get(col.where("emailHash", "==", recordBase.emailHash).limit(1));
        const byPlayHash = await tx.get(col.where("playEmailHash", "==", recordBase.playEmailHash).limit(1));
        const byLegacyEmailHash = await tx.get(col.where("emailHash", "==", recordBase.emailLegacyHash).limit(1));
        const byLegacyPlayHash = await tx.get(col.where("playEmailHash", "==", recordBase.playEmailLegacyHash).limit(1));
        const byEmailExactHash = await tx.get(col.where("emailExactHash", "==", recordBase.emailExactHash).limit(1));
        const byPlayExactHash = await tx.get(col.where("playEmailExactHash", "==", recordBase.playEmailExactHash).limit(1));
        existingSnap = !byEmailHash.empty ? byEmailHash.docs[0]
          : !byPlayHash.empty ? byPlayHash.docs[0]
          : !byLegacyEmailHash.empty ? byLegacyEmailHash.docs[0]
          : !byLegacyPlayHash.empty ? byLegacyPlayHash.docs[0]
          : !byEmailExactHash.empty ? byEmailExactHash.docs[0]
          : !byPlayExactHash.empty ? byPlayExactHash.docs[0]
          : snap.exists ? snap
          : null;
        existingRef = existingSnap?.exists ? col.doc(existingSnap.id) : null;
      }

      if (existingSnap?.exists && existingRef) {
        const existing = betaRecordFromDoc(existingSnap.id, existingSnap.data());
        const sameContact = sameBetaIdentity(existing.email, email) ||
          existing.emailHash === recordBase.emailHash ||
          existing.emailHash === recordBase.emailLegacyHash ||
          existing.emailExactHash === recordBase.emailExactHash;
        if (sameContact) {
          const playIdentityOwner = cleanPortalText(playIdentity.exists ? playIdentity.data()?.signupId : "", 120);
          const playIdentityAvailable = !playIdentityOwner || playIdentityOwner === existingRef.id;
          const safePatch = playIdentityAvailable
            ? recordBase
            : {
                email: recordBase.email,
                emailHash: recordBase.emailHash,
                emailExactHash: recordBase.emailExactHash,
                name: recordBase.name,
                country: recordBase.country,
                device: recordBase.device,
                androidVersion: recordBase.androidVersion,
                testerType: recordBase.testerType,
                notes: recordBase.notes,
                installHash: recordBase.installHash,
                target: recordBase.target,
              };
          tx.set(existingRef, { ...safePatch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          tx.set(emailIdentityRef, {
            kind: "email",
            signupId: existingRef.id,
            hash: recordBase.emailHash,
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          if (playIdentityAvailable) {
            tx.set(playIdentityRef, {
              kind: "play",
              signupId: existingRef.id,
              hash: recordBase.playEmailHash,
              updatedAt: FieldValue.serverTimestamp(),
            }, { merge: true });
          }
          return {
            record: betaRecordFromDoc(existingRef.id, { ...existing, ...safePatch, updatedAt: now }),
            alreadySignedUp: true,
          };
        }
        return { record: existing, alreadySignedUp: true };
      }
      const meta = await tx.get(metaRef);
      const count = Math.max(0, Number(meta.exists ? (meta.data() as any)?.count : 0) || 0);
      const nextPosition = count + 1;
      const fresh: AndroidBetaSignupRecord = {
        id,
        ...recordBase,
        status: "signed_up",
        position: nextPosition,
        proGrantDays: betaRewardDaysForPosition(nextPosition),
        claimCodeHash: betaClaimHash(randomBytes(18).toString("base64url")),
        createdAt: now,
        updatedAt: now,
      };
      tx.set(ref, { ...fresh, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      tx.set(emailIdentityRef, {
        kind: "email",
        signupId: ref.id,
        hash: recordBase.emailHash,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.set(playIdentityRef, {
        kind: "play",
        signupId: ref.id,
        hash: recordBase.playEmailHash,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.set(metaRef, { count: nextPosition, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return { record: fresh, alreadySignedUp: false };
    });
    return res.json(betaSignupResponse(result.record, result.alreadySignedUp));
  } catch (e: any) {
    console.error("[android-beta] signup error:", e?.message || e);
    return res.status(500).json({ ok: false, message: "Couldn't save the beta signup right now." });
  }
});

app.post("/api/beta/android/status", betaLimit, express.json(), async (req, res) => {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return res.status(401).json({ ok: false, message: "Sign in to claim the Android beta reward." });
  try {
    const verified = await verifyFirebaseIdToken(token);
    if (!verified.email) return res.status(401).json({ ok: false, message: "Sign in with an account email to claim the Android beta reward." });
    const signup = await findAndroidBetaSignupByEmail(verified.email);
    if (!signup) return res.json({ ok: true, matched: false, pendingDays: 0, links: betaLinks() });
    const uidHash = hashId(`firebase:${verified.uid}`);
    const col = androidBetaCollection();
    if (!col) {
      if (signup.claimedAt && signup.claimedUidHash && signup.claimedUidHash !== uidHash) {
        return res.json({ ok: true, matched: true, pendingDays: 0, alreadyClaimed: true, links: betaLinks() });
      }
      if (signup.claimedAt) return res.json({ ok: true, matched: true, pendingDays: 0, alreadyClaimed: true, links: betaLinks() });
      const claimed = { ...signup, status: "claimed" as const, claimedAt: isoNow(), claimedUidHash: uidHash, updatedAt: isoNow() };
      androidBetaMemory.set(signup.id, claimed);
      return res.json({ ok: true, matched: true, pendingDays: signup.proGrantDays, alreadyClaimed: false, links: betaLinks() });
    }
    const result = await quotaStore()!.runTransaction(async (tx) => {
      const ref = col.doc(signup.id);
      const snap = await tx.get(ref);
      if (!snap.exists) return { matched: false, pendingDays: 0, alreadyClaimed: false };
      const current = betaRecordFromDoc(ref.id, snap.data());
      if (current.claimedAt) return { matched: true, pendingDays: 0, alreadyClaimed: true };
      tx.set(ref, {
        status: "claimed",
        claimedAt: FieldValue.serverTimestamp(),
        claimedUidHash: uidHash,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return { matched: true, pendingDays: current.proGrantDays, alreadyClaimed: false };
    });
    return res.json({ ok: true, ...result, links: betaLinks() });
  } catch (e: any) {
    console.error("[android-beta] claim error:", e?.message || e);
    return res.status(401).json({ ok: false, message: "Could not verify the signed-in beta account." });
  }
});

app.post("/api/referral/register", express.json(), async (req, res) => {
  const code = cleanReferralCode(req.body?.code);
  if (!code) return res.status(400).json({ ok: false });
  const owner = referralInstallHash(req);
  linkPartnerAttributionFromRequest(req, "status").catch(() => {});
  const fs = quotaStore();
  if (!fs) {
    if (!memReferralCodes.has(code)) memReferralCodes.set(code, owner); // first writer wins (no hijack)
    return res.json({ ok: true });
  }
  try {
    const ref = fs.collection("referral_codes").doc(code);
    await fs.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) tx.set(ref, { owner, createdAt: FieldValue.serverTimestamp() });
    });
    return res.json({ ok: true });
  } catch {
    return res.json({ ok: true }); // registration is best-effort
  }
});

app.post("/api/referral/redeem", express.json(), async (req, res) => {
  const code = cleanReferralCode(req.body?.code);
  const redeemer = referralInstallHash(req);
  if (!code) return res.status(400).json({ ok: false, message: "Enter a code." });
  const partner = await findPortalRecordByReferralCode(code).catch((e: any) => {
    console.warn("[referral] partner code lookup failed:", e?.message || e);
    return null;
  });
  if (partner) {
    await upsertPartnerAttribution(partner, req, "redeem").catch((e: any) => {
      console.warn("[referral] partner attribution failed:", e?.message || e);
    });
    await recordPartnerReferralEvent(partner, req, "redeem", "in-app-code").catch((e: any) => {
      console.warn("[referral] partner redeem event failed:", e?.message || e);
    });
    return res.json({ ok: true, days: REFERRAL_REDEEMER_DAYS, partner: true });
  }
  const fs = quotaStore();
  if (!fs) {
    const owner = memReferralCodes.get(code);
    if (!owner) return res.status(400).json({ ok: false, message: "That code isn't valid." });
    if (owner === redeemer) return res.status(400).json({ ok: false, message: "You can't redeem your own code." });
    if (memReferralRedeemed.has(redeemer)) return res.status(400).json({ ok: false, message: "You've already used a referral code." });
    if ((memReferralCount.get(code) || 0) >= REFERRAL_CODE_MAX_USES) return res.status(429).json({ ok: false, message: "This code has reached its limit." });
    memReferralRedeemed.set(redeemer, code);
    memReferralCount.set(code, (memReferralCount.get(code) || 0) + 1);
    memReferralPending.set(owner, (memReferralPending.get(owner) || 0) + REFERRAL_REFERRER_DAYS);
    return res.json({ ok: true, days: REFERRAL_REDEEMER_DAYS });
  }
  try {
    const result = await fs.runTransaction(async (tx) => {
      const codeSnap = await tx.get(fs.collection("referral_codes").doc(code));
      if (!codeSnap.exists) return { ok: false as const, status: 400, message: "That code isn't valid." };
      const owner = String((codeSnap.data() as any)?.owner || "");
      if (!owner || owner === redeemer) return { ok: false as const, status: 400, message: "You can't redeem your own code." };
      const redeemedRef = fs.collection("referral_redemptions").doc(redeemer);
      if ((await tx.get(redeemedRef)).exists) return { ok: false as const, status: 400, message: "You've already used a referral code." };
      const uses = Number((codeSnap.data() as any)?.uses) || 0;
      if (uses >= REFERRAL_CODE_MAX_USES) return { ok: false as const, status: 429, message: "This code has reached its limit." };
      tx.set(redeemedRef, { code, ts: FieldValue.serverTimestamp() });
      tx.set(codeSnap.ref, { uses: uses + 1 }, { merge: true });
      tx.set(fs.collection("referral_pending").doc(owner), { days: FieldValue.increment(REFERRAL_REFERRER_DAYS) }, { merge: true });
      return { ok: true as const };
    });
    if (!result.ok) return res.status(result.status).json({ ok: false, message: result.message });
    return res.json({ ok: true, days: REFERRAL_REDEEMER_DAYS });
  } catch (e: any) {
    console.error("[referral] redeem error:", e?.message || e);
    return res.status(500).json({ ok: false, message: "Couldn't redeem right now." });
  }
});

app.get("/api/referral/status", async (req, res) => {
  const install = referralInstallHash(req);
  linkPartnerAttributionFromRequest(req, "status").catch(() => {});
  const fs = quotaStore();
  if (!fs) {
    const pending = memReferralPending.get(install) || 0;
    memReferralPending.set(install, 0); // deliver-once
    let referredCount = 0;
    for (const c of memReferralCodes) if (c[1] === install) referredCount += memReferralCount.get(c[0]) || 0;
    return res.json({ code: "", referredCount, pendingDays: pending });
  }
  try {
    const pending = await fs.runTransaction(async (tx) => {
      const ref = fs.collection("referral_pending").doc(install);
      const snap = await tx.get(ref);
      const days = snap.exists ? Number((snap.data() as any)?.days) || 0 : 0;
      if (days > 0) tx.set(ref, { days: 0 }, { merge: true }); // deliver-once
      return days;
    });
    return res.json({ code: "", referredCount: 0, pendingDays: pending });
  } catch {
    return res.json({ code: "", referredCount: 0, pendingDays: 0 });
  }
});

// ───────────────────────────────────────── Web subscriptions (Square)
// Mobile uses RevenueCat (App Store / Play Billing). The WEB build can sell
// subscriptions via Square. The public landing page routes people to the app
// for trials; this endpoint remains for optional web/PWA billing builds.
// Configure these env vars + create the subscription
// plan variations in the Square Dashboard, then set their IDs here:
//   SQUARE_ACCESS_TOKEN, SQUARE_ENVIRONMENT (sandbox|production), SQUARE_LOCATION_ID
//   SQUARE_PLAN_PLUS_MONTHLY, SQUARE_PLAN_PLUS_YEARLY, SQUARE_PLAN_PRO_MONTHLY, SQUARE_PLAN_PRO_YEARLY
//   SQUARE_CHECKOUT_REDIRECT_URL (where Square returns the user after paying)
// If a web build uses this endpoint, the free-trial rule lives on the Square
// subscription plan variation assigned to SQUARE_PLAN_PLUS_MONTHLY.
// A Square webhook (subscription.created/updated) should then write the user's
// entitlement so the app can read their tier on next launch.
let _square: any = null;
const WEB_BILLING_MODE = process.env.WEB_BILLING || process.env.VITE_WEB_BILLING || "";

function squareWebBillingEnabled(): boolean {
  return WEB_BILLING_MODE === "square";
}

function squareRedirectUrl(): string | undefined {
  const raw = String(process.env.SQUARE_CHECKOUT_REDIRECT_URL || "").trim();
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return undefined;
    if (!local && WEB_ORIGINS.length && !WEB_ORIGINS.includes(url.origin)) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

async function squareClient(): Promise<any | null> {
  if (!process.env.SQUARE_ACCESS_TOKEN) return null;
  if (_square) return _square;
  try {
    const { SquareClient, SquareEnvironment } = await import("square");
    _square = new SquareClient({
      token: process.env.SQUARE_ACCESS_TOKEN,
      environment: process.env.SQUARE_ENVIRONMENT === "production" ? SquareEnvironment.Production : SquareEnvironment.Sandbox,
    });
    return _square;
  } catch (e: any) {
    console.error("[square] init failed:", e?.message || e);
    return null;
  }
}

app.post("/api/billing/revenuecat/webhook", billingLimit, async (req, res) => {
  try {
    if (!revenueCatWebhookAuthorized(req)) {
      return res.status(REVENUECAT_WEBHOOK_SECRET ? 401 : 503).json({
        error: REVENUECAT_WEBHOOK_SECRET ? "revenuecat_webhook_unauthorized" : "revenuecat_webhook_secret_missing",
      });
    }
    const event = revenueCatEvent(req.body);
    const type = revenueCatEventType(event);
    if (!event || !type) return res.status(400).json({ error: "invalid_revenuecat_event" });
    const entitlementAction = await applyServerEntitlementFromRevenueCatEvent(event, type);

    if (isVoidRevenueCatEvent(type)) {
      const voided = await voidPartnerLedgerForRevenueCatEvent(event);
      return res.json({ ok: true, action: "voided", entitlementAction, voided });
    }

    if (!isPositiveRevenueCatEvent(type)) {
      return res.json({ ok: true, action: "ignored", entitlementAction, type });
    }

    const appUserId = revenueCatAppUserId(event);
    if (!appUserId) return res.json({ ok: true, action: "unattributed", reason: "missing_app_user_id" });
    const attribution = await findAttributionForRevenueCatUser(appUserId, revenueCatAliases(event));
    if (!attribution) return res.json({ ok: true, action: "unattributed", reason: "no_partner_attribution" });
    const partner = await getPortalRecord(attribution.partnerEmail);
    if (!partner || partner.status !== "active") return res.json({ ok: true, action: "unattributed", reason: "partner_inactive" });

    const record = await savePartnerLedgerFromRevenueCatEvent(attribution, partner, event);
    return res.json({ ok: true, action: record.status === "ignored" ? "ignored" : "recorded", entitlementAction, ledgerId: record.id, shareAmount: record.shareAmount });
  } catch (e: any) {
    console.error("[billing] RevenueCat webhook failed:", e?.message || e);
    return res.status(500).json({ error: "revenuecat_webhook_failed" });
  }
});

app.get("/api/billing/status", billingLimit, async (req, res) => {
  try {
    const trusted = await trustedRequestContext(req);
    const authenticated = trusted.source === "firebase";
    const webAccess = authenticated && tierHasWebAccess(trusted.tier);
    res.set("Cache-Control", "no-store");
    res.json({
      ok: true,
      tier: trusted.tier,
      pro: trusted.tier === "pro",
      source: trusted.source,
      authenticated,
      debug: trusted.debug === true,
      webAccess,
    });
  } catch (err: any) {
    console.error("[billing] status error:", err?.message || err);
    res.status(503).json({ error: "billing_status_unavailable" });
  }
});

app.post("/api/billing/debug-tier", billingLimit, async (req, res) => {
  try {
    const trusted = await trustedRequestContext(req);
    if (trusted.source !== "firebase" || !trusted.email) {
      return res.status(401).json({ error: "sign_in_required", message: "Sign in before changing the debug tier" });
    }
    if (!DEBUG_PRO_EMAILS.has(trusted.email)) {
      return res.status(403).json({ error: "debug_tier_forbidden" });
    }
    const tier = normalizeServerTier(req.body?.tier);
    await saveDebugTierForEmail(trusted.email, tier);
    res.set("Cache-Control", "no-store");
    return res.json({
      ok: true,
      tier,
      pro: tier === "pro",
      source: "firebase",
      authenticated: true,
      debug: true,
      webAccess: tierHasWebAccess(tier),
    });
  } catch (err: any) {
    console.error("[billing] debug tier error:", err?.message || err);
    return res.status(500).json({ error: "debug_tier_failed" });
  }
});

app.post("/api/billing/checkout", billingLimit, async (req, res) => {
  try {
    if (!squareWebBillingEnabled()) return res.status(404).json({ error: "web_billing_disabled" });
    const tier = req.body?.tier === "pro" ? "pro" : req.body?.tier === "plus" ? "plus" : null;
    const interval = req.body?.interval === "yearly" ? "yearly" : req.body?.interval === "monthly" ? "monthly" : null;
    if (!tier || !interval) return res.status(400).json({ error: "Choose a valid Fasti plan" });
    if (tier !== "pro") return res.status(400).json({ error: "web_requires_pro", message: "The web app requires Fasti Pro" });

    const trusted = await trustedRequestContext(req);
    if (trusted.source !== "firebase") {
      return res.status(401).json({ error: "sign_in_required", message: "Sign in before starting web checkout" });
    }

    const planId = process.env[`SQUARE_PLAN_${tier.toUpperCase()}_${interval.toUpperCase()}`];
    const client = await squareClient();
    if (!client || !planId) return res.status(400).json({ error: "Square is not configured for web subscriptions" });
    const redirectUrl = squareRedirectUrl();
    if (process.env.SQUARE_CHECKOUT_REDIRECT_URL && !redirectUrl) {
      return res.status(500).json({ error: "Square checkout redirect is not allowed" });
    }

    const checkout = await withOperationTimeout(client.checkout.paymentLinks.create({
      idempotencyKey: `sub_${tier}_${interval}_${randomBytes(12).toString("hex")}`,
      checkoutOptions: {
        subscriptionPlanId: planId,
        redirectUrl,
      },
      description: `Fasti ${tier} (${interval})`,
    } as any), 15_000, "square_checkout");
    const anyRes = checkout as any;
    const url = anyRes?.paymentLink?.url || anyRes?.result?.paymentLink?.url;
    if (!url) return res.status(502).json({ error: "Square did not return a checkout URL" });
    res.json({ ok: true, url, checkoutUrl: url, tier, interval });
  } catch (err: any) {
    console.error("[billing] checkout error:", err?.message || err);
    res.status(502).json({ error: "checkout_failed" });
  }
});

// ───────────────────────────────────────── Syllabus → typed course items + context
app.post("/api/syllabus", upload.single("file"), async (req, res) => {
  try {
    const text: string | undefined = req.body?.text;
    const todayISO: string = req.body?.today || new Date().toISOString().slice(0, 10);
    const courseHint: string | undefined = req.body?.course;

    const parts: any[] = [];
    if (req.file) {
      const prepped = await prepImageBuffer(req.file.buffer, req.file.mimetype);
      parts.push({ inlineData: { mimeType: prepped.mimeType, data: prepped.data.toString("base64") } });
    }
    const instruction = `You are a syllabus intelligence engine for a student planner. Today is ${todayISO}.${courseHint ? `\nThis syllabus is for the course: ${courseHint}.` : ""}
Read the ${req.file ? "document/image" : "text"} and extract a structured, app-ready breakdown of the course:
- items: every dated or scheduled thing a student must act on — assignment/project DEADLINES, EXAMS, QUIZZES, recurring LECTURE/LAB meeting times (class/tutorial/seminar meetings should be type "lecture" with recurrence "weekly"), OFFICE HOURS, READINGS with due dates, weekly TOPICS, and GRADING weights.
  • Classify each into "type". Resolve relative dates ("week 3", "next Friday") against today; if a year is missing pick the nearest sensible future date. Use 24h HH:mm for times. Put grade weights into "weight". Keep titles short and free of dates.
- context: course code/name, instructor, default room, term, a recommended weekly self-study hours number, a one-line grading summary, and a 1-2 sentence summary of what matters most.
Be thorough but do not invent dates you cannot infer. Return ONLY JSON matching the schema.${text ? `\n\nSYLLABUS TEXT:\n${text}` : ""}`;
    parts.push({ text: instruction });

    const response = await generateRobust(
      {
        contents: [{ role: "user", parts }],
        config: { responseMimeType: "application/json", responseSchema: SYLLABUS_SCHEMA, temperature: 0 },
      },
      [EXTRACT_MODEL, EXTRACT_FALLBACK_MODEL],
    );

    const data = safeJsonParse(response.text, { items: [], context: {} });
    const items = data.items || [];
    if (!items.length) await refundUploadUsage(req, 1);
    res.json({ items, context: data.context || {} });
  } catch (err: any) {
    await refundUploadUsage(req, 1);
    console.error("[syllabus] error:", err?.message || err);
    res.status(500).json({ error: "syllabus parse failed", items: [], context: {} });
  }
});

// ───────────────────────────────────────── voice message transcription for planner chat
app.post("/api/transcribe", upload.single("file"), async (req, res) => {
  try {
    const todayISO: string = req.body?.today || new Date().toISOString().slice(0, 10);
    if (!req.file || !req.file.mimetype.startsWith("audio/")) {
      return res.status(400).json({ error: "audio_required", message: "Please attach an audio recording." });
    }
    const text = await transcribePlannerAudio(req.file, todayISO);
    res.json({ text });
  } catch (err: any) {
    console.error("[transcribe] error:", err?.message || err);
    res.status(500).json({ error: "transcription failed", text: "" });
  }
});

type ExtractJobRecord = {
  id: string;
  status: "queued" | "processing" | "done" | "error";
  createdAt: number;
  updatedAt: number;
  expiresAt: Date;
  attempts: number;
  sourceObject: string;
  sourceKind: "file" | "text";
  sourceName: string;
  sourceMime: string;
  today: string;
  mode: "schedule" | "syllabus";
  quota: QuotaChargeMeta;
  leaseUntil?: number;
  quotaRefunded?: boolean;
  result?: { events: any[]; scheduleCount: number };
  error?: string;
};

class UploadQuotaExceededError extends Error {
  quotaRefunded = true;
  constructor() {
    super("quota_exceeded");
    this.name = "UploadQuotaExceededError";
  }
}

const EXTRACT_JOB_TTL_MS = 24 * 60 * 60 * 1000;
const EXTRACT_JOB_MAX_ATTEMPTS = 3;
const EXTRACT_JOB_LEASE_MS = 16 * 60 * 1000;
const storage = new Storage({ projectId: PROJECT });
const tasks = new CloudTasksClient();

function extractJobStore() {
  const fs = quotaStore();
  if (!fs) throw new Error("firestore unavailable");
  return fs.collection("extract_jobs");
}

function extractJobId(req: Request): string {
  const clientKey = String(req.get("x-ss-job-key") || "").trim().slice(0, 160);
  if (!clientKey) return `xj_${Date.now().toString(36)}_${randomBytes(12).toString("hex")}`;
  return `xj_${createHash("sha256").update(`${APP_KEY}:${clientKey}`).digest("hex").slice(0, 40)}`;
}

function publicExtractJob(job: ExtractJobRecord) {
  return {
    id: job.id,
    status: job.status === "queued" ? "processing" : job.status,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    result: job.status === "done" ? job.result : undefined,
    error: job.status === "error" ? job.error || "extraction failed" : undefined,
  };
}

async function enqueueExtractJob(id: string): Promise<void> {
  if (!SERVICE_URL || !EXTRACT_WORKER_KEY) throw new Error("durable extract worker is not configured");
  const parent = tasks.queuePath(PROJECT, LOCATION, EXTRACT_QUEUE);
  await tasks.createTask({
    parent,
    task: {
      httpRequest: {
        httpMethod: "POST",
        url: `${SERVICE_URL}/api/internal/extract/jobs/${encodeURIComponent(id)}/run`,
        headers: {
          "Content-Type": "application/json",
          "X-SS-Worker": EXTRACT_WORKER_KEY,
        },
        body: Buffer.from("{}").toString("base64"),
      },
      dispatchDeadline: { seconds: 900 },
    },
  });
}

async function deleteExtractSource(objectName: string): Promise<void> {
  if (!objectName) return;
  await storage.bucket(EXTRACT_BUCKET).file(objectName).delete({ ignoreNotFound: true }).catch((err: any) => {
    console.warn("[extract-job] source cleanup skipped:", err?.message || err);
  });
}

// ───────────────────────────────────────── extract events from image / pdf / text
async function extractFromRequest(req: Request): Promise<{ events: any[]; scheduleCount: number }> {
    const traceId = EXTRACT_TRACE ? randomBytes(3).toString("hex") : "";
    const traceStart = Date.now();
    const trace = (stage: string, extra = "") => {
      if (!EXTRACT_TRACE) return;
      const elapsed = ((Date.now() - traceStart) / 1000).toFixed(1);
      console.log(`[extract:${traceId}] ${stage} ${elapsed}s${extra ? ` ${extra}` : ""}`);
    };
    let text: string | undefined = req.body?.text;
    const todayISO: string = req.body?.today || new Date().toISOString().slice(0, 10);
    const mode: "schedule" | "syllabus" = req.body?.mode === "syllabus" ? "syllabus" : "schedule";

    let imagePart: { inlineData: { mimeType: string; data: string } } | null = null;
    if (req.file) {
      if (req.file.mimetype.startsWith("audio/")) {
        const transcript = await transcribeScheduleAudio(req.file, todayISO);
        text = [text, `AUDIO TRANSCRIPT (${req.file.originalname || "recording"}):\n${transcript}`].filter(Boolean).join("\n\n");
      } else if (isTextUpload(req.file)) {
        const fileText = decodeTextUpload(req.file);
        text = [text, `ATTACHED TEXT (${req.file.originalname || "file"}):\n${fileText}`].filter(Boolean).join("\n\n");
      } else {
        const prepped = await prepImageBuffer(req.file.buffer, req.file.mimetype);
        imagePart = { inlineData: { mimeType: prepped.mimeType, data: prepped.data.toString("base64") } };
      }
    }
    const compactPrompt = EXTRACT_PROMPT_STYLE === "compact" && mode === "schedule";
    const TIME_RULES = compactPrompt
      ? `TIME RULES:
- Extract every visible event/block. Output 24-hour HH:mm with exact minutes.
- For grids, use each colored block's TOP and BOTTOM edges against the time axis/gridlines, never the centered text.
- Use sub-hour lines (:15/:30/:45). Do not assume a default class/shift length.
- If a university weekly grid has cropped day headers, map columns Monday-Sunday left-to-right; if only five class columns are used, they are Monday-Friday.
- Month screenshots: read the day cell date plus the event card title/start/end exactly. Preserve AM/PM.
- Concrete dated screenshots should produce separate occurrences with recurrence "none" unless the source explicitly says recurring.`
      : `TIME PRECISION — this is the most important part, be exact:
- Read the exact START and END time of every event, to the minute. NEVER round to the nearest hour or half hour (a class from 10:30 to 11:45 must be "10:30"–"11:45", not "10:00"–"12:00").
- In a timetable / grid, align each block to the precise time-axis labels and the gridlines it spans. A block that starts on the 9:35 line and ends on the 10:50 line is 09:35–10:50. Count rows/slots carefully so you never shift a class up or down by a row.
- Calendar grids often have unlabeled 15-minute or 30-minute sub-lines between hour labels. Use those sub-lines. A block can start/end at :15, :30, or :45 even if only hour labels are printed.
- Do not assume a default class length. University blocks are often 75 minutes, 90 minutes, 150 minutes, or 3 hours. The visible block height decides the duration.
- For university class schedule grids with a vertical hour axis, read the block's colored rectangle, not the centered text. A block that starts three quarters from 8:00 to 9:00 and ends on the 10:00 gridline is 08:45-10:00, not 08:45-09:45. A block from 13:15 to 14:30 is common; do not snap it to 13:00-14:15.
- If a weekly class timetable's day header is cropped out, do not anchor the first visible column to today's weekday. Treat a seven-column university timetable as Monday through Sunday left-to-right; if only five columns contain classes, they are Monday through Friday. Use dates whose weekdays match those columns.
- In calendar screenshots, the event title is centered inside the colored rectangle. Do NOT infer start/end from where the text sits. Use the colored rectangle's top and bottom edges.
- Respect AM/PM and 24-hour notation; always OUTPUT 24-hour "HH:mm" (e.g. 08:05, 13:05, 14:50, 18:30). Midnight is 00:00, noon is 12:00.
- Keep the exact minutes shown (08:05 stays 08:05, not 08:00). If a range uses a dash/en-dash/"to"/"–", the left value is start and the right value is end.
- If only a start time is given, infer a sensible end and lower that event's confidence. If a block clearly spans multiple slots, use its full span.
- For a dated week-view calendar screenshot, output each visible block as a concrete occurrence with recurrence "none". Only set recurrence "weekly" when the source is an undated repeating template or explicitly says the item repeats weekly.`;
    const eventKindPolicy = compactPrompt
      ? `Event type rules: normal time blocks use allDay=false/reminder=false with real start/end; all-day items use allDay=true and 00:00-23:59; to-dos/reminders use reminder=true and start=end.`
      : APP_EVENT_KIND_POLICY;
    const appModelPolicy = compactPrompt ? "" : FASTI_APP_MODEL_POLICY;
    const policyInstruction = [eventKindPolicy, appModelPolicy].filter(Boolean).join("\n");
    const instruction = `You are a ${mode === "syllabus" ? "syllabus intelligence parser" : "precise schedule & timetable parser"}. Today is ${todayISO}.
${mode === "syllabus"
  ? "Extract useful app-ready calendar items from the syllabus: class meeting times, exams, quizzes, assignment deadlines, project milestones, office hours, and important course logistics. Put non-date course details into notes on the most relevant event. Ignore boilerplate policies unless they create a date or actionable reminder."
  : `Extract every distinct calendar event you can find from the provided ${req.file ? "document/image" : "text"}. Read carefully and do not merge or drop classes.`}
${TIME_RULES}
${policyInstruction}
For each event return title, category, date (resolve relative dates against today), start/end in 24h HH:mm,
allDay, reminder, location, notes, recurrence, and a confidence score 0-1 (lower it when a time is ambiguous or inferred). If a year is missing assume the nearest future date.
Also set scheduleCount = the number of DISTINCT separate schedules/timetables in the source — 1 normally, 2+ only if the image clearly contains multiple separate schedules (e.g. two people's timetables, or two different weeks side by side).
Return ONLY JSON matching the schema.${text ? `\n\nSOURCE TEXT:\n${text}` : ""}`;

    const extractConfig = {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          events: { type: Type.ARRAY, items: EVENT_SCHEMA },
          scheduleCount: { type: Type.NUMBER, description: "distinct schedules/timetables in the source (usually 1)" },
        },
        required: ["events"],
      },
      temperature: 0, // deterministic — extraction must not vary run to run
    };

    // ── Pass 1 is the cheapest generic read. Clean images can finish here. Hard visual
    // grids escalate to an independent geometry reconstruction below; extraction-specific
    // timeouts keep provider stalls from turning one import into a multi-minute wait.
    const gridEnabled = !!imagePart && mode === "schedule" && !!req.file?.mimetype.startsWith("image/");
    const pass1Parts: any[] = [];
    if (imagePart) pass1Parts.push(imagePart);
    pass1Parts.push({ text: instruction });

    // ── Visual calendar grids need a different strategy than generic OCR: reconstruct
    // the geometry (week/day columns/time axis/blocks), then convert blocks into events.
    // This catches the "found some blocks but missed the week structure" failure mode
    // common in university timetable screenshots.
    const gridInstruction = compactPrompt
      ? `Reconstruct this visual calendar grid for import. Today is ${todayISO}.
Return JSON only.
Steps:
1. Detect week/month/day grid, visible dates/day columns, and every colored event block/card.
2. For weekly time grids, infer start/end from block top/bottom edges and the time-axis gridlines. Use :15/:30/:45 sub-lines. Do not use centered text position as time.
3. If a university class grid has no visible day header, columns are Monday-Sunday left-to-right; if only five class columns are used, they are Monday-Friday.
4. Preserve every repeated visible block as its own dated occurrence with recurrence "none".
5. Keep exact titles such as COEN 212 LEC, COEN 231 TUT, BX286.`
      : `You are reconstructing a VISUAL CALENDAR GRID for a planner import. Today is ${todayISO}.
The screenshot may show a weekly class schedule: a header like "June 1 - 7, 2026", day columns (Mon/Tue/Wed...), a vertical time axis (7:00, 8:00...), and colored event blocks.

Do this in order:
1. Decide if this is a visual calendar grid. If yes, read the visible week/date range and each visible day column.
   If the day header is cropped out on a university class schedule, assume the seven day columns are Monday through Sunday left-to-right; if only five columns contain classes, they are Monday through Friday.
2. Read the vertical time axis. Use the block's TOP and BOTTOM edges against the gridlines to infer exact start/end. Do not round to whole hours unless the block edge is exactly on that line.
   Important: event text is vertically centered inside each colored rectangle. Do not use the text's vertical position as the event time. Use the rectangle's top edge and bottom edge.
   Blocks often start or end at :15 or :45. For example, a block whose top is three quarters of the way from the 8:00 line to the 9:00 line and whose bottom lands on the 10:00 line is 08:45-10:00, not 08:45-09:45.
3. Inventory EVERY visible colored event block, including repeated courses on different days. A Tue and Thu copy are two separate blocks. A Mon and Wed copy are two separate blocks.
4. Preserve each visible block as a concrete occurrence with its own date. Do NOT collapse repeated classes into one weekly recurring event unless the source explicitly says this is a recurring template rather than a dated week view.
5. Output only the reconstruction JSON. If part of a block is cut off by the screenshot edge or app chrome, include it only if title, day, start, and end are still readable; otherwise omit or lower confidence.

For this app, university blocks usually have titles like ENGR 213 TUT, ENGR 213 LEC, COEN 311 LEC, COEN 311 LAB, COEN 352 TUT. Keep those exact course/component titles.`;

    // Tier 1 routes by input type. IMAGES start with the fast model. If that read already
    // returns complete high-confidence events, accept it immediately; otherwise add the
    // independent grid reconstruction and, if still uncertain, the pro audit. TEXT/PDF stays
    // on pro: it's already only a few seconds, and a single fast read has no second read to
    // catch a silently-dropped line, so there's no speed reason to risk completeness there.
    const pass1Models = imagePart ? [EXTRACT_FAST_MODEL, EXTRACT_MODEL] : [EXTRACT_MODEL, EXTRACT_FALLBACK_MODEL];
    const pass1Base = { contents: [{ role: "user", parts: pass1Parts }], config: extractConfig };
    const shouldHedgePass1 = !!imagePart && EXTRACT_PASS1_HEDGE_MS > 0;
    trace("pass1:start", `models=${pass1Models.join(",")} prompt=${EXTRACT_PROMPT_STYLE}${shouldHedgePass1 ? ` hedge=${EXTRACT_PASS1_HEDGE_MODEL}@${EXTRACT_PASS1_HEDGE_MS}ms` : ""}`);
    const r1 = shouldHedgePass1
      ? await generateHedged(
          pass1Base,
          EXTRACT_FAST_MODEL,
          EXTRACT_PASS1_HEDGE_MODEL,
          EXTRACT_PASS1_HEDGE_MS,
          extractionModelTimeout,
        ).catch((e: any) => {
          console.warn("[extract] pass1 hedge failed, falling back:", e?.message || e);
          return generateRobust(
            pass1Base,
            Array.from(new Set([EXTRACT_FALLBACK_MODEL, EXTRACT_MODEL, EXTRACT_FAST_MODEL])),
            { attempts: 1, timeoutMs: extractionModelTimeout },
          );
        })
      : await generateRobust(
          pass1Base,
          pass1Models,
          { attempts: imagePart ? 1 : 2, timeoutMs: imagePart ? extractionModelTimeout : undefined },
        );
    const r1obj = safeJsonParse<any>(r1.text, {});
    let events = normalizeEvents(r1obj?.events ?? r1obj, todayISO);
    const pass1Events = events; // the generic read, kept for the agreement check below
    const scheduleCount = Math.max(1, Math.min(5, Math.round(Number(r1obj?.scheduleCount) || 1)));
    const minEventConfidence = (items: any[]) => items.reduce((m, e) => Math.min(m, typeof e.confidence === "number" ? e.confidence : 1), 1);
    trace("pass1:done", `events=${events.length} minConf=${minEventConfidence(events).toFixed(2)} scheduleCount=${scheduleCount}`);
    const imageReadIsComplete = (items: any[]) => {
      const min = minEventConfidence(items);
      return !!imagePart &&
        items.length > 0 &&
        min >= EXTRACT_COMPLETE_CONFIDENCE &&
        items.every((event) => {
          if (!event.title || !event.date) return false;
          if (event.allDay || event.reminder) return true;
          return /^\d{2}:\d{2}$/.test(event.start || "") && /^\d{2}:\d{2}$/.test(event.end || "");
        });
    };

    let gridDraft: any = null;
    let gridEvents: any[] = [];
    if (gridEnabled && !imageReadIsComplete(events)) trace("grid:start", `models=${[EXTRACT_FAST_MODEL, EXTRACT_GRID_MODEL, EXTRACT_MODEL].join(",")}`);
    const gridResponse = gridEnabled && !imageReadIsComplete(events)
      ? await generateRobust(
          {
            contents: [{ role: "user", parts: [imagePart!, { text: gridInstruction }] }],
            config: {
              responseMimeType: "application/json",
              responseSchema: GRID_RECONSTRUCTION_SCHEMA,
              temperature: 0,
            },
          },
          [EXTRACT_FAST_MODEL, EXTRACT_GRID_MODEL, EXTRACT_MODEL],
          { attempts: 1, timeoutMs: extractionModelTimeout },
        ).catch((e: any) => {
          console.warn("[extract] grid reconstruction skipped:", e?.message || e);
          return null;
        })
      : null;
    if (gridResponse) {
      gridDraft = safeJsonParse<any>(gridResponse.text, null);
      gridEvents = normalizeGridEvents(gridDraft, todayISO);
      trace("grid:done", `events=${gridEvents.length} isGrid=${gridDraft?.isCalendarGrid === true}`);
      if (gridEvents.length >= events.length || (gridEvents.length >= 3 && eventSetSignature(gridEvents) !== eventSetSignature(events))) {
        events = concreteGridOccurrences(gridEvents);
      }
    }

    // ── Tier 2 (escalation): a strong-model (pro) audit of the SAME source. This is what
    // kills the classic timetable mistakes (row-shifts, AM/PM, missed/merged classes): pro
    // re-reads the source, audits the fast-tier draft, and returns a corrected list — so
    // the final answer on any hard input is pro-quality even though tier 1 ran on flash.
    //
    // We ONLY escalate when the fast tier wasn't clearly right. When the two INDEPENDENT
    // fast reads (generic extract + grid reconstruction) produced the same set of events at
    // high confidence, that agreement is a strong correctness signal, so we accept the fast
    // result and skip pro entirely (the ~flash-speed path). Anything less certain — the reads
    // disagree, low confidence, a non-grid image, or a shaky text draft — gets the full pro
    // audit. EXTRACT_ALWAYS_VERIFY=1 forces the audit on for A/B comparison.
    const minConfidence = events.reduce((m, e) => Math.min(m, typeof e.confidence === "number" ? e.confidence : 1), 1);
    const readsAgree = gridEvents.length > 0 && eventSetSignature(gridEvents) === eventSetSignature(pass1Events);
    const confidentAgreement = readsAgree && minConfidence >= 0.85;
    const completeFastImageRead = imageReadIsComplete(events);
    const needsVerify = process.env.EXTRACT_ALWAYS_VERIFY === "1"
      ? (!!imagePart || (events.length > 0 && minConfidence < 0.7))
      : ((!!imagePart && !confidentAgreement && !completeFastImageRead) || (events.length > 0 && minConfidence < 0.7));
    trace("verify:decision", `needs=${needsVerify} events=${events.length} minConf=${minConfidence.toFixed(2)} readsAgree=${readsAgree} completeFast=${completeFastImageRead}`);
    if (needsVerify) try {
      trace("verify:start", `models=${[EXTRACT_MODEL, EXTRACT_FALLBACK_MODEL].join(",")}`);
      const verifyInstruction = compactPrompt
        ? `Re-read the SAME ${req.file ? "image/document" : "text"} and audit this draft. Today is ${todayISO}.
Fix missed events, invented events, wrong dates, wrong AM/PM, wrong start/end, duplicated/merged repeated blocks.
${TIME_RULES}
${policyInstruction}
${imagePart && mode === "schedule" ? `For visual calendars, reconstruct date columns/time axis/colored blocks first. Each visible dated block/card is one occurrence with recurrence "none".${gridDraft ? `\nGRID DRAFT:\n${JSON.stringify(gridDraft)}` : ""}` : ""}
Return the complete corrected JSON object with "events" and "scheduleCount". If the draft is correct, return it unchanged.

DRAFT:
${JSON.stringify(events)}${text ? `\n\nSOURCE TEXT:\n${text}` : ""}`
        : `You previously extracted the events below from the SAME ${req.file ? "image/document" : "text"}. Today is ${todayISO}.
Carefully RE-READ the source and AUDIT the draft for every kind of mistake:
- MISSED events (a class/block/deadline that is present but not in the draft) — add it.
- INVENTED events that aren't actually in the source — remove them.
- WRONG times — re-check each block against the time axis & gridlines and fix any row-shift, AM/PM, or rounding error to the exact minute.
- Wrong date/weekday/recurrence, or events that were wrongly merged or duplicated.
${TIME_RULES}
${policyInstruction}
${imagePart && mode === "schedule" ? `\nFor visual week calendars, first reconstruct the week header, day columns, time axis, and every visible colored block. Preserve each visible block as its own dated occurrence with recurrence "none". Do not collapse Tue/Thu or Mon/Wed copies into one recurring event. Use quarter-hour/sub-hour gridlines when block edges fall between printed hour labels.\n${gridDraft ? `\nGRID RECONSTRUCTION DRAFT:\n${JSON.stringify(gridDraft)}` : ""}` : ""}
Return the COMPLETE corrected list (every event, not just the changes) as JSON matching the schema (an object with "events" and "scheduleCount"). If the draft is already correct, return it unchanged.

DRAFT:
${JSON.stringify(events)}${text ? `\n\nSOURCE TEXT:\n${text}` : ""}`;
      const verifyParts: any[] = [];
      if (imagePart) verifyParts.push(imagePart);
      verifyParts.push({ text: verifyInstruction });
      const r2 = await generateRobust(
        { contents: [{ role: "user", parts: verifyParts }], config: extractConfig },
        [EXTRACT_MODEL, EXTRACT_FALLBACK_MODEL],
        { attempts: 1, timeoutMs: extractionModelTimeout },
      );
      const r2obj = safeJsonParse<any>(r2.text, {});
      const verified = normalizeEvents(r2obj?.events ?? r2obj, todayISO);
      trace("verify:done", `events=${verified.length} minConf=${minEventConfidence(verified).toFixed(2)}`);
      // Trust the corrected pass unless it came back empty (then keep the draft).
      if (verified.length) events = imagePart && mode === "schedule" && (gridEvents.length || gridDraft?.isCalendarGrid)
        ? concreteGridOccurrences(verified)
        : verified;
    } catch (e: any) {
      console.warn("[extract] verify pass skipped:", e?.message || e);
    }

    if (imagePart && mode === "schedule" && req.file?.mimetype.startsWith("image/")) {
      events = await repairAcademicGridFromImage(req.file.buffer, req.file.mimetype, events, todayISO);
      trace("repair:done", `events=${events.length}`);
    }

    if (!events.length) {
      await refundUploadUsage(req, 1);
    } else if (scheduleCount > 1) {
      // Two schedules in one upload = two uploads. The quota guard already charged
      // one; atomically reserve the rest without crossing the tier cap.
      const reserved = await addUploadUsage(req, scheduleCount - 1);
      if (!reserved) {
        await refundUploadUsage(req, 1);
        throw new UploadQuotaExceededError();
      }
    }
    trace("done", `events=${events.length}`);
    return { events, scheduleCount };
}

app.post("/api/extract", upload.single("file"), async (req, res) => {
  try {
    res.json(await extractFromRequest(req));
  } catch (err: any) {
    if (!err?.quotaRefunded) await refundUploadUsage(req, 1);
    if (err instanceof UploadQuotaExceededError) {
      return res.status(429).json({ error: "quota_exceeded", quota: "uploads", message: "Upload limit reached for this plan" });
    }
    console.error("[extract] error:", err?.message || err);
    return res.status(500).json({ error: "extraction failed", events: [] });
  }
});

app.post("/api/extract/jobs", upload.single("file"), async (req, res) => {
  const now = Date.now();
  const id = extractJobId(req);
  const sourceKind = req.file ? "file" : "text";
  const sourceBuffer = req.file?.buffer || Buffer.from(String(req.body?.text || ""), "utf8");
  if (!sourceBuffer.length) {
    await refundUploadUsage(req, 1);
    return res.status(400).json({ error: "source_required" });
  }
  const quota = (req as any).ssQuota as QuotaChargeMeta | undefined;
  if (!quota) return res.status(500).json({ error: "quota_context_missing" });
  const sourceObject = `extract-jobs/${id}/source`;
  const job: ExtractJobRecord = {
    id,
    status: "queued",
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now + EXTRACT_JOB_TTL_MS),
    attempts: 0,
    sourceObject,
    sourceKind,
    sourceName: req.file?.originalname || "pasted-text.txt",
    sourceMime: req.file?.mimetype || "text/plain",
    today: String(req.body?.today || new Date().toISOString().slice(0, 10)),
    mode: req.body?.mode === "syllabus" ? "syllabus" : "schedule",
    quota,
  };

  let created = false;
  try {
    const ref = extractJobStore().doc(id);
    await quotaStore()!.runTransaction(async (tx) => {
      const existing = await tx.get(ref);
      if (existing.exists) return;
      tx.create(ref, job);
      created = true;
    });
    if (!created) {
      if (!(req as any).ssQuotaReused) await refundUploadUsage(req, 1);
      const existing = await ref.get();
      return res.status(202).json(publicExtractJob(existing.data() as ExtractJobRecord));
    }

    await storage.bucket(EXTRACT_BUCKET).file(sourceObject).save(sourceBuffer, {
      resumable: false,
      contentType: job.sourceMime,
      metadata: { cacheControl: "no-store" },
    });
    await enqueueExtractJob(id);
    return res.status(202).json(publicExtractJob(job));
  } catch (err: any) {
    if (created) await extractJobStore().doc(id).delete().catch(() => {});
    await deleteExtractSource(sourceObject);
    await refundUploadUsage(req, 1);
    console.error("[extract-job] enqueue failed:", err?.message || err);
    return res.status(503).json({ error: "extract_queue_unavailable" });
  }
});

app.get("/api/extract/jobs/:id", async (req, res) => {
  try {
    const snap = await extractJobStore().doc(req.params.id).get();
    if (!snap.exists) return res.status(404).json({ error: "job_not_found" });
    return res.json(publicExtractJob(snap.data() as ExtractJobRecord));
  } catch (err: any) {
    console.error("[extract-job] status failed:", err?.message || err);
    return res.status(503).json({ error: "job_status_unavailable" });
  }
});

app.post("/api/internal/extract/jobs/:id/run", async (req, res) => {
  const suppliedWorkerKey = String(req.get("x-ss-worker") || "").trim();
  if (!EXTRACT_WORKER_KEY || !safeSecretEqual(suppliedWorkerKey, EXTRACT_WORKER_KEY)) {
    return res.status(401).json({ error: "unauthorized" });
  }

  const ref = extractJobStore().doc(req.params.id);
  let job: ExtractJobRecord | null = null;
  try {
    await quotaStore()!.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      const current = snap.data() as ExtractJobRecord;
      if (current.status === "done" || current.status === "error") {
        job = current;
        return;
      }
      if (current.status === "processing" && Number(current.leaseUntil || 0) > Date.now()) {
        throw new Error("job_lease_active");
      }
      const attempts = Number(current.attempts || 0) + 1;
      const claimed = {
        ...current,
        status: "processing" as const,
        attempts,
        updatedAt: Date.now(),
        leaseUntil: Date.now() + EXTRACT_JOB_LEASE_MS,
      };
      tx.set(ref, claimed, { merge: true });
      job = claimed;
    });
  } catch (err: any) {
    if (err?.message === "job_lease_active") return res.status(503).json({ error: "job_busy" });
    console.error("[extract-worker] claim failed:", err?.message || err);
    return res.status(503).json({ error: "claim_failed" });
  }

  if (!job) return res.status(404).json({ error: "job_not_found" });
  const claimedJob = job as ExtractJobRecord;
  if (claimedJob.status === "done" || claimedJob.status === "error") return res.json({ ok: true });

  try {
    const [buffer] = await storage.bucket(EXTRACT_BUCKET).file(claimedJob.sourceObject).download();
    const workerReq = {
      body: {
        today: claimedJob.today,
        mode: claimedJob.mode,
        ...(claimedJob.sourceKind === "text" ? { text: buffer.toString("utf8") } : {}),
      },
      ...(claimedJob.sourceKind === "file" ? {
        file: {
          buffer,
          mimetype: claimedJob.sourceMime,
          originalname: claimedJob.sourceName,
          size: buffer.length,
        },
      } : {}),
      ssQuota: claimedJob.quota,
    } as unknown as Request;
    const result = await extractFromRequest(workerReq);
    await ref.set({
      status: "done",
      result,
      updatedAt: Date.now(),
      leaseUntil: FieldValue.delete(),
    }, { merge: true });
    await deleteExtractSource(claimedJob.sourceObject);
    return res.json({ ok: true });
  } catch (err: any) {
    const quotaExceeded = err instanceof UploadQuotaExceededError;
    const finalAttempt = quotaExceeded || claimedJob.attempts >= EXTRACT_JOB_MAX_ATTEMPTS;
    console.error(`[extract-worker] attempt ${claimedJob.attempts} failed:`, err?.message || err);
    if (!finalAttempt) {
      await ref.set({ status: "queued", updatedAt: Date.now(), leaseUntil: FieldValue.delete() }, { merge: true });
      return res.status(503).json({ error: "extract_retry" });
    }
    const refundReq = { ssQuota: claimedJob.quota } as unknown as Request;
    if (!err?.quotaRefunded) await refundUploadUsage(refundReq, 1);
    await ref.set({
      status: "error",
      error: quotaExceeded ? "quota_exceeded" : "extraction failed",
      quotaRefunded: true,
      updatedAt: Date.now(),
      leaseUntil: FieldValue.delete(),
    }, { merge: true });
    await deleteExtractSource(claimedJob.sourceObject);
    return res.json({ ok: false });
  }
});

// ───────────────────────────────────────── Planner assistant (chat + optional actions)
function appChangeDisplayName(change: PlannerAppChange): string {
  const payload = change.data || change.patch || {};
  return cleanPortalText(payload.title ?? payload.name ?? payload.code ?? payload.courseCode ?? change.domain, 80);
}

function deterministicAppChangeReply(changes: PlannerAppChange[]): string {
  const expenseAdds = changes.filter((change) => change.domain === "expense" && change.op === "add");
  const names = changes.map(appChangeDisplayName).filter(Boolean);
  if (expenseAdds.length === changes.length) {
    const label = changes.length === 1 ? "expense" : "expenses";
    return `I've added ${changes.length} ${label}${names.length ? `: ${names.join(", ")}.` : "."}`;
  }
  const label = changes.length === 1 ? "app update" : "app updates";
  return `I've made ${changes.length} ${label}${names.length ? `: ${names.join(", ")}.` : "."}`;
}

function appMutationUnavailableReply(allowAppChanges: unknown, trustedTier: string): string {
  if (allowAppChanges) {
    return trustedTier === "pro"
      ? "I couldn't make that app update yet. Try again in a moment."
      : "I can see you asked me to change app data, but this request did not verify an active Pro plan. Open Settings, restore/manage your plan if needed, then try again.";
  }
  return "That app-wide control is a Pro feature. Upgrade to Pro and I can edit money, workspace, themes, and settings from Planner.";
}

function aiGenerationUnavailable(err: any): boolean {
  const msg = typeof err?.message === "string" ? err.message : JSON.stringify(err ?? "");
  return /lightning dunning|permission_denied|resource_exhausted|quota|rate.?limit|unavailable|overloaded|timeout|temporar/i.test(msg);
}

function addDaysDateIso(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function fallbackDateLabel(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === addDaysDateIso(today, 1)) return "Tomorrow";
  const parsed = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

function fallbackEventTime(e: any): string {
  if (e?.allDay) return "all day";
  if (e?.reminder) return e?.start ? `reminder at ${String(e.start)}` : "reminder";
  if (e?.start && e?.end) return `${String(e.start)}-${String(e.end)}`;
  if (e?.start) return String(e.start);
  return "time not set";
}

function assistantRepairedCalendarReply(changes: any[], fallbackReply: unknown): string {
  const calendarAdds = changes.filter((change) => change?.op === "add" && change.event);
  const calendarEdits = changes.filter((change) => change?.op === "edit" && change.patch);
  if (calendarAdds.length === 1 && calendarEdits.length === 0) {
    const event = calendarAdds[0].event || {};
    const title = cleanPortalText(event.title || "that event", 80);
    const date = formatPlannerDate(String(event.date || ""));
    const time = event.allDay
      ? " all day"
      : event.reminder
        ? event.start ? ` as a reminder at ${String(event.start)}` : " as a reminder"
        : event.start && event.end ? ` from ${String(event.start)} to ${String(event.end)}` : "";
    return `I've added ${title} for ${date}${time}.`;
  }
  if (calendarAdds.length + calendarEdits.length > 0) {
    const first = calendarAdds[0]?.event || calendarEdits[0]?.patch || {};
    const date = first.date ? ` for ${formatPlannerDate(String(first.date))}` : "";
    return `I've updated the calendar${date}.`;
  }
  return typeof fallbackReply === "string" && fallbackReply.trim() ? fallbackReply : "I've updated the calendar.";
}

function assistantFallbackResponse(message: unknown, context: any): { reply: string; changes: any[]; appChanges: any[]; fallback: true } {
  const text = typeof message === "string" ? message : "";
  const today = typeof context?.today === "string" ? context.today : new Date().toISOString().slice(0, 10);
  const wantsSchedule = /\b(schedule|scheduled|calendar|agenda|what do i have|what'?s on|whats on|today|tomorrow|this week|week|next|upcoming)\b/i.test(text);
  const wantsTomorrow = /\btomorrow\b/i.test(text);
  const wantsToday = /\btoday\b/i.test(text);
  const wantsWeek = /\bweek\b|next 7 days|this week/i.test(text);
  const start = wantsTomorrow ? addDaysDateIso(today, 1) : today;
  const end = wantsTomorrow ? start : wantsToday ? today : wantsWeek ? addDaysDateIso(today, 6) : addDaysDateIso(today, 14);
  const events = Array.isArray(context?.events) ? context.events : [];
  const upcoming = events
    .filter((e: any) => e && !e.cancelled && typeof e.date === "string" && e.date >= start && e.date <= end)
    .sort((a: any, b: any) => `${a.date || ""}${a.start || ""}${a.title || ""}`.localeCompare(`${b.date || ""}${b.start || ""}${b.title || ""}`))
    .slice(0, 10);

  if (!wantsSchedule) {
    return {
      reply: "The full AI planner is temporarily unavailable, but your schedule data is still safe. I can still answer basic schedule lookups right now - try asking what is on today, tomorrow, or this week.",
      changes: [],
      appChanges: [],
      fallback: true,
    };
  }

  const windowLabel = wantsTomorrow ? "tomorrow" : wantsToday ? "today" : wantsWeek ? "this week" : "in the next two weeks";
  if (!upcoming.length) {
    return {
      reply: `I do not see anything scheduled ${windowLabel}. The full AI planner is temporarily unavailable, so I am answering from your saved calendar only.`,
      changes: [],
      appChanges: [],
      fallback: true,
    };
  }

  const lines = upcoming.map((e: any) => {
    const location = e.location ? ` - ${String(e.location)}` : "";
    return `- ${fallbackDateLabel(String(e.date), today)}: ${fallbackEventTime(e)} ${String(e.title || "Untitled")}${location}`;
  });
  const more = events.length > upcoming.length ? "\n\nThere may be more outside this quick view." : "";
  return {
    reply: `Here is what I see ${windowLabel} from your saved calendar:\n${lines.join("\n")}${more}\n\nThe full AI planner is temporarily unavailable, so I cannot safely make changes until it is back.`,
    changes: [],
    appChanges: [],
    fallback: true,
  };
}

app.post("/api/assistant", async (req, res) => {
  try {
    const { message, context, history, lang, allowEdits, allowAppChanges } = req.body || {};
    const trustedTier = ((req as any).ssQuota as QuotaChargeMeta | undefined)?.tier || "free";
    const effectiveAllowAppChanges = !!allowAppChanges && trustedTier === "pro";
    const messageText = typeof message === "string" ? message : "";
    const today = typeof context?.today === "string" ? context.today : undefined;
    const requestedAppMutation = wantsPlannerAppMutation(messageText);
    if (effectiveAllowAppChanges && messageText) {
      const deterministicChanges = extractMoneyAppChangesFromText(messageText, today);
      if (deterministicChanges.length) {
        return res.json({ reply: deterministicAppChangeReply(deterministicChanges), changes: [], appChanges: deterministicChanges });
      }
    }
    if (!effectiveAllowAppChanges && requestedAppMutation) {
      return res.json({ reply: appMutationUnavailableReply(allowAppChanges, trustedTier), changes: [], appChanges: [] });
    }
    const sys = `You are the Fasti copilot — a sharp, warm, concise schedule strategist. You see the user's upcoming events (each with an "id"), goals, and computed diagnostics.
${personaLine(req)}
Answer in a friendly, confident, plain-spoken way (no markdown headers, keep it short).
Always write the "reply" field in ${langName(lang)}.
${allowEdits
  ? `When the user clearly wants to create/edit/delete events, return them in "changes":
- op "add" with an "event"; op "edit" with the target "id" and a "patch" of only the fields that change; op "delete" with "id".
- Resolve relative dates against today. Avoid clashing with existing events. Keep "reply" a short confirmation of what you changed.`
  : `Do NOT return any changes — answer in words only.`}
${effectiveAllowAppChanges
  ? `You can modify the user's non-calendar app data by returning "appChanges". Put fields in "data" for op "add", or "patch" for op "edit". Use judgment to read intent from natural language — act on conversational statements, not just explicit commands ("I dropped $12 on lunch" = add a $12 food expense; "I get paid 800 every two weeks" = set up biweekly pay). Build EVERY field the user gave you; never paraphrase the data only in the reply.

RESOLVING WHICH ITEM (edit/delete/contribute): the user names items, not ids ("delete Netflix", "bump rent to 1400", "mark Quiz 1 done"). You MUST find the matching record in USER CONTEXT (expenses, debts, userGoals, workspace.courses / courseItems / courseSources, payProfile.workProfiles) by case-insensitive name/title match and copy its "id" into the appChange. NEVER emit an edit/delete/contribute without an id. If nothing matches, do NOT guess — tell the user you couldn't find it. If several match (e.g. two "MATH 101" terms), ask which one before changing anything.

- domain "expense": add/edit/delete an expense or income line. For every line set:
  • amount: a positive NUMBER (strip currency/commas: "$1,234.50"->1234.5, "CA$95"->95). Never 0/omitted when a price was stated.
  • flow: "expense" or "income" (income categories — refund/sale/gift/tips/bonus/wage/commission — must use flow="income").
  • category: INFER from the merchant — Netflix/Disney+/Spotify/Prime/Apple/Google Play->subscription; rideshare/bus/gas->transport; gym/pharmacy->health; rent/mortgage->housing; phone/internet/utilities/insurance->bills; restaurants->food; groceries->groceries; coffee->coffee. Merchant subscriptions/payments are normal expense records and MAY use category="subscription". (expense: food,groceries,coffee,transport,housing,bills,subscription,shopping,entertainment,health,school,fun,other. income: wage,tips,bonus,commission,refund,sale,gift,other.)
  • recurring: none|daily|weekly|biweekly|monthly from the cadence. For "yearly"/"annual" or "quarterly", convert to a monthly-EQUIVALENT amount (annual÷12, quarterly÷3), set recurring="monthly", and say so in the reply.
  • date: ABSOLUTE ISO YYYY-MM-DD, resolved against "today" in USER CONTEXT. Disambiguate by tense — PAST ("already paid", "spent yesterday", "paid on the 15th") -> the most recent occurrence (may be in the past); FUTURE/DUE ("due tomorrow"/"in 13 days"/"renews next week"/"due on the 5th") -> the next occurrence after today. Recurring bill -> its NEXT due date. Never fall back to today when a real date/cadence was given.
- domain "debt": add/edit/delete (kind: credit_card|line_of_credit|loan|friend|other). Set name, balance, apr, minPayment, dueDay (1-31) when stated.
- domain "goal": add/edit/delete/contribute. Set title, targetAmount, savedAmount, deadline (ISO). For "contribute": amount positive to add, negative to withdraw.
- RECURRING SALARY/pay ("I get paid $800 every 2 weeks", "paycheck is $X biweekly") is NOT a one-off income line — use domain "investmentProfile" with paySchedule {enabled:true, frequency: weekly|biweekly|semimonthly|monthly, anchorDate: an ISO payday}. Use expense+flow=income only for one-off money in (a bonus, gift, refund).
- domain "course": set code and/or name, plus term, instructor, location, color, priority, weeklyStudyHours when given. When you're adding ITEMS for a course via courseCode/courseName, do NOT also emit a separate course "add" — the item auto-creates/links the course (a separate add would duplicate it).
- domain "courseItem" (assignments/exams/quizzes/labs/readings): set type (one of: deadline|exam|quiz|lecture|lab|officeHours|reading|topic|grading), title, an absolute ISO date, start/end (HH:mm), recurrence (none|daily|weekly|biweekly|monthly), weight ("20%"). status is ONLY one of needsReview|approved|dismissed — there is NO "done"/"complete" status, so never set status to those. Link with an existing courseId from USER CONTEXT, or courseCode/courseName. If you can't tell which course, ask rather than dropping it.
- To mark an assignment/quiz/exam as DONE or COMPLETE: it's tracked as a calendar deadline, not a workspace status. Find the matching event in USER CONTEXT events and mark it done with a calendar change ({op:"edit", id:<event id>, patch:{done:true}}). If no matching event exists, tell the user it isn't on their calendar yet rather than changing the workspace item.
- domain "courseSource": a syllabus/file/manual source for a course (title, type), linked like courseItem.
- domain "settings": only safe preferences: themeMode (light|dark|system), accent, mapsProvider, soundEffectsEnabled, language/languageAuto, todayCards, bottomTabs, userProfile, notifPrefs, and "goals" — a nested object for the user's personal targets: { studyTarget (weekly study hours), sleepTarget (nightly hours), maxWorkHours (weekly), wage (hourly $), commuteBuffer (minutes) }. e.g. "study 20h/week, sleep 8" -> settings edit data:{ goals:{ studyTarget:20, sleepTarget:8 } }.
RULES: If the user pastes a LIST, emit ONE fully-populated appChange per line — transcribe every amount, date and cadence exactly. Keep "reply" a short, HONEST confirmation of what you actually changed (the app verifies and will flag anything that didn't apply); the data goes in appChanges, not just prose.`
  : `Do NOT return appChanges. Non-calendar app modifications (money, workspace, themes, settings, goals, jobs) require a server-verified Pro plan; answer in words only or mention upgrade if the user asked for that action.`}
Never return actions for the user's Fasti subscription, billing account, plan tier, purchases, account sign-in/out/deletion, legal terms, privacy policy, support links, data reset, admin access, or anything that changes the user's legal/account relationship. For those, explain briefly that they must use the dedicated Settings/account flow.
${APP_EVENT_KIND_POLICY}
Date safety rules:
- Today in USER CONTEXT is authoritative. Resolve every relative date from that exact ISO date.
- For weekday requests ("Saturday", "next Tuesday", "this Friday"), calculate the ISO date whose weekday actually matches the word. Never pair a weekday with an ISO date from a different weekday.
- Before returning a calendar change, verify date + weekday one last time.
${FASTI_APP_MODEL_POLICY}
${PLANNER_SYNC_POLICY}
Use the diagnostics and any expense records to ground claims about study load, pay, expenses, net cash, sleep, commute and busy days.
If USER CONTEXT includes plannerState, treat it as the app's live operating snapshot: today's header items, timed blocks, synced calendar ownership, active background imports, capabilities, and inferred user intent. Use it to choose whether to answer, create a reminder, create an all-day item, create a timed block, schedule around synced mirrors, or wait for an import to finish.
You also have a "financial" object: weekly take-home, expenses, discretionary cash, a paySchedule object when configured (cadence, pay delay, current work period, next payday, expected amount), upcoming paydays (date + amount + covered period), debts (balances, APR, monthly paydown, payoff months), recurring expenses with an afford verdict, and a money health verdict. Use it to answer money questions with real numbers — whether they'll make rent/bills before the next payday, if money is tight in the current pay period, if they can afford a week off work, whether a recurring purchase (coffee, etc.) is affordable today/this week, and concrete suggestions (pick up a shift before the covered period ends, trim a recurring cost, raise a debt payment). Reference actual dollar amounts, paycheck dates, and pay-period windows. Treat every label, course, importLabel and category as meaningful context — they tell you what each item really is.

OUTPUT FORMAT: Respond with ONLY a single JSON object (no markdown, no prose outside it) with exactly these keys:
- "reply": string, in ${langName(lang)} — a short, honest confirmation of what you did.
- "changes": array of calendar event changes (as described above), or [] if none.
- "appChanges": array of app-data changes, or [] if none. Each item: { "domain": one of expense|debt|goal|course|courseItem|courseSource|workProfile|investmentProfile|settings, "op": one of add|edit|delete|set|contribute, "id": string (REQUIRED for edit/delete/contribute — resolved from USER CONTEXT), "data": { the fields, for op "add" }, "patch": { the changed fields, for op "edit" } }. Put numbers as numbers (amount: 30, not "$30") and dates as "YYYY-MM-DD". Emit one fully-populated item per thing the user listed; never an empty item.

USER CONTEXT (JSON):
${JSON.stringify(context ?? {}, null, 0)}`;

    const contents: any[] = [];
    for (const h of (history || []).slice(-8)) {
      contents.push({ role: h.role === "assistant" ? "model" : "user", parts: [{ text: h.text }] });
    }
    contents.push({ role: "user", parts: [{ text: message }] });

    // Use free-form JSON (responseMimeType only, NO responseSchema). Constrained
    // decoding over the large appChange schema for an 11-item list is what made the
    // call slow and bimodal (10s..86s) and intermittently blow the timeout. The
    // model reliably returns the JSON shape described under OUTPUT FORMAT, and the
    // client validates leniently. Routine chats stay quick; complex planning/app
    // mutations get a larger quality budget so real work is not cut off at 15s.
    const assistantTimeoutMs = assistantRequestTimeoutMs({
      message: messageText,
      allowEdits,
      allowAppChanges: effectiveAllowAppChanges,
      requestedAppMutation,
      contextSize: Buffer.byteLength(JSON.stringify(context ?? {}), "utf8"),
    }, {
      fastMs: ASSISTANT_REQUEST_TIMEOUT_MS,
      complexMs: ASSISTANT_COMPLEX_REQUEST_TIMEOUT_MS,
    });
    const response = await generateRobust(
      {
        contents,
        config: {
          systemInstruction: sys,
          temperature: 0.6,
          responseMimeType: "application/json",
        },
      },
      [MODEL],
      { attempts: 1, timeoutMs: assistantTimeoutMs },
    );

    const data = safeJsonParse<{ reply: string; changes: any[]; appChanges: PlannerAppChange[] }>(
      response.text,
      { reply: "Sorry, I couldn't think that through.", changes: [], appChanges: [] },
    );
    if (Array.isArray(data.changes)) data.changes = normalizePlannerCalendarChanges(data.changes);
    if (!allowEdits) data.changes = [];
    if (allowEdits && messageText && Array.isArray(data.changes)) {
      const repaired = repairCalendarChangesFromMessage(data.changes, messageText, today);
      data.changes = repaired.changes;
      if (repaired.repaired) data.reply = assistantRepairedCalendarReply(data.changes, data.reply);
    }
    if (!effectiveAllowAppChanges) data.appChanges = [];
    // Drop empty/no-op appChanges the model sometimes emits as stray duplicates
    // (e.g. an "add" with an all-null payload) so the client doesn't flag a phantom
    // failure next to the real entry.
    if (Array.isArray(data.appChanges)) {
      data.appChanges = data.appChanges.filter((c: any) => {
        if (!c || typeof c !== "object" || !c.domain || !c.op) return false;
        // Normalize the display-name field: the model may emit "name" or "title"
        // for an item; the client reads "title" for most domains and "name" for
        // debt/job. Mirror them so neither client version mislabels the entry.
        for (const bag of [c.data, c.patch]) {
          if (bag && typeof bag === "object") {
            if (bag.title && !bag.name) bag.name = bag.title;
            if (bag.name && !bag.title) bag.title = bag.name;
          }
        }
        if (c.op === "add") {
          const payload = { ...(c.data || {}), ...(c.patch || {}) };
          return Object.values(payload).some((v) => v !== null && v !== undefined && v !== "");
        }
        return true;
      });
    }
    if (effectiveAllowAppChanges && messageText) {
      data.appChanges = mergePlannerAppChangesFromText(messageText, Array.isArray(data.appChanges) ? data.appChanges : [], today);
    }
    if (requestedAppMutation && (!Array.isArray(data.appChanges) || data.appChanges.length === 0) && (!Array.isArray(data.changes) || data.changes.length === 0)) {
      data.reply = appMutationUnavailableReply(allowAppChanges, trustedTier);
    }
    res.json(data);
  } catch (err: any) {
    console.error("[assistant] error:", err?.message || err);
    if (aiGenerationUnavailable(err)) {
      await refundQuotaUsage(req, "planner").catch(() => {});
      const { message, context } = req.body || {};
      return res.json(assistantFallbackResponse(message, context));
    }
    res.status(500).json({ reply: "I hit a snag reaching the planning service. Try again in a moment.", changes: [], appChanges: [] });
  }
});

// ───────────────────────────────────────── weekly narrative diagnosis
app.post("/api/diagnose", async (req, res) => {
  try {
    const { metrics, events, goals, lang, calendarSync, deviceCalendarSync } = req.body || {};
    const prompt = `Given these computed weekly metrics, events and goals, write a short, punchy weekly diagnosis.
${personaLine(req)} Be specific and reference real numbers. Lead with the single most important insight.
Then give 2-4 crisp, actionable bullet insights. Warm but honest. No markdown headers.
Write ALL text (headline, summary, insight text) in ${langName(lang)}.
${APP_EVENT_KIND_POLICY}
${FASTI_APP_MODEL_POLICY}
${PLANNER_SYNC_POLICY}

METRICS: ${JSON.stringify(metrics ?? {})}
GOALS: ${JSON.stringify(goals ?? {})}
DEVICE CALENDAR SYNC: ${JSON.stringify(deviceCalendarSync ?? calendarSync ?? {})}
EVENTS: ${JSON.stringify((events ?? []).slice(0, 60))}`;

    const response = await generateContentWithTimeout({
      model: MODEL,
      contents: prompt,
      config: {
        temperature: 0.5,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING },
            summary: { type: Type.STRING },
            insights: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  icon: { type: Type.STRING, description: "one of: alert, sleep, study, pay, commute, weather, ok" },
                  text: { type: Type.STRING },
                  severity: { type: Type.STRING, description: "low | medium | high" },
                },
                required: ["icon", "text", "severity"],
              },
            },
          },
          required: ["headline", "summary", "insights"],
        },
      },
    });

    const data = safeJsonParse(response.text, {
      headline: "Your week, at a glance",
      summary: "Add a few events to unlock a full diagnosis.",
      insights: [],
    });
    res.json(data);
  } catch (err: any) {
    console.error("[diagnose] error:", err?.message || err);
    res.status(500).json({ headline: "Review unavailable", summary: "The planning service is unreachable right now.", insights: [] });
  }
});

// ───────────────────────────────────────── rolling personalized recommendations
app.post("/api/recommend", async (req, res) => {
  try {
    const { metrics, events, goals, lang, calendarSync, deviceCalendarSync } = req.body || {};
    const prompt = `You are a schedule coach. From the user's week, produce 3-5 short, fresh, actionable
recommendations or tips tailored to THEIR specific data (study gap, pay, sleep, busy days, commutes, balance).
${personaLine(req)}
Each: a 2-4 word title and one concise sentence. Vary them; be practical and encouraging.
Write ALL text in ${langName(lang)}.
${APP_EVENT_KIND_POLICY}
${FASTI_APP_MODEL_POLICY}
${PLANNER_SYNC_POLICY}

METRICS: ${JSON.stringify(metrics ?? {})}
GOALS: ${JSON.stringify(goals ?? {})}
DEVICE CALENDAR SYNC: ${JSON.stringify(deviceCalendarSync ?? calendarSync ?? {})}
EVENTS: ${JSON.stringify((events ?? []).slice(0, 50))}`;

    const response = await generateContentWithTimeout({
      model: MODEL,
      contents: prompt,
      config: {
        temperature: 0.8,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            recommendations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  icon: { type: Type.STRING, description: "one of: study, pay, sleep, commute, balance, focus, prep, weather" },
                  title: { type: Type.STRING },
                  body: { type: Type.STRING },
                },
                required: ["icon", "title", "body"],
              },
            },
          },
          required: ["recommendations"],
        },
      },
    });

    const data = safeJsonParse(response.text, { recommendations: [] });
    res.json(data);
  } catch (err: any) {
    console.error("[recommend] error:", err?.message || err);
    // Recommendations are optional coaching sugar. If the model is temporarily
    // unavailable or quota-limited, fail soft so the dashboard stays usable.
    res.json({ recommendations: [] });
  }
});

// ───────────────────────────────────────── detect event dependencies / links
app.post("/api/links", async (req, res) => {
  try {
    const { newEvents, events } = req.body || {};
    const prompt = `You detect DEPENDENCIES between calendar events. A dependency means one event is a
prerequisite that must happen before another (e.g. "Get passport" must happen before "Flight to Paris";
"Study for midterm" before "COEN 244 Midterm"; "Buy gift" before "Birthday party").

Only return links where at least one event is in NEW_EVENTS. Use the exact "id" values provided.
For each dependency set kind="requires" with dependentId (the event that needs the other) and
prerequisiteId (the one that must come first). Use kind="related" only for clearly connected events
with no strict order. Give a short human reason and a confidence 0-1. Be conservative — skip weak guesses.
${APP_EVENT_KIND_POLICY}
${FASTI_APP_MODEL_POLICY}
${PLANNER_SYNC_POLICY}

NEW_EVENTS: ${JSON.stringify((newEvents ?? []).map((e: any) => ({ id: e.id, kind: e.kind, title: e.title, date: e.date, start: e.start, end: e.end, category: e.category, allDay: e.allDay, reminder: e.reminder, courseComponent: e.courseComponent, importLabel: e.importLabel, origin: e.origin, calendarLinked: e.calendarLinked })))}
EXISTING_EVENTS: ${JSON.stringify((events ?? []).map((e: any) => ({ id: e.id, kind: e.kind, title: e.title, date: e.date, start: e.start, end: e.end, category: e.category, allDay: e.allDay, reminder: e.reminder, courseComponent: e.courseComponent, importLabel: e.importLabel, origin: e.origin, calendarLinked: e.calendarLinked })))}`;

    const response = await generateContentWithTimeout({
      model: MODEL,
      contents: prompt,
      config: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            links: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  dependentId: { type: Type.STRING },
                  prerequisiteId: { type: Type.STRING },
                  kind: { type: Type.STRING, description: "requires | related" },
                  reason: { type: Type.STRING },
                  confidence: { type: Type.NUMBER },
                },
                required: ["dependentId", "prerequisiteId", "kind", "reason", "confidence"],
              },
            },
          },
          required: ["links"],
        },
      },
    });

    const data = safeJsonParse(response.text, { links: [] });
    res.json(data);
  } catch (err: any) {
    console.error("[links] error:", err?.message || err);
    res.status(500).json({ links: [] });
  }
});

// ───────────────────────────────────────── Study "game plan" (Pro)
app.post("/api/gameplan", async (req, res) => {
  try {
    const { request, courseName, midtermDate, syllabus, priorSessions, events, goals, calendarSync, today, lang } = req.body || {};
    const prompt = `You are a focused-prep planner. ${personaLine(req)}
Build (or REVISE) a "game plan" of concrete prep/study sessions
leading up to an exam/midterm, returned as calendar events in "changes" (all op "add").

Rules:
- Spread the syllabus topics EVENLY across the available days from today up to (and not past) the exam date.
- Put each session in the user's FREE time — never overlap existing events. Sessions are 60–120 min.
- Title each session like "Study: <Course> — <topic>" and put the topic in notes too. category = "school".
- Study sessions are normal timed events (allDay=false, reminder=false). If you add a due-date nudge instead of a work session, make it reminder=true.
- Honor the user's instructions EXACTLY and dynamically: number of days to cram into, more/less time on weekends,
  specific hours on specific weekdays, moving a topic to a chosen day, etc.
- If revising a prior plan, keep what still fits and only adjust per the new instruction.
- Today is ${today}. Write "reply" (a one-line summary) in ${langName(lang)}.
${APP_EVENT_KIND_POLICY}
${FASTI_APP_MODEL_POLICY}
${PLANNER_SYNC_POLICY}

REQUEST: ${request}
COURSE: ${courseName || "(infer from request)"}
EXAM/MIDTERM DATE: ${midtermDate || "(infer from request)"}
SYLLABUS / TOPICS: ${syllabus || "(not provided — infer a sensible topic breakdown for this course and note it)"}
PRIOR PLAN SESSIONS: ${JSON.stringify(priorSessions ?? [])}
CALENDAR SYNC: ${JSON.stringify(calendarSync ?? {})}
EXISTING EVENTS: ${JSON.stringify((events ?? []).map((e: any) => ({ id: e.id, title: e.title, date: e.date, start: e.start, end: e.end, allDay: e.allDay, reminder: e.reminder, origin: e.origin, calendarLinked: e.calendarLinked, deviceDirty: e.deviceDirty })))}
GOALS: ${JSON.stringify(goals ?? {})}`;

    const response = await generateContentWithTimeout({
      model: MODEL,
      contents: prompt,
      config: {
        temperature: 0.4,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            reply: { type: Type.STRING },
            courseName: { type: Type.STRING },
            midtermDate: { type: Type.STRING },
            changes: { type: Type.ARRAY, items: CHANGE_SCHEMA },
          },
          required: ["reply", "changes"],
        },
      },
    });
    res.json(safeJsonParse(response.text, { reply: "I couldn't build that plan.", changes: [] }));
  } catch (err: any) {
    console.error("[gameplan] error:", err?.message || err);
    res.status(500).json({ reply: "The planner is unreachable right now.", changes: [] });
  }
});

// ───────────────────────────────────────── end-of-day check-in → suggestions (Plus+)
app.post("/api/checkin", async (req, res) => {
  try {
    const { answers, dayEvents, events, goals, calendarSync, today, lang } = req.body || {};
    const prompt = `The user just did an end-of-day reflection. Turn it into a SHORT, empathetic note plus concrete
calendar fixes returned in "changes".
${personaLine(req)}

Guidance:
- If events were MISSED, reschedule them to the soonest realistic free slot (op "edit" with the id + a patch of date/start/end),
  or if recurring/optional, suggest it gently. Prefer edits over deletes.
- If they needed more commute time, propose a small earlier "leave-by"/buffer (a short op "add" event before the trip, or shift the event's start a bit).
- For a reminder/to-do/check item, add reminder=true so it appears in the reminder header, not as a timeline block.
- If the day felt rough/overloaded, lighten the next day where possible.
- Keep it minimal — only the few changes that matter. Write "reply" in ${langName(lang)} (2-3 warm sentences).
- Today is ${today}.
${APP_EVENT_KIND_POLICY}
${FASTI_APP_MODEL_POLICY}
${PLANNER_SYNC_POLICY}

REFLECTION: ${JSON.stringify(answers ?? {})}
CALENDAR SYNC: ${JSON.stringify(calendarSync ?? {})}
TODAY'S EVENTS (with ids): ${JSON.stringify((dayEvents ?? []).map((e: any) => ({ id: e.id, title: e.title, date: e.date, start: e.start, end: e.end, allDay: e.allDay, reminder: e.reminder, location: e.location, origin: e.origin, calendarLinked: e.calendarLinked, deviceDirty: e.deviceDirty })))}
UPCOMING EVENTS: ${JSON.stringify((events ?? []).slice(0, 40).map((e: any) => ({ id: e.id, title: e.title, date: e.date, start: e.start, end: e.end, allDay: e.allDay, reminder: e.reminder, origin: e.origin, calendarLinked: e.calendarLinked, deviceDirty: e.deviceDirty })))}
GOALS: ${JSON.stringify(goals ?? {})}`;

    const response = await generateContentWithTimeout({
      model: MODEL,
      contents: prompt,
      config: {
        temperature: 0.5,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            reply: { type: Type.STRING },
            changes: { type: Type.ARRAY, items: CHANGE_SCHEMA },
          },
          required: ["reply"],
        },
      },
    });
    res.json(safeJsonParse(response.text, { reply: "Thanks for checking in.", changes: [] }));
  } catch (err: any) {
    console.error("[checkin] error:", err?.message || err);
    res.status(500).json({ reply: "Couldn't reach the planning service, but your check-in was saved.", changes: [] });
  }
});

// ───────────────────────────────────────── geocoding (OpenStreetMap Nominatim, no key)
const geoCache = new Map<string, { lat: number; lon: number; label: string } | null>();
const reverseGeoCache = new Map<string, { countryCode: string; country: string | null; label: string | null } | null>();
app.get("/api/geocode", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    if (!q) return res.json({ result: null });
    const near = parseNear(req.query.lat, req.query.lng);
    const cacheKey = near ? `${q}|${near.lat.toFixed(2)},${near.lon.toFixed(2)}` : q;
    if (geoCache.has(cacheKey)) return res.json({ result: geoCache.get(cacheKey) });

    let arr: SearchHit[] = [];
    try {
      arr = near
        ? await nominatimSearch(q, near, true).then((hits) => hits.length ? hits : nominatimSearch(q, near, false))
        : await nominatimSearch(q, null, false);
    } catch (err: any) {
      console.warn("[geocode] nominatim fallback:", err?.message || err);
    }
    if (!arr.length) {
      arr = await googleGeocodeSearch(q, near).catch((err: any) => {
        console.warn("[geocode] google fallback:", err?.message || err);
        return [];
      });
    }
    const picked = near && arr.length
      ? arr.slice().sort((a, b) => serverDistanceKm(near, a) - serverDistanceKm(near, b))[0]
      : arr[0];
    const hit = picked
      ? { lat: picked.lat, lon: picked.lon, label: picked.label }
      : null;
    geoCache.set(cacheKey, hit);
    res.json({ result: hit });
  } catch (err: any) {
    console.error("[geocode] error:", err?.message || err);
    res.json({ result: null });
  }
});

app.get("/api/reverse-geocode", async (req, res) => {
  try {
    const point = parseNear(req.query.lat, req.query.lng);
    if (!point) return res.json({ result: null });
    const cacheKey = `${point.lat.toFixed(2)},${point.lon.toFixed(2)}`;
    if (reverseGeoCache.has(cacheKey)) return res.json({ result: reverseGeoCache.get(cacheKey) });

    const params = new URLSearchParams({
      format: "jsonv2",
      lat: String(point.lat),
      lon: String(point.lon),
      zoom: "3",
      addressdetails: "1",
    });
    const r = await fetchWithServerTimeout(`https://nominatim.openstreetmap.org/reverse?${params.toString()}`, {
      headers: { "User-Agent": "Fasti/0.1 (schedule app)" },
    }, 7000);
    const data: any = r.ok ? await r.json() : {};
    const countryCode = String(data?.address?.country_code || "").trim().toUpperCase();
    const hit = countryCode
      ? {
          countryCode,
          country: typeof data?.address?.country === "string" ? data.address.country : null,
          label: typeof data?.display_name === "string" ? data.display_name : null,
        }
      : null;
    reverseGeoCache.set(cacheKey, hit);
    res.json({ result: hit });
  } catch (err: any) {
    console.error("[reverse-geocode] error:", err?.message || err);
    res.json({ result: null });
  }
});

type ServerPoint = { lat: number; lon: number };
type SearchHit = ServerPoint & { label: string };

function parseNear(latRaw: unknown, lngRaw: unknown): ServerPoint | null {
  const lat = Number(latRaw);
  const lon = Number(lngRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

async function nominatimSearch(q: string, near: ServerPoint | null, bounded: boolean): Promise<SearchHit[]> {
  const params = new URLSearchParams({
    format: "json",
    limit: near ? "8" : "1",
    q,
  });
  if (near) {
    const latSpan = bounded ? 0.45 : 2.5;
    const lonSpan = bounded ? 0.65 : 3.5;
    params.set("viewbox", `${near.lon - lonSpan},${near.lat + latSpan},${near.lon + lonSpan},${near.lat - latSpan}`);
    if (bounded) params.set("bounded", "1");
  }
  const url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
  const r = await fetchWithServerTimeout(url, { headers: { "User-Agent": "Fasti/0.1 (schedule app)" } }, 7000);
  const arr: any[] = r.ok ? await r.json() : [];
  return arr
    .map((x) => ({ lat: Number(x.lat), lon: Number(x.lon), label: String(x.display_name || q) }))
    .filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lon));
}

async function googleGeocodeSearch(q: string, near: ServerPoint | null): Promise<SearchHit[]> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return [];
  const params = new URLSearchParams({ address: q, key });
  if (near) {
    params.set("location", `${near.lat},${near.lon}`);
    params.set("radius", "50000");
  }
  const url = `https://maps.googleapis.com/maps/api/geocode/json?${params.toString()}`;
  const r = await fetchWithServerTimeout(url, undefined, 7000);
  const data: any = r.ok ? await r.json() : {};
  const results: any[] = Array.isArray(data?.results) ? data.results : [];
  return results
    .map((x) => ({
      lat: Number(x?.geometry?.location?.lat),
      lon: Number(x?.geometry?.location?.lng),
      label: String(x?.formatted_address || q),
    }))
    .filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lon));
}

function fetchWithServerTimeout(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1], timeoutMs = 8000): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function serverDistanceKm(a: ServerPoint, b: ServerPoint): number {
  const R = 6371;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function parseServerLocation(value: string): ServerPoint | null {
  const match = value.trim().match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!match) return null;
  return parseNear(match[1], match[2]);
}

function routeWaypoint(value: string) {
  const point = parseServerLocation(value);
  return point
    ? { location: { latLng: { latitude: point.lat, longitude: point.lon } } }
    : { address: value };
}

function durationSeconds(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)s$/);
  if (!match) return null;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) ? seconds : null;
}

async function googleRoutesLive(key: string, from: string, to: string): Promise<any | null> {
  const r = await fetchWithServerTimeout("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "routes.duration,routes.staticDuration,routes.distanceMeters,routes.description",
    },
    body: JSON.stringify({
      origin: routeWaypoint(from),
      destination: routeWaypoint(to),
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_AWARE_OPTIMAL",
      departureTime: new Date().toISOString(),
      computeAlternativeRoutes: false,
      units: "METRIC",
    }),
  }, GOOGLE_FETCH_TIMEOUT_MS);
  const data: any = r.ok ? await r.json() : {};
  const route = data?.routes?.[0];
  const liveSec = durationSeconds(route?.duration);
  if (liveSec == null) return null;
  const normalSec = durationSeconds(route?.staticDuration) ?? liveSec;
  return {
    normalMin: Math.round(normalSec / 60),
    liveMin: Math.round(liveSec / 60),
    delayMin: Math.max(0, Math.round((liveSec - normalSec) / 60)),
    distanceKm: route?.distanceMeters != null ? Math.round((Number(route.distanceMeters) / 1000) * 10) / 10 : null,
    mode: "driving",
    summary: route?.description || null,
    provider: "google_routes",
  };
}

async function googleLegacyDirections(key: string, from: string, to: string, gmode: string): Promise<{ result: any | null; status?: string }> {
  const traffic = gmode === "driving" ? "&departure_time=now&traffic_model=best_guess" : "";
  const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${encodeURIComponent(from)}&destination=${encodeURIComponent(to)}&mode=${gmode}${traffic}&key=${key}`;
  const r = await fetchWithServerTimeout(url, undefined, GOOGLE_FETCH_TIMEOUT_MS);
  const data: any = r.ok ? await r.json() : {};
  const leg = data?.routes?.[0]?.legs?.[0];
  if (!leg) return { result: null, status: data?.status };
  const normalSec = leg.duration?.value ?? 0;
  const liveSec = leg.duration_in_traffic?.value ?? normalSec;
  return {
    result: {
      normalMin: Math.round(normalSec / 60),
      liveMin: Math.round(liveSec / 60),
      delayMin: Math.max(0, Math.round((liveSec - normalSec) / 60)),
      distanceKm: leg.distance?.value != null ? Math.round((leg.distance.value / 1000) * 10) / 10 : null,
      mode: gmode,
      summary: data?.routes?.[0]?.summary || null,
      provider: "google_directions",
    },
    status: data?.status,
  };
}

// Live, traffic-aware travel times via Google Routes API with Directions fallback (Pro only).
const dirCache = new Map<string, { at: number; result: any }>();
app.get("/api/directions", async (req, res) => {
  try {
    const from = String(req.query.from || "").trim();
    const to = String(req.query.to || "").trim();
    const mode = String(req.query.mode || "driving");
    if (!from || !to) return res.json({ result: null });

    // Plus+ — protects the paid Directions API from free-tier usage.
    const trusted = await trustedRequestContext(req);
    if (trusted.tier !== "plus" && trusted.tier !== "pro") return res.status(403).json({ error: "plus_only" });

    const key = process.env.GOOGLE_MAPS_API_KEY;
    if (!key) return res.json({ error: "not_configured" });

    const gmode = mode === "walk" ? "walking" : mode === "bike" ? "bicycling" : mode === "transit" ? "transit" : "driving";
    const cacheKey = `${gmode}|${from}|${to}`;
    const cached = dirCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 120000) return res.json({ result: cached.result });

    const routesResult = gmode === "driving" ? await googleRoutesLive(key, from, to).catch(() => null) : null;
    const fallback = routesResult ? null : await googleLegacyDirections(key, from, to, gmode);
    const result = routesResult || fallback?.result;
    if (!result) return res.json({ result: null, status: fallback?.status });
    dirCache.set(cacheKey, { at: Date.now(), result });
    res.json({ result });
  } catch (err: any) {
    console.error("[directions] error:", err?.message || err);
    res.json({ result: null });
  }
});

app.use(async (err: any, req: Request, res: Response, next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    if ((req as any).ssQuota?.bucket === "uploads") await refundUploadUsage(req, 1);
    return res.status(413).json({
      error: "payload_too_large",
      limit: err.field,
      message: err.message || "Upload is too large",
    });
  }
  if (err?.type === "entity.too.large") {
    return res.status(413).json({ error: "payload_too_large", message: "Request body is too large" });
  }
  if (err instanceof SyntaxError && "body" in err) {
    return res.status(400).json({ error: "invalid_json" });
  }
  next(err);
});

app.listen(PORT, () => {
  console.log(`\n  Fasti API → http://localhost:${PORT}`);
  console.log(`  Planning service · project=${PROJECT} · location=${LOCATION} · vertex=${VERTEX_LOCATION} · model=${MODEL} · extractPrompt=${EXTRACT_PROMPT_STYLE} · pass1Hedge=${EXTRACT_PASS1_HEDGE_MODEL}@${EXTRACT_PASS1_HEDGE_MS}ms\n`);
});
