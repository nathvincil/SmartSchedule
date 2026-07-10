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
import { Firestore, FieldValue, type DocumentReference, type Transaction } from "@google-cloud/firestore";
import { Storage } from "@google-cloud/storage";
import { CloudTasksClient } from "@google-cloud/tasks";
import { GoogleAuth, OAuth2Client } from "google-auth-library";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { extractMoneyAppChangesFromText, mergePlannerAppChangesFromText, wantsPlannerAppMutation } from "./src/lib/plannerAppRepair";
import { deterministicCalendarChangesFromText, formatPlannerDate, normalizePlannerCalendarChanges, repairCalendarChangesFromMessage } from "./src/lib/plannerDateGuard";
import { assistantRequestLooksComplex, assistantRequestTimeoutMs } from "./src/lib/plannerRequestBudget";
import { diffProjection, projectEventsForShare, SHARE_BASE_FIELDS, SHARE_TOGGLE_FIELDS, type ProjectedEvent, type ShareFilter } from "./src/lib/shareProjection";
import { sanitizeStoredEvent } from "./src/lib/eventSanitize";
import type { PlannerAppChange, SchedEvent, ShareAudience, ShareGrantSummary, SharePermissions, SharingConfig, SocialConnection, SocialProfile } from "./src/lib/types";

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
const PLANNER_FAST_MODEL = process.env.PLANNER_FAST_MODEL || MODEL;
const PLANNER_STRONG_MODEL = process.env.PLANNER_STRONG_MODEL || process.env.EXTRACT_MODEL || "gemini-2.5-pro";
const PLANNER_FALLBACK_MODEL = process.env.PLANNER_FALLBACK_MODEL || MODEL;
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
export function isPublicApiPath(method: string, path: string): boolean {
  const upperMethod = String(method || "GET").toUpperCase();
  if (PUBLIC_API_PATHS.has(path)) return true;
  if (upperMethod !== "GET" && upperMethod !== "HEAD") return false;
  return (
    path.startsWith("/api/share/link/preview/") ||
    path.startsWith("/api/group/invite/preview/") ||
    path.startsWith("/api/share/ics/")
  );
}
if (!APP_KEY && !ALLOW_UNAUTHENTICATED_API) console.error("[security] APP_API_KEY not set — protected API routes will fail closed");
if (!APP_KEY && ALLOW_UNAUTHENTICATED_API) console.warn("[security] ALLOW_UNAUTHENTICATED_API=1 — protected API routes are open for local/dev only");
if (!FEEDBACK_ADMIN_KEY) console.warn("[feedback] FEEDBACK_ADMIN_KEY not set — admin feedback inbox disabled");
if (!process.env.GOOGLE_MAPS_API_KEY) console.warn("[maps] GOOGLE_MAPS_API_KEY not set — /api/directions live traffic disabled");
app.use((req, res, next) => {
  if (req.method === "OPTIONS" || isPublicApiPath(req.method, req.path)) return next();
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
const socialLimit = rateLimit({ windowMs: 60_000, max: 60 });
const shareLimit = rateLimit({ windowMs: 60_000, max: 60 });
const chatLimit = rateLimit({ windowMs: 60_000, max: 60 });
const groupLimit = rateLimit({ windowMs: 60_000, max: 40 });
const shareLinkLimit = rateLimit({ windowMs: 60_000, max: 80 });
const clientErrorLimit = rateLimit({ windowMs: 60_000, max: 20 });
const pushLimit = rateLimit({ windowMs: 60_000, max: 20 });

const AI_ROUTE_PATHS = ["/api/extract", "/api/extract/jobs", "/api/syllabus", "/api/transcribe", "/api/assistant", "/api/gameplan", "/api/checkin", "/api/diagnose", "/api/recommend", "/api/links"];
export type ServerTier = "free" | "plus" | "pro";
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
type ClientErrorEntry = {
  id: string;
  message: string;
  stack: string;
  componentStack: string;
  label: string;
  createdAt: string;
  installHash: string;
  tier: ServerTier;
  appVersion: string;
  platform: string;
  page: string;
  fingerprint: string;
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
  appMarketingVersion?: string;
  appBuild?: string;
  locale: string;
  country: string;
  timezone: string;
  viewport: string;
  referrer: string;
  userAgentHash: string;
  ipHash: string;
  // hashId("rc:" + firebase uid) for signed-in users — the SAME value RevenueCat
  // stores as appUserIdHash on server_entitlements. Lets us join an analytics
  // identity to its (sandbox vs production) subscription. Empty when signed out.
  rcUserHash: string;
  // Client-declared build environment ("sandbox" | "production" | ""). Set from
  // RevenueCat's isSandbox flag once known; covers users with no entitlement row.
  environment: string;
  createdAt: string;
  meta: AnalyticsMeta;
};
type AnalyticsEnvironment = "production" | "sandbox" | "unknown";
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
    environment: AnalyticsEnvironment;
    topFeature: string;
  }>;
  recent: AnalyticsEventRecord[];
  // ── decision layer (dashboard revamp) ─────────────────────────────────────
  coverage: { start: string; end: string; days: number; truncated: boolean };
  versionFilter: {
    appVersion: string;
    minBuild: number | null;
    productEventsBefore: number;
    productEventsAfter: number;
  };
  versionCohorts: Array<{ label: string; build: number | null; users: number; events: number }>;
  // sandbox-vs-real split (see classifyAnalyticsEnvironments). `active` is the
  // segment this payload was built for; the counts are always the full picture.
  segments: {
    active: "real" | "sandbox" | "all";
    real: { users: number; events: number };
    sandbox: { users: number; events: number };
    unknown: { users: number; events: number };
  };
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
    valueMix: Array<{ event: string; label: string; users: number }>;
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
const clientErrorMemory = new Map<string, ClientErrorEntry>();
const clientErrorDedupe = new Map<string, number>(); // fingerprint -> last-seen ms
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

type AppUser = { uid: string; email?: string; tier: ServerTier };
type SocialConnectionRecordStatus = "pending" | "accepted" | "blocked_by_a" | "blocked_by_b";
type SocialConnectionAction = "accept" | "decline" | "block" | "unblock" | "remove";
type SocialConnectionRecord = {
  pairId: string;
  a: string;
  b: string;
  requestedBy: string;
  status: SocialConnectionRecordStatus;
  createdAt: string;
  updatedAt: string;
};
type SocialInboxRecord = {
  uid: string;
  pendingRequests: number;
  pendingShareOffers?: number;
  pendingProposals?: number;
  shareUpdates?: number;
  unreadByChat?: Record<string, number>;
  updatedAt: string;
};
type SocialHandleRecord = { uid: string; handle: string; updatedAt: string };
type SocialContactIndexRecord = { uid: string; updatedAt: string };
type SocialContactMatch = { hash: string; uid: string; profile: SocialProfile };
type SocialProfilePatch =
  | { ok: true; displayName?: string; handleSpecified: boolean; handle?: string | null; photoRef?: string }
  | { ok: false; status: number; error: string };
type SocialMutationResult = { httpStatus: number; ok: boolean; connection: SocialConnection | null; error?: string };
type ShareStatus = "active" | "revoked";
type ShareOfferStatus = "pending" | "accepted" | "declined";
type ShareGrantRecord = {
  shareId: string;
  ownerUid: string;
  audience: ShareAudience;
  filter: ShareFilter;
  permissions: SharePermissions;
  autoSync: boolean;
  status: ShareStatus;
  rev: number;
  eventCount: number;
  createdAt: string;
  updatedAt: string;
  revokedAt?: string;
};
type ShareEventRecord = {
  id: string;
  shareId: string;
  ownerUid: string;
  recipientUids: string[];
  event: ProjectedEvent;
  updatedAt: string;
  rev: number;
};
type ShareTombstoneRecord = {
  id: string;
  shareId: string;
  eventId: string;
  ownerUid: string;
  recipientUids: string[];
  deletedAt: string;
  rev?: number;
};
type ShareOfferRecord = {
  id: string;
  shareId: string;
  ownerUid: string;
  recipientUid: string;
  status: ShareOfferStatus;
  createdAt: string;
  updatedAt: string;
};
type ShareAuditRecord = {
  id: string;
  shareId: string;
  actorUid: string;
  ownerUid: string;
  eventId: string;
  op: "edit" | "delete";
  at: string;
  patchKeys: string[];
};
type ShareOperationResult = { status: number; body: any };
type ShareGrantSummaryWithFilter = Omit<ShareGrantSummary, "filter"> & { filter: ShareFilter };
type ChatThreadKind = "dm" | "group";
type ChatMessageType = "text" | "system" | "proposal" | "planner";
type ChatThreadRecord = {
  chatId: string;
  kind: ChatThreadKind;
  memberUids: string[];
  groupId?: string;
  lastMessageAt?: string;
  lastMessagePreview?: string;
  memberMeta: Record<string, { lastReadTs?: string; joinedAt?: string; role?: "owner" | "member" }>;
  createdAt: string;
  updatedAt: string;
  closed?: boolean;
};
type ChatMessageRecord = {
  id: string;
  chatId: string;
  memberUids: string[];
  senderUid: string;
  type: ChatMessageType;
  text: string;
  replyToId?: string;
  replyPreview?: { senderUid: string; text: string };
  reactions?: Record<string, string>;
  deletedAt?: string;
  deletedForUids?: string[];
  editedAt?: string;
  ts: string;
  card?: Record<string, unknown>;
};
type ShareProposalStatus = "pending" | "accepted" | "declined" | "countered" | "void" | "expired";
type ProposalTime = { date: string; start: string; end: string };
type ShareProposalRecord = {
  id: string;
  shareId: string;
  eventId: string;
  ownerUid: string;
  fromUid: string;
  toUid: string;
  participantUids: string[];
  current: ProposalTime;
  proposed: ProposalTime;
  note?: string;
  status: ShareProposalStatus;
  counterOfPid?: string;
  chainDepth: number;
  resolvedByUid?: string;
  ts: string;
  expiresAt: string;
};
type ShareGroupRecord = {
  groupId: string;
  name: string;
  ownerUid: string;
  memberUids: string[];
  memberMeta: Record<string, { role: "owner" | "member"; joinedAt: string }>;
  createdAt: string;
  updatedAt: string;
  disbanded?: boolean;
};
type GroupInviteRecord = {
  token: string;
  groupId: string;
  createdBy: string;
  expiresAt: string;
  maxUses: number;
  uses: number;
  revoked?: boolean;
  createdAt: string;
};
type ShareLinkKind = "invite" | "ics";
type ShareLinkRecord = {
  token: string;
  shareId: string;
  ownerUid: string;
  kind: ShareLinkKind;
  claimCode: string;
  expiresAt?: string;
  claimedByUid?: string;
  revoked?: boolean;
  createdAt: string;
};

export type SocialMemoryState = {
  profiles: Map<string, SocialProfile>;
  handles: Map<string, SocialHandleRecord>;
  contacts: Map<string, SocialContactIndexRecord>;
  connections: Map<string, SocialConnectionRecord>;
  inbox: Map<string, SocialInboxRecord>;
};

export type ShareMemoryState = {
  grants: Map<string, ShareGrantRecord>;
  events: Map<string, ShareEventRecord>;
  tombstones: Map<string, ShareTombstoneRecord>;
  offers: Map<string, ShareOfferRecord>;
  ownerEvents: Map<string, SchedEvent[]>;
  ownerDeleted: Map<string, Record<string, number>>;
  audit: ShareAuditRecord[];
  debounce: Map<string, number>;
  nextId: number;
};

export type ChatMemoryState = {
  threads: Map<string, ChatThreadRecord>;
  messages: Map<string, ChatMessageRecord>;
  clientMsgIds: Map<string, string>;
  nextId: number;
};

export type ProposalMemoryState = {
  proposals: Map<string, ShareProposalRecord>;
  nextId: number;
};

export type GroupMemoryState = {
  groups: Map<string, ShareGroupRecord>;
  invites: Map<string, GroupInviteRecord>;
  nextId: number;
};

export type ShareLinkMemoryState = {
  links: Map<string, ShareLinkRecord>;
};

const DEFAULT_SHARING_CONFIG: SharingConfig = {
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
    maxRecipientsPerShare: 50,
    maxEventsPerShare: 2000,
    maxActiveSharesFree: 1,
  },
};
const socialMemory = createSocialMemoryState();
const shareMemory = createShareMemoryState();
const chatMemory = createChatMemoryState();
const proposalMemory = createProposalMemoryState();
const groupMemory = createGroupMemoryState();
const shareLinkMemory = createShareLinkMemoryState();
const shareReprojectDebounce = new Map<string, number>();
let sharingConfigCache: { expiresAt: number; value: SharingConfig } | null = null;

export function createSocialMemoryState(): SocialMemoryState {
  return {
    profiles: new Map(),
    handles: new Map(),
    contacts: new Map(),
    connections: new Map(),
    inbox: new Map(),
  };
}

export function createShareMemoryState(): ShareMemoryState {
  return {
    grants: new Map(),
    events: new Map(),
    tombstones: new Map(),
    offers: new Map(),
    ownerEvents: new Map(),
    ownerDeleted: new Map(),
    audit: [],
    debounce: new Map(),
    nextId: 1,
  };
}

export function createChatMemoryState(): ChatMemoryState {
  return {
    threads: new Map(),
    messages: new Map(),
    clientMsgIds: new Map(),
    nextId: 1,
  };
}

export function createProposalMemoryState(): ProposalMemoryState {
  return {
    proposals: new Map(),
    nextId: 1,
  };
}

export function createGroupMemoryState(): GroupMemoryState {
  return {
    groups: new Map(),
    invites: new Map(),
    nextId: 1,
  };
}

export function createShareLinkMemoryState(): ShareLinkMemoryState {
  return {
    links: new Map(),
  };
}

export function resetSocialMemoryForTest(): void {
  socialMemory.profiles.clear();
  socialMemory.handles.clear();
  socialMemory.contacts.clear();
  socialMemory.connections.clear();
  socialMemory.inbox.clear();
  sharingConfigCache = null;
}

export function resetShareMemoryForTest(): void {
  shareMemory.grants.clear();
  shareMemory.events.clear();
  shareMemory.tombstones.clear();
  shareMemory.offers.clear();
  shareMemory.ownerEvents.clear();
  shareMemory.ownerDeleted.clear();
  shareMemory.audit.length = 0;
  shareMemory.debounce.clear();
  shareMemory.nextId = 1;
}

export function resetCollaborationMemoryForTest(): void {
  chatMemory.threads.clear();
  chatMemory.messages.clear();
  chatMemory.clientMsgIds.clear();
  chatMemory.nextId = 1;
  proposalMemory.proposals.clear();
  proposalMemory.nextId = 1;
  groupMemory.groups.clear();
  groupMemory.invites.clear();
  groupMemory.nextId = 1;
  shareLinkMemory.links.clear();
}

export function socialPairId(uidA: string, uidB: string): string {
  const a = cleanPortalText(uidA, 160);
  const b = cleanPortalText(uidB, 160);
  return [a, b].sort().join("_");
}

function hasOwn(value: unknown, key: string): boolean {
  return !!value && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, key);
}

function cleanSocialDisplayName(value: unknown): string {
  return cleanPortalText(value, 60).replace(/\s+/g, " ");
}

export function normalizeSocialHandle(value: unknown): string {
  return cleanPortalText(value, 40).toLowerCase();
}

function parseSocialHandle(value: unknown): { ok: true; handle: string | null } | { ok: false; error: string } {
  const handle = normalizeSocialHandle(value);
  if (!handle) return { ok: true, handle: null };
  if (!/^[a-z0-9_]{3,20}$/.test(handle)) return { ok: false, error: "invalid_handle" };
  return { ok: true, handle };
}

function sanitizeSocialProfilePatch(input: any): SocialProfilePatch {
  const displayName = hasOwn(input, "displayName") ? cleanSocialDisplayName(input?.displayName) : undefined;
  const photoRef = hasOwn(input, "photoRef") ? cleanPortalText(input?.photoRef, 200) : undefined;
  const handleSpecified = hasOwn(input, "handle");
  if (!handleSpecified) return { ok: true, displayName, handleSpecified, photoRef };
  const parsed = parseSocialHandle(input?.handle);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  return { ok: true, displayName, handleSpecified, handle: parsed.handle, photoRef };
}

function fallbackSocialProfile(uid: string): SocialProfile {
  return { uid, displayName: "Fasti User" };
}

function normalizeSocialProfile(uid: string, raw: any): SocialProfile {
  const profile: SocialProfile = {
    uid,
    displayName: cleanSocialDisplayName(raw?.displayName) || "Fasti User",
  };
  const handle = normalizeSocialHandle(raw?.handle);
  if (/^[a-z0-9_]{3,20}$/.test(handle)) profile.handle = handle;
  const photoRef = cleanPortalText(raw?.photoRef, 200);
  if (photoRef) profile.photoRef = photoRef;
  const createdAt = raw?.createdAt ? timestampToIso(raw.createdAt) : "";
  const updatedAt = raw?.updatedAt ? timestampToIso(raw.updatedAt) : "";
  if (createdAt) profile.createdAt = createdAt;
  if (updatedAt) profile.updatedAt = updatedAt;
  return profile;
}

function socialProfileData(profile: SocialProfile): Record<string, unknown> {
  return {
    uid: profile.uid,
    displayName: profile.displayName,
    ...(profile.handle ? { handle: profile.handle } : {}),
    ...(profile.photoRef ? { photoRef: profile.photoRef } : {}),
    ...(profile.createdAt ? { createdAt: profile.createdAt } : {}),
    ...(profile.updatedAt ? { updatedAt: profile.updatedAt } : {}),
  };
}

export function upsertSocialProfileInMemory(
  state: SocialMemoryState,
  uid: string,
  input: any,
  now = isoNow(),
): { ok: true; status: 200; profile: SocialProfile } | { ok: false; status: number; error: string } {
  const cleanUid = cleanPortalText(uid, 160);
  if (!cleanUid) return { ok: false, status: 400, error: "invalid_uid" };
  const patch = sanitizeSocialProfilePatch(input);
  if (!patch.ok) return patch;
  const existing = state.profiles.get(cleanUid);
  let handle = existing?.handle;
  if (patch.handleSpecified) {
    const nextHandle = patch.handle || undefined;
    if (nextHandle) {
      const owner = state.handles.get(nextHandle)?.uid;
      if (owner && owner !== cleanUid) return { ok: false, status: 409, error: "handle_taken" };
    }
    if (handle && handle !== nextHandle) state.handles.delete(handle);
    if (nextHandle) state.handles.set(nextHandle, { uid: cleanUid, handle: nextHandle, updatedAt: now });
    handle = nextHandle;
  }
  const profile: SocialProfile = {
    uid: cleanUid,
    displayName: patch.displayName || existing?.displayName || "Fasti User",
    ...(handle ? { handle } : {}),
    ...(patch.photoRef !== undefined
      ? patch.photoRef ? { photoRef: patch.photoRef } : {}
      : existing?.photoRef ? { photoRef: existing.photoRef } : {}),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  state.profiles.set(cleanUid, profile);
  recomputeSocialInboxInMemory(state);
  return { ok: true, status: 200, profile };
}

export function resolveSocialProfileInMemory(state: SocialMemoryState, handleOrUid: string): SocialProfile | null {
  const raw = cleanPortalText(handleOrUid, 200);
  if (!raw) return null;
  const direct = state.profiles.get(raw);
  if (direct) return direct;
  const handle = normalizeSocialHandle(raw);
  const owner = state.handles.get(handle)?.uid;
  return owner ? state.profiles.get(owner) || null : null;
}

export function normalizeSocialContactHash(value: unknown): string {
  const hash = cleanPortalText(value, 80).toLowerCase();
  return /^[a-f0-9]{64}$/.test(hash) ? hash : "";
}

function uniqueSocialHashes(values: unknown, max = 500): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const hash = normalizeSocialContactHash(value);
    if (!hash || seen.has(hash)) continue;
    seen.add(hash);
    out.push(hash);
    if (out.length >= max) break;
  }
  return out;
}

function socialHashesFromBody(body: any, key: "register" | "query"): string[] {
  if (key === "register") {
    return uniqueSocialHashes(
      Array.isArray(body?.register) ? body.register :
        Array.isArray(body?.myHashes) ? body.myHashes :
          body?.register?.myHashes,
    );
  }
  return uniqueSocialHashes(
    Array.isArray(body?.query) ? body.query :
      Array.isArray(body?.queryHashes) ? body.queryHashes :
        Array.isArray(body?.hashes) ? body.hashes :
          body?.query?.queryHashes,
  );
}

export function applySocialContactOperationInMemory(
  state: SocialMemoryState,
  uid: string,
  opts: { registerHashes?: unknown; queryHashes?: unknown },
  now = isoNow(),
): { registered: number; matches: SocialContactMatch[] } {
  const registerHashes = uniqueSocialHashes(opts.registerHashes);
  const queryHashes = uniqueSocialHashes(opts.queryHashes);
  for (const hash of registerHashes) state.contacts.set(hash, { uid, updatedAt: now });
  const matches: SocialContactMatch[] = [];
  for (const hash of queryHashes) {
    const owner = state.contacts.get(hash)?.uid;
    if (!owner || owner === uid) continue;
    const profile = state.profiles.get(owner);
    if (profile) matches.push({ hash, uid: owner, profile });
  }
  return { registered: registerHashes.length, matches };
}

function socialConnectionStatusIsValid(value: unknown): value is SocialConnectionRecordStatus {
  return value === "pending" || value === "accepted" || value === "blocked_by_a" || value === "blocked_by_b";
}

function socialConnectionFromRaw(pairId: string, raw: any): SocialConnectionRecord {
  const a = cleanPortalText(raw?.a, 160);
  const b = cleanPortalText(raw?.b, 160);
  const status = socialConnectionStatusIsValid(raw?.status) ? raw.status : "pending";
  const requestedBy = cleanPortalText(raw?.requestedBy, 160) || a;
  return {
    pairId,
    a,
    b,
    requestedBy,
    status,
    createdAt: raw?.createdAt ? timestampToIso(raw.createdAt) : isoNow(),
    updatedAt: raw?.updatedAt ? timestampToIso(raw.updatedAt) : isoNow(),
  };
}

function socialConnectionData(record: SocialConnectionRecord): Record<string, unknown> {
  return {
    pairId: record.pairId,
    a: record.a,
    b: record.b,
    requestedBy: record.requestedBy,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function socialConnectionParticipants(record: SocialConnectionRecord): string[] {
  return [record.a, record.b];
}

function socialOtherUid(record: SocialConnectionRecord, viewerUid: string): string {
  return record.a === viewerUid ? record.b : record.a;
}

function socialPendingRecipient(record: SocialConnectionRecord): string | null {
  if (record.status !== "pending") return null;
  if (record.requestedBy === record.a) return record.b;
  if (record.requestedBy === record.b) return record.a;
  return null;
}

function socialBlockedByUid(record: SocialConnectionRecord): string | null {
  if (record.status === "blocked_by_a") return record.a;
  if (record.status === "blocked_by_b") return record.b;
  return null;
}

function socialConnectionToClient(record: SocialConnectionRecord, viewerUid: string, profile: SocialProfile): SocialConnection | null {
  if (!socialConnectionParticipants(record).includes(viewerUid)) return null;
  if (record.status === "blocked_by_a" || record.status === "blocked_by_b") return null;
  const otherUid = socialOtherUid(record, viewerUid);
  const status: SocialConnection["status"] = record.status === "accepted"
    ? "accepted"
    : record.requestedBy === viewerUid ? "pending_out" : "pending_in";
  return {
    pairId: record.pairId,
    otherUid,
    status,
    profile,
  };
}

function fakePendingSocialConnection(viewerUid: string, otherUid: string, profile: SocialProfile): SocialConnection {
  return {
    pairId: socialPairId(viewerUid, otherUid),
    otherUid,
    status: "pending_out",
    profile,
  };
}

function socialProfileForState(state: SocialMemoryState, uid: string): SocialProfile {
  return state.profiles.get(uid) || fallbackSocialProfile(uid);
}

function recomputeSocialInboxInMemory(state: SocialMemoryState): void {
  const counts = new Map<string, number>();
  for (const uid of state.profiles.keys()) counts.set(uid, 0);
  for (const uid of state.inbox.keys()) counts.set(uid, 0);
  for (const record of state.connections.values()) {
    const recipient = socialPendingRecipient(record);
    if (recipient) counts.set(recipient, (counts.get(recipient) || 0) + 1);
  }
  const now = isoNow();
  for (const [uid, pendingRequests] of counts) {
    const previous = state.inbox.get(uid);
    state.inbox.set(uid, {
      uid,
      pendingRequests,
      pendingShareOffers: previous?.pendingShareOffers || 0,
      pendingProposals: previous?.pendingProposals || 0,
      shareUpdates: previous?.shareUpdates || 0,
      unreadByChat: previous?.unreadByChat || {},
      updatedAt: now,
    });
  }
}

export function socialInboxPendingRequestsInMemory(state: SocialMemoryState, uid: string): number {
  recomputeSocialInboxInMemory(state);
  return state.inbox.get(uid)?.pendingRequests || 0;
}

export function listSocialConnectionsInMemory(state: SocialMemoryState, uid: string): SocialConnection[] {
  const cleanUid = cleanPortalText(uid, 160);
  return [...state.connections.values()]
    .filter((record) => socialConnectionParticipants(record).includes(cleanUid))
    .map((record) => socialConnectionToClient(record, cleanUid, socialProfileForState(state, socialOtherUid(record, cleanUid))))
    .filter((value): value is SocialConnection => !!value);
}

export function applySocialConnectInMemory(
  state: SocialMemoryState,
  fromUid: string,
  toUid: string,
  now = isoNow(),
): SocialMutationResult {
  const from = cleanPortalText(fromUid, 160);
  const to = cleanPortalText(toUid, 160);
  if (!from || !to) return { httpStatus: 400, ok: false, connection: null, error: "invalid_user" };
  if (from === to) return { httpStatus: 400, ok: false, connection: null, error: "self_connect_not_allowed" };
  const pairId = socialPairId(from, to);
  const [a, b] = [from, to].sort();
  const existing = state.connections.get(pairId);
  if (existing?.status === "blocked_by_a" || existing?.status === "blocked_by_b") {
    // No block leak, at ANY layer: status code, body shape, and timing must be
    // indistinguishable from a genuinely pending request — a 403 here would let
    // anyone probe who blocked them.
    return {
      httpStatus: 200,
      ok: true,
      connection: fakePendingSocialConnection(from, to, socialProfileForState(state, to)),
    };
  }
  let record: SocialConnectionRecord;
  if (!existing) {
    record = { pairId, a, b, requestedBy: from, status: "pending", createdAt: now, updatedAt: now };
    state.connections.set(pairId, record);
  } else if (existing.status === "pending" && existing.requestedBy !== from) {
    record = { ...existing, status: "accepted", updatedAt: now };
    state.connections.set(pairId, record);
  } else {
    record = { ...existing, updatedAt: now };
    state.connections.set(pairId, record);
  }
  recomputeSocialInboxInMemory(state);
  return {
    httpStatus: 200,
    ok: true,
    connection: socialConnectionToClient(record, from, socialProfileForState(state, to)),
  };
}

function connectionAction(value: unknown): SocialConnectionAction | null {
  return value === "accept" || value === "decline" || value === "block" || value === "unblock" || value === "remove"
    ? value
    : null;
}

export function applySocialConnectionActionInMemory(
  state: SocialMemoryState,
  uid: string,
  pairId: string,
  action: SocialConnectionAction,
  now = isoNow(),
): SocialMutationResult {
  const viewer = cleanPortalText(uid, 160);
  const cleanPairId = cleanPortalText(pairId, 340);
  const record = state.connections.get(cleanPairId);
  if (!viewer || !cleanPairId) return { httpStatus: 400, ok: false, connection: null, error: "invalid_request" };
  if (!record) {
    const idParts = cleanPairId.split("_");
    if (action === "block" && idParts.length === 2 && idParts.includes(viewer)) {
      const [a, b] = idParts.sort();
      state.connections.set(cleanPairId, {
        pairId: cleanPairId,
        a,
        b,
        requestedBy: viewer,
        status: viewer === a ? "blocked_by_a" : "blocked_by_b",
        createdAt: now,
        updatedAt: now,
      });
    }
    recomputeSocialInboxInMemory(state);
    return action === "accept"
      ? { httpStatus: 404, ok: false, connection: null, error: "connection_not_found" }
      : { httpStatus: 200, ok: true, connection: null };
  }
  if (!socialConnectionParticipants(record).includes(viewer)) {
    return { httpStatus: 403, ok: false, connection: null, error: "connection_forbidden" };
  }
  const blockedBy = socialBlockedByUid(record);
  if (blockedBy && blockedBy !== viewer) {
    return { httpStatus: 200, ok: true, connection: null };
  }
  let next: SocialConnectionRecord | null = record;
  if (action === "accept") {
    if (record.status === "accepted") {
      next = { ...record, updatedAt: now };
    } else if (record.status === "pending" && record.requestedBy !== viewer) {
      next = { ...record, status: "accepted", updatedAt: now };
    } else {
      return { httpStatus: 400, ok: false, connection: null, error: "connection_not_acceptable" };
    }
  } else if (action === "decline") {
    if (record.status === "pending") next = null;
  } else if (action === "block") {
    next = { ...record, status: viewer === record.a ? "blocked_by_a" : "blocked_by_b", updatedAt: now };
  } else if (action === "unblock") {
    if (blockedBy === viewer) next = null;
  } else if (action === "remove") {
    next = null;
  }
  if (next) state.connections.set(cleanPairId, next);
  else state.connections.delete(cleanPairId);
  recomputeSocialInboxInMemory(state);
  const connection = next ? socialConnectionToClient(next, viewer, socialProfileForState(state, socialOtherUid(next, viewer))) : null;
  return { httpStatus: 200, ok: true, connection };
}

function normalizeSharingConfig(raw: any): SharingConfig {
  const sharingRaw = raw?.sharing && typeof raw.sharing === "object" ? raw.sharing : {};
  const limitsRaw = raw?.limits && typeof raw.limits === "object" ? raw.limits : {};
  const num = (value: unknown, fallback: number, min = 1, max = 100_000) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
  };
  return {
    ok: true,
    sharing: {
      enabled: typeof sharingRaw.enabled === "boolean" ? sharingRaw.enabled : DEFAULT_SHARING_CONFIG.sharing.enabled,
      chat: typeof sharingRaw.chat === "boolean" ? sharingRaw.chat : DEFAULT_SHARING_CONFIG.sharing.chat,
      groups: typeof sharingRaw.groups === "boolean" ? sharingRaw.groups : DEFAULT_SHARING_CONFIG.sharing.groups,
      proposals: typeof sharingRaw.proposals === "boolean" ? sharingRaw.proposals : DEFAULT_SHARING_CONFIG.sharing.proposals,
      plannerChat: typeof sharingRaw.plannerChat === "boolean" ? sharingRaw.plannerChat : DEFAULT_SHARING_CONFIG.sharing.plannerChat,
      icsFeed: typeof sharingRaw.icsFeed === "boolean" ? sharingRaw.icsFeed : DEFAULT_SHARING_CONFIG.sharing.icsFeed,
    },
    limits: {
      maxRecipientsPerShare: num(limitsRaw.maxRecipientsPerShare, DEFAULT_SHARING_CONFIG.limits.maxRecipientsPerShare, 1, 500),
      maxEventsPerShare: num(limitsRaw.maxEventsPerShare, DEFAULT_SHARING_CONFIG.limits.maxEventsPerShare, 1, 10_000),
      maxActiveSharesFree: num(limitsRaw.maxActiveSharesFree, DEFAULT_SHARING_CONFIG.limits.maxActiveSharesFree, 0, 100),
    },
  };
}

async function loadSharingConfig(): Promise<SharingConfig> {
  const now = Date.now();
  if (sharingConfigCache && sharingConfigCache.expiresAt > now) return sharingConfigCache.value;
  const fs = quotaStore();
  let value = DEFAULT_SHARING_CONFIG;
  if (fs) {
    try {
      const snap = await fs.collection("share_config").doc("global").get();
      value = normalizeSharingConfig(snap.exists ? snap.data() : null);
    } catch (e: any) {
      console.warn("[social] share config lookup failed:", e?.message || e);
    }
  }
  sharingConfigCache = { expiresAt: now + 60_000, value };
  return value;
}

function socialStore(): Firestore | null {
  return quotaStore();
}

async function requireAppUser(req: Request, res: Response, next: NextFunction) {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return res.status(401).json({ error: "sign_in_required" });
  try {
    const verified = await verifyFirebaseIdToken(token);
    const trusted = await trustedRequestContext(req);
    if (trusted.source !== "firebase") throw new Error("firebase_auth_required");
    (res.locals as any).appUser = {
      uid: verified.uid,
      email: trusted.email || verified.email,
      tier: trusted.tier,
    } satisfies AppUser;
    return next();
  } catch (e: any) {
    console.warn("[social] app user auth failed:", e?.message || e);
    return res.status(401).json({ error: "sign_in_required" });
  }
}

function currentAppUser(res: Response): AppUser {
  return (res.locals as any).appUser as AppUser;
}

async function getSocialProfileByUid(uid: string): Promise<SocialProfile | null> {
  const cleanUid = cleanPortalText(uid, 160);
  if (!cleanUid) return null;
  const fs = socialStore();
  if (!fs) return socialMemory.profiles.get(cleanUid) || null;
  const snap = await fs.collection("social_profiles").doc(cleanUid).get();
  return snap.exists ? normalizeSocialProfile(snap.id, snap.data()) : null;
}

async function getSocialProfileByHandle(handleRaw: string): Promise<SocialProfile | null> {
  const parsed = parseSocialHandle(handleRaw);
  if (!parsed.ok || !parsed.handle) return null;
  const fs = socialStore();
  if (!fs) return resolveSocialProfileInMemory(socialMemory, parsed.handle);
  const handleSnap = await fs.collection("social_handles").doc(parsed.handle).get();
  const uid = handleSnap.exists ? cleanPortalText(handleSnap.data()?.uid, 160) : "";
  return uid ? getSocialProfileByUid(uid) : null;
}

async function resolveSocialProfile(handleOrUid: string): Promise<SocialProfile | null> {
  const raw = cleanPortalText(handleOrUid, 200);
  if (!raw) return null;
  const direct = await getSocialProfileByUid(raw);
  return direct || getSocialProfileByHandle(raw);
}

async function upsertSocialProfile(user: AppUser, input: any): Promise<{ status: number; body: any }> {
  const fs = socialStore();
  if (!fs) {
    const result = upsertSocialProfileInMemory(socialMemory, user.uid, input);
    return result.ok
      ? { status: 200, body: { ok: true, profile: result.profile } }
      : { status: result.status, body: { ok: false, error: result.error } };
  }
  const patch = sanitizeSocialProfilePatch(input);
  if (!patch.ok) return { status: patch.status, body: { ok: false, error: patch.error } };
  try {
    const profile = await fs.runTransaction(async (tx) => {
      const profileRef = fs.collection("social_profiles").doc(user.uid);
      const profileSnap = await tx.get(profileRef);
      const existing = profileSnap.exists ? normalizeSocialProfile(profileSnap.id, profileSnap.data()) : null;
      let handle = existing?.handle;
      let nextHandleRef: DocumentReference | null = null;
      let oldHandleRef: DocumentReference | null = null;
      if (patch.handleSpecified) {
        const nextHandle = patch.handle || undefined;
        if (nextHandle) {
          nextHandleRef = fs.collection("social_handles").doc(nextHandle);
          const nextHandleSnap = await tx.get(nextHandleRef);
          const owner = nextHandleSnap.exists ? cleanPortalText(nextHandleSnap.data()?.uid, 160) : "";
          if (owner && owner !== user.uid) throw Object.assign(new Error("handle_taken"), { status: 409 });
        }
        if (handle && handle !== nextHandle) oldHandleRef = fs.collection("social_handles").doc(handle);
        handle = nextHandle;
      }
      const now = isoNow();
      const nextProfile: SocialProfile = {
        uid: user.uid,
        displayName: patch.displayName || existing?.displayName || cleanSocialDisplayName(user.email) || "Fasti User",
        ...(handle ? { handle } : {}),
        ...(patch.photoRef !== undefined
          ? patch.photoRef ? { photoRef: patch.photoRef } : {}
          : existing?.photoRef ? { photoRef: existing.photoRef } : {}),
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };
      if (oldHandleRef) tx.delete(oldHandleRef);
      if (nextHandleRef && handle) tx.set(nextHandleRef, { uid: user.uid, handle, updatedAt: now }, { merge: false });
      tx.set(profileRef, socialProfileData(nextProfile), { merge: false });
      return nextProfile;
    });
    return { status: 200, body: { ok: true, profile } };
  } catch (e: any) {
    const status = Number(e?.status) || 500;
    return { status, body: { ok: false, error: status === 409 ? "handle_taken" : "profile_upsert_failed" } };
  }
}

async function applySocialContactEndpoint(user: AppUser, body: any): Promise<{ registered: number; matches: SocialContactMatch[] }> {
  const registerHashes = socialHashesFromBody(body, "register");
  const queryHashes = socialHashesFromBody(body, "query");
  const fs = socialStore();
  if (!fs) {
    return applySocialContactOperationInMemory(socialMemory, user.uid, { registerHashes, queryHashes });
  }
  if (registerHashes.length) {
    const batch = fs.batch();
    const col = fs.collection("social_contact_index");
    const now = isoNow();
    for (const hash of registerHashes) {
      batch.set(col.doc(hash), { uid: user.uid, updatedAt: now }, { merge: true });
    }
    await batch.commit();
  }
  const matches: SocialContactMatch[] = [];
  if (queryHashes.length) {
    const indexCol = fs.collection("social_contact_index");
    const snaps = await fs.getAll(...queryHashes.map((hash) => indexCol.doc(hash)));
    const byHash = new Map<string, string>();
    for (let index = 0; index < snaps.length; index += 1) {
      const snap = snaps[index];
      const owner = snap.exists ? cleanPortalText(snap.data()?.uid, 160) : "";
      if (owner && owner !== user.uid) byHash.set(queryHashes[index], owner);
    }
    const profileByUid = await getSocialProfilesByUid([...new Set(byHash.values())]);
    for (const [hash, uid] of byHash) {
      const profile = profileByUid.get(uid);
      if (profile) matches.push({ hash, uid, profile });
    }
  }
  return { registered: registerHashes.length, matches };
}

async function getSocialProfilesByUid(uids: string[]): Promise<Map<string, SocialProfile>> {
  const cleanUids = [...new Set(uids.map((uid) => cleanPortalText(uid, 160)).filter(Boolean))];
  const out = new Map<string, SocialProfile>();
  if (!cleanUids.length) return out;
  const fs = socialStore();
  if (!fs) {
    for (const uid of cleanUids) {
      const profile = socialMemory.profiles.get(uid);
      if (profile) out.set(uid, profile);
    }
    return out;
  }
  const col = fs.collection("social_profiles");
  const snaps = await fs.getAll(...cleanUids.map((uid) => col.doc(uid)));
  for (const snap of snaps) {
    if (snap.exists) out.set(snap.id, normalizeSocialProfile(snap.id, snap.data()));
  }
  return out;
}

function connectionResponse(result: SocialMutationResult): { status: number; body: any } {
  if (result.ok) return { status: result.httpStatus, body: { ok: true, connection: result.connection } };
  return { status: result.httpStatus, body: { ok: false, error: result.error || "social_request_failed" } };
}

async function connectSocialUsers(user: AppUser, target: SocialProfile): Promise<{ status: number; body: any }> {
  const fs = socialStore();
  if (!fs) return connectionResponse(applySocialConnectInMemory(socialMemory, user.uid, target.uid));
  const pairId = socialPairId(user.uid, target.uid);
  const [a, b] = [user.uid, target.uid].sort();
  const now = isoNow();
  const result = await fs.runTransaction(async (tx): Promise<SocialMutationResult> => {
    const ref = fs.collection("social_connections").doc(pairId);
    const snap = await tx.get(ref);
    const existing = snap.exists ? socialConnectionFromRaw(ref.id, snap.data()) : null;
    if (existing?.status === "blocked_by_a" || existing?.status === "blocked_by_b") {
      return { httpStatus: 403, ok: true, connection: fakePendingSocialConnection(user.uid, target.uid, target) };
    }
    let record: SocialConnectionRecord;
    if (!existing) {
      record = { pairId, a, b, requestedBy: user.uid, status: "pending", createdAt: now, updatedAt: now };
      tx.set(ref, socialConnectionData(record), { merge: false });
      const recipient = socialPendingRecipient(record);
      if (recipient) tx.set(fs.collection("social_inbox").doc(recipient), {
        uid: recipient,
        pendingRequests: FieldValue.increment(1),
        updatedAt: now,
      }, { merge: true });
    } else if (existing.status === "pending" && existing.requestedBy !== user.uid) {
      record = { ...existing, status: "accepted", updatedAt: now };
      tx.set(ref, socialConnectionData(record), { merge: false });
      const recipient = socialPendingRecipient(existing);
      if (recipient) tx.set(fs.collection("social_inbox").doc(recipient), {
        uid: recipient,
        pendingRequests: FieldValue.increment(-1),
        updatedAt: now,
      }, { merge: true });
    } else {
      record = { ...existing, updatedAt: now };
      tx.set(ref, socialConnectionData(record), { merge: false });
    }
    return { httpStatus: 200, ok: true, connection: socialConnectionToClient(record, user.uid, target) };
  });
  return connectionResponse(result);
}

async function respondToSocialConnection(user: AppUser, pairIdRaw: string, actionRaw: unknown): Promise<{ status: number; body: any }> {
  const action = connectionAction(actionRaw);
  const pairId = cleanPortalText(pairIdRaw, 340);
  if (!pairId || !action) return { status: 400, body: { ok: false, error: "invalid_request" } };
  const fs = socialStore();
  if (!fs) return connectionResponse(applySocialConnectionActionInMemory(socialMemory, user.uid, pairId, action));
  const now = isoNow();
  const result = await fs.runTransaction(async (tx): Promise<SocialMutationResult & { otherUid?: string }> => {
    const ref = fs.collection("social_connections").doc(pairId);
    const snap = await tx.get(ref);
    if (!snap.exists) {
      return action === "accept"
        ? { httpStatus: 404, ok: false, connection: null, error: "connection_not_found" }
        : { httpStatus: 200, ok: true, connection: null };
    }
    const record = socialConnectionFromRaw(ref.id, snap.data());
    if (!socialConnectionParticipants(record).includes(user.uid)) {
      return { httpStatus: 403, ok: false, connection: null, error: "connection_forbidden" };
    }
    const blockedBy = socialBlockedByUid(record);
    if (blockedBy && blockedBy !== user.uid) return { httpStatus: 200, ok: true, connection: null };
    let next: SocialConnectionRecord | null = record;
    let pendingDeltaUid: string | null = null;
    let pendingDelta = 0;
    if (action === "accept") {
      if (record.status === "accepted") {
        next = { ...record, updatedAt: now };
      } else if (record.status === "pending" && record.requestedBy !== user.uid) {
        pendingDeltaUid = socialPendingRecipient(record);
        pendingDelta = -1;
        next = { ...record, status: "accepted", updatedAt: now };
      } else {
        return { httpStatus: 400, ok: false, connection: null, error: "connection_not_acceptable" };
      }
    } else if (action === "decline") {
      if (record.status === "pending") {
        pendingDeltaUid = socialPendingRecipient(record);
        pendingDelta = -1;
        next = null;
      }
    } else if (action === "block") {
      if (record.status === "pending") {
        pendingDeltaUid = socialPendingRecipient(record);
        pendingDelta = -1;
      }
      next = { ...record, status: user.uid === record.a ? "blocked_by_a" : "blocked_by_b", updatedAt: now };
    } else if (action === "unblock") {
      if (blockedBy === user.uid) next = null;
    } else if (action === "remove") {
      if (record.status === "pending") {
        pendingDeltaUid = socialPendingRecipient(record);
        pendingDelta = -1;
      }
      next = null;
    }
    if (pendingDeltaUid && pendingDelta) {
      tx.set(fs.collection("social_inbox").doc(pendingDeltaUid), {
        uid: pendingDeltaUid,
        pendingRequests: FieldValue.increment(pendingDelta),
        updatedAt: now,
      }, { merge: true });
    }
    if (next) tx.set(ref, socialConnectionData(next), { merge: false });
    else tx.delete(ref);
    return { httpStatus: 200, ok: true, connection: null, otherUid: next ? socialOtherUid(next, user.uid) : undefined };
  });
  if (!result.ok || !result.otherUid) return connectionResponse(result);
  const profile = await getSocialProfileByUid(result.otherUid);
  const snap = await fs.collection("social_connections").doc(pairId).get();
  const record = snap.exists ? socialConnectionFromRaw(snap.id, snap.data()) : null;
  return connectionResponse({
    httpStatus: result.httpStatus,
    ok: result.ok,
    connection: record && profile ? socialConnectionToClient(record, user.uid, profile) : null,
    error: result.error,
  });
}

async function listSocialConnections(user: AppUser): Promise<SocialConnection[]> {
  const fs = socialStore();
  if (!fs) return listSocialConnectionsInMemory(socialMemory, user.uid);
  const col = fs.collection("social_connections");
  const [asA, asB] = await Promise.all([
    col.where("a", "==", user.uid).limit(500).get(),
    col.where("b", "==", user.uid).limit(500).get(),
  ]);
  const records = [...asA.docs, ...asB.docs].map((doc) => socialConnectionFromRaw(doc.id, doc.data()));
  const visible = records.filter((record) => record.status !== "blocked_by_a" && record.status !== "blocked_by_b");
  const profiles = await getSocialProfilesByUid(visible.map((record) => socialOtherUid(record, user.uid)));
  return visible
    .map((record) => socialConnectionToClient(record, user.uid, profiles.get(socialOtherUid(record, user.uid)) || fallbackSocialProfile(socialOtherUid(record, user.uid))))
    .filter((value): value is SocialConnection => !!value);
}

function shareStore(): Firestore | null {
  return socialStore();
}

function shareLimits(config?: SharingConfig): SharingConfig["limits"] {
  return (config || DEFAULT_SHARING_CONFIG).limits;
}

function cleanUid(value: unknown): string {
  return cleanPortalText(value, 160);
}

function uniqueCleanStrings(values: unknown, max: number, itemMax = 160): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const clean = cleanPortalText(value, itemMax);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

function shareEventDocId(shareId: string, eventId: string): string {
  return `${shareId}__${eventId}`;
}

function shareOfferId(shareId: string, uid: string): string {
  return `${shareId}__${uid}`;
}

function stableShareStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableShareStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const rec = value as Record<string, unknown>;
    return `{${Object.keys(rec).sort().map((key) => `${JSON.stringify(key)}:${stableShareStringify(rec[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function shareFilterChanged(a: ShareFilter, b: ShareFilter): boolean {
  return stableShareStringify(a || {}) !== stableShareStringify(b || {});
}

function isIsoDateText(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isClockTimeText(value: unknown): value is string {
  return typeof value === "string" && /^\d{2}:\d{2}$/.test(value);
}

function sanitizeShareFilter(raw: unknown): ShareFilter {
  const src = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const filter: ShareFilter = {};
  const setArray = (key: keyof ShareFilter, max = 500) => {
    const values = uniqueCleanStrings(src[key as string], max, 160);
    if (values.length) (filter as Record<string, unknown>)[key] = values;
  };
  setArray("importJobIds", 200);
  setArray("categories", 50);
  setArray("onlyEventIds", 1000);
  setArray("includeEventIds", 1000);
  setArray("excludeEventIds", 1000);
  if (isIsoDateText(src.dateFrom)) filter.dateFrom = src.dateFrom;
  if (isIsoDateText(src.dateTo)) filter.dateTo = src.dateTo;
  if (isClockTimeText(src.timeFrom)) filter.timeFrom = src.timeFrom;
  if (isClockTimeText(src.timeTo)) filter.timeTo = src.timeTo;
  for (const key of ["includeNotes", "includeTasks", "includeCompletion", "includeLocation", "includeDeviceEvents"] as const) {
    if (typeof src[key] === "boolean") filter[key] = src[key];
  }
  return filter;
}

function sanitizeSharePermissions(raw: unknown): SharePermissions {
  const src = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return {
    edit: src.edit === true,
    del: src.del === true,
  };
}

function sanitizeShareAudience(ownerUid: string, body: any, maxRecipients: number): { ok: true; audience: ShareAudience } | { ok: false; status: number; error: string } {
  const raw = body?.audience && typeof body.audience === "object" ? body.audience : {};
  const groupId = cleanPortalText(raw.groupId ?? body?.groupId, 160);
  const uids = uniqueCleanStrings(raw.uids ?? body?.uids, Math.max(maxRecipients + 1, 1), 160);
  if (groupId && !uids.length) return { ok: false, status: 400, error: "groups_not_supported" };
  if (!uids.length) return { ok: false, status: 400, error: "invalid_recipients" };
  if (uids.includes(ownerUid)) return { ok: false, status: 400, error: "self_share_not_allowed" };
  if (uids.length > maxRecipients) return { ok: false, status: 400, error: "too_many_recipients" };
  return {
    ok: true,
    audience: {
      type: groupId ? "group" : "user",
      uids,
      ...(groupId ? { groupId } : {}),
    },
  };
}

function sanitizeShareCreateInput(ownerUid: string, body: any, limits: SharingConfig["limits"]):
  | { ok: true; audience: ShareAudience; filter: ShareFilter; permissions: SharePermissions; autoSync: boolean }
  | { ok: false; status: number; error: string } {
  const audience = sanitizeShareAudience(ownerUid, body, limits.maxRecipientsPerShare);
  if (!audience.ok) return audience;
  return {
    ok: true,
    audience: audience.audience,
    filter: sanitizeShareFilter(body?.filter),
    permissions: sanitizeSharePermissions(body?.permissions),
    autoSync: body?.autoSync === true,
  };
}

function sanitizeShareUpdatePatch(body: any): { ok: true; patch: Partial<Pick<ShareGrantRecord, "filter" | "permissions" | "autoSync">>; filterSpecified: boolean } | { ok: false; status: number; error: string } {
  const patch: Partial<Pick<ShareGrantRecord, "filter" | "permissions" | "autoSync">> = {};
  const filterSpecified = hasOwn(body, "filter");
  if (filterSpecified) patch.filter = sanitizeShareFilter(body?.filter);
  if (hasOwn(body, "permissions")) patch.permissions = sanitizeSharePermissions(body?.permissions);
  if (hasOwn(body, "autoSync")) patch.autoSync = body?.autoSync === true;
  if (!Object.keys(patch).length) return { ok: false, status: 400, error: "no_share_changes" };
  return { ok: true, patch, filterSpecified };
}

const SHARE_MUTABLE_BASE_FIELDS = new Set<string>(SHARE_BASE_FIELDS.filter((key) => key !== "id"));
const SHARE_MUTABLE_CATEGORIES = new Set(["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"]);
const SHARE_MUTABLE_RECURRENCES = new Set(["none", "daily", "weekly", "biweekly", "monthly", "yearly"]);
const SHARE_MUTABLE_PRIORITIES = new Set(["urgent", "important", "normal"]);
const SHARE_MUTATE_OPS = new Set(["edit", "delete"]);

function cleanShareStringArray(value: unknown, max: number, itemMax = 80): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const clean = cleanPortalText(item, itemMax);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out.length ? out : [];
}

function cleanShareDateArray(value: unknown, max: number): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!isIsoDateText(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= max) break;
  }
  return out.length ? out : [];
}

function cleanShareTasks(value: unknown): SchedEvent["tasks"] | undefined {
  if (!Array.isArray(value)) return undefined;
  const tasks: NonNullable<SchedEvent["tasks"]> = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const text = cleanPortalText(raw.text, 240);
    if (!text) continue;
    const rawId = cleanPortalText(raw.id, 80) || `task-${tasks.length}-${text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "item"}`;
    let id = rawId;
    let suffix = 2;
    while (seen.has(id)) id = `${rawId}-${suffix++}`;
    seen.add(id);
    tasks.push({ id, text, done: raw.done === true });
    if (tasks.length >= 100) break;
  }
  return tasks.length ? tasks : [];
}

function shareFieldAllowedByGrant(field: string, filter: ShareFilter): boolean {
  if (SHARE_MUTABLE_BASE_FIELDS.has(field)) return true;
  const toggle = SHARE_TOGGLE_FIELDS[field];
  return !!toggle && filter?.[toggle] === true;
}

function sanitizeSharedEventPatch(raw: unknown, filter: ShareFilter):
  | { ok: true; patch: Partial<SchedEvent>; patchKeys: string[] }
  | { ok: false; status: number; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, status: 400, error: "empty_patch" };
  const src = raw as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(src)) {
    if (!shareFieldAllowedByGrant(field, filter)) continue;
    if (field === "title") {
      const title = cleanPortalText(value, 160);
      if (title) patch.title = title;
    } else if (field === "category") {
      const category = cleanPortalText(value, 24);
      if (SHARE_MUTABLE_CATEGORIES.has(category)) patch.category = category;
    } else if (field === "date" || field === "recurrenceEnd") {
      if (value == null && field === "recurrenceEnd") patch.recurrenceEnd = undefined;
      else if (isIsoDateText(value)) patch[field] = value;
    } else if (field === "start" || field === "end") {
      if (isClockTimeText(value)) patch[field] = value;
    } else if (field === "allDay" || field === "reminder" || field === "cancelled" || field === "done") {
      if (typeof value === "boolean") patch[field] = value;
    } else if (field === "reminderLeadMinutes") {
      if (value == null) patch.reminderLeadMinutes = null;
      else {
        const n = Math.round(Number(value));
        if (Number.isFinite(n) && n >= 0 && n <= 10080) patch.reminderLeadMinutes = n;
      }
    } else if (field === "color") {
      const color = cleanPortalText(value, 24);
      if (/^#[0-9a-f]{6}$/i.test(color) || /^[a-z0-9_-]{2,24}$/i.test(color)) patch.color = color;
    } else if (field === "recurrence") {
      const recurrence = cleanPortalText(value, 16);
      if (SHARE_MUTABLE_RECURRENCES.has(recurrence)) patch.recurrence = recurrence;
    } else if (field === "recurrenceStepDays") {
      const n = Math.round(Number(value));
      if (Number.isFinite(n) && n >= 1 && n <= 366) patch.recurrenceStepDays = n;
    } else if (field === "exDates" || field === "doneDates" || field === "undoneDates") {
      const dates = cleanShareDateArray(value, 500);
      if (dates) patch[field] = dates;
    } else if (field === "priority") {
      const priority = cleanPortalText(value, 16);
      if (SHARE_MUTABLE_PRIORITIES.has(priority)) patch.priority = priority;
    } else if (field === "tags") {
      const tags = cleanShareStringArray(value, 50, 40);
      if (tags) patch.tags = tags;
    } else if (field === "notes") {
      patch.notes = cleanPortalText(value, 4000);
    } else if (field === "location") {
      patch.location = cleanPortalText(value, 400);
    } else if (field === "tasks") {
      const tasks = cleanShareTasks(value);
      if (tasks) patch.tasks = tasks;
    }
  }
  const patchKeys = Object.keys(patch);
  if (!patchKeys.length) return { ok: false, status: 400, error: "empty_patch" };
  return { ok: true, patch: patch as Partial<SchedEvent>, patchKeys };
}

function normalizeShareMutateInput(body: any):
  | { ok: true; shareId: string; eventId: string; op: "edit" | "delete" }
  | { ok: false; status: number; error: string } {
  const shareId = cleanPortalText(body?.shareId, 120);
  const eventId = cleanPortalText(body?.eventId, 160);
  const op = cleanPortalText(body?.op, 16);
  if (!shareId || !eventId || !SHARE_MUTATE_OPS.has(op)) return { ok: false, status: 400, error: "invalid_share_mutation" };
  return { ok: true, shareId, eventId, op: op as "edit" | "delete" };
}

function applySharedEventMutationToOwnerEvents(
  events: SchedEvent[],
  eventId: string,
  op: "edit" | "delete",
  patch: Partial<SchedEvent> = {},
): { ok: true; events: SchedEvent[]; deleted?: Record<string, number> } | { ok: false; error: "event_changed" } {
  const idx = events.findIndex((event) => event.id === eventId);
  if (idx < 0) return { ok: false, error: "event_changed" };
  if (op === "delete") {
    return {
      ok: true,
      events: events.filter((event) => event.id !== eventId),
      deleted: { [`id:${eventId}`]: Date.now() },
    };
  }
  const next = [...events];
  next[idx] = sanitizeStoredEvent({ ...next[idx], ...patch, id: eventId });
  return { ok: true, events: next };
}

function parseOwnerSyncPayload(payload: unknown): { state: Record<string, unknown>; deleted: Record<string, Record<string, number>>; version: number } {
  const raw = typeof payload === "string" && payload.trim() ? JSON.parse(payload) : {};
  const input = raw?.state && typeof raw.state === "object" && !Array.isArray(raw.state) ? raw.state as Record<string, unknown> : raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const deletedRaw = raw?.deleted && typeof raw.deleted === "object" && !Array.isArray(raw.deleted) ? raw.deleted as Record<string, unknown> : {};
  const deleted: Record<string, Record<string, number>> = {};
  for (const [bucket, values] of Object.entries(deletedRaw)) {
    if (!values || typeof values !== "object" || Array.isArray(values)) continue;
    const clean: Record<string, number> = {};
    for (const [id, ts] of Object.entries(values as Record<string, unknown>)) {
      if (typeof id === "string" && typeof ts === "number" && Number.isFinite(ts)) clean[id] = ts;
    }
    if (Object.keys(clean).length) deleted[bucket] = clean;
  }
  return { state: { ...input }, deleted, version: typeof raw?.version === "number" ? raw.version : 0 };
}

function stringifyOwnerSyncPayload(state: Record<string, unknown>, deleted: Record<string, Record<string, number>>, version = 0): string {
  return JSON.stringify({ state, deleted, version });
}

function makeShareServerRevision(actorUid: string): string {
  return `${Date.now()}_share_${cleanPortalText(actorUid, 24) || "server"}_${randomBytes(3).toString("hex")}`;
}

function shareFailure(status: number, error: string, extra?: Record<string, unknown>): ShareOperationResult {
  return { status, body: { ok: false, error, ...(extra || {}) } };
}

function shareUpgradeRequired(): ShareOperationResult {
  return { status: 403, body: { error: "upgrade_required", tier: "plus" } };
}

function activeShareCountInMemory(state: ShareMemoryState, ownerUid: string): number {
  return [...state.grants.values()].filter((grant) => grant.ownerUid === ownerUid && grant.status === "active").length;
}

function validateShareTierInMemory(state: ShareMemoryState, user: { uid: string; tier?: ServerTier }, input: { autoSync: boolean }, limits: SharingConfig["limits"], isCreate: boolean): ShareOperationResult | null {
  const tier = user.tier || "free";
  if (tier === "free" && input.autoSync) return shareUpgradeRequired();
  if (isCreate && tier === "free" && activeShareCountInMemory(state, user.uid) >= limits.maxActiveSharesFree) return shareUpgradeRequired();
  return null;
}

// isGroupAudience relaxes the "must already be an accepted 1:1 connection"
// requirement: group members join via invite token (plan: groups don't require
// mutual connections), so "no record at all" is expected and fine for them. A
// direct (1:1) share still requires a prior accept, same as always. An explicit
// BLOCK always wins for either audience type, and reads identically to
// not-connected either way — no distinct error string, no leak.
function shareRecipientValidationError(record: SocialConnectionRecord | undefined, isGroupAudience: boolean): { status: number; error: string } | null {
  if (!record) return isGroupAudience ? null : { status: 403, error: "recipient_not_connected" };
  if (record.status === "blocked_by_a" || record.status === "blocked_by_b") return { status: 403, error: "recipient_not_connected" };
  if (!isGroupAudience && record.status !== "accepted") return { status: 403, error: "recipient_not_connected" };
  return null;
}

function validateShareRecipientsInMemory(socialState: SocialMemoryState, ownerUid: string, recipientUids: string[], isGroupAudience: boolean): ShareOperationResult | null {
  for (const uid of recipientUids) {
    const problem = shareRecipientValidationError(socialState.connections.get(socialPairId(ownerUid, uid)), isGroupAudience);
    if (problem) return shareFailure(problem.status, problem.error);
  }
  return null;
}

function bumpShareInboxInMemory(socialState: SocialMemoryState, uid: string, field: "pendingShareOffers" | "pendingProposals" | "shareUpdates", delta: number, now = isoNow()): void {
  const previous = socialState.inbox.get(uid) || { uid, pendingRequests: 0, pendingShareOffers: 0, pendingProposals: 0, shareUpdates: 0, unreadByChat: {}, updatedAt: now };
  const nextValue = Math.max(0, (previous[field] || 0) + delta);
  socialState.inbox.set(uid, { ...previous, uid, [field]: nextValue, updatedAt: now });
}

export function shareInboxPendingOffersInMemory(socialState: SocialMemoryState, uid: string): number {
  return socialState.inbox.get(uid)?.pendingShareOffers || 0;
}

function setShareOfferStatusInMemory(shareState: ShareMemoryState, socialState: SocialMemoryState, shareId: string, recipientUid: string, status: ShareOfferStatus, now = isoNow()): void {
  const id = shareOfferId(shareId, recipientUid);
  const existing = shareState.offers.get(id);
  const next: ShareOfferRecord = {
    id,
    shareId,
    ownerUid: existing?.ownerUid || shareState.grants.get(shareId)?.ownerUid || "",
    recipientUid,
    status,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  if (existing?.status === "pending" && status !== "pending") bumpShareInboxInMemory(socialState, recipientUid, "pendingShareOffers", -1, now);
  shareState.offers.set(id, next);
}

function nextShareIdInMemory(state: ShareMemoryState): string {
  const id = `share_test_${state.nextId}`;
  state.nextId += 1;
  return id;
}

function shareGrantSummaryInMemory(grant: ShareGrantRecord, socialState: SocialMemoryState): ShareGrantSummaryWithFilter {
  return {
    shareId: grant.shareId,
    ownerUid: grant.ownerUid,
    audience: grant.audience,
    filter: grant.filter,
    permissions: grant.permissions,
    autoSync: grant.autoSync,
    status: grant.status,
    rev: grant.rev,
    eventCount: grant.eventCount,
    createdAt: grant.createdAt,
    updatedAt: grant.updatedAt,
    ...(grant.revokedAt ? { revokedAt: grant.revokedAt } : {}),
    ownerProfile: socialState.profiles.get(grant.ownerUid) || fallbackSocialProfile(grant.ownerUid),
    recipientProfiles: grant.audience.uids.map((uid) => socialState.profiles.get(uid) || fallbackSocialProfile(uid)),
  };
}

function shareEventRecordsForGrant(state: ShareMemoryState, shareId: string): ShareEventRecord[] {
  return [...state.events.values()].filter((record) => record.shareId === shareId);
}

function acceptedShareRecipientUidsInMemory(state: ShareMemoryState, shareId: string): string[] {
  return [...state.offers.values()]
    .filter((offer) => offer.shareId === shareId && offer.status === "accepted")
    .map((offer) => offer.recipientUid);
}

function shareRecipientHasAcceptedInMemory(state: ShareMemoryState, shareId: string, uid: string): boolean {
  return state.offers.get(shareOfferId(shareId, uid))?.status === "accepted";
}

// Ongoing-action check (mutate/propose/respond): "not blocked", NOT "accepted".
// Group members never go through 1:1 connect/accept (plan: groups don't require
// mutual connections) — requiring "accepted" here would incorrectly sever every
// group share/proposal between two members who simply never connected. Only an
// EXPLICIT block should cut the pair off; no record at all means never blocked.
// Shared by both the in-memory and Firestore-backed mutate/propose paths.
function isBlockedConnectionRecord(record: SocialConnectionRecord | undefined): boolean {
  return !!record && (record.status === "blocked_by_a" || record.status === "blocked_by_b");
}

function isSharePairBlocked(socialState: SocialMemoryState, uidA: string, uidB: string): boolean {
  return isBlockedConnectionRecord(socialState.connections.get(socialPairId(uidA, uidB)));
}

function writeShareAuditInMemory(state: ShareMemoryState, record: Omit<ShareAuditRecord, "id">): void {
  state.audit.push({ id: `audit_${state.audit.length + 1}`, ...record });
}

function writeShareTombstoneInMemory(state: ShareMemoryState, grant: ShareGrantRecord, eventId: string, recipientUids: string[], now: string, rev?: number): void {
  const id = shareEventDocId(grant.shareId, eventId);
  state.tombstones.set(id, {
    id,
    shareId: grant.shareId,
    eventId,
    ownerUid: grant.ownerUid,
    recipientUids: [...new Set(recipientUids)].filter(Boolean),
    deletedAt: now,
    ...(rev != null ? { rev } : {}),
  });
}

function revokeShareGrantInMemory(state: ShareMemoryState, socialState: SocialMemoryState, grant: ShareGrantRecord, now = isoNow()): ShareGrantRecord {
  const previousEvents = shareEventRecordsForGrant(state, grant.shareId);
  const nextRev = grant.rev + 1;
  const acceptedRecipients = acceptedShareRecipientUidsInMemory(state, grant.shareId);
  for (const record of previousEvents) {
    state.events.delete(record.id);
    writeShareTombstoneInMemory(state, grant, record.event.id, record.recipientUids.length ? record.recipientUids : acceptedRecipients, now, nextRev);
  }
  for (const uid of grant.audience.uids) {
    bumpShareInboxInMemory(socialState, uid, "shareUpdates", 1, now);
  }
  const next = { ...grant, status: "revoked" as const, revokedAt: grant.revokedAt || now, updatedAt: now, rev: nextRev, eventCount: 0 };
  state.grants.set(grant.shareId, next);
  return next;
}

function reprojectShareGrantInMemory(state: ShareMemoryState, grant: ShareGrantRecord, events: SchedEvent[], limits: SharingConfig["limits"], now = isoNow()) {
  const prevRecords = shareEventRecordsForGrant(state, grant.shareId);
  const prev = prevRecords.map((record) => record.event);
  const projected = projectEventsForShare(events, grant.filter, { maxEvents: limits.maxEventsPerShare });
  const diff = diffProjection(prev, projected.events);
  const nextRev = grant.rev + 1;
  const acceptedRecipients = acceptedShareRecipientUidsInMemory(state, grant.shareId);
  for (const eventId of diff.deleteIds) {
    const id = shareEventDocId(grant.shareId, eventId);
    const existing = state.events.get(id);
    if (existing) state.events.delete(id);
    writeShareTombstoneInMemory(state, grant, eventId, existing?.recipientUids || acceptedRecipients, now, nextRev);
  }
  for (const event of [...diff.adds, ...diff.edits]) {
    const id = shareEventDocId(grant.shareId, event.id);
    state.events.set(id, {
      id,
      shareId: grant.shareId,
      ownerUid: grant.ownerUid,
      recipientUids: acceptedRecipients,
      event,
      updatedAt: now,
      rev: nextRev,
    });
    state.tombstones.delete(id);
  }
  const nextGrant = { ...grant, rev: nextRev, eventCount: projected.events.length, updatedAt: now };
  state.grants.set(grant.shareId, nextGrant);
  return {
    shareId: grant.shareId,
    rev: nextRev,
    eventCount: projected.events.length,
    truncated: projected.truncated,
    adds: diff.adds.length,
    edits: diff.edits.length,
    deletes: diff.deleteIds.length,
  };
}

export function applyShareCreateInMemory(
  shareState: ShareMemoryState,
  socialState: SocialMemoryState,
  user: { uid: string; tier?: ServerTier },
  body: any,
  config: SharingConfig = DEFAULT_SHARING_CONFIG,
  opts: { now?: string; shareId?: string } = {},
): ShareOperationResult {
  const ownerUid = cleanUid(user.uid);
  if (!ownerUid) return shareFailure(400, "invalid_user");
  const limits = shareLimits(config);
  const input = sanitizeShareCreateInput(ownerUid, body || {}, limits);
  if (!input.ok) return shareFailure(input.status, input.error);
  const tierProblem = validateShareTierInMemory(shareState, { uid: ownerUid, tier: user.tier }, input, limits, true);
  if (tierProblem) return tierProblem;
  const recipientProblem = validateShareRecipientsInMemory(socialState, ownerUid, input.audience.uids, input.audience.type === "group");
  if (recipientProblem) return recipientProblem;
  const now = opts.now || isoNow();
  const shareId = cleanPortalText(opts.shareId, 120) || nextShareIdInMemory(shareState);
  const grant: ShareGrantRecord = {
    shareId,
    ownerUid,
    audience: input.audience,
    filter: input.filter,
    permissions: input.permissions,
    autoSync: input.autoSync,
    status: "active",
    rev: 0,
    eventCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  shareState.grants.set(shareId, grant);
  for (const uid of grant.audience.uids) {
    const offerStatus: ShareOfferStatus = grant.audience.type === "group" ? "accepted" : "pending";
    shareState.offers.set(shareOfferId(shareId, uid), {
      id: shareOfferId(shareId, uid),
      shareId,
      ownerUid,
      recipientUid: uid,
      status: offerStatus,
      createdAt: now,
      updatedAt: now,
    });
    if (offerStatus === "pending") bumpShareInboxInMemory(socialState, uid, "pendingShareOffers", 1, now);
  }
  return { status: 200, body: { ok: true, shareId } };
}

export function applyShareUpdateInMemory(
  shareState: ShareMemoryState,
  user: { uid: string; tier?: ServerTier },
  body: any,
  config: SharingConfig = DEFAULT_SHARING_CONFIG,
  opts: { now?: string; nowMs?: number } = {},
): ShareOperationResult {
  const shareId = cleanPortalText(body?.shareId, 120);
  const grant = shareId ? shareState.grants.get(shareId) : null;
  if (!grant) return shareFailure(404, "share_not_found");
  if (grant.ownerUid !== user.uid) return shareFailure(403, "share_forbidden");
  if (grant.status !== "active") return shareFailure(410, "share_revoked");
  const patch = sanitizeShareUpdatePatch(body || {});
  if (!patch.ok) return shareFailure(patch.status, patch.error);
  const nextAutoSync = patch.patch.autoSync ?? grant.autoSync;
  const tierProblem = validateShareTierInMemory(shareState, { uid: user.uid, tier: user.tier }, { autoSync: nextAutoSync }, shareLimits(config), false);
  if (tierProblem) return tierProblem;
  const now = opts.now || isoNow();
  const filterChanged = patch.filterSpecified && patch.patch.filter && shareFilterChanged(grant.filter, patch.patch.filter);
  const base: ShareGrantRecord = { ...grant, ...patch.patch, autoSync: nextAutoSync, updatedAt: now };
  shareState.grants.set(shareId, base);
  if (filterChanged && Array.isArray(body?.events)) {
    return applyShareReprojectInMemory(shareState, { uid: user.uid, tier: user.tier }, { shareId, events: body.events }, config, { now, nowMs: opts.nowMs, skipDebounce: true });
  }
  const next = { ...base, rev: base.rev + 1 };
  shareState.grants.set(shareId, next);
  return { status: 200, body: { ok: true, grant: next } };
}

export function applyShareRevokeInMemory(
  shareState: ShareMemoryState,
  socialState: SocialMemoryState,
  user: { uid: string },
  body: any,
  opts: { now?: string } = {},
): ShareOperationResult {
  const shareId = cleanPortalText(body?.shareId, 120);
  const grant = shareId ? shareState.grants.get(shareId) : null;
  if (!grant) return shareFailure(404, "share_not_found");
  if (grant.ownerUid !== user.uid) return shareFailure(403, "share_forbidden");
  const next = revokeShareGrantInMemory(shareState, socialState, grant, opts.now || isoNow());
  return { status: 200, body: { ok: true, grant: next } };
}

export function applyShareLeaveInMemory(
  shareState: ShareMemoryState,
  socialState: SocialMemoryState,
  user: { uid: string },
  body: any,
  opts: { now?: string } = {},
): ShareOperationResult {
  const shareId = cleanPortalText(body?.shareId, 120);
  const grant = shareId ? shareState.grants.get(shareId) : null;
  if (!grant) return shareFailure(404, "share_not_found");
  if (grant.ownerUid === user.uid) return shareFailure(400, "owner_cannot_leave_share");
  if (!grant.audience.uids.includes(user.uid)) return shareFailure(403, "share_forbidden");
  const now = opts.now || isoNow();
  const previousRecipients = [...grant.audience.uids];
  const remaining = previousRecipients.filter((uid) => uid !== user.uid);
  setShareOfferStatusInMemory(shareState, socialState, shareId, user.uid, "declined", now);
  if (!remaining.length) {
    const revoked = revokeShareGrantInMemory(shareState, socialState, grant, now);
    return { status: 200, body: { ok: true, grant: revoked, revoked: true } };
  }
  const nextRev = grant.rev + 1;
  const next: ShareGrantRecord = {
    ...grant,
    audience: { ...grant.audience, uids: remaining },
    rev: nextRev,
    updatedAt: now,
  };
  shareState.grants.set(shareId, next);
  for (const record of shareEventRecordsForGrant(shareState, shareId)) {
    const nextRecipients = record.recipientUids.filter((uid) => uid !== user.uid);
    shareState.events.set(record.id, { ...record, recipientUids: nextRecipients, rev: nextRev, updatedAt: now });
    writeShareTombstoneInMemory(shareState, grant, record.event.id, [user.uid], now, nextRev);
  }
  return { status: 200, body: { ok: true, grant: next, revoked: false } };
}

export function applyShareRespondInMemory(
  shareState: ShareMemoryState,
  socialState: SocialMemoryState,
  user: { uid: string },
  body: any,
  opts: { now?: string } = {},
): ShareOperationResult {
  const shareId = cleanPortalText(body?.shareId, 120);
  const action = body?.action === "accept" || body?.response === "accept"
    ? "accept"
    : body?.action === "decline" || body?.response === "decline"
      ? "decline"
      : "";
  const grant = shareId ? shareState.grants.get(shareId) : null;
  if (!shareId || !action) return shareFailure(400, "invalid_share_response");
  if (!grant) return shareFailure(404, "share_not_found");
  if (!grant.audience.uids.includes(user.uid)) return shareFailure(403, "share_forbidden");
  const now = opts.now || isoNow();
  if (action === "decline") {
    setShareOfferStatusInMemory(shareState, socialState, shareId, user.uid, "declined", now);
    return applyShareLeaveInMemory(shareState, socialState, user, { shareId }, { now });
  }
  setShareOfferStatusInMemory(shareState, socialState, shareId, user.uid, "accepted", now);
  for (const record of shareEventRecordsForGrant(shareState, shareId)) {
    const recipientUids = [...new Set([...record.recipientUids, user.uid])].filter(Boolean);
    shareState.events.set(record.id, { ...record, recipientUids, updatedAt: now, rev: grant.rev + 1 });
    shareState.tombstones.delete(record.id);
  }
  return { status: 200, body: { ok: true, grant } };
}

export function applyShareReprojectInMemory(
  shareState: ShareMemoryState,
  user: { uid: string; tier?: ServerTier },
  body: any,
  config: SharingConfig = DEFAULT_SHARING_CONFIG,
  opts: { now?: string; nowMs?: number; skipDebounce?: boolean } = {},
): ShareOperationResult {
  const events = Array.isArray(body?.events) ? body.events.slice(0, 5000) as SchedEvent[] : null;
  if (!events) return shareFailure(400, "invalid_events");
  if (Array.isArray(body?.events) && body.events.length > 5000) return shareFailure(400, "too_many_events");
  const nowMs = opts.nowMs ?? Date.now();
  if (!opts.skipDebounce) {
    const previous = shareState.debounce.get(user.uid);
    if (previous != null && nowMs - previous < 2000) {
      return { status: 200, body: { ok: true, debounced: true, reprojected: [] } };
    }
    shareState.debounce.set(user.uid, nowMs);
  }
  const shareId = cleanPortalText(body?.shareId, 120);
  let grants: ShareGrantRecord[];
  if (shareId) {
    const grant = shareState.grants.get(shareId);
    if (!grant) return shareFailure(404, "share_not_found");
    if (grant.ownerUid !== user.uid) return shareFailure(403, "share_forbidden");
    grants = grant.status === "active" ? [grant] : [];
  } else if (body?.all === true) {
    grants = [...shareState.grants.values()].filter((grant) => grant.ownerUid === user.uid && grant.status === "active" && grant.autoSync);
  } else {
    return shareFailure(400, "invalid_reproject_request");
  }
  const reprojected = grants.map((grant) => reprojectShareGrantInMemory(shareState, grant, events, shareLimits(config), opts.now || isoNow()));
  return { status: 200, body: { ok: true, reprojected } };
}

export function applyShareMutateInMemory(
  shareState: ShareMemoryState,
  socialState: SocialMemoryState,
  user: { uid: string; tier?: ServerTier },
  body: any,
  config: SharingConfig = DEFAULT_SHARING_CONFIG,
  opts: { now?: string; ownerEvents?: SchedEvent[] } = {},
): ShareOperationResult {
  const input = normalizeShareMutateInput(body);
  if (!input.ok) return shareFailure(input.status, input.error);
  const grant = shareState.grants.get(input.shareId);
  if (!grant || grant.status !== "active") return shareFailure(410, "share_revoked");
  if (!grant.audience.uids.includes(user.uid)) return shareFailure(403, "not_recipient");
  if (!shareRecipientHasAcceptedInMemory(shareState, input.shareId, user.uid)) return shareFailure(403, "not_recipient");
  if (isSharePairBlocked(socialState, grant.ownerUid, user.uid)) return shareFailure(410, "share_revoked");
  if (input.op === "edit" && !grant.permissions.edit) return shareFailure(403, "permission_denied");
  if (input.op === "delete" && !grant.permissions.del) return shareFailure(403, "permission_denied");
  const shareRecord = shareState.events.get(shareEventDocId(input.shareId, input.eventId));
  if (!shareRecord || shareRecord.ownerUid !== grant.ownerUid || !shareRecord.recipientUids.includes(user.uid)) {
    return shareFailure(409, "event_not_in_share");
  }
  const sanitized = input.op === "edit" ? sanitizeSharedEventPatch(body?.patch, grant.filter) : { ok: true as const, patch: {}, patchKeys: [] };
  if (!sanitized.ok) return shareFailure(sanitized.status, sanitized.error);
  const ownerEvents = Array.isArray(opts.ownerEvents)
    ? opts.ownerEvents
    : Array.isArray(body?.ownerEvents)
      ? body.ownerEvents as SchedEvent[]
      : Array.isArray(body?.events)
        ? body.events as SchedEvent[]
        : shareState.ownerEvents.get(grant.ownerUid) || [];
  const mutation = applySharedEventMutationToOwnerEvents(ownerEvents, input.eventId, input.op, sanitized.patch);
  if (!mutation.ok) return shareFailure(409, mutation.error);
  shareState.ownerEvents.set(grant.ownerUid, mutation.events);
  if (mutation.deleted) {
    shareState.ownerDeleted.set(grant.ownerUid, {
      ...(shareState.ownerDeleted.get(grant.ownerUid) || {}),
      ...mutation.deleted,
    });
  } else {
    const deleted = { ...(shareState.ownerDeleted.get(grant.ownerUid) || {}) };
    delete deleted[`id:${input.eventId}`];
    shareState.ownerDeleted.set(grant.ownerUid, deleted);
  }
  const now = opts.now || isoNow();
  writeShareAuditInMemory(shareState, {
    shareId: input.shareId,
    actorUid: user.uid,
    ownerUid: grant.ownerUid,
    eventId: input.eventId,
    op: input.op,
    at: now,
    patchKeys: sanitized.patchKeys,
  });
  const reprojected = reprojectShareGrantInMemory(shareState, grant, mutation.events, shareLimits(config), now);
  const recipientsToNotify = new Set([grant.ownerUid, ...acceptedShareRecipientUidsInMemory(shareState, input.shareId)]);
  recipientsToNotify.delete(user.uid);
  for (const uid of recipientsToNotify) bumpShareInboxInMemory(socialState, uid, "shareUpdates", 1, now);
  return {
    status: 200,
    body: {
      ok: true,
      shareId: input.shareId,
      eventId: input.eventId,
      op: input.op,
      patchKeys: sanitized.patchKeys,
      ownerEvents: mutation.events,
      deleted: { events: shareState.ownerDeleted.get(grant.ownerUid) || {} },
      reprojected,
    },
  };
}

function receivedGrantSummaryInMemory(
  shareState: ShareMemoryState,
  socialState: SocialMemoryState,
  grant: ShareGrantRecord,
  recipientUid: string,
): ShareGrantSummaryWithFilter {
  const offer = shareState.offers.get(shareOfferId(grant.shareId, recipientUid));
  return {
    ...shareGrantSummaryInMemory(grant, socialState),
    offerStatus: offer?.status ?? "pending",
  };
}

export function listSharesMineInMemory(shareState: ShareMemoryState, socialState: SocialMemoryState, uid: string): { owned: ShareGrantSummaryWithFilter[]; received: ShareGrantSummaryWithFilter[] } {
  const clean = cleanUid(uid);
  const grants = [...shareState.grants.values()];
  return {
    owned: grants
      .filter((grant) => grant.ownerUid === clean)
      .map((grant) => shareGrantSummaryInMemory(grant, socialState)),
    received: grants
      .filter((grant) => grant.status === "active" && grant.audience.uids.includes(clean))
      .map((grant) => receivedGrantSummaryInMemory(shareState, socialState, grant, clean)),
  };
}

const CHAT_REACTIONS = new Set(["❤️", "👍", "👎", "😂", "😮", "😢", "🎉"]);
const CHAT_EDIT_WINDOW_MS = 15 * 60 * 1000;
const PROPOSAL_MAX_CHAIN_DEPTH = 5;

function chatStore(): Firestore | null {
  return socialStore();
}

function collaborationFailure(status: number, error: string, extra?: Record<string, unknown>): ShareOperationResult {
  return { status, body: { ok: false, error, ...(extra || {}) } };
}

function cleanChatText(value: unknown, max = 4000): string {
  return String(value ?? "").replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, max);
}

function cleanChatPreview(value: unknown, max = 80): string {
  return cleanChatText(value, max).replace(/\s+/g, " ");
}

function cleanNote(value: unknown, max = 300): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function nextMemoryId(prefix: string, next: number): string {
  return `${prefix}_${String(next).padStart(4, "0")}`;
}

function dmChatId(uidA: string, uidB: string): string {
  return socialPairId(uidA, uidB);
}

function groupChatId(groupId: string): string {
  return `group_${cleanPortalText(groupId, 160)}`;
}

function socialConnectionAccepted(socialState: SocialMemoryState, uidA: string, uidB: string): boolean {
  return socialState.connections.get(socialPairId(uidA, uidB))?.status === "accepted";
}

function bumpChatUnreadInMemory(socialState: SocialMemoryState, chatId: string, memberUids: string[], senderUid: string, now = isoNow()): void {
  for (const uid of memberUids) {
    if (uid === senderUid) continue;
    const previous = socialState.inbox.get(uid) || { uid, pendingRequests: 0, pendingShareOffers: 0, pendingProposals: 0, shareUpdates: 0, unreadByChat: {}, updatedAt: now };
    const unreadByChat = { ...(previous.unreadByChat || {}) };
    unreadByChat[chatId] = Math.max(0, (unreadByChat[chatId] || 0) + 1);
    socialState.inbox.set(uid, { ...previous, uid, unreadByChat, updatedAt: now });
  }
}

function clearChatUnreadInMemory(socialState: SocialMemoryState, uid: string, chatId: string, now = isoNow()): void {
  const previous = socialState.inbox.get(uid) || { uid, pendingRequests: 0, pendingShareOffers: 0, pendingProposals: 0, shareUpdates: 0, unreadByChat: {}, updatedAt: now };
  const unreadByChat = { ...(previous.unreadByChat || {}) };
  delete unreadByChat[chatId];
  socialState.inbox.set(uid, { ...previous, uid, unreadByChat, updatedAt: now });
}

function chatThreadData(record: ChatThreadRecord): Record<string, unknown> {
  return {
    chatId: record.chatId,
    kind: record.kind,
    memberUids: record.memberUids,
    memberMeta: record.memberMeta,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(record.groupId ? { groupId: record.groupId } : {}),
    ...(record.lastMessageAt ? { lastMessageAt: record.lastMessageAt } : {}),
    ...(record.lastMessagePreview ? { lastMessagePreview: record.lastMessagePreview } : {}),
    ...(record.closed ? { closed: true } : {}),
  };
}

function chatThreadFromRaw(id: string, raw: any): ChatThreadRecord {
  return {
    chatId: cleanPortalText(raw?.chatId || id, 180),
    kind: raw?.kind === "group" ? "group" : "dm",
    memberUids: uniqueCleanStrings(raw?.memberUids, 500, 160),
    memberMeta: raw?.memberMeta && typeof raw.memberMeta === "object" && !Array.isArray(raw.memberMeta) ? raw.memberMeta : {},
    createdAt: raw?.createdAt ? timestampToIso(raw.createdAt) : isoNow(),
    updatedAt: raw?.updatedAt ? timestampToIso(raw.updatedAt) : isoNow(),
    ...(raw?.groupId ? { groupId: cleanPortalText(raw.groupId, 160) } : {}),
    ...(raw?.lastMessageAt ? { lastMessageAt: timestampToIso(raw.lastMessageAt) } : {}),
    ...(raw?.lastMessagePreview ? { lastMessagePreview: cleanPortalText(raw.lastMessagePreview, 80) } : {}),
    ...(raw?.closed === true ? { closed: true } : {}),
  };
}

function chatMessageData(record: ChatMessageRecord): Record<string, unknown> {
  return {
    id: record.id,
    chatId: record.chatId,
    memberUids: record.memberUids,
    senderUid: record.senderUid,
    type: record.type,
    text: record.text,
    ts: record.ts,
    ...(record.replyToId ? { replyToId: record.replyToId } : {}),
    ...(record.replyPreview ? { replyPreview: record.replyPreview } : {}),
    ...(record.reactions ? { reactions: record.reactions } : {}),
    ...(record.deletedAt ? { deletedAt: record.deletedAt } : {}),
    ...(record.deletedForUids?.length ? { deletedForUids: record.deletedForUids } : {}),
    ...(record.editedAt ? { editedAt: record.editedAt } : {}),
    ...(record.card ? { card: record.card } : {}),
  };
}

function chatMessageFromRaw(id: string, raw: any): ChatMessageRecord {
  const type: ChatMessageType = raw?.type === "system" || raw?.type === "proposal" ? raw.type : "text";
  return {
    id: cleanPortalText(raw?.id || id, 180),
    chatId: cleanPortalText(raw?.chatId, 180),
    memberUids: uniqueCleanStrings(raw?.memberUids, 500, 160),
    senderUid: cleanUid(raw?.senderUid),
    type,
    text: cleanChatText(raw?.text, 4000),
    ts: raw?.ts ? timestampToIso(raw.ts) : isoNow(),
    ...(raw?.replyToId ? { replyToId: cleanPortalText(raw.replyToId, 180) } : {}),
    ...(raw?.replyPreview && typeof raw.replyPreview === "object" ? { replyPreview: { senderUid: cleanUid(raw.replyPreview.senderUid), text: cleanPortalText(raw.replyPreview.text, 120) } } : {}),
    ...(raw?.reactions && typeof raw.reactions === "object" && !Array.isArray(raw.reactions) ? { reactions: raw.reactions as Record<string, string> } : {}),
    ...(raw?.deletedAt ? { deletedAt: timestampToIso(raw.deletedAt) } : {}),
    ...(Array.isArray(raw?.deletedForUids) ? { deletedForUids: uniqueCleanStrings(raw.deletedForUids, 500, 160) } : {}),
    ...(raw?.editedAt ? { editedAt: timestampToIso(raw.editedAt) } : {}),
    ...(raw?.card && typeof raw.card === "object" && !Array.isArray(raw.card) ? { card: raw.card as Record<string, unknown> } : {}),
  };
}

function ensureThreadInMemory(chatState: ChatMemoryState, chatId: string, kind: ChatThreadKind, memberUids: string[], now: string, groupId?: string): ChatThreadRecord {
  const existing = chatState.threads.get(chatId);
  const memberMeta = { ...(existing?.memberMeta || {}) };
  for (const uid of memberUids) memberMeta[uid] = memberMeta[uid] || { joinedAt: now };
  const next: ChatThreadRecord = existing
    ? { ...existing, kind, memberUids: [...new Set([...existing.memberUids, ...memberUids])], memberMeta, updatedAt: now, ...(groupId ? { groupId } : {}) }
    : { chatId, kind, memberUids: [...new Set(memberUids)], memberMeta, createdAt: now, updatedAt: now, ...(groupId ? { groupId } : {}) };
  chatState.threads.set(chatId, next);
  return next;
}

function threadForChatSendInMemory(socialState: SocialMemoryState, groupState: GroupMemoryState, user: AppUser, body: any, now: string):
  | { ok: true; chatId: string; kind: ChatThreadKind; memberUids: string[]; groupId?: string; skipped?: boolean }
  | { ok: false; result: ShareOperationResult } {
  const groupId = cleanPortalText(body?.groupId, 160);
  if (groupId) {
    const group = groupState.groups.get(groupId);
    if (!group || group.disbanded) return { ok: false, result: collaborationFailure(404, "group_not_found") };
    if (!group.memberUids.includes(user.uid)) return { ok: false, result: collaborationFailure(403, "group_forbidden") };
    return { ok: true, chatId: groupChatId(groupId), kind: "group", memberUids: group.memberUids, groupId };
  }
  const toUid = cleanUid(body?.toUid);
  if (!toUid || toUid === user.uid) return { ok: false, result: collaborationFailure(400, "invalid_recipient") };
  if (!socialConnectionAccepted(socialState, user.uid, toUid)) {
    return { ok: true, chatId: dmChatId(user.uid, toUid), kind: "dm", memberUids: [user.uid, toUid], skipped: true };
  }
  return { ok: true, chatId: dmChatId(user.uid, toUid), kind: "dm", memberUids: [user.uid, toUid] };
}

export function applyChatSendInMemory(
  socialState: SocialMemoryState,
  chatState: ChatMemoryState,
  groupState: GroupMemoryState,
  user: AppUser,
  body: any,
  opts: { now?: string } = {},
): ShareOperationResult {
  const now = opts.now || isoNow();
  const text = cleanChatText(body?.text);
  if (!text) return collaborationFailure(400, "empty_message");
  const threadSpec = threadForChatSendInMemory(socialState, groupState, user, body, now);
  if (!threadSpec.ok) return threadSpec.result;
  if (threadSpec.skipped) return { status: 200, body: { ok: true, skipped: true } };
  const clientMsgId = cleanPortalText(body?.clientMsgId, 120);
  const dedupeKey = clientMsgId ? `${user.uid}:${clientMsgId}` : "";
  if (dedupeKey) {
    const existingId = chatState.clientMsgIds.get(dedupeKey);
    const existing = existingId ? chatState.messages.get(existingId) : null;
    if (existing) return { status: 200, body: { ok: true, idempotent: true, message: existing } };
  }
  let replyPreview: ChatMessageRecord["replyPreview"];
  const replyToId = cleanPortalText(body?.replyToId, 180);
  if (replyToId) {
    const reply = chatState.messages.get(replyToId);
    if (reply && reply.chatId === threadSpec.chatId && !reply.deletedAt) {
      replyPreview = { senderUid: reply.senderUid, text: cleanPortalText(reply.text, 120) };
    }
  }
  const thread = ensureThreadInMemory(chatState, threadSpec.chatId, threadSpec.kind, threadSpec.memberUids, now, threadSpec.groupId);
  const id = nextMemoryId("msg", chatState.nextId++);
  const message: ChatMessageRecord = {
    id,
    chatId: thread.chatId,
    memberUids: thread.memberUids,
    senderUid: user.uid,
    type: "text",
    text,
    ts: now,
    ...(replyToId && replyPreview ? { replyToId, replyPreview } : {}),
  };
  chatState.messages.set(id, message);
  if (dedupeKey) chatState.clientMsgIds.set(dedupeKey, id);
  chatState.threads.set(thread.chatId, { ...thread, lastMessageAt: now, lastMessagePreview: cleanChatPreview(text), updatedAt: now });
  bumpChatUnreadInMemory(socialState, thread.chatId, thread.memberUids, user.uid, now);
  return { status: 200, body: { ok: true, message, thread: chatState.threads.get(thread.chatId) } };
}

export function applyChatReactInMemory(chatState: ChatMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  const messageId = cleanPortalText(body?.messageId, 180);
  const message = messageId ? chatState.messages.get(messageId) : null;
  if (!message) return collaborationFailure(404, "message_not_found");
  if (!message.memberUids.includes(user.uid)) return collaborationFailure(403, "chat_forbidden");
  const rawEmoji = body?.emoji == null ? "" : cleanPortalText(body.emoji, 8);
  const reactions = { ...(message.reactions || {}) };
  if (!rawEmoji) delete reactions[user.uid];
  else if (CHAT_REACTIONS.has(rawEmoji) || [...rawEmoji].length <= 4) reactions[user.uid] = rawEmoji;
  else return collaborationFailure(400, "invalid_reaction");
  chatState.messages.set(messageId, { ...message, reactions, editedAt: message.editedAt, ts: message.ts });
  return { status: 200, body: { ok: true, message: chatState.messages.get(messageId), at: now } };
}

export function applyChatEditInMemory(chatState: ChatMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  const messageId = cleanPortalText(body?.messageId, 180);
  const message = messageId ? chatState.messages.get(messageId) : null;
  const text = cleanChatText(body?.text);
  if (!message) return collaborationFailure(404, "message_not_found");
  if (message.senderUid !== user.uid) return collaborationFailure(403, "message_not_owned");
  if (!text) return collaborationFailure(400, "empty_message");
  if (Date.now() - Date.parse(message.ts) > CHAT_EDIT_WINDOW_MS) return collaborationFailure(409, "edit_window_closed");
  const next = { ...message, text, editedAt: now };
  chatState.messages.set(messageId, next);
  return { status: 200, body: { ok: true, message: next } };
}

export function applyChatDeleteInMemory(chatState: ChatMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  const messageId = cleanPortalText(body?.messageId, 180);
  const scope = body?.scope === "everyone" ? "everyone" : "me";
  const message = messageId ? chatState.messages.get(messageId) : null;
  if (!message) return collaborationFailure(404, "message_not_found");
  if (!message.memberUids.includes(user.uid)) return collaborationFailure(403, "chat_forbidden");
  if (scope === "everyone") {
    if (message.senderUid !== user.uid) return collaborationFailure(403, "message_not_owned");
    if (Date.now() - Date.parse(message.ts) > CHAT_EDIT_WINDOW_MS) return collaborationFailure(409, "delete_window_closed");
    const next = { ...message, text: "", deletedAt: now };
    chatState.messages.set(messageId, next);
    return { status: 200, body: { ok: true, message: next } };
  }
  const deletedForUids = [...new Set([...(message.deletedForUids || []), user.uid])];
  const next = { ...message, deletedForUids };
  chatState.messages.set(messageId, next);
  return { status: 200, body: { ok: true, message: next } };
}

export function applyChatReadInMemory(socialState: SocialMemoryState, chatState: ChatMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  const chatId = cleanPortalText(body?.chatId, 180);
  const thread = chatId ? chatState.threads.get(chatId) : null;
  if (!thread) return collaborationFailure(404, "chat_not_found");
  if (!thread.memberUids.includes(user.uid)) return collaborationFailure(403, "chat_forbidden");
  const memberMeta = { ...thread.memberMeta, [user.uid]: { ...(thread.memberMeta[user.uid] || {}), lastReadTs: cleanPortalText(body?.ts, 64) || now } };
  chatState.threads.set(chatId, { ...thread, memberMeta, updatedAt: now });
  clearChatUnreadInMemory(socialState, user.uid, chatId, now);
  return { status: 200, body: { ok: true } };
}

export function listChatThreadsInMemory(socialState: SocialMemoryState, chatState: ChatMemoryState, uid: string): { ok: true; threads: Array<ChatThreadRecord & { profiles: SocialProfile[]; unread: number }> } {
  const clean = cleanUid(uid);
  const inbox = socialState.inbox.get(clean);
  const threads = [...chatState.threads.values()]
    .filter((thread) => thread.memberUids.includes(clean))
    .sort((a, b) => String(b.lastMessageAt || b.updatedAt).localeCompare(String(a.lastMessageAt || a.updatedAt)))
    .map((thread) => ({
      ...thread,
      profiles: thread.memberUids.filter((memberUid) => memberUid !== clean).map((memberUid) => socialProfileForState(socialState, memberUid)),
      unread: inbox?.unreadByChat?.[thread.chatId] || 0,
    }));
  return { ok: true, threads };
}

const CHAT_MESSAGES_PAGE_SIZE = 50;

/** Message history for one thread — the read side the UI actually renders.
 * Membership-gated (403 for non-participants, indistinguishable from an
 * unknown chatId so a stranger can't probe which chatIds exist), newest-first,
 * with `before` cursor pagination. Messages the caller deleted "for me" are
 * dropped; messages deleted "for everyone" stay as text-blanked ghosts so the
 * thread shape (reply chains, day grouping) doesn't shift under other members. */
export function listChatMessagesInMemory(chatState: ChatMemoryState, user: AppUser, query: { chatId?: unknown; before?: unknown; limit?: unknown }): ShareOperationResult {
  const chatId = cleanPortalText(query?.chatId, 180);
  const thread = chatId ? chatState.threads.get(chatId) : null;
  if (!thread || !thread.memberUids.includes(user.uid)) return collaborationFailure(404, "chat_not_found");
  const before = cleanPortalText(query?.before, 40);
  const limit = Math.max(1, Math.min(100, Math.floor(Number(query?.limit)) || CHAT_MESSAGES_PAGE_SIZE));
  const all = [...chatState.messages.values()]
    .filter((m) => m.chatId === chatId && !(m.deletedForUids || []).includes(user.uid))
    .sort((a, b) => b.ts.localeCompare(a.ts));
  const fromIdx = before ? Math.max(0, all.findIndex((m) => m.id === before) + 1) : 0;
  const withinCursor = before ? all.slice(fromIdx) : all;
  const page = withinCursor.slice(0, limit);
  return { status: 200, body: { ok: true, messages: page, hasMore: withinCursor.length > limit, thread } };
}

function proposalTime(raw: any): ProposalTime | null {
  const date = cleanPortalText(raw?.date, 20);
  const start = cleanPortalText(raw?.start, 8);
  const end = cleanPortalText(raw?.end, 8);
  return isIsoDateText(date) && isClockTimeText(start) && isClockTimeText(end) && end > start ? { date, start, end } : null;
}

function proposalExpired(record: ShareProposalRecord, nowMs = Date.now()): boolean {
  return record.status === "pending" && Date.parse(record.expiresAt) <= nowMs;
}

function proposalEventCurrentFromProjection(record: ShareEventRecord): ProposalTime | null {
  const event = record.event as Record<string, unknown>;
  return proposalTime({ date: event.date, start: event.start, end: event.end });
}

function participantCanSeeShare(shareState: ShareMemoryState, socialState: SocialMemoryState, shareId: string, uid: string): boolean {
  const grant = shareState.grants.get(shareId);
  if (!grant || grant.status !== "active") return false;
  if (grant.ownerUid === uid) return true;
  if (!grant.audience.uids.includes(uid) || !shareRecipientHasAcceptedInMemory(shareState, shareId, uid)) return false;
  // A block must sever proposals exactly like it severs mutate/chat — otherwise
  // two blocked parties could still coordinate a reschedule through this path.
  return !isSharePairBlocked(socialState, grant.ownerUid, uid);
}

export function applyShareProposeInMemory(
  shareState: ShareMemoryState,
  socialState: SocialMemoryState,
  proposalState: ProposalMemoryState,
  chatState: ChatMemoryState,
  user: AppUser,
  body: any,
  opts: { now?: string } = {},
): ShareOperationResult {
  const now = opts.now || isoNow();
  const shareId = cleanPortalText(body?.shareId, 120);
  const eventId = cleanPortalText(body?.eventId, 160);
  const grant = shareId ? shareState.grants.get(shareId) : null;
  if (!grant || grant.status !== "active") return collaborationFailure(404, "share_not_found");
  if (!participantCanSeeShare(shareState, socialState, shareId, user.uid)) return collaborationFailure(403, "share_forbidden");
  const record = shareState.events.get(shareEventDocId(shareId, eventId));
  const current = record ? proposalEventCurrentFromProjection(record) : null;
  if (!current) return collaborationFailure(409, "event_not_in_share");
  const proposed = proposalTime(body?.proposed);
  if (!proposed) return collaborationFailure(400, "invalid_proposal_time");
  if (current.date === proposed.date && current.start === proposed.start && current.end === proposed.end) {
    return collaborationFailure(400, "proposal_unchanged");
  }
  const counterOfPid = cleanPortalText(body?.counterOfPid, 160);
  const parent = counterOfPid ? proposalState.proposals.get(counterOfPid) : null;
  if (counterOfPid && (!parent || parent.shareId !== shareId || parent.status !== "pending")) return collaborationFailure(404, "proposal_not_found");
  const chainDepth = (parent?.chainDepth || 0) + (parent ? 1 : 0);
  if (chainDepth > PROPOSAL_MAX_CHAIN_DEPTH) return collaborationFailure(400, "chain_too_deep");
  const accepted = acceptedShareRecipientUidsInMemory(shareState, shareId);
  const toUid = cleanUid(body?.toUid) || (user.uid === grant.ownerUid ? accepted[0] : grant.ownerUid);
  if (!toUid || ![grant.ownerUid, ...accepted].includes(toUid) || toUid === user.uid) return collaborationFailure(400, "invalid_counterparty");
  // participantCanSeeShare() short-circuits true for the owner without checking
  // blocks (an owner always "can see" their own share) — so a block must be
  // re-checked here against the specific counterparty, or an owner could still
  // send reschedule proposals (and the chat pings that come with them) to a
  // recipient who has since blocked them. Same "block severs everything" rule
  // as respond/mutate/chat, just applied to the direction that bypass misses.
  if (isSharePairBlocked(socialState, user.uid, toUid)) return collaborationFailure(403, "share_forbidden");
  const id = nextMemoryId("prop", proposalState.nextId++);
  const expiresAt = new Date(Date.parse(now) + 14 * 24 * 60 * 60 * 1000).toISOString();
  const proposal: ShareProposalRecord = {
    id,
    shareId,
    eventId,
    ownerUid: grant.ownerUid,
    fromUid: user.uid,
    toUid,
    participantUids: [...new Set([grant.ownerUid, ...accepted])],
    current,
    proposed,
    ...(cleanNote(body?.note) ? { note: cleanNote(body.note) } : {}),
    status: "pending",
    ...(counterOfPid ? { counterOfPid } : {}),
    chainDepth,
    ts: now,
    expiresAt,
  };
  if (parent) proposalState.proposals.set(parent.id, { ...parent, status: "countered", resolvedByUid: user.uid });
  proposalState.proposals.set(id, proposal);
  bumpShareInboxInMemory(socialState, toUid, "pendingProposals", 1, now);
  const chatResult = applyChatSendInMemory(socialState, chatState, groupMemory, { ...user }, {
    toUid: toUid === grant.ownerUid ? grant.ownerUid : toUid,
    text: `Proposed a new time for ${eventId}`,
    clientMsgId: `proposal:${id}`,
  }, { now });
  const message = chatResult.body?.message as ChatMessageRecord | undefined;
  if (message) {
    chatState.messages.set(message.id, {
      ...message,
      type: "proposal",
      card: { proposalId: id, shareId, eventId, current, proposed, note: proposal.note, status: proposal.status, fromUid: user.uid, toUid },
    });
  }
  return { status: 200, body: { ok: true, proposal } };
}

function updateProposalCardStatus(chatState: ChatMemoryState, proposalId: string, status: string): void {
  for (const [id, message] of chatState.messages) {
    if (message.type === "proposal" && (message.card as { proposalId?: string } | undefined)?.proposalId === proposalId) {
      chatState.messages.set(id, { ...message, card: { ...message.card, status } });
    }
  }
}

export function applyShareProposalRespondInMemory(
  shareState: ShareMemoryState,
  socialState: SocialMemoryState,
  proposalState: ProposalMemoryState,
  chatState: ChatMemoryState,
  user: AppUser,
  body: any,
  config: SharingConfig = DEFAULT_SHARING_CONFIG,
  opts: { now?: string } = {},
): ShareOperationResult {
  const now = opts.now || isoNow();
  const pid = cleanPortalText(body?.pid || body?.proposalId, 160);
  const action = body?.action === "accept" ? "accept" : body?.action === "decline" ? "decline" : "";
  const proposal = pid ? proposalState.proposals.get(pid) : null;
  if (!proposal) return collaborationFailure(404, "proposal_not_found");
  if (proposalExpired(proposal)) {
    proposalState.proposals.set(pid, { ...proposal, status: "expired" });
    updateProposalCardStatus(chatState, pid, "expired");
    return collaborationFailure(410, "proposal_expired");
  }
  if (proposal.status !== "pending") return collaborationFailure(409, "proposal_not_pending");
  if (proposal.toUid !== user.uid) return collaborationFailure(403, "proposal_forbidden");
  // A block after the proposal was sent must void it rather than let either side
  // act on it — same "block severs everything" rule as chat/mutate. Reuses the
  // existing "not pending" shape so it isn't distinguishable as block-specific.
  const proposalCounterpartyUid = proposal.fromUid === user.uid ? proposal.toUid : proposal.fromUid;
  if (isSharePairBlocked(socialState, user.uid, proposalCounterpartyUid)) {
    proposalState.proposals.set(pid, { ...proposal, status: "void", resolvedByUid: user.uid });
    bumpShareInboxInMemory(socialState, user.uid, "pendingProposals", -1, now);
    return collaborationFailure(409, "proposal_not_pending");
  }
  if (action === "decline") {
    proposalState.proposals.set(pid, { ...proposal, status: "declined", resolvedByUid: user.uid });
    bumpShareInboxInMemory(socialState, user.uid, "pendingProposals", -1, now);
    updateProposalCardStatus(chatState, pid, "declined");
    return { status: 200, body: { ok: true, proposal: proposalState.proposals.get(pid) } };
  }
  if (action !== "accept") return collaborationFailure(400, "invalid_proposal_action");
  const ownerEvents = shareState.ownerEvents.get(proposal.ownerUid) || [];
  const currentEvent = ownerEvents.find((event) => event.id === proposal.eventId);
  if (!currentEvent || currentEvent.date !== proposal.current.date || currentEvent.start !== proposal.current.start || currentEvent.end !== proposal.current.end) {
    proposalState.proposals.set(pid, { ...proposal, status: "void", resolvedByUid: user.uid });
    bumpShareInboxInMemory(socialState, user.uid, "pendingProposals", -1, now);
    updateProposalCardStatus(chatState, pid, "void");
    return collaborationFailure(409, "event_changed", { proposal: proposalState.proposals.get(pid) });
  }
  const mutation = applySharedEventMutationToOwnerEvents(ownerEvents, proposal.eventId, "edit", proposal.proposed);
  if (!mutation.ok) return collaborationFailure(409, "event_changed");
  shareState.ownerEvents.set(proposal.ownerUid, mutation.events);
  const grant = shareState.grants.get(proposal.shareId);
  if (grant) reprojectShareGrantInMemory(shareState, grant, mutation.events, shareLimits(config), now);
  proposalState.proposals.set(pid, { ...proposal, status: "accepted", resolvedByUid: user.uid });
  bumpShareInboxInMemory(socialState, user.uid, "pendingProposals", -1, now);
  updateProposalCardStatus(chatState, pid, "accepted");
  return { status: 200, body: { ok: true, proposal: proposalState.proposals.get(pid), ownerEvents: mutation.events } };
}

// ── Planner-in-chat (Pro) ────────────────────────────────────────────────────
// A Pro user can ask the planner, inside a DM, to coordinate the two calendars.
// The AI brain produces a set of proposed time changes to EXISTING shared events
// (in either direction); this router turns each into a real, confirm-gated
// reschedule proposal — it never writes to anyone's calendar directly. So the
// only new trust surface over the already-audited proposal system is "the AI
// chose these targets/times", and every one still has to be accepted by the
// person whose calendar it touches. Safe by construction.
const PLANNER_CHAT_MAX_PROPOSALS = 8;

/** Every event visible BETWEEN two users, in either share direction — the
 *  candidate set the planner is allowed to coordinate. Owner-accepted only. */
export function sharedEventsForPairInMemory(shareState: ShareMemoryState, uidA: string, uidB: string): Array<{ shareId: string; ownerUid: string; event: ProjectedEvent }> {
  const out: Array<{ shareId: string; ownerUid: string; event: ProjectedEvent }> = [];
  for (const grant of shareState.grants.values()) {
    if (grant.status !== "active") continue;
    const other = grant.ownerUid === uidA ? uidB : grant.ownerUid === uidB ? uidA : null;
    if (!other || !grant.audience.uids.includes(other)) continue;
    if (!shareRecipientHasAcceptedInMemory(shareState, grant.shareId, other)) continue;
    for (const record of shareEventRecordsForGrant(shareState, grant.shareId)) {
      if (!record.recipientUids.includes(other)) continue;
      out.push({ shareId: grant.shareId, ownerUid: grant.ownerUid, event: record.event });
    }
  }
  return out;
}

export function applyChatPlannerResultInMemory(
  shareState: ShareMemoryState,
  socialState: SocialMemoryState,
  proposalState: ProposalMemoryState,
  chatState: ChatMemoryState,
  user: AppUser,
  input: { chatId?: unknown; reply?: unknown; proposals?: unknown },
  opts: { now?: string } = {},
): ShareOperationResult {
  const now = opts.now || isoNow();
  const chatId = cleanPortalText(input?.chatId, 180);
  const thread = chatId ? chatState.threads.get(chatId) : null;
  if (!thread || !thread.memberUids.includes(user.uid)) return collaborationFailure(404, "chat_not_found");
  // v1 is 1:1 coordination only — group planner-in-chat would need every member
  // to be a share participant of every touched event, a much larger surface.
  if (thread.kind !== "dm") return collaborationFailure(400, "planner_dm_only");
  const reply = cleanNote(input?.reply, 600);
  const rawProposals = Array.isArray(input?.proposals) ? input.proposals.slice(0, PLANNER_CHAT_MAX_PROPOSALS) : [];

  const createdProposals: ShareProposalRecord[] = [];
  const skipped: Array<{ shareId: string; eventId: string; error: string }> = [];
  // Each proposal is stamped 1ms after the last so they render in order BELOW the
  // planner summary card (which keeps the earliest ts). applyShareProposeInMemory
  // enforces every real check (participant, block, event-in-share, chain depth).
  let clock = Date.parse(now);
  for (const raw of rawProposals) {
    clock += 1;
    const result = applyShareProposeInMemory(shareState, socialState, proposalState, chatState, user, {
      shareId: (raw as any)?.shareId,
      eventId: (raw as any)?.eventId,
      proposed: (raw as any)?.proposed,
      note: (raw as any)?.note,
    }, { now: new Date(clock).toISOString() });
    if (result.status === 200 && result.body?.proposal) createdProposals.push(result.body.proposal as ShareProposalRecord);
    else skipped.push({ shareId: cleanPortalText((raw as any)?.shareId, 120), eventId: cleanPortalText((raw as any)?.eventId, 160), error: String(result.body?.error || "invalid") });
  }

  const summaryId = nextMemoryId("msg", chatState.nextId++);
  const summaryText = reply || "Here's a plan to coordinate your schedules.";
  const summaryMessage: ChatMessageRecord = {
    id: summaryId,
    chatId: thread.chatId,
    memberUids: thread.memberUids,
    senderUid: user.uid,
    type: "planner",
    text: summaryText,
    ts: now,
    card: { kind: "planner", proposalIds: createdProposals.map((p) => p.id), created: createdProposals.length, skipped: skipped.length },
  };
  chatState.messages.set(summaryId, summaryMessage);
  const lastTs = createdProposals.length ? new Date(clock).toISOString() : now;
  chatState.threads.set(thread.chatId, { ...thread, lastMessageAt: lastTs, lastMessagePreview: cleanChatPreview(summaryText), updatedAt: lastTs });
  bumpChatUnreadInMemory(socialState, thread.chatId, thread.memberUids, user.uid, now);

  return { status: 200, body: { ok: true, reply: summaryText, message: summaryMessage, proposals: createdProposals, skipped } };
}

function cleanGroupName(value: unknown): string {
  return cleanPortalText(value, 40).replace(/\s+/g, " ").trim();
}

function groupCreateAllowed(tier: ServerTier): boolean {
  return tier === "plus" || tier === "pro";
}

export function applyGroupCreateInMemory(groupState: GroupMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  if (!groupCreateAllowed(user.tier)) return { status: 403, body: { ok: false, error: "upgrade_required", tier: "plus" } };
  const name = cleanGroupName(body?.name) || "Group";
  const groupId = nextMemoryId("group", groupState.nextId++);
  const group: ShareGroupRecord = {
    groupId,
    name,
    ownerUid: user.uid,
    memberUids: [user.uid],
    memberMeta: { [user.uid]: { role: "owner", joinedAt: now } },
    createdAt: now,
    updatedAt: now,
  };
  groupState.groups.set(groupId, group);
  return { status: 200, body: { ok: true, group } };
}

export function applyGroupInviteInMemory(groupState: GroupMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  const groupId = cleanPortalText(body?.groupId, 160);
  const group = groupId ? groupState.groups.get(groupId) : null;
  if (!group || group.disbanded) return collaborationFailure(404, "group_not_found");
  if (group.ownerUid !== user.uid) return collaborationFailure(403, "group_forbidden");
  const token = randomBytes(18).toString("base64url");
  const maxUses = Math.max(1, Math.min(50, Math.floor(Number(body?.maxUses) || 25)));
  const invite: GroupInviteRecord = {
    token,
    groupId,
    createdBy: user.uid,
    expiresAt: new Date(Date.parse(now) + 7 * 24 * 60 * 60 * 1000).toISOString(),
    maxUses,
    uses: 0,
    createdAt: now,
  };
  groupState.invites.set(token, invite);
  return { status: 200, body: { ok: true, invite, url: `https://getfasti.com/g/${token}` } };
}

export function previewGroupInviteInMemory(groupState: GroupMemoryState, socialState: SocialMemoryState, tokenOrUrl: unknown): ShareOperationResult {
  const token = cleanPortalText(tokenOrUrl, 500).split("/").filter(Boolean).pop() || "";
  const invite = token ? groupState.invites.get(token) : null;
  if (!invite || invite.revoked || Date.parse(invite.expiresAt) <= Date.now() || invite.uses >= invite.maxUses) return collaborationFailure(410, "invite_unavailable");
  const group = groupState.groups.get(invite.groupId);
  if (!group || group.disbanded) return collaborationFailure(410, "invite_unavailable");
  const owner = socialProfileForState(socialState, group.ownerUid);
  const firstName = cleanPortalText(owner.displayName.split(/\s+/)[0] || "Someone", 40);
  return {
    status: 200,
    body: {
      ok: true,
      groupName: group.name,
      ownerName: firstName,
      memberCount: group.memberUids.length,
      usesLeft: Math.max(0, invite.maxUses - invite.uses),
      expiresAt: invite.expiresAt,
    },
  };
}

function addGroupMemberToSharesInMemory(shareState: ShareMemoryState, groupId: string, uid: string, now: string): void {
  for (const grant of shareState.grants.values()) {
    if (grant.status !== "active" || grant.audience.type !== "group" || grant.audience.groupId !== groupId) continue;
    if (!grant.audience.uids.includes(uid)) {
      grant.audience = { ...grant.audience, uids: [...grant.audience.uids, uid] };
      grant.updatedAt = now;
      shareState.grants.set(grant.shareId, grant);
    }
    setShareOfferStatusInMemory(shareState, socialMemory, grant.shareId, uid, "accepted", now);
    for (const record of shareEventRecordsForGrant(shareState, grant.shareId)) {
      shareState.events.set(record.id, { ...record, recipientUids: [...new Set([...record.recipientUids, uid])], updatedAt: now });
    }
  }
}

function removeGroupMemberFromSharesInMemory(shareState: ShareMemoryState, groupId: string, uid: string, now: string): void {
  for (const grant of shareState.grants.values()) {
    if (grant.audience.type !== "group" || grant.audience.groupId !== groupId) continue;
    grant.audience = { ...grant.audience, uids: grant.audience.uids.filter((memberUid) => memberUid !== uid) };
    grant.updatedAt = now;
    shareState.grants.set(grant.shareId, grant);
    setShareOfferStatusInMemory(shareState, socialMemory, grant.shareId, uid, "declined", now);
    for (const record of shareEventRecordsForGrant(shareState, grant.shareId)) {
      shareState.events.set(record.id, { ...record, recipientUids: record.recipientUids.filter((memberUid) => memberUid !== uid), updatedAt: now });
      writeShareTombstoneInMemory(shareState, grant, record.event.id, [uid], now, grant.rev + 1);
    }
  }
}

export function applyGroupJoinInMemory(groupState: GroupMemoryState, shareState: ShareMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  const tokenOrCode = cleanPortalText(body?.token || body?.url, 500).split("/").filter(Boolean).pop() || "";
  const invite = tokenOrCode ? groupState.invites.get(tokenOrCode) : null;
  if (!invite || invite.revoked || Date.parse(invite.expiresAt) <= Date.now()) return collaborationFailure(410, "invite_unavailable");
  if (invite.uses >= invite.maxUses) return collaborationFailure(410, "invite_full");
  const group = groupState.groups.get(invite.groupId);
  if (!group || group.disbanded) return collaborationFailure(404, "group_not_found");
  if (!group.memberUids.includes(user.uid)) {
    const nextMembers = [...group.memberUids, user.uid];
    groupState.groups.set(group.groupId, {
      ...group,
      memberUids: nextMembers,
      memberMeta: { ...group.memberMeta, [user.uid]: { role: "member", joinedAt: now } },
      updatedAt: now,
    });
    addGroupMemberToSharesInMemory(shareState, group.groupId, user.uid, now);
  }
  groupState.invites.set(invite.token, { ...invite, uses: invite.uses + 1 });
  return { status: 200, body: { ok: true, group: groupState.groups.get(group.groupId) } };
}

export function applyGroupLeaveInMemory(groupState: GroupMemoryState, shareState: ShareMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  const groupId = cleanPortalText(body?.groupId, 160);
  const group = groupId ? groupState.groups.get(groupId) : null;
  if (!group) return collaborationFailure(404, "group_not_found");
  if (!group.memberUids.includes(user.uid)) return collaborationFailure(403, "group_forbidden");
  if (group.ownerUid === user.uid && group.memberUids.length > 1) return collaborationFailure(400, "owner_cannot_leave_group");
  const memberUids = group.memberUids.filter((uid) => uid !== user.uid);
  const memberMeta = { ...group.memberMeta };
  delete memberMeta[user.uid];
  groupState.groups.set(groupId, { ...group, memberUids, memberMeta, updatedAt: now, ...(memberUids.length ? {} : { disbanded: true }) });
  removeGroupMemberFromSharesInMemory(shareState, groupId, user.uid, now);
  return { status: 200, body: { ok: true, group: groupState.groups.get(groupId) } };
}

export function applyGroupKickInMemory(groupState: GroupMemoryState, shareState: ShareMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  const groupId = cleanPortalText(body?.groupId, 160);
  const targetUid = cleanUid(body?.uid);
  const group = groupId ? groupState.groups.get(groupId) : null;
  if (!group || !targetUid) return collaborationFailure(404, "group_not_found");
  if (group.ownerUid !== user.uid) return collaborationFailure(403, "group_forbidden");
  if (targetUid === group.ownerUid) return collaborationFailure(400, "owner_cannot_be_kicked");
  const memberUids = group.memberUids.filter((uid) => uid !== targetUid);
  const memberMeta = { ...group.memberMeta };
  delete memberMeta[targetUid];
  groupState.groups.set(groupId, { ...group, memberUids, memberMeta, updatedAt: now });
  removeGroupMemberFromSharesInMemory(shareState, groupId, targetUid, now);
  return { status: 200, body: { ok: true, group: groupState.groups.get(groupId) } };
}

export function applyGroupDisbandInMemory(groupState: GroupMemoryState, shareState: ShareMemoryState, socialState: SocialMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  const groupId = cleanPortalText(body?.groupId, 160);
  const group = groupId ? groupState.groups.get(groupId) : null;
  if (!group) return collaborationFailure(404, "group_not_found");
  if (group.ownerUid !== user.uid) return collaborationFailure(403, "group_forbidden");
  groupState.groups.set(groupId, { ...group, disbanded: true, updatedAt: now });
  for (const grant of [...shareState.grants.values()]) {
    if (grant.audience.type === "group" && grant.audience.groupId === groupId) revokeShareGrantInMemory(shareState, socialState, grant, now);
  }
  return { status: 200, body: { ok: true, group: groupState.groups.get(groupId) } };
}

export function listMyGroupsInMemory(groupState: GroupMemoryState, socialState: SocialMemoryState, uid: string): ShareOperationResult {
  const groups = [...groupState.groups.values()]
    .filter((group) => !group.disbanded && group.memberUids.includes(uid))
    .map((group) => ({
      groupId: group.groupId,
      name: group.name,
      ownerUid: group.ownerUid,
      isOwner: group.ownerUid === uid,
      createdAt: group.createdAt,
      members: group.memberUids.map((memberUid) => ({
        uid: memberUid,
        profile: socialProfileForState(socialState, memberUid),
        role: group.memberMeta[memberUid]?.role || "member",
      })),
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { status: 200, body: { ok: true, groups } };
}

function safeIcsText(value: unknown): string {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;").slice(0, 500);
}

function compactDate(date: string): string {
  return date.replace(/-/g, "");
}

function addDaysDateOnly(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime())) return date;
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function foldIcsLine(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 75) {
    out.push(rest.slice(0, 75));
    rest = ` ${rest.slice(75)}`;
  }
  out.push(rest);
  return out.join("\r\n");
}

export function buildShareIcs(events: ProjectedEvent[], opts: { calendarName?: string } = {}): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Fasti//Shared Schedule//EN",
    `X-WR-CALNAME:${safeIcsText(opts.calendarName || "Fasti shared schedule")}`,
  ];
  for (const event of events.slice(0, 2000)) {
    const id = cleanPortalText(event.id, 160);
    const title = safeIcsText(event.title || "Event");
    const date = cleanPortalText(event.date, 20);
    if (!id || !isIsoDateText(date)) continue;
    lines.push("BEGIN:VEVENT", `UID:${safeIcsText(id)}@getfasti.com`, `SUMMARY:${title}`);
    if (event.allDay === true) {
      lines.push(`DTSTART;VALUE=DATE:${compactDate(date)}`, `DTEND;VALUE=DATE:${compactDate(addDaysDateOnly(date, 1))}`);
    } else {
      const start = isClockTimeText(event.start) ? String(event.start) : "09:00";
      const end = isClockTimeText(event.end) ? String(event.end) : "10:00";
      lines.push(`DTSTART:${compactDate(date)}T${start.replace(":", "")}00`, `DTEND:${compactDate(date)}T${end.replace(":", "")}00`);
    }
    if (event.cancelled === true) lines.push("STATUS:CANCELLED");
    if (event.recurrence && event.recurrence !== "none") {
      const rec = String(event.recurrence).toUpperCase();
      const freq = rec === "BIWEEKLY" ? "WEEKLY" : rec;
      const interval = rec === "BIWEEKLY" ? 2 : Math.max(1, Math.floor(Number(event.recurrenceStepDays) || 1));
      const parts = [`FREQ=${freq}`, ...(interval > 1 ? [`INTERVAL=${interval}`] : [])];
      if (isIsoDateText(event.recurrenceEnd)) parts.push(`UNTIL=${compactDate(String(event.recurrenceEnd))}T235959`);
      lines.push(`RRULE:${parts.join(";")}`);
    }
    if (Array.isArray(event.exDates)) {
      for (const dateValue of event.exDates.filter((value) => isIsoDateText(value))) lines.push(`EXDATE;VALUE=DATE:${compactDate(String(dateValue))}`);
    }
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

function nextClaimCode(existing: Iterable<ShareLinkRecord>): string {
  const used = new Set([...existing].map((record) => record.claimCode));
  for (let i = 0; i < 20; i++) {
    const code = randomBytes(4).toString("base64url").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 6).padEnd(6, "X");
    if (!used.has(code)) return code;
  }
  return randomBytes(6).toString("hex").slice(0, 6).toUpperCase();
}

function linkUnavailable(record?: ShareLinkRecord | null): boolean {
  if (!record || record.revoked) return true;
  return !!record.expiresAt && Date.parse(record.expiresAt) <= Date.now();
}

function resolveShareLinkToken(state: ShareLinkMemoryState, tokenOrCode: unknown): ShareLinkRecord | null {
  const clean = cleanPortalText(tokenOrCode, 500).split("/").filter(Boolean).pop() || "";
  if (!clean) return null;
  return state.links.get(clean) || [...state.links.values()].find((record) => record.claimCode === clean.toUpperCase()) || null;
}

export function applyShareLinkCreateInMemory(linkState: ShareLinkMemoryState, shareState: ShareMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  const shareId = cleanPortalText(body?.shareId, 120);
  const kind: ShareLinkKind = body?.kind === "ics" ? "ics" : "invite";
  const grant = shareId ? shareState.grants.get(shareId) : null;
  if (!grant || grant.ownerUid !== user.uid || grant.status !== "active") return collaborationFailure(404, "share_not_found");
  if (kind === "ics" && user.tier !== "pro") return { status: 403, body: { ok: false, error: "upgrade_required", tier: "pro" } };
  const token = randomBytes(24).toString("base64url");
  const claimCode = nextClaimCode(linkState.links.values());
  const record: ShareLinkRecord = {
    token,
    shareId,
    ownerUid: user.uid,
    kind,
    claimCode,
    ...(kind === "invite" ? { expiresAt: new Date(Date.parse(now) + 30 * 24 * 60 * 60 * 1000).toISOString() } : {}),
    createdAt: now,
  };
  linkState.links.set(token, record);
  const apiUrl = `${SERVICE_URL || "https://smartschedule-api-896231089376.us-central1.run.app"}/api/share/ics/${token}.ics`;
  return {
    status: 200,
    body: {
      ok: true,
      token,
      claimCode,
      url: kind === "ics" ? apiUrl : `https://getfasti.com/s/${token}`,
      ...(kind === "ics" ? { webcalUrl: apiUrl.replace(/^https:\/\//, "webcal://") } : {}),
    },
  };
}

export function previewShareLinkInMemory(linkState: ShareLinkMemoryState, shareState: ShareMemoryState, socialState: SocialMemoryState, tokenOrCode: unknown): ShareOperationResult {
  const record = resolveShareLinkToken(linkState, tokenOrCode);
  if (linkUnavailable(record)) return collaborationFailure(410, "link_unavailable");
  const grant = shareState.grants.get(record!.shareId);
  if (!grant || grant.status !== "active") return collaborationFailure(410, "link_unavailable");
  const owner = socialProfileForState(socialState, grant.ownerUid);
  const firstName = cleanPortalText(owner.displayName.split(/\s+/)[0] || "Someone", 40);
  const events = shareEventRecordsForGrant(shareState, grant.shareId)
    .map((row) => row.event)
    .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")))
    .slice(0, 10)
    .map((event) => ({
      title: cleanPortalText(event.title, 160),
      date: cleanPortalText(event.date, 20),
      start: cleanPortalText(event.start, 8),
      end: cleanPortalText(event.end, 8),
      allDay: event.allDay === true,
    }));
  return {
    status: 200,
    body: {
      ok: true,
      ownerName: firstName,
      eventCount: shareEventRecordsForGrant(shareState, grant.shareId).length,
      events,
      claimCode: record!.claimCode,
      expiresAt: record!.expiresAt || null,
    },
  };
}

export function claimShareLinkInMemory(linkState: ShareLinkMemoryState, shareState: ShareMemoryState, socialState: SocialMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  const record = resolveShareLinkToken(linkState, body?.tokenOrCode || body?.token || body?.code);
  if (linkUnavailable(record)) return collaborationFailure(410, "link_unavailable");
  const grant = shareState.grants.get(record!.shareId);
  if (!grant || grant.status !== "active") return collaborationFailure(410, "link_unavailable");
  if (grant.ownerUid === user.uid) return collaborationFailure(400, "self_share_not_allowed");
  // A claim must never resurrect a connection the owner has since blocked — an
  // old link/claim code sitting in someone's messages can't be a backdoor around
  // a block. Disguised as the generic "link_unavailable", not a distinct error.
  if (isSharePairBlocked(socialState, grant.ownerUid, user.uid)) return collaborationFailure(410, "link_unavailable");
  if (!socialConnectionAccepted(socialState, grant.ownerUid, user.uid)) {
    const [a, b] = [grant.ownerUid, user.uid].sort();
    socialState.connections.set(socialPairId(a, b), { pairId: socialPairId(a, b), a, b, requestedBy: grant.ownerUid, status: "accepted", createdAt: now, updatedAt: now });
  }
  if (!grant.audience.uids.includes(user.uid)) {
    const next = { ...grant, audience: { ...grant.audience, uids: [...grant.audience.uids, user.uid] }, updatedAt: now };
    shareState.grants.set(grant.shareId, next);
  }
  setShareOfferStatusInMemory(shareState, socialState, grant.shareId, user.uid, "accepted", now);
  for (const row of shareEventRecordsForGrant(shareState, grant.shareId)) {
    shareState.events.set(row.id, { ...row, recipientUids: [...new Set([...row.recipientUids, user.uid])], updatedAt: now });
  }
  linkState.links.set(record!.token, { ...record!, claimedByUid: user.uid });
  return { status: 200, body: { ok: true, shareId: grant.shareId } };
}

export function revokeShareLinkInMemory(linkState: ShareLinkMemoryState, user: AppUser, body: any, now = isoNow()): ShareOperationResult {
  const token = cleanPortalText(body?.token, 240);
  const record = token ? linkState.links.get(token) : null;
  if (!record) return collaborationFailure(404, "link_not_found");
  if (record.ownerUid !== user.uid) return collaborationFailure(403, "link_forbidden");
  linkState.links.set(token, { ...record, revoked: true, expiresAt: now });
  return { status: 200, body: { ok: true } };
}

function shareAudienceFromRaw(raw: any): ShareAudience {
  const src = raw && typeof raw === "object" ? raw : {};
  const uids = uniqueCleanStrings(src.uids, 500, 160);
  const groupId = cleanPortalText(src.groupId, 160);
  return {
    type: src.type === "group" ? "group" : "user",
    uids,
    ...(groupId ? { groupId } : {}),
  };
}

function sharePermissionsFromRaw(raw: any): SharePermissions {
  return { edit: raw?.edit === true, del: raw?.del === true };
}

function shareGrantFromRaw(shareId: string, raw: any): ShareGrantRecord {
  const status: ShareStatus = raw?.status === "revoked" ? "revoked" : "active";
  return {
    shareId,
    ownerUid: cleanUid(raw?.ownerUid),
    audience: shareAudienceFromRaw(raw?.audience),
    filter: sanitizeShareFilter(raw?.filter),
    permissions: sharePermissionsFromRaw(raw?.permissions),
    autoSync: raw?.autoSync === true,
    status,
    rev: Math.max(0, Math.floor(Number(raw?.rev) || 0)),
    eventCount: Math.max(0, Math.floor(Number(raw?.eventCount) || 0)),
    createdAt: raw?.createdAt ? timestampToIso(raw.createdAt) : isoNow(),
    updatedAt: raw?.updatedAt ? timestampToIso(raw.updatedAt) : isoNow(),
    ...(raw?.revokedAt ? { revokedAt: timestampToIso(raw.revokedAt) } : {}),
  };
}

function shareGrantData(record: ShareGrantRecord): Record<string, unknown> {
  return {
    shareId: record.shareId,
    ownerUid: record.ownerUid,
    audience: record.audience,
    filter: record.filter,
    permissions: record.permissions,
    autoSync: record.autoSync,
    status: record.status,
    rev: record.rev,
    eventCount: record.eventCount,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(record.revokedAt ? { revokedAt: record.revokedAt } : {}),
  };
}

function shareEventFromRaw(id: string, raw: any): ShareEventRecord {
  return {
    id,
    shareId: cleanPortalText(raw?.shareId, 120),
    ownerUid: cleanUid(raw?.ownerUid),
    recipientUids: uniqueCleanStrings(raw?.recipientUids, 500, 160),
    event: (raw?.event && typeof raw.event === "object" ? raw.event : {}) as ProjectedEvent,
    updatedAt: raw?.updatedAt ? timestampToIso(raw.updatedAt) : isoNow(),
    rev: Math.max(0, Math.floor(Number(raw?.rev) || 0)),
  };
}

function shareEventData(record: ShareEventRecord): Record<string, unknown> {
  return {
    shareId: record.shareId,
    ownerUid: record.ownerUid,
    recipientUids: record.recipientUids,
    event: record.event,
    updatedAt: record.updatedAt,
    rev: record.rev,
  };
}

function shareTombstoneData(record: ShareTombstoneRecord): Record<string, unknown> {
  return {
    shareId: record.shareId,
    eventId: record.eventId,
    ownerUid: record.ownerUid,
    recipientUids: record.recipientUids,
    deletedAt: record.deletedAt,
    ...(record.rev != null ? { rev: record.rev } : {}),
  };
}

function shareOfferFromRaw(id: string, raw: any): ShareOfferRecord {
  const status: ShareOfferStatus = raw?.status === "accepted" ? "accepted" : raw?.status === "declined" ? "declined" : "pending";
  return {
    id,
    shareId: cleanPortalText(raw?.shareId, 120),
    ownerUid: cleanUid(raw?.ownerUid),
    recipientUid: cleanUid(raw?.recipientUid),
    status,
    createdAt: raw?.createdAt ? timestampToIso(raw.createdAt) : isoNow(),
    updatedAt: raw?.updatedAt ? timestampToIso(raw.updatedAt) : isoNow(),
  };
}

function shareOfferData(record: ShareOfferRecord): Record<string, unknown> {
  return {
    id: record.id,
    shareId: record.shareId,
    ownerUid: record.ownerUid,
    recipientUid: record.recipientUid,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

async function activeShareCountFirestore(fs: Firestore, ownerUid: string): Promise<number> {
  const snap = await fs.collection("share_grants")
    .where("ownerUid", "==", ownerUid)
    .where("status", "==", "active")
    .limit(500)
    .get();
  return snap.size;
}

async function validateShareTierFirestore(fs: Firestore, user: AppUser, input: { autoSync: boolean }, limits: SharingConfig["limits"], isCreate: boolean): Promise<ShareOperationResult | null> {
  if (user.tier === "free" && input.autoSync) return shareUpgradeRequired();
  if (isCreate && user.tier === "free" && await activeShareCountFirestore(fs, user.uid) >= limits.maxActiveSharesFree) return shareUpgradeRequired();
  return null;
}

async function validateShareRecipientsFirestore(fs: Firestore, ownerUid: string, recipientUids: string[], isGroupAudience: boolean): Promise<ShareOperationResult | null> {
  const refs = recipientUids.map((uid) => fs.collection("social_connections").doc(socialPairId(ownerUid, uid)));
  const snaps = refs.length ? await fs.getAll(...refs) : [];
  for (const snap of snaps) {
    const record = snap.exists ? socialConnectionFromRaw(snap.id, snap.data()) : undefined;
    const problem = shareRecipientValidationError(record, isGroupAudience);
    if (problem) return shareFailure(problem.status, problem.error);
  }
  return null;
}

async function loadShareGrantFirestore(fs: Firestore, shareId: string): Promise<ShareGrantRecord | null> {
  const cleanShareId = cleanPortalText(shareId, 120);
  if (!cleanShareId) return null;
  const snap = await fs.collection("share_grants").doc(cleanShareId).get();
  return snap.exists ? shareGrantFromRaw(snap.id, snap.data()) : null;
}

async function readShareEventsFirestore(fs: Firestore, shareId: string): Promise<ShareEventRecord[]> {
  const snap = await fs.collection("share_events").where("shareId", "==", shareId).limit(10_000).get();
  return snap.docs.map((doc) => shareEventFromRaw(doc.id, doc.data()));
}

async function withShareBatch(fs: Firestore, work: (ops: {
  set: (ref: DocumentReference, data: Record<string, unknown>, merge?: boolean) => Promise<void>;
  delete: (ref: DocumentReference) => Promise<void>;
}) => Promise<void>): Promise<void> {
  let batch = fs.batch();
  let count = 0;
  const flush = async () => {
    if (!count) return;
    await batch.commit();
    batch = fs.batch();
    count = 0;
  };
  const bump = async () => {
    count += 1;
    if (count >= 450) await flush();
  };
  await work({
    set: async (ref, data, merge = false) => {
      if (merge) batch.set(ref, data, { merge: true });
      else batch.set(ref, data, { merge: false });
      await bump();
    },
    delete: async (ref) => {
      batch.delete(ref);
      await bump();
    },
  });
  await flush();
}

async function setShareOfferFirestore(fs: Firestore, grant: ShareGrantRecord, recipientUid: string, status: ShareOfferStatus, now: string): Promise<void> {
  const ref = fs.collection("share_offers").doc(shareOfferId(grant.shareId, recipientUid));
  const snap = await ref.get();
  const existing = snap.exists ? shareOfferFromRaw(snap.id, snap.data()) : null;
  const offer: ShareOfferRecord = {
    id: ref.id,
    shareId: grant.shareId,
    ownerUid: grant.ownerUid,
    recipientUid,
    status,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  const batch = fs.batch();
  batch.set(ref, shareOfferData(offer), { merge: false });
  if (existing?.status === "pending" && status !== "pending") {
    batch.set(fs.collection("social_inbox").doc(recipientUid), {
      uid: recipientUid,
      pendingShareOffers: FieldValue.increment(-1),
      updatedAt: now,
    }, { merge: true });
  }
  await batch.commit();
}

async function acceptedShareRecipientUidsFirestore(fs: Firestore, shareId: string): Promise<string[]> {
  const snap = await fs.collection("share_offers")
    .where("shareId", "==", shareId)
    .where("status", "==", "accepted")
    .limit(500)
    .get();
  return snap.docs.map((doc) => shareOfferFromRaw(doc.id, doc.data()).recipientUid).filter(Boolean);
}

function ownerSyncStateRef(fs: Firestore, ownerUid: string): DocumentReference {
  return fs.collection("apps").doc("smartschedule").collection("users").doc(ownerUid).collection("sync").doc("state");
}

async function bumpShareUpdateCountersFirestore(fs: Firestore, uids: string[], now: string): Promise<void> {
  const unique = [...new Set(uids.map((uid) => cleanUid(uid)).filter(Boolean))];
  if (!unique.length) return;
  await withShareBatch(fs, async (ops) => {
    for (const uid of unique) {
      await ops.set(fs.collection("social_inbox").doc(uid), {
        uid,
        shareUpdates: FieldValue.increment(1),
        updatedAt: now,
      }, true);
    }
  });
}

function shareMutationFailure(status: number, error: string): { failed: true; result: ShareOperationResult } {
  return { failed: true, result: shareFailure(status, error) };
}

async function reprojectShareGrantFirestore(fs: Firestore, grant: ShareGrantRecord, events: SchedEvent[], limits: SharingConfig["limits"], now = isoNow()) {
  const prevRecords = await readShareEventsFirestore(fs, grant.shareId);
  const prev = prevRecords.map((record) => record.event);
  const projected = projectEventsForShare(events, grant.filter, { maxEvents: limits.maxEventsPerShare });
  const diff = diffProjection(prev, projected.events);
  const nextRev = grant.rev + 1;
  const acceptedRecipients = await acceptedShareRecipientUidsFirestore(fs, grant.shareId);
  const eventCol = fs.collection("share_events");
  const tombCol = fs.collection("share_tombstones");
  const grantRef = fs.collection("share_grants").doc(grant.shareId);
  await withShareBatch(fs, async (ops) => {
    for (const eventId of diff.deleteIds) {
      const id = shareEventDocId(grant.shareId, eventId);
      const existing = prevRecords.find((record) => record.id === id);
      await ops.delete(eventCol.doc(id));
      await ops.set(tombCol.doc(id), shareTombstoneData({
        id,
        shareId: grant.shareId,
        eventId,
        ownerUid: grant.ownerUid,
        recipientUids: existing?.recipientUids || acceptedRecipients,
        deletedAt: now,
        rev: nextRev,
      }));
    }
    for (const event of [...diff.adds, ...diff.edits]) {
      const id = shareEventDocId(grant.shareId, event.id);
      await ops.set(eventCol.doc(id), shareEventData({
        id,
        shareId: grant.shareId,
        ownerUid: grant.ownerUid,
        recipientUids: acceptedRecipients,
        event,
        updatedAt: now,
        rev: nextRev,
      }));
      await ops.delete(tombCol.doc(id));
    }
    await ops.set(grantRef, shareGrantData({ ...grant, rev: nextRev, eventCount: projected.events.length, updatedAt: now }));
  });
  return {
    shareId: grant.shareId,
    rev: nextRev,
    eventCount: projected.events.length,
    truncated: projected.truncated,
    adds: diff.adds.length,
    edits: diff.edits.length,
    deletes: diff.deleteIds.length,
  };
}

async function revokeShareGrantFirestore(fs: Firestore, grant: ShareGrantRecord, now = isoNow()): Promise<ShareGrantRecord> {
  const previousEvents = await readShareEventsFirestore(fs, grant.shareId);
  const nextRev = grant.rev + 1;
  const acceptedRecipients = await acceptedShareRecipientUidsFirestore(fs, grant.shareId);
  const next: ShareGrantRecord = { ...grant, status: "revoked", revokedAt: grant.revokedAt || now, updatedAt: now, rev: nextRev, eventCount: 0 };
  await withShareBatch(fs, async (ops) => {
    for (const record of previousEvents) {
      await ops.delete(fs.collection("share_events").doc(record.id));
      await ops.set(fs.collection("share_tombstones").doc(record.id), shareTombstoneData({
        id: record.id,
        shareId: grant.shareId,
        eventId: record.event.id,
        ownerUid: grant.ownerUid,
        recipientUids: record.recipientUids.length ? record.recipientUids : acceptedRecipients,
        deletedAt: now,
        rev: nextRev,
      }));
    }
    for (const uid of grant.audience.uids) {
      await ops.set(fs.collection("social_inbox").doc(uid), {
        uid,
        shareUpdates: FieldValue.increment(1),
        updatedAt: now,
      }, true);
    }
    await ops.set(fs.collection("share_grants").doc(grant.shareId), shareGrantData(next));
  });
  return next;
}

async function shareGrantSummaryFirestore(grant: ShareGrantRecord, profiles?: Map<string, SocialProfile>): Promise<ShareGrantSummaryWithFilter> {
  const profileMap = profiles || await getSocialProfilesByUid([grant.ownerUid, ...grant.audience.uids]);
  return {
    shareId: grant.shareId,
    ownerUid: grant.ownerUid,
    audience: grant.audience,
    filter: grant.filter,
    permissions: grant.permissions,
    autoSync: grant.autoSync,
    status: grant.status,
    rev: grant.rev,
    eventCount: grant.eventCount,
    createdAt: grant.createdAt,
    updatedAt: grant.updatedAt,
    ...(grant.revokedAt ? { revokedAt: grant.revokedAt } : {}),
    ownerProfile: profileMap.get(grant.ownerUid) || fallbackSocialProfile(grant.ownerUid),
    recipientProfiles: grant.audience.uids.map((uid) => profileMap.get(uid) || fallbackSocialProfile(uid)),
  };
}

async function createShare(user: AppUser, body: any): Promise<ShareOperationResult> {
  const fs = shareStore();
  const config = await loadSharingConfig();
  if (!fs) return applyShareCreateInMemory(shareMemory, socialMemory, user, body, config);
  const limits = shareLimits(config);
  const input = sanitizeShareCreateInput(user.uid, body || {}, limits);
  if (!input.ok) return shareFailure(input.status, input.error);
  const tierProblem = await validateShareTierFirestore(fs, user, input, limits, true);
  if (tierProblem) return tierProblem;
  const recipientProblem = await validateShareRecipientsFirestore(fs, user.uid, input.audience.uids, input.audience.type === "group");
  if (recipientProblem) return recipientProblem;
  const now = isoNow();
  const ref = fs.collection("share_grants").doc();
  const grant: ShareGrantRecord = {
    shareId: ref.id,
    ownerUid: user.uid,
    audience: input.audience,
    filter: input.filter,
    permissions: input.permissions,
    autoSync: input.autoSync,
    status: "active",
    rev: 0,
    eventCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  const batch = fs.batch();
  batch.set(ref, shareGrantData(grant), { merge: false });
  for (const uid of grant.audience.uids) {
    const offerStatus: ShareOfferStatus = grant.audience.type === "group" ? "accepted" : "pending";
    batch.set(fs.collection("share_offers").doc(shareOfferId(ref.id, uid)), shareOfferData({
      id: shareOfferId(ref.id, uid),
      shareId: ref.id,
      ownerUid: user.uid,
      recipientUid: uid,
      status: offerStatus,
      createdAt: now,
      updatedAt: now,
    }), { merge: false });
    if (offerStatus === "pending") {
      batch.set(fs.collection("social_inbox").doc(uid), {
        uid,
        pendingShareOffers: FieldValue.increment(1),
        updatedAt: now,
      }, { merge: true });
    }
  }
  await batch.commit();
  return { status: 200, body: { ok: true, shareId: ref.id } };
}

async function updateShare(user: AppUser, body: any): Promise<ShareOperationResult> {
  const fs = shareStore();
  const config = await loadSharingConfig();
  if (!fs) return applyShareUpdateInMemory(shareMemory, user, body, config);
  const shareId = cleanPortalText(body?.shareId, 120);
  const grant = shareId ? await loadShareGrantFirestore(fs, shareId) : null;
  if (!grant) return shareFailure(404, "share_not_found");
  if (grant.ownerUid !== user.uid) return shareFailure(403, "share_forbidden");
  if (grant.status !== "active") return shareFailure(410, "share_revoked");
  const patch = sanitizeShareUpdatePatch(body || {});
  if (!patch.ok) return shareFailure(patch.status, patch.error);
  const nextAutoSync = patch.patch.autoSync ?? grant.autoSync;
  const tierProblem = await validateShareTierFirestore(fs, user, { autoSync: nextAutoSync }, shareLimits(config), false);
  if (tierProblem) return tierProblem;
  const now = isoNow();
  const filterChanged = patch.filterSpecified && patch.patch.filter && shareFilterChanged(grant.filter, patch.patch.filter);
  const base: ShareGrantRecord = { ...grant, ...patch.patch, autoSync: nextAutoSync, updatedAt: now };
  if (filterChanged && Array.isArray(body?.events)) {
    await fs.collection("share_grants").doc(shareId).set(shareGrantData(base), { merge: false });
    return reprojectShares(user, { shareId, events: body.events }, { skipDebounce: true });
  }
  const next = { ...base, rev: base.rev + 1 };
  await fs.collection("share_grants").doc(shareId).set(shareGrantData(next), { merge: false });
  return { status: 200, body: { ok: true, grant: next } };
}

async function revokeShare(user: AppUser, body: any): Promise<ShareOperationResult> {
  const fs = shareStore();
  if (!fs) return applyShareRevokeInMemory(shareMemory, socialMemory, user, body);
  const shareId = cleanPortalText(body?.shareId, 120);
  const grant = shareId ? await loadShareGrantFirestore(fs, shareId) : null;
  if (!grant) return shareFailure(404, "share_not_found");
  if (grant.ownerUid !== user.uid) return shareFailure(403, "share_forbidden");
  const next = await revokeShareGrantFirestore(fs, grant);
  return { status: 200, body: { ok: true, grant: next } };
}

async function leaveShare(user: AppUser, body: any): Promise<ShareOperationResult> {
  const fs = shareStore();
  if (!fs) return applyShareLeaveInMemory(shareMemory, socialMemory, user, body);
  const shareId = cleanPortalText(body?.shareId, 120);
  const grant = shareId ? await loadShareGrantFirestore(fs, shareId) : null;
  if (!grant) return shareFailure(404, "share_not_found");
  if (grant.ownerUid === user.uid) return shareFailure(400, "owner_cannot_leave_share");
  if (!grant.audience.uids.includes(user.uid)) return shareFailure(403, "share_forbidden");
  const now = isoNow();
  await setShareOfferFirestore(fs, grant, user.uid, "declined", now);
  const remaining = grant.audience.uids.filter((uid) => uid !== user.uid);
  if (!remaining.length) {
    const revoked = await revokeShareGrantFirestore(fs, grant, now);
    return { status: 200, body: { ok: true, grant: revoked, revoked: true } };
  }
  const nextRev = grant.rev + 1;
  const next: ShareGrantRecord = {
    ...grant,
    audience: { ...grant.audience, uids: remaining },
    rev: nextRev,
    updatedAt: now,
  };
  const records = await readShareEventsFirestore(fs, shareId);
  await withShareBatch(fs, async (ops) => {
    await ops.set(fs.collection("share_grants").doc(shareId), shareGrantData(next));
    for (const record of records) {
      await ops.set(fs.collection("share_events").doc(record.id), shareEventData({
        ...record,
        recipientUids: record.recipientUids.filter((uid) => uid !== user.uid),
        updatedAt: now,
        rev: nextRev,
      }));
      await ops.set(fs.collection("share_tombstones").doc(record.id), shareTombstoneData({
        id: record.id,
        shareId,
        eventId: record.event.id,
        ownerUid: grant.ownerUid,
        recipientUids: [user.uid],
        deletedAt: now,
        rev: nextRev,
      }));
    }
  });
  return { status: 200, body: { ok: true, grant: next, revoked: false } };
}

async function respondToShare(user: AppUser, body: any): Promise<ShareOperationResult> {
  const fs = shareStore();
  if (!fs) return applyShareRespondInMemory(shareMemory, socialMemory, user, body);
  const shareId = cleanPortalText(body?.shareId, 120);
  const action = body?.action === "accept" || body?.response === "accept"
    ? "accept"
    : body?.action === "decline" || body?.response === "decline"
      ? "decline"
      : "";
  if (!shareId || !action) return shareFailure(400, "invalid_share_response");
  const grant = await loadShareGrantFirestore(fs, shareId);
  if (!grant) return shareFailure(404, "share_not_found");
  if (!grant.audience.uids.includes(user.uid)) return shareFailure(403, "share_forbidden");
  if (action === "decline") return leaveShare(user, { shareId });
  const now = isoNow();
  await setShareOfferFirestore(fs, grant, user.uid, "accepted", now);
  const records = await readShareEventsFirestore(fs, shareId);
  await withShareBatch(fs, async (ops) => {
    for (const record of records) {
      const recipientUids = [...new Set([...record.recipientUids, user.uid])].filter(Boolean);
      await ops.set(fs.collection("share_events").doc(record.id), shareEventData({ ...record, recipientUids, updatedAt: now, rev: grant.rev + 1 }));
      await ops.delete(fs.collection("share_tombstones").doc(record.id));
    }
  });
  return { status: 200, body: { ok: true, grant } };
}

async function reprojectShares(user: AppUser, body: any, opts: { skipDebounce?: boolean } = {}): Promise<ShareOperationResult> {
  const fs = shareStore();
  const config = await loadSharingConfig();
  if (!fs) return applyShareReprojectInMemory(shareMemory, user, body, config, { skipDebounce: opts.skipDebounce });
  const events = Array.isArray(body?.events) ? body.events.slice(0, 5000) as SchedEvent[] : null;
  if (!events) return shareFailure(400, "invalid_events");
  if (Array.isArray(body?.events) && body.events.length > 5000) return shareFailure(400, "too_many_events");
  const nowMs = Date.now();
  if (!opts.skipDebounce) {
    const previous = shareReprojectDebounce.get(user.uid);
    if (previous != null && nowMs - previous < 2000) return { status: 200, body: { ok: true, debounced: true, reprojected: [] } };
    shareReprojectDebounce.set(user.uid, nowMs);
  }
  const shareId = cleanPortalText(body?.shareId, 120);
  let grants: ShareGrantRecord[];
  if (shareId) {
    const grant = await loadShareGrantFirestore(fs, shareId);
    if (!grant) return shareFailure(404, "share_not_found");
    if (grant.ownerUid !== user.uid) return shareFailure(403, "share_forbidden");
    grants = grant.status === "active" ? [grant] : [];
  } else if (body?.all === true) {
    const snap = await fs.collection("share_grants")
      .where("ownerUid", "==", user.uid)
      .where("status", "==", "active")
      .where("autoSync", "==", true)
      .limit(500)
      .get();
    grants = snap.docs.map((doc) => shareGrantFromRaw(doc.id, doc.data()));
  } else {
    return shareFailure(400, "invalid_reproject_request");
  }
  const limits = shareLimits(config);
  const reprojected = [];
  for (const grant of grants) {
    reprojected.push(await reprojectShareGrantFirestore(fs, grant, events, limits));
  }
  return { status: 200, body: { ok: true, reprojected } };
}

async function mutateShare(user: AppUser, body: any): Promise<ShareOperationResult> {
  const fs = shareStore();
  const config = await loadSharingConfig();
  if (!fs) return applyShareMutateInMemory(shareMemory, socialMemory, user, body, config);
  const input = normalizeShareMutateInput(body);
  if (!input.ok) return shareFailure(input.status, input.error);
  const now = isoNow();
  const nowMs = Date.now();
  const txResult = await fs.runTransaction(async (tx) => {
    const grantRef = fs.collection("share_grants").doc(input.shareId);
    const offerRef = fs.collection("share_offers").doc(shareOfferId(input.shareId, user.uid));
    const projectionRef = fs.collection("share_events").doc(shareEventDocId(input.shareId, input.eventId));
    const grantSnap = await tx.get(grantRef);
    const grant = grantSnap.exists ? shareGrantFromRaw(grantSnap.id, grantSnap.data()) : null;
    if (!grant || grant.status !== "active") return shareMutationFailure(410, "share_revoked");
    if (!grant.audience.uids.includes(user.uid)) return shareMutationFailure(403, "not_recipient");
    const [offerSnap, projectionSnap, connectionSnap, syncSnap] = await Promise.all([
      tx.get(offerRef),
      tx.get(projectionRef),
      tx.get(fs.collection("social_connections").doc(socialPairId(grant.ownerUid, user.uid))),
      tx.get(ownerSyncStateRef(fs, grant.ownerUid)),
    ]);
    const offer = offerSnap.exists ? shareOfferFromRaw(offerSnap.id, offerSnap.data()) : null;
    if (offer?.status !== "accepted") return shareMutationFailure(403, "not_recipient");
    const connection = connectionSnap.exists ? socialConnectionFromRaw(connectionSnap.id, connectionSnap.data()) : undefined;
    if (isBlockedConnectionRecord(connection)) return shareMutationFailure(410, "share_revoked");
    if (input.op === "edit" && !grant.permissions.edit) return shareMutationFailure(403, "permission_denied");
    if (input.op === "delete" && !grant.permissions.del) return shareMutationFailure(403, "permission_denied");
    const projection = projectionSnap.exists ? shareEventFromRaw(projectionSnap.id, projectionSnap.data()) : null;
    if (!projection || projection.ownerUid !== grant.ownerUid || !projection.recipientUids.includes(user.uid)) {
      return shareMutationFailure(409, "event_not_in_share");
    }
    const sanitized = input.op === "edit" ? sanitizeSharedEventPatch(body?.patch, grant.filter) : { ok: true as const, patch: {}, patchKeys: [] };
    if (!sanitized.ok) return shareMutationFailure(sanitized.status, sanitized.error);
    const syncRaw = syncSnap.exists ? syncSnap.data() : null;
    if (!syncRaw?.payload) return shareMutationFailure(409, "event_changed");
    let parsed: ReturnType<typeof parseOwnerSyncPayload>;
    try {
      parsed = parseOwnerSyncPayload(syncRaw.payload);
    } catch {
      return shareMutationFailure(409, "event_changed");
    }
    const events = Array.isArray(parsed.state.events) ? parsed.state.events as SchedEvent[] : [];
    const mutation = applySharedEventMutationToOwnerEvents(events, input.eventId, input.op, sanitized.patch);
    if (!mutation.ok) return shareMutationFailure(409, mutation.error);
    const deleted = { ...parsed.deleted };
    const tombstoneKey = `id:${input.eventId}`;
    if (mutation.deleted) deleted.events = { ...(deleted.events || {}), ...mutation.deleted };
    else if (deleted.events) {
      delete deleted.events[tombstoneKey];
      if (!Object.keys(deleted.events).length) delete deleted.events;
    }
    const state: Record<string, unknown> = { ...parsed.state, events: mutation.events };
    if (input.op === "delete" && Array.isArray(state.links)) {
      state.links = (state.links as Array<Record<string, unknown>>)
        .filter((link) => link.dependentId !== input.eventId && link.prerequisiteId !== input.eventId);
    }
    const payload = stringifyOwnerSyncPayload(state, deleted, parsed.version ?? 0);
    const revision = makeShareServerRevision(user.uid);
    tx.set(ownerSyncStateRef(fs, grant.ownerUid), {
      payload,
      revision,
      deviceId: "server:share",
      clientUpdatedAt: nowMs,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: false });
    tx.set(fs.collection("share_audit").doc(), {
      shareId: input.shareId,
      actorUid: user.uid,
      ownerUid: grant.ownerUid,
      eventId: input.eventId,
      op: input.op,
      at: now,
      patchKeys: sanitized.patchKeys,
      revision,
    }, { merge: false });
    return {
      failed: false as const,
      grant,
      events: mutation.events,
      deleted: mutation.deleted ? { events: mutation.deleted } : {},
      patchKeys: sanitized.patchKeys,
    };
  });
  if (txResult.failed) return txResult.result;
  const latestGrant = await loadShareGrantFirestore(fs, input.shareId) || txResult.grant;
  const reprojected = await reprojectShareGrantFirestore(fs, latestGrant, txResult.events, shareLimits(config), now);
  const acceptedRecipients = await acceptedShareRecipientUidsFirestore(fs, input.shareId);
  await bumpShareUpdateCountersFirestore(fs, [latestGrant.ownerUid, ...acceptedRecipients.filter((uid) => uid !== user.uid)], now);
  return {
    status: 200,
    body: {
      ok: true,
      shareId: input.shareId,
      eventId: input.eventId,
      op: input.op,
      patchKeys: txResult.patchKeys,
      deleted: txResult.deleted,
      reprojected,
    },
  };
}

async function listSharesMine(user: AppUser): Promise<{ owned: ShareGrantSummaryWithFilter[]; received: ShareGrantSummaryWithFilter[] }> {
  const fs = shareStore();
  if (!fs) return listSharesMineInMemory(shareMemory, socialMemory, user.uid);
  const col = fs.collection("share_grants");
  const [ownedSnap, receivedSnap] = await Promise.all([
    col.where("ownerUid", "==", user.uid).limit(500).get(),
    col.where("audience.uids", "array-contains", user.uid).where("status", "==", "active").limit(500).get(),
  ]);
  const byId = new Map<string, ShareGrantRecord>();
  for (const doc of [...ownedSnap.docs, ...receivedSnap.docs]) byId.set(doc.id, shareGrantFromRaw(doc.id, doc.data()));
  const all = [...byId.values()];
  const profiles = await getSocialProfilesByUid([...new Set(all.flatMap((grant) => [grant.ownerUid, ...grant.audience.uids]))]);
  const summaries = await Promise.all(all.map((grant) => shareGrantSummaryFirestore(grant, profiles)));
  const owned = summaries.filter((grant) => grant.ownerUid === user.uid);
  const received = summaries.filter((grant) => grant.status === "active" && grant.audience.uids.includes(user.uid));
  const offerSnaps = await Promise.all(
    received.map((grant) => fs.collection("share_offers").doc(shareOfferId(grant.shareId, user.uid)).get()),
  );
  const receivedWithOffers = received.map((grant, index) => {
    const snap = offerSnaps[index];
    const offer = snap?.exists ? shareOfferFromRaw(snap.id, snap.data()) : null;
    return { ...grant, offerStatus: offer?.status ?? "pending" };
  });
  return {
    owned,
    received: receivedWithOffers,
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

export function clientErrorFingerprint(message: string, componentStack: string): string {
  // First component name in the stack + first line of the message — stable across
  // instances of the same underlying bug, distinct across genuinely different ones.
  const firstComponent = (componentStack.match(/^\s*at (\S+)/m) || componentStack.match(/^\s*in (\S+)/m) || [])[1] || "";
  return hashId(`${message.slice(0, 120)}::${firstComponent}`);
}

function clientErrorCollection() {
  const fs = feedbackStore();
  return fs ? fs.collection("client_errors") : null;
}

export async function saveClientError(entry: Omit<ClientErrorEntry, "id">): Promise<ClientErrorEntry | null> {
  // Same fingerprint within 5 minutes = the same crash loop re-reporting on every
  // retry tap; only the first report per window is worth storing.
  const lastSeen = clientErrorDedupe.get(entry.fingerprint) || 0;
  const now = Date.now();
  if (now - lastSeen < 5 * 60_000) return null;
  clientErrorDedupe.set(entry.fingerprint, now);
  const fsCol = clientErrorCollection();
  if (!fsCol) {
    const id = `clienterr_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
    const stored = { id, ...entry };
    clientErrorMemory.set(id, stored);
    return stored;
  }
  const ref = fsCol.doc();
  await ref.set({ ...entry, createdAt: FieldValue.serverTimestamp() });
  return { id: ref.id, ...entry };
}

export async function listClientErrors(limit = 200): Promise<ClientErrorEntry[]> {
  const fsCol = clientErrorCollection();
  if (!fsCol) {
    return [...clientErrorMemory.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  }
  const snap = await fsCol.orderBy("createdAt", "desc").limit(Math.max(1, Math.min(limit, 500))).get();
  return snap.docs.map((doc) => {
    const raw = doc.data();
    const createdAtRaw = raw?.createdAt;
    const createdAt = typeof createdAtRaw?.toDate === "function" ? createdAtRaw.toDate().toISOString() : typeof createdAtRaw === "string" ? createdAtRaw : isoNow();
    return {
      id: doc.id,
      message: cleanFeedbackText(raw?.message, 500),
      stack: cleanFeedbackText(raw?.stack, 4000),
      componentStack: cleanFeedbackText(raw?.componentStack, 4000),
      label: cleanFeedbackText(raw?.label, 64),
      createdAt,
      installHash: cleanFeedbackText(raw?.installHash, 64),
      tier: normalizeServerTier(raw?.tier),
      appVersion: cleanFeedbackText(raw?.appVersion, 64),
      platform: cleanFeedbackText(raw?.platform, 64),
      page: cleanFeedbackText(raw?.page, 80),
      fingerprint: cleanFeedbackText(raw?.fingerprint, 64),
    };
  });
}

// ── Remote push (FCM) ───────────────────────────────────────────────────────
// Registered device tokens live in Firestore (survives restarts, visible to every
// Cloud Run instance) with an in-memory fallback for local/test runs. Sending uses
// the FCM v1 REST API directly via the same Application Default Credentials the
// Firestore client already runs under — no firebase-admin dependency needed.
// This is genuinely best-effort: with no tokens registered (client not yet built
// with the native push plugin) or messaging not enabled on the project, every
// call here silently no-ops — it must NEVER block or fail the caller's request.
type PushTokenRecord = { uid: string; token: string; platform: string; createdAt: string; updatedAt: string };
const pushTokenMemory = new Map<string, PushTokenRecord>(); // keyed by token

function pushTokenCollection() {
  const fs = quotaStore();
  return fs ? fs.collection("push_tokens") : null;
}

export async function registerPushToken(uid: string, body: any, now = isoNow()): Promise<ShareOperationResult> {
  const token = cleanPortalText(body?.token, 4096);
  if (!token) return collaborationFailure(400, "invalid_token");
  const platform = cleanPortalText(body?.platform, 32) || "unknown";
  const col = pushTokenCollection();
  if (!col) {
    const existing = pushTokenMemory.get(token);
    pushTokenMemory.set(token, { uid, token, platform, createdAt: existing?.createdAt || now, updatedAt: now });
    return { status: 200, body: { ok: true } };
  }
  await col.doc(hashId(token)).set({ uid, token, platform, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { status: 200, body: { ok: true } };
}

export async function unregisterPushToken(body: any): Promise<ShareOperationResult> {
  const token = cleanPortalText(body?.token, 4096);
  if (!token) return { status: 200, body: { ok: true } };
  const col = pushTokenCollection();
  if (!col) { pushTokenMemory.delete(token); return { status: 200, body: { ok: true } }; }
  await col.doc(hashId(token)).delete();
  return { status: 200, body: { ok: true } };
}

export async function pushTokensForUid(uid: string): Promise<string[]> {
  const col = pushTokenCollection();
  if (!col) return [...pushTokenMemory.values()].filter((r) => r.uid === uid).map((r) => r.token);
  const snap = await col.where("uid", "==", uid).get();
  return snap.docs.map((d) => cleanPortalText((d.data() as any)?.token, 4096)).filter(Boolean);
}

let fcmAuthClient: GoogleAuth | null = null;
function fcmAuth(): GoogleAuth {
  if (!fcmAuthClient) fcmAuthClient = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/firebase.messaging"] });
  return fcmAuthClient;
}

async function sendFcmMessage(token: string, notification: { title: string; body: string }, data?: Record<string, string>): Promise<{ ok: boolean; invalidToken?: boolean }> {
  try {
    const client = await fcmAuth().getClient();
    const accessToken = (await client.getAccessToken())?.token;
    if (!accessToken) return { ok: false };
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${PROJECT}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { token, notification, data: data || {} } }),
    });
    if (res.ok) return { ok: true };
    const errBody = await res.json().catch(() => null);
    const errStatus = errBody?.error?.status;
    const invalidToken = res.status === 404 || errStatus === "UNREGISTERED" || errStatus === "NOT_FOUND" || errStatus === "INVALID_ARGUMENT";
    console.warn("[push] fcm send failed:", res.status, errBody?.error?.message || "");
    return { ok: false, invalidToken };
  } catch (e: any) {
    console.warn("[push] fcm send error (likely not configured yet):", e?.message || e);
    return { ok: false };
  }
}

/** Best-effort remote push to every device registered for a uid. Fire-and-forget
 *  from route handlers — never awaited into the response path. */
export async function sendPushToUid(uid: string, notification: { title: string; body: string }, data?: Record<string, string>): Promise<void> {
  try {
    const tokens = await pushTokensForUid(uid);
    if (!tokens.length) return;
    await Promise.all(tokens.map(async (token) => {
      const result = await sendFcmMessage(token, notification, data);
      if (result.invalidToken) await unregisterPushToken({ token }).catch(() => {});
    }));
  } catch (e: any) {
    console.warn("[push] sendPushToUid failed:", e?.message || e);
  }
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
    appMarketingVersion: cleanPortalText(raw?.appMarketingVersion, 32),
    appBuild: cleanPortalText(raw?.appBuild, 24),
    locale: cleanPortalText(raw?.locale, 48),
    country: cleanPortalText(raw?.country, 32).toUpperCase(),
    timezone: cleanPortalText(raw?.timezone, 80),
    viewport: cleanPortalText(raw?.viewport, 40),
    referrer: cleanPortalText(raw?.referrer, 240),
    userAgentHash: cleanPortalText(raw?.userAgentHash, 80),
    ipHash: cleanPortalText(raw?.ipHash, 80),
    rcUserHash: cleanPortalText(raw?.rcUserHash, 80),
    environment: normalizeClientEnvironment(raw?.environment),
    createdAt: timestampToIso(raw?.createdAtIso || raw?.createdAt),
    meta: cleanAnalyticsMeta(raw?.meta),
  };
}

/** A client-declared build environment. Only "sandbox"/"production" are trusted;
 * anything else (including absent) is "" so it never fabricates a signal. */
function normalizeClientEnvironment(raw: unknown): string {
  const value = String(raw ?? "").trim().toLowerCase();
  return value === "sandbox" || value === "production" ? value : "";
}

function analyticsContextFromBody(body: any) {
  const context = body?.context && typeof body.context === "object" ? body.context : {};
  return {
    appVersion: cleanPortalText(context.appVersion, 64),
    appMarketingVersion: cleanPortalText(context.appMarketingVersion, 32),
    appBuild: cleanPortalText(context.appBuild, 24),
    platform: cleanPortalText(context.platform, 48),
    locale: cleanPortalText(context.locale, 48),
    country: cleanPortalText(context.country, 32).toUpperCase(),
    timezone: cleanPortalText(context.timezone, 80),
    viewport: cleanPortalText(context.viewport, 40),
    referrer: cleanPortalText(context.referrer, 240),
    userAgent: cleanPortalText(context.userAgent, 300),
    environment: normalizeClientEnvironment(context.environment),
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
    appMarketingVersion: context.appMarketingVersion,
    appBuild: context.appBuild,
    locale: context.locale,
    country: context.country,
    timezone: context.timezone,
    viewport: context.viewport,
    referrer: context.referrer,
    userAgentHash: context.userAgent ? hashId(`ua:${context.userAgent}`) : "",
    ipHash: hashId(`ip:${requestIp(req)}`),
    // Same hash RevenueCat entitlements are keyed by (app_user_id === firebase uid),
    // so the dashboard can label this identity sandbox vs production.
    rcUserHash: trusted.subject ? appUserHash(trusted.subject) : "",
    environment: context.environment,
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

function analyticsBuildNumber(event: AnalyticsEventRecord): number | null {
  const explicit = Number(String(event.appBuild || "").match(/\d+/)?.[0] || "");
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const fromVersion = String(event.appVersion || "").match(/\((\d+)\)|\bbuild\s*(\d+)\b/i);
  const parsed = Number(fromVersion?.[1] || fromVersion?.[2] || "");
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function analyticsVersionLabel(event: AnalyticsEventRecord): string {
  const build = analyticsBuildNumber(event);
  if (event.appVersion) return event.appVersion;
  if (event.appMarketingVersion && build) return `${event.appMarketingVersion} (${build})`;
  if (event.appMarketingVersion) return event.appMarketingVersion;
  return "unknown";
}

function analyticsVersionCohorts(events: AnalyticsEventRecord[]): AnalyticsDashboard["versionCohorts"] {
  const rows = new Map<string, { label: string; build: number | null; userKeys: Set<string>; events: number }>();
  for (const event of events) {
    const label = analyticsVersionLabel(event);
    const build = analyticsBuildNumber(event);
    const key = `${label}|${build ?? ""}`;
    const row = rows.get(key) || { label, build, userKeys: new Set<string>(), events: 0 };
    row.events += 1;
    const userKey = analyticsPersonKey(event);
    if (userKey) row.userKeys.add(userKey);
    rows.set(key, row);
  }
  return [...rows.values()]
    .map((row) => ({ label: row.label, build: row.build, users: row.userKeys.size, events: row.events }))
    .sort((a, b) => (b.build ?? -1) - (a.build ?? -1) || b.events - a.events || a.label.localeCompare(b.label))
    .slice(0, 12);
}

function eventsNamed(events: AnalyticsEventRecord[], names: string | string[]): AnalyticsEventRecord[] {
  const wanted = new Set(Array.isArray(names) ? names : [names]);
  return events.filter((event) => wanted.has(event.name));
}

function analyticsMetaText(event: AnalyticsEventRecord, key: string, max = 160): string {
  return cleanPortalText(event.meta?.[key], max);
}

const ONBOARDING_COMPLETION_EVENTS = new Set([
  "onboarding_ready_reached",
  "onboarding_paywall_shown",
  "onboarding_completed",
  // Legacy event: still emitted for review-prompt eligibility.
  "onboarding_complete",
]);
const PAYWALL_ONBOARDING_EVIDENCE_EVENTS = new Set([
  "paywall_view",
  "paywall_skip",
  "paywall_cta_click",
  "paywall_purchase_start",
  "paywall_purchase_success",
  "paywall_yearly_switch_success",
]);

function analyticsPaywallSource(event: AnalyticsEventRecord): string {
  return (
    analyticsMetaText(event, "paywallSource", 80) ||
    analyticsMetaText(event, "source", 80) ||
    analyticsMetaText(event, "origin", 80)
  ).toLowerCase();
}

function isOnboardingCompletionEvent(event: AnalyticsEventRecord): boolean {
  if (ONBOARDING_COMPLETION_EVENTS.has(event.name)) return true;
  return event.name === "paywall_view" && analyticsPaywallSource(event) === "onboarding";
}

function isOnboardingCompletionEvidenceEvent(event: AnalyticsEventRecord): boolean {
  // Historical paywall events did not carry a source. For activation, any paywall
  // event is still proof the person reached the final onboarding/paywall decision
  // point or got into the app far enough to open an upgrade surface.
  return isOnboardingCompletionEvent(event) || PAYWALL_ONBOARDING_EVIDENCE_EVENTS.has(event.name);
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

function analyticsPaywallErrorCode(event: AnalyticsEventRecord): string {
  const explicit = analyticsMetaText(event, "errorCode", 80);
  if (explicit && !["unknown", "undefined", "null"].includes(explicit.toLowerCase())) return explicit;
  if (event.name === "paywall_manage_failed") return "manage_subscription_failed";
  const error = analyticsMetaText(event, "error", 260).toLowerCase();
  if (/\b(network|offline|internet|connection|could not connect)\b/.test(error)) return "network";
  if (/\b(timed out|timeout)\b/.test(error)) return "store_timeout";
  if (/\b(not allowed|not_authorized|not authorized|permission|restricted)\b/.test(error)) return "purchase_not_allowed";
  if (/\b(payment|billing).{0,40}\b(invalid|declined|failed)\b/.test(error)) return "payment_failed";
  if (/\b(receipt|verification|signature)\b/.test(error)) return "receipt_verification_failed";
  if (
    /\b(product|item|subscription).{0,80}\b(unavailable|not available|not found|could not be found|could not find)\b/.test(error) ||
    /\b(unavailable|not available|not found|could not be found|could not find).{0,80}\b(product|item|subscription)\b/.test(error)
  ) return "product_unavailable";
  return "purchase_failed";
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
    errorCode: analyticsPaywallErrorCode(event),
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
 * Decide, per analytics identity, whether it is a real user, a sandbox/test user,
 * or unknown — so the dashboard can hide TestFlight noise. Three independent
 * signals, sandbox-wins because the goal is to KEEP test traffic out of the
 * "real" numbers (a false "real" is worse than a false "sandbox"):
 *   1. RevenueCat join: an event's rcUserHash (== entitlement appUserIdHash)
 *      matches a SANDBOX or PRODUCTION entitlement. Precise for signed-in users.
 *   2. Client tag: the app declared its build environment on the event.
 *   3. Debug accounts: the developer's own DEBUG_PRO_EMAILS test logins.
 * Returns a resolver keyed by analyticsPersonKey (falls back to sessionId for
 * anonymous identities, matching analyticsUserKey), plus a per-event resolver.
 */
export function classifyAnalyticsEnvironments(
  events: AnalyticsEventRecord[],
  entitlements: ServerEntitlementRecord[],
): { ofEvent: (event: AnalyticsEventRecord) => AnalyticsEnvironment; ofKey: (key: string) => AnalyticsEnvironment } {
  const envByRc = new Map<string, AnalyticsEnvironment>();
  for (const row of entitlements) {
    if (!row.appUserIdHash) continue;
    const env: AnalyticsEnvironment = String(row.environment || "").toUpperCase() === "PRODUCTION" ? "production" : "sandbox";
    // sandbox wins if an appUserId ever showed up in the sandbox environment
    if (env === "sandbox" || !envByRc.has(row.appUserIdHash)) envByRc.set(row.appUserIdHash, env);
  }
  // Aggregate every signal an identity carries across all its events.
  const perIdentity = new Map<string, { sandbox: boolean; production: boolean }>();
  const keyOf = (event: AnalyticsEventRecord) => analyticsPersonKey(event) || `anon:${event.sessionId || event.ipHash || event.id}`;
  const mark = (key: string, env: AnalyticsEnvironment) => {
    const row = perIdentity.get(key) || { sandbox: false, production: false };
    if (env === "sandbox") row.sandbox = true;
    if (env === "production") row.production = true;
    perIdentity.set(key, row);
  };
  for (const event of events) {
    const key = keyOf(event);
    const rcEnv = event.rcUserHash ? envByRc.get(event.rcUserHash) : undefined;
    if (rcEnv) mark(key, rcEnv);
    if (event.environment === "sandbox" || event.environment === "production") mark(key, event.environment);
    if (event.email && DEBUG_PRO_EMAILS.has(event.email)) mark(key, "sandbox");
  }
  const resolve = (key: string): AnalyticsEnvironment => {
    const row = perIdentity.get(key);
    if (!row) return "unknown";
    if (row.sandbox) return "sandbox";
    if (row.production) return "production";
    return "unknown";
  };
  return { ofEvent: (event) => resolve(keyOf(event)), ofKey: resolve };
}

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

export function buildAnalyticsDashboard(
  allEvents: AnalyticsEventRecord[],
  rangeDays: number,
  opts: {
    truncated?: boolean;
    segment?: "real" | "sandbox" | "all";
    envOf?: (event: AnalyticsEventRecord) => AnalyticsEnvironment;
    envOfKey?: (key: string) => AnalyticsEnvironment;
    appVersion?: string;
    minBuild?: number | null;
  } = {},
): AnalyticsDashboard {
  const safeDays = Math.max(1, Math.min(Math.round(rangeDays) || 30, 180));
  const now = Date.now();
  const todayKey = analyticsDayKey(new Date(now).toISOString());
  const rangeSince = daysAgoIso(safeDays);
  const analyticsEvents = allEvents.filter((event) => !isSyntheticAnalyticsEvent(event) && !isExcludedAnalyticsEvent(event));
  // Sandbox/real segmentation. "real" keeps everything that isn't a CONFIRMED
  // test identity (production + unknown); "sandbox" keeps only confirmed testers.
  const segment = opts.segment || "all";
  const envOf = opts.envOf || (() => "unknown" as AnalyticsEnvironment);
  const envOfKey = opts.envOfKey || (() => "unknown" as AnalyticsEnvironment);
  const inSegment = (event: AnalyticsEventRecord) =>
    segment === "all" ? true : segment === "sandbox" ? envOf(event) === "sandbox" : envOf(event) !== "sandbox";
  const appVersionFilter = cleanPortalText(opts.appVersion, 64);
  const minBuildFilter = Number.isFinite(opts.minBuild) && Number(opts.minBuild) > 0 ? Math.round(Number(opts.minBuild)) : null;
  const inVersionFilter = (event: AnalyticsEventRecord) => {
    if (appVersionFilter && analyticsVersionLabel(event) !== appVersionFilter) return false;
    if (minBuildFilter != null) {
      const build = analyticsBuildNumber(event);
      if (build == null || build < minBuildFilter) return false;
    }
    return true;
  };
  // Full-picture segment counts (before filtering) over the display-window
  // product events, so the UI can say how many testers are being hidden.
  const windowProductEvents = analyticsEvents.filter(isQualifiedProductAnalyticsEvent).filter((event) => eventInWindow(event.createdAt, rangeSince));
  const segmentCounts = { real: { users: 0, events: 0 }, sandbox: { users: 0, events: 0 }, unknown: { users: 0, events: 0 } };
  const segUserSets = { real: new Set<string>(), sandbox: new Set<string>(), unknown: new Set<string>() };
  for (const event of windowProductEvents) {
    const env = envOf(event);
    const bucket = env === "production" ? "real" : env; // "production" is a confirmed real user
    segmentCounts[bucket].events += 1;
    const key = analyticsPersonKey(event);
    if (key) segUserSets[bucket].add(key);
  }
  segmentCounts.real.users = segUserSets.real.size;
  segmentCounts.sandbox.users = segUserSets.sandbox.size;
  segmentCounts.unknown.users = segUserSets.unknown.size;
  const segmentedProductEvents = analyticsEvents.filter(isQualifiedProductAnalyticsEvent).filter(inSegment);
  const windowSegmentedProductEvents = segmentedProductEvents.filter((event) => eventInWindow(event.createdAt, rangeSince));
  const versionCohorts = analyticsVersionCohorts(windowSegmentedProductEvents);
  const qualifiedAnalyticsEvents = segmentedProductEvents.filter(inVersionFilter);
  const events = qualifiedAnalyticsEvents.filter((event) => eventInWindow(event.createdAt, rangeSince));
  const versionFilter = {
    appVersion: appVersionFilter,
    minBuild: minBuildFilter,
    productEventsBefore: windowSegmentedProductEvents.length,
    productEventsAfter: events.length,
  };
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
  const userMap = new Map<string, Omit<AnalyticsDashboard["users"][number], "environment"> & { featureCounts: Map<string, number>; screenSet: Set<string>; sessionSet: Set<string> }>();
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
      environment: envOfKey(row.id),
      topFeature,
    };
  }).sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen));
  const userRows = allUserRows.slice(0, 60);
  const metric = (names: string | string[]) => analyticsMetric(eventsNamed(events, names));
  const paywallPurchaseErrors = eventsNamed(events, "paywall_purchase_error");
  const paywallCancelLikeErrors = paywallPurchaseErrors.filter(isAnalyticsPurchaseCancelError);
  const paywallPurchaseOperationalErrors = paywallPurchaseErrors.filter((event) => !isAnalyticsPurchaseCancelError(event));
  const paywallManagementErrors = eventsNamed(events, "paywall_manage_failed");
  const paywallOperationalErrors = [
    ...paywallPurchaseOperationalErrors,
    ...paywallManagementErrors,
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
  const CORE_VALUE_EVENT_LABELS: Record<string, string> = {
    import_ready: "Import ready",
    event_created: "Calendar event created",
    event_saved: "Calendar event saved",
    workspace_events_published: "Workspace events published",
    workspace_course_saved: "Course saved",
    workspace_item_saved: "Workspace item saved",
    money_entry_saved: "Money entry saved",
  };
  const CORE_VALUE_EVENTS = new Set(Object.keys(CORE_VALUE_EVENT_LABELS));
  type IdentityAgg = {
    id: string; email: string; firstMs: number; lastMs: number; firstDay: string;
    activeDays: Set<string>; onboardedMs: number | null; firstValueMs: number | null; firstValueName: string;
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
      row = { id: key, email: event.email || "", firstMs: at, lastMs: at, firstDay: "", activeDays: new Set(), onboardedMs: null, firstValueMs: null, firstValueName: "", importStarted: false, importReady: false, tier: event.tier, tierMs: at, sourceLabel: "", sourceMs: 0 };
      identityMap.set(key, row);
    }
    row.email = row.email || event.email || "";
    if (at < row.firstMs) row.firstMs = at;
    if (at > row.lastMs) row.lastMs = at;
    row.activeDays.add(analyticsDayKey(event.createdAt));
    if (isOnboardingCompletionEvidenceEvent(event)) row.onboardedMs = row.onboardedMs == null ? at : Math.min(row.onboardedMs, at);
    if (CORE_VALUE_EVENTS.has(event.name) && (row.firstValueMs == null || at < row.firstValueMs)) {
      row.firstValueMs = at;
      row.firstValueName = event.name;
    }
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
  const valueMixCounts = new Map<string, Set<string>>();
  for (const row of stepFirstValue) {
    const eventName = row.firstValueName || "unknown";
    const usersForEvent = valueMixCounts.get(eventName) || new Set<string>();
    usersForEvent.add(row.id);
    valueMixCounts.set(eventName, usersForEvent);
  }
  const activation: AnalyticsDashboard["activation"] = {
    steps: activationSteps,
    biggestLeak,
    medianTtvMin: (() => {
      const median = medianOf(stepFirstValue.map((row) => (row.firstValueMs! - row.firstMs) / 60_000));
      return median == null ? null : Math.round(median);
    })(),
    valueMix: [...valueMixCounts.entries()]
      .map(([event, set]) => ({ event, label: CORE_VALUE_EVENT_LABELS[event] || event, users: set.size }))
      .sort((a, b) => b.users - a.users || a.label.localeCompare(b.label))
      .slice(0, 8),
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
  for (const event of paywallPurchaseOperationalErrors) {
    const code = analyticsPaywallErrorCode(event);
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
      errorUsers: new Set(paywallPurchaseOperationalErrors.map(analyticsUserKey)).size,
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
    segment === "all"
      ? "Showing ALL traffic — real users and TestFlight sandbox testers combined."
      : segment === "sandbox"
        ? "Showing SANDBOX/TestFlight testers only — this is your own test traffic, not real users."
        : `Showing REAL users — ${segmentCounts.sandbox.users} confirmed sandbox/test identit${segmentCounts.sandbox.users === 1 ? "y is" : "ies are"} hidden. Sandbox = matched a TestFlight entitlement, a sandbox build tag, or a debug login.`,
  ];
  if ((users.size || 0) < 50) dataNotes.push(`Only ${users.size} users in range — differences under n=50 are noise, not signal.`);
  if (versionFilter.minBuild != null || versionFilter.appVersion) {
    const label = versionFilter.minBuild != null ? `build ${versionFilter.minBuild}+` : versionFilter.appVersion;
    dataNotes.push(`Build filter active (${label}): ${versionFilter.productEventsAfter}/${versionFilter.productEventsBefore} product events kept. Marketing/site events are not build-filtered.`);
  }
  dataNotes.push("New installs mean first observed app open/event in Fasti analytics, not App Store Connect first-time downloads.");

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
        errors: analyticsMetric(paywallPurchaseOperationalErrors),
        latestErrors: paywallOperationalErrors.slice(0, 20).map(paywallErrorDiagnostic),
      },
      reviewPrompt: {
        views: metric("review_prompt_view"),
        requested: metric("review_prompt_requested"),
        manualRequests: metric("review_manual_request"),
        storeNavigations: metric("review_store_open"),
      },
      growthSignals: {
        onboardingCompleted: analyticsMetric(events.filter(isOnboardingCompletionEvent)),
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
    versionFilter,
    versionCohorts,
    segments: { active: segment, ...segmentCounts },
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
    versionFilter: dashboard.versionFilter,
    versionCohorts: dashboard.versionCohorts,
    segments: dashboard.segments,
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
            `- segments.active tells you whether these numbers are real users, sandbox/TestFlight testers, or all combined; never conflate sandbox testing with real traction.\n` +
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

app.get("/api/config", socialLimit, requireAppUser, async (_req, res) => {
  try {
    res.set("Cache-Control", "private, max-age=60");
    return res.json(await loadSharingConfig());
  } catch (e: any) {
    console.error("[social] config error:", e?.message || e);
    return res.status(503).json({ error: "config_unavailable" });
  }
});

app.post("/api/social/profile", socialLimit, requireAppUser, async (req, res) => {
  const result = await upsertSocialProfile(currentAppUser(res), req.body || {});
  return res.status(result.status).json(result.body);
});

app.get("/api/social/profile/:handleOrUid", socialLimit, requireAppUser, async (req, res) => {
  try {
    const profile = await resolveSocialProfile(req.params.handleOrUid);
    if (!profile) return res.status(404).json({ ok: false, error: "profile_not_found" });
    return res.json({ ok: true, profile });
  } catch (e: any) {
    console.error("[social] profile lookup error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "profile_lookup_failed" });
  }
});

app.post("/api/social/contacts/match", socialLimit, requireAppUser, async (req, res) => {
  try {
    const result = await applySocialContactEndpoint(currentAppUser(res), req.body || {});
    return res.json({ ok: true, registered: result.registered, matches: result.matches });
  } catch (e: any) {
    console.error("[social] contacts match error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "contact_match_failed" });
  }
});

app.post("/api/social/connect", socialLimit, requireAppUser, async (req, res) => {
  try {
    const user = currentAppUser(res);
    const toUid = cleanPortalText(req.body?.toUid, 160);
    const toHandle = cleanPortalText(req.body?.toHandle, 80);
    const target = toUid ? await getSocialProfileByUid(toUid) : toHandle ? await getSocialProfileByHandle(toHandle) : null;
    if (!target) return res.status(404).json({ ok: false, error: "profile_not_found" });
    const result = await connectSocialUsers(user, target);
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[social] connect error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "connect_failed" });
  }
});

app.post("/api/social/respond", socialLimit, requireAppUser, async (req, res) => {
  try {
    const result = await respondToSocialConnection(currentAppUser(res), req.body?.pairId, req.body?.action);
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[social] respond error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "respond_failed" });
  }
});

app.get("/api/social/connections", socialLimit, requireAppUser, async (_req, res) => {
  try {
    const connections = await listSocialConnections(currentAppUser(res));
    return res.json({ ok: true, connections });
  } catch (e: any) {
    console.error("[social] connections error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "connections_failed" });
  }
});

app.post("/api/share/create", shareLimit, requireAppUser, async (req, res) => {
  try {
    const result = await createShare(currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share] create error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_create_failed" });
  }
});

app.post("/api/share/update", shareLimit, requireAppUser, async (req, res) => {
  try {
    const result = await updateShare(currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share] update error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_update_failed" });
  }
});

app.post("/api/share/revoke", shareLimit, requireAppUser, async (req, res) => {
  try {
    const result = await revokeShare(currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share] revoke error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_revoke_failed" });
  }
});

app.post("/api/share/leave", shareLimit, requireAppUser, async (req, res) => {
  try {
    const result = await leaveShare(currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share] leave error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_leave_failed" });
  }
});

app.post("/api/share/reproject", shareLimit, requireAppUser, async (req, res) => {
  try {
    const result = await reprojectShares(currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share] reproject error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_reproject_failed" });
  }
});

app.post("/api/share/mutate", shareLimit, requireAppUser, async (req, res) => {
  try {
    const result = await mutateShare(currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share] mutate error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_mutate_failed" });
  }
});

app.get("/api/share/mine", shareLimit, requireAppUser, async (_req, res) => {
  try {
    const shares = await listSharesMine(currentAppUser(res));
    return res.json({ ok: true, ...shares });
  } catch (e: any) {
    console.error("[share] mine error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_mine_failed" });
  }
});

app.post("/api/share/respond", shareLimit, requireAppUser, async (req, res) => {
  try {
    const result = await respondToShare(currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share] respond error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_respond_failed" });
  }
});

/** Fires the SAME remote-push notification for any chat activity (text, proposal,
 *  planner card) to every other thread member — one choke point so message,
 *  proposal, and planner-in-chat activity all wake a backgrounded/killed app the
 *  same way. Fire-and-forget: sendPushToUid never throws, so nothing here can
 *  fail or slow down the response it's called from. */
function dispatchChatPush(thread: ChatThreadRecord, message: ChatMessageRecord, senderUid: string): void {
  const senderName = socialProfileForState(socialMemory, senderUid).displayName || "Someone";
  const title = thread.kind === "group" ? "New group message" : senderName;
  for (const uid of thread.memberUids) {
    if (uid === senderUid) continue;
    void sendPushToUid(uid, { title, body: message.text }, { kind: `sharing:${message.type}`, chatId: thread.chatId });
  }
}

app.post("/api/chat/send", chatLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.chat) return res.status(404).json({ ok: false, error: "chat_disabled" });
    const user = currentAppUser(res);
    const result = applyChatSendInMemory(socialMemory, chatMemory, groupMemory, user, req.body || {});
    if (result.status === 200 && result.body?.message && result.body?.thread) {
      dispatchChatPush(result.body.thread, result.body.message, user.uid);
    }
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[chat] send error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "chat_send_failed" });
  }
});

app.post("/api/chat/react", chatLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.chat) return res.status(404).json({ ok: false, error: "chat_disabled" });
    const result = applyChatReactInMemory(chatMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[chat] react error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "chat_react_failed" });
  }
});

app.post("/api/chat/edit", chatLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.chat) return res.status(404).json({ ok: false, error: "chat_disabled" });
    const result = applyChatEditInMemory(chatMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[chat] edit error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "chat_edit_failed" });
  }
});

app.post("/api/chat/delete", chatLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.chat) return res.status(404).json({ ok: false, error: "chat_disabled" });
    const result = applyChatDeleteInMemory(chatMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[chat] delete error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "chat_delete_failed" });
  }
});

app.post("/api/chat/read", chatLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.chat) return res.status(404).json({ ok: false, error: "chat_disabled" });
    const result = applyChatReadInMemory(socialMemory, chatMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[chat] read error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "chat_read_failed" });
  }
});

app.get("/api/chat/threads", chatLimit, requireAppUser, async (_req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.chat) return res.status(404).json({ ok: false, error: "chat_disabled" });
    return res.json(listChatThreadsInMemory(socialMemory, chatMemory, currentAppUser(res).uid));
  } catch (e: any) {
    console.error("[chat] threads error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "chat_threads_failed" });
  }
});

app.get("/api/chat/messages", chatLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.chat) return res.status(404).json({ ok: false, error: "chat_disabled" });
    const result = listChatMessagesInMemory(chatMemory, currentAppUser(res), req.query || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[chat] messages error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "chat_messages_failed" });
  }
});

// Planner-in-chat (Pro): the AI proposes reschedules of the pair's shared events,
// each routed through the confirm-gated proposal system. Never writes calendars.
app.post("/api/chat/planner", chatLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.plannerChat) return res.status(404).json({ ok: false, error: "planner_chat_disabled" });
    const user = currentAppUser(res);
    if (user.tier !== "pro") return res.status(403).json({ ok: false, error: "upgrade_required", tier: "pro" });
    const chatId = cleanPortalText(req.body?.chatId, 180);
    const message = cleanChatText(req.body?.message, 1000);
    const thread = chatId ? chatMemory.threads.get(chatId) : null;
    if (!thread || !thread.memberUids.includes(user.uid)) return res.status(404).json({ ok: false, error: "chat_not_found" });
    if (thread.kind !== "dm") return res.status(400).json({ ok: false, error: "planner_dm_only" });
    if (!message) return res.status(400).json({ ok: false, error: "empty_message" });
    const counterparty = thread.memberUids.find((u) => u !== user.uid) || "";
    // A blocked pair reads as "no such chat" — never distinguishable from a stale id.
    if (!counterparty || isSharePairBlocked(socialMemory, user.uid, counterparty)) return res.status(404).json({ ok: false, error: "chat_not_found" });

    const candidates = sharedEventsForPairInMemory(shareMemory, user.uid, counterparty)
      .map((s) => ({
        shareId: s.shareId,
        eventId: String((s.event as any).id || ""),
        owner: s.ownerUid === user.uid ? "you" : "them",
        title: cleanPortalText((s.event as any).title, 120),
        date: cleanPortalText((s.event as any).date, 20),
        start: cleanPortalText((s.event as any).start, 8),
        end: cleanPortalText((s.event as any).end, 8),
      }))
      .filter((c) => c.eventId && c.date && c.start && c.end);

    if (!candidates.length) {
      const routed = applyChatPlannerResultInMemory(shareMemory, socialMemory, proposalMemory, chatMemory, user, {
        chatId,
        reply: "You don't share any events with them yet, so there's nothing for me to reschedule. Share a schedule first, then ask me again.",
        proposals: [],
      });
      return res.status(routed.status).json(routed.body);
    }

    const sys = `You are Fasti's scheduling copilot working inside a 1:1 chat between two people who share calendars. Your ONLY power is to propose new TIMES for the EXISTING shared events listed below — you cannot create, delete, or invent events, and you cannot touch anything not in this list. Each proposal you make becomes a request the OTHER person must accept, so be deliberate.
Write "reply" in ${langName(req.body?.lang)} as a short, friendly explanation of the plan (one or two sentences).
SHARED EVENTS (the only things you may reschedule — copy shareId + eventId exactly):
${JSON.stringify(candidates)}
Rules:
- Resolve relative dates ("tomorrow", "friday") against today = ${cleanPortalText(req.body?.today, 20) || "unknown"}.
- Only emit a proposal when the user clearly wants to move something. Every "proposed" time must DIFFER from that event's current time and have end > start, both "HH:mm" 24-hour.
- Never propose an event's existing time. If nothing should change, return an empty "proposals" array and say why in "reply".
- Only touch the events the user actually referenced; do not reschedule everything.
OUTPUT: a single JSON object { "reply": string, "proposals": [ { "shareId": string, "eventId": string, "proposed": { "date":"YYYY-MM-DD", "start":"HH:mm", "end":"HH:mm" }, "note"?: string } ] }.`;

    let planned: { reply?: unknown; proposals?: unknown } | null = null;
    try {
      const response = await generateRobust(
        { contents: [{ role: "user", parts: [{ text: message }] }], config: { systemInstruction: sys, temperature: 0.3, responseMimeType: "application/json" } },
        uniqueModels([PLANNER_FAST_MODEL, PLANNER_STRONG_MODEL]),
        { attempts: 1, timeoutMs: 18_000 },
      );
      planned = safeJsonParse(response.text, null as any);
    } catch (e: any) {
      console.error("[chat] planner ai error:", e?.message || e);
    }
    if (!planned || typeof planned !== "object") return res.status(502).json({ ok: false, error: "planner_unavailable" });

    // Allowlist: a proposal target must be one of THIS pair's shared events. The
    // model cannot smuggle in a shareId/eventId outside what they actually share.
    const allow = new Set(candidates.map((c) => `${c.shareId}::${c.eventId}`));
    const proposals = (Array.isArray(planned.proposals) ? planned.proposals : [])
      .filter((p: any) => allow.has(`${cleanPortalText(p?.shareId, 120)}::${cleanPortalText(p?.eventId, 160)}`));
    const routed = applyChatPlannerResultInMemory(shareMemory, socialMemory, proposalMemory, chatMemory, user, {
      chatId,
      reply: typeof planned.reply === "string" ? planned.reply : "",
      proposals,
    });
    if (routed.status === 200 && routed.body?.message) {
      dispatchChatPush(thread, routed.body.message, user.uid);
    }
    return res.status(routed.status).json(routed.body);
  } catch (e: any) {
    console.error("[chat] planner error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "chat_planner_failed" });
  }
});

app.post("/api/share/propose", shareLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.proposals) return res.status(404).json({ ok: false, error: "proposals_disabled" });
    const result = applyShareProposeInMemory(shareMemory, socialMemory, proposalMemory, chatMemory, currentAppUser(res), req.body || {});
    if (result.status === 200 && result.body?.proposal) {
      const p = result.body.proposal;
      void sendPushToUid(p.toUid, { title: "Reschedule request", body: p.note || "Someone proposed a new time for a shared event." }, { kind: "sharing:proposal" });
    }
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share] propose error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_propose_failed" });
  }
});

app.post("/api/share/proposal/respond", shareLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.proposals) return res.status(404).json({ ok: false, error: "proposals_disabled" });
    const result = applyShareProposalRespondInMemory(shareMemory, socialMemory, proposalMemory, chatMemory, currentAppUser(res), req.body || {}, config);
    if (result.status === 200 && result.body?.proposal) {
      const p = result.body.proposal;
      const verb = p.status === "accepted" ? "accepted" : p.status === "declined" ? "declined" : null;
      if (verb) void sendPushToUid(p.fromUid, { title: "Reschedule update", body: `Your reschedule request was ${verb}.` }, { kind: "sharing:proposal" });
    }
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share] proposal respond error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_proposal_respond_failed" });
  }
});

app.get("/api/group/mine", groupLimit, requireAppUser, async (_req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.groups) return res.status(404).json({ ok: false, error: "groups_disabled" });
    const result = listMyGroupsInMemory(groupMemory, socialMemory, currentAppUser(res).uid);
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[group] mine error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "group_mine_failed" });
  }
});

app.post("/api/group/create", groupLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.groups) return res.status(404).json({ ok: false, error: "groups_disabled" });
    const result = applyGroupCreateInMemory(groupMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[group] create error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "group_create_failed" });
  }
});

app.post("/api/group/invite", groupLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.groups) return res.status(404).json({ ok: false, error: "groups_disabled" });
    const result = applyGroupInviteInMemory(groupMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[group] invite error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "group_invite_failed" });
  }
});

app.get("/api/group/invite/preview/:token", shareLinkLimit, async (req, res) => {
  try {
    const result = previewGroupInviteInMemory(groupMemory, socialMemory, req.params.token);
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[group] invite preview error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "group_invite_preview_failed" });
  }
});

app.post("/api/group/join", groupLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.groups) return res.status(404).json({ ok: false, error: "groups_disabled" });
    const result = applyGroupJoinInMemory(groupMemory, shareMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[group] join error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "group_join_failed" });
  }
});

app.post("/api/group/leave", groupLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.groups) return res.status(404).json({ ok: false, error: "groups_disabled" });
    const result = applyGroupLeaveInMemory(groupMemory, shareMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[group] leave error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "group_leave_failed" });
  }
});

app.post("/api/group/kick", groupLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.groups) return res.status(404).json({ ok: false, error: "groups_disabled" });
    const result = applyGroupKickInMemory(groupMemory, shareMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[group] kick error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "group_kick_failed" });
  }
});

app.post("/api/group/disband", groupLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.groups) return res.status(404).json({ ok: false, error: "groups_disabled" });
    const result = applyGroupDisbandInMemory(groupMemory, shareMemory, socialMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[group] disband error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "group_disband_failed" });
  }
});

app.post("/api/share/link/create", shareLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.enabled) return res.status(404).json({ ok: false, error: "sharing_disabled" });
    if (req.body?.kind === "ics" && !config.sharing.icsFeed) return res.status(404).json({ ok: false, error: "ics_disabled" });
    const result = applyShareLinkCreateInMemory(shareLinkMemory, shareMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share-link] create error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_link_create_failed" });
  }
});

app.get("/api/share/link/preview/:token", shareLinkLimit, async (req, res) => {
  try {
    const result = previewShareLinkInMemory(shareLinkMemory, shareMemory, socialMemory, req.params.token);
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share-link] preview error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_link_preview_failed" });
  }
});

app.post("/api/share/link/claim", shareLinkLimit, requireAppUser, async (req, res) => {
  try {
    const config = await loadSharingConfig();
    if (!config.sharing.enabled) return res.status(404).json({ ok: false, error: "sharing_disabled" });
    const result = claimShareLinkInMemory(shareLinkMemory, shareMemory, socialMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share-link] claim error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_link_claim_failed" });
  }
});

app.post("/api/share/link/revoke", shareLimit, requireAppUser, async (req, res) => {
  try {
    const result = revokeShareLinkInMemory(shareLinkMemory, currentAppUser(res), req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[share-link] revoke error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "share_link_revoke_failed" });
  }
});

app.get("/api/share/ics/:token.ics", shareLinkLimit, async (req, res) => {
  try {
    const link = resolveShareLinkToken(shareLinkMemory, req.params.token);
    if (linkUnavailable(link) || link?.kind !== "ics") return res.status(410).type("text/plain").send("Share feed unavailable");
    const grant = shareMemory.grants.get(link.shareId);
    if (!grant || grant.status !== "active") return res.status(410).type("text/plain").send("Share feed unavailable");
    const events = shareEventRecordsForGrant(shareMemory, grant.shareId).map((row) => row.event);
    res.set("Cache-Control", "public, max-age=300");
    return res.type("text/calendar").send(buildShareIcs(events, { calendarName: "Fasti shared schedule" }));
  } catch (e: any) {
    console.error("[share-link] ics error:", e?.message || e);
    return res.status(500).type("text/plain").send("Feed failed");
  }
});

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

// Client-side crash reports (React error boundaries). No auth required — a crash
// can happen before sign-in — and never let a reporting failure surface to the
// user, since the whole point is a silent, best-effort safety net.
app.post("/api/client-error", clientErrorLimit, async (req, res) => {
  try {
    const message = cleanFeedbackText(req.body?.message, 500);
    const stack = cleanFeedbackText(req.body?.stack, 4000);
    const componentStack = cleanFeedbackText(req.body?.componentStack, 4000);
    const label = cleanFeedbackText(req.body?.label, 64) || "app";
    const platform = cleanFeedbackText(req.body?.platform, 64);
    const page = cleanFeedbackText(req.body?.page, 80);
    const appVersion = cleanFeedbackText(req.get("x-ss-version") || req.body?.appVersion, 64);
    if (!message) return res.status(400).json({ ok: false, error: "empty_error" });
    const installId = (req.get("x-ss-install") || req.ip || req.get("x-forwarded-for") || "unknown").slice(0, 160);
    const trusted = await trustedRequestContext(req);
    const fingerprint = clientErrorFingerprint(message, componentStack);
    const entry = await saveClientError({
      message,
      stack,
      componentStack,
      label,
      createdAt: isoNow(),
      installHash: hashId(installId),
      tier: trusted.tier,
      appVersion,
      platform,
      page,
      fingerprint,
    });
    return res.json({ ok: true, id: entry?.id ?? null, deduped: !entry });
  } catch (e: any) {
    console.warn("[client-error] report failed:", e?.message || e);
    // Best-effort only — never make the client think reporting the crash itself failed loudly.
    return res.json({ ok: false });
  }
});

app.get("/api/client-error/admin", requireFeedbackAdmin, async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 100, 250));
    const entries = await listClientErrors(limit);
    return res.json({ ok: true, count: entries.length, entries });
  } catch (e: any) {
    console.error("[client-error] list failed:", e?.message || e);
    return res.status(500).json({ error: "client_error_list_failed" });
  }
});

app.post("/api/push/register", pushLimit, requireAppUser, async (req, res) => {
  try {
    const result = await registerPushToken(currentAppUser(res).uid, req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[push] register error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "push_register_failed" });
  }
});

app.post("/api/push/unregister", pushLimit, requireAppUser, async (req, res) => {
  try {
    const result = await unregisterPushToken(req.body || {});
    return res.status(result.status).json(result.body);
  } catch (e: any) {
    console.error("[push] unregister error:", e?.message || e);
    return res.status(500).json({ ok: false, error: "push_unregister_failed" });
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
function normalizeAnalyticsSegment(raw: unknown): "real" | "sandbox" | "all" {
  return raw === "sandbox" || raw === "all" ? raw : "real";
}

async function composeAdminAnalyticsDashboard(
  days: number,
  segment: "real" | "sandbox" | "all" = "real",
  limit = 6000,
  filters: { appVersion?: string; minBuild?: number | null } = {},
): Promise<AnalyticsDashboard> {
  const fetchDays = Math.max(days + 31, Math.min(days * 2, 180));
  const [events, entitlements, ledger] = await Promise.all([
    listAnalyticsEvents(fetchDays, limit),
    listServerEntitlements().catch((e) => { console.warn("[portal] entitlements read failed:", e?.message || e); return []; }),
    listRecentPartnerLedger().catch((e) => { console.warn("[portal] ledger read failed:", e?.message || e); return []; }),
  ]);
  const classifier = classifyAnalyticsEnvironments(events, entitlements);
  const dashboard = buildAnalyticsDashboard(events, days, {
    truncated: events.length >= limit,
    segment,
    envOf: classifier.ofEvent,
    envOfKey: classifier.ofKey,
    appVersion: filters.appVersion,
    minBuild: filters.minBuild,
  });
  // Revenue is always production truth (entitlement-environment based) regardless
  // of which analytics segment is shown.
  dashboard.revenue = buildRevenueSummary(entitlements, ledger, Date.now(), daysAgoIso(days));
  dashboard.alerts = buildAlerts(dashboard, dashboard.revenue);
  return dashboard;
}

app.get("/api/portal/admin/analytics", requirePortalAdmin, async (req, res) => {
  try {
    const days = Math.max(1, Math.min(Number(req.query.days) || 30, 180));
    const segment = normalizeAnalyticsSegment(req.query.segment);
    const minBuildRaw = Number(req.query.minBuild);
    const minBuild = Number.isFinite(minBuildRaw) && minBuildRaw > 0 ? Math.round(minBuildRaw) : null;
    const dashboard = await composeAdminAnalyticsDashboard(days, segment, Number(req.query.limit) || 6000, {
      appVersion: cleanPortalText(req.query.appVersion, 64),
      minBuild,
    });
    return res.json({ ok: true, dashboard });
  } catch (e: any) {
    console.error("[portal] analytics dashboard failed:", e?.message || e);
    return res.status(500).json({ error: "portal_analytics_failed" });
  }
});

app.post("/api/portal/admin/analytics/ask", requirePortalAdmin, async (req, res) => {
  try {
    const days = Math.max(1, Math.min(Number(req.body?.days) || 30, 180));
    const minBuildRaw = Number(req.body?.minBuild);
    const minBuild = Number.isFinite(minBuildRaw) && minBuildRaw > 0 ? Math.round(minBuildRaw) : null;
    const dashboard = await composeAdminAnalyticsDashboard(days, normalizeAnalyticsSegment(req.body?.segment), 6000, {
      appVersion: cleanPortalText(req.body?.appVersion, 64),
      minBuild,
    });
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
    recurrence: { type: Type.STRING, description: "none | daily | weekly | biweekly | monthly | yearly" },
    recurrenceEnd: { type: Type.STRING, description: "optional ISO date YYYY-MM-DD when a series ends" },
    recurrenceStepDays: { type: Type.NUMBER, description: "optional explicit day interval for rotating schedules" },
    reminderLeadMinutes: { type: Type.NUMBER, description: "optional notification lead time in minutes; null/omit for app default" },
    priority: { type: Type.STRING, description: "urgent | important | normal" },
    tags: { type: Type.ARRAY, items: { type: Type.STRING }, description: "short user-visible labels" },
    tasks: {
      type: Type.ARRAY,
      description: "small checklist items inside the event",
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          text: { type: Type.STRING },
          done: { type: Type.BOOLEAN },
        },
      },
    },
    done: { type: Type.BOOLEAN },
    cancelled: { type: Type.BOOLEAN },
    commuteMethod: { type: Type.STRING, description: "walk | bike | transit | car | uber | lyft" },
    payRate: { type: Type.NUMBER },
    commission: { type: Type.NUMBER },
    actualPayReceived: { type: Type.NUMBER },
    workProfileId: { type: Type.STRING },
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
    recurrenceEnd: { type: Type.STRING },
    recurrenceStepDays: { type: Type.NUMBER },
    reminderLeadMinutes: { type: Type.NUMBER },
    priority: { type: Type.STRING },
    tags: { type: Type.ARRAY, items: { type: Type.STRING } },
    tasks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          text: { type: Type.STRING },
          done: { type: Type.BOOLEAN },
        },
      },
    },
    done: { type: Type.BOOLEAN },
    cancelled: { type: Type.BOOLEAN },
    commuteMethod: { type: Type.STRING },
    payRate: { type: Type.NUMBER },
    commission: { type: Type.NUMBER },
    actualPayReceived: { type: Type.NUMBER },
    workProfileId: { type: Type.STRING },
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
    op: { type: Type.STRING, description: "add | edit | delete | set | contribute | merge | append | remove | toggle | increment | setPath" },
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
// Each signed-in user has a shareable code generated by the client. A friend who
// redeems it gets REFERRAL_REDEEMER_DAYS of Pro; the referrer earns
// REFERRAL_REFERRER_DAYS (claimed on their next /status read).
//
// IMPORTANT SECURITY MODEL:
// - Redemption is account-bound, not device-bound. The historical install-only
//   model let someone generate a code on one device, sign in on another device,
//   and redeem their own code because the server saw two installs. We now require
//   Firebase auth for every 14-day code grant and store redemption markers for the
//   UID + canonical email + current install aliases.
// - Anonymous register/status remain best-effort for old clients, but anonymous
//   installs can no longer mint new redeemable trial codes.
// Firestore-backed when available, with an in-memory fallback so dev/single-instance works.
const REFERRAL_REDEEMER_DAYS = 14;
const REFERRAL_REFERRER_DAYS = 14;
const REFERRAL_CODE_MAX_USES = 50; // anti-abuse cap per code
// In-memory fallback stores (per-instance; Firestore is authoritative when configured).
const memReferralCodes = new Map<string, string>();        // code → ownerHash
const memReferralCodeAliases = new Map<string, string[]>(); // code → owner identity aliases
const memReferralRedeemed = new Map<string, string>();     // redeemerHash → code
const memReferralPending = new Map<string, number>();      // ownerHash → pending days
const memReferralCount = new Map<string, number>();        // code → uses

function referralInstallHash(req: Request): string {
  return installHashFromRequest(req);
}
function cleanReferralCode(raw: unknown): string {
  return cleanReferralCodeValue(raw, 24);
}
type ReferralActor = {
  authenticated: boolean;
  primary: string;
  aliases: string[];
  pendingKeys: string[];
  installHash: string;
  uid?: string;
  email?: string;
  canonicalEmail?: string;
};

function canonicalReferralEmail(value: unknown): string {
  const email = normalizeEmail(value);
  const at = email.lastIndexOf("@");
  if (at <= 0) return email;
  let local = email.slice(0, at);
  let domain = email.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.split("+")[0].replace(/\./g, "");
  return local && domain ? `${local}@${domain}` : email;
}

function referralIdentityDocId(identity: string): string {
  return `rid_${hashId(`referral-identity:${identity}`)}`;
}

function uniqueReferralKeys(values: Array<string | undefined | null>): string[] {
  return [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))];
}

function referralUidIdentity(uid: string): string {
  return `uid:${hashId(`firebase:${uid}`)}`;
}

function referralEmailIdentity(email: string): string {
  return `email:${hashId(`referral-email:${canonicalReferralEmail(email)}`)}`;
}

function referralInstallIdentity(installHash: string): string {
  return `install:${installHash}`;
}

function referralAliasesFromOwner(raw: any): string[] {
  const aliases = Array.isArray(raw?.ownerAliases) ? raw.ownerAliases.map((v: unknown) => cleanPortalText(v, 120)).filter(Boolean) : [];
  const owner = cleanPortalText(raw?.owner ?? raw, 120);
  if (owner) aliases.push(owner.includes(":") ? owner : referralInstallIdentity(owner));
  return uniqueReferralKeys(aliases);
}

function referralAliasesOverlap(a: string[], b: string[]): boolean {
  const right = new Set(b);
  return a.some((value) => right.has(value));
}

function referralOwnerIsAccountBacked(ownerAliases: string[]): boolean {
  return ownerAliases.some((alias) => alias.startsWith("uid:") || alias.startsWith("email:"));
}

async function referralActor(req: Request, options: { requireAuth?: boolean } = {}): Promise<ReferralActor> {
  const installHash = referralInstallHash(req);
  const installIdentity = referralInstallIdentity(installHash);
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (token) {
    try {
      const verified = await verifyFirebaseIdToken(token);
      const canonicalEmail = verified.email ? canonicalReferralEmail(verified.email) : "";
      const primary = referralUidIdentity(verified.uid);
      const aliases = uniqueReferralKeys([
        primary,
        canonicalEmail ? referralEmailIdentity(canonicalEmail) : "",
        installIdentity,
      ]);
      return {
        authenticated: true,
        primary,
        aliases,
        pendingKeys: uniqueReferralKeys([...aliases, installHash]),
        installHash,
        uid: verified.uid,
        email: verified.email,
        canonicalEmail,
      };
    } catch (e: any) {
      console.warn("[referral] ignoring invalid Firebase token:", e?.message || e);
    }
  }
  if (options.requireAuth) {
    const err = new Error("sign_in_required") as Error & { status?: number };
    err.status = 401;
    throw err;
  }
  return {
    authenticated: false,
    primary: installIdentity,
    aliases: [installIdentity],
    pendingKeys: uniqueReferralKeys([installIdentity, installHash]),
    installHash,
  };
}

function memoryReferralAlreadyRedeemed(actor: ReferralActor): boolean {
  return actor.pendingKeys.some((key) => memReferralRedeemed.has(key));
}

function memoryMarkReferralRedeemed(actor: ReferralActor, code: string): void {
  for (const key of actor.pendingKeys) memReferralRedeemed.set(key, code);
}

async function firestoreReferralRedemptionGuard(tx: Transaction, fs: Firestore, actor: ReferralActor) {
  const ids = uniqueReferralKeys([
    ...actor.aliases.map(referralIdentityDocId),
    actor.installHash, // legacy install-doc compatibility
  ]);
  const refs = ids.map((id) => fs.collection("referral_redemptions").doc(id));
  const snaps = await Promise.all(refs.map((ref) => tx.get(ref)));
  const existing = snaps.find((snap) => snap.exists);
  if (existing) {
    return { ok: false as const, status: 400, message: "You've already used a trial code." };
  }
  return { ok: true as const, refs };
}

function firestoreSetReferralRedemptions(
  tx: Transaction,
  refs: DocumentReference[],
  actor: ReferralActor,
  code: string,
  kind: "referral" | "partner",
) {
  for (const ref of refs) {
    tx.set(ref, {
      code,
      kind,
      redeemer: actor.primary,
      aliases: actor.aliases,
      installHash: actor.installHash,
      emailHash: actor.canonicalEmail ? hashId(`referral-email-plain:${actor.canonicalEmail}`) : "",
      ts: FieldValue.serverTimestamp(),
    }, { merge: false });
  }
}

export const __referralSecurityForTest = {
  canonicalReferralEmail,
  referralAliasesOverlap,
  referralOwnerIsAccountBacked,
  referralAliasesFromOwner,
  referralUidIdentity,
  referralEmailIdentity,
  referralInstallIdentity,
  uniqueReferralKeys,
};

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
  const actor = await referralActor(req).catch(() => null);
  linkPartnerAttributionFromRequest(req, "status").catch(() => {});
  // Old clients may call register before Firebase finishes restoring. Treat
  // that as harmless, but do not let anonymous installs mint redeemable codes.
  if (!actor?.authenticated) return res.json({ ok: true, registered: false, reason: "sign_in_required" });
  const fs = quotaStore();
  if (!fs) {
    const existingOwner = memReferralCodes.get(code);
    const existingAliases = uniqueReferralKeys([
      ...(memReferralCodeAliases.get(code) || []),
      ...referralAliasesFromOwner(existingOwner),
    ]);
    if (!existingOwner || referralAliasesOverlap(existingAliases, actor.aliases)) {
      memReferralCodes.set(code, actor.primary);
      memReferralCodeAliases.set(code, uniqueReferralKeys([...existingAliases, ...actor.aliases]));
    }
    return res.json({ ok: true, registered: true });
  }
  try {
    const ref = fs.collection("referral_codes").doc(code);
    await fs.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        tx.set(ref, {
          owner: actor.primary,
          ownerAliases: actor.aliases,
          ownerKind: "account",
          installHash: actor.installHash,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        return;
      }
      const existingAliases = referralAliasesFromOwner(snap.data());
      if (referralAliasesOverlap(existingAliases, actor.aliases)) {
        tx.set(ref, {
          owner: actor.primary,
          ownerAliases: uniqueReferralKeys([...existingAliases, ...actor.aliases]),
          ownerKind: "account",
          installHash: actor.installHash,
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
    });
    return res.json({ ok: true, registered: true });
  } catch {
    return res.json({ ok: true, registered: false }); // registration is best-effort
  }
});

app.post("/api/referral/redeem", express.json(), async (req, res) => {
  const code = cleanReferralCode(req.body?.code);
  if (!code) return res.status(400).json({ ok: false, message: "Enter a code." });
  let actor: ReferralActor;
  try {
    actor = await referralActor(req, { requireAuth: true });
  } catch {
    return res.status(401).json({ ok: false, message: "Sign in to redeem a trial code." });
  }
  const partner = await findPortalRecordByReferralCode(code).catch((e: any) => {
    console.warn("[referral] partner code lookup failed:", e?.message || e);
    return null;
  });
  if (partner) {
    const partnerEmail = canonicalReferralEmail(partner.email);
    if (partnerEmail && actor.canonicalEmail && partnerEmail === actor.canonicalEmail) {
      return res.status(400).json({ ok: false, message: "You can't redeem your own code." });
    }
    const fs = quotaStore();
    if (!fs) {
      if (memoryReferralAlreadyRedeemed(actor)) return res.status(400).json({ ok: false, message: "You've already used a trial code." });
      memoryMarkReferralRedeemed(actor, code);
      await upsertPartnerAttribution(partner, req, "redeem").catch((e: any) => {
        console.warn("[referral] partner attribution failed:", e?.message || e);
      });
      await recordPartnerReferralEvent(partner, req, "redeem", "in-app-code").catch((e: any) => {
        console.warn("[referral] partner redeem event failed:", e?.message || e);
      });
      return res.json({ ok: true, days: REFERRAL_REDEEMER_DAYS, partner: true });
    }
    try {
      const result = await fs.runTransaction(async (tx) => {
        const guard = await firestoreReferralRedemptionGuard(tx, fs, actor);
        if (!guard.ok) return guard;
        firestoreSetReferralRedemptions(tx, guard.refs, actor, code, "partner");
        return { ok: true as const };
      });
      if (!result.ok) return res.status(result.status).json({ ok: false, message: result.message });
      await upsertPartnerAttribution(partner, req, "redeem").catch((e: any) => {
        console.warn("[referral] partner attribution failed:", e?.message || e);
      });
      await recordPartnerReferralEvent(partner, req, "redeem", "in-app-code").catch((e: any) => {
        console.warn("[referral] partner redeem event failed:", e?.message || e);
      });
      return res.json({ ok: true, days: REFERRAL_REDEEMER_DAYS, partner: true });
    } catch (e: any) {
      console.error("[referral] partner redeem error:", e?.message || e);
      return res.status(500).json({ ok: false, message: "Couldn't redeem right now." });
    }
  }
  const fs = quotaStore();
  if (!fs) {
    const owner = memReferralCodes.get(code);
    const ownerAliases = uniqueReferralKeys([
      ...(memReferralCodeAliases.get(code) || []),
      ...referralAliasesFromOwner(owner),
    ]);
    if (!owner) return res.status(400).json({ ok: false, message: "That code isn't valid." });
    if (!referralOwnerIsAccountBacked(ownerAliases)) return res.status(400).json({ ok: false, message: "Ask your friend to reopen Fasti while signed in, then try the code again." });
    if (referralAliasesOverlap(ownerAliases, actor.aliases)) return res.status(400).json({ ok: false, message: "You can't redeem your own code." });
    if (memoryReferralAlreadyRedeemed(actor)) return res.status(400).json({ ok: false, message: "You've already used a trial code." });
    if ((memReferralCount.get(code) || 0) >= REFERRAL_CODE_MAX_USES) return res.status(429).json({ ok: false, message: "This code has reached its limit." });
    memoryMarkReferralRedeemed(actor, code);
    memReferralCount.set(code, (memReferralCount.get(code) || 0) + 1);
    memReferralPending.set(owner, (memReferralPending.get(owner) || 0) + REFERRAL_REFERRER_DAYS);
    return res.json({ ok: true, days: REFERRAL_REDEEMER_DAYS });
  }
  try {
    const result = await fs.runTransaction(async (tx) => {
      const codeSnap = await tx.get(fs.collection("referral_codes").doc(code));
      if (!codeSnap.exists) return { ok: false as const, status: 400, message: "That code isn't valid." };
      const raw = codeSnap.data() as any;
      const owner = String(raw?.owner || "");
      const ownerAliases = referralAliasesFromOwner(raw);
      if (!owner) return { ok: false as const, status: 400, message: "That code isn't valid." };
      if (!referralOwnerIsAccountBacked(ownerAliases)) {
        return { ok: false as const, status: 400, message: "Ask your friend to reopen Fasti while signed in, then try the code again." };
      }
      if (referralAliasesOverlap(ownerAliases, actor.aliases)) return { ok: false as const, status: 400, message: "You can't redeem your own code." };
      const guard = await firestoreReferralRedemptionGuard(tx, fs, actor);
      if (!guard.ok) return guard;
      const uses = Number((codeSnap.data() as any)?.uses) || 0;
      if (uses >= REFERRAL_CODE_MAX_USES) return { ok: false as const, status: 429, message: "This code has reached its limit." };
      firestoreSetReferralRedemptions(tx, guard.refs, actor, code, "referral");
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
  const actor = await referralActor(req).catch(() => null);
  const pendingKeys = actor?.pendingKeys?.length ? actor.pendingKeys : uniqueReferralKeys([referralInstallIdentity(referralInstallHash(req)), referralInstallHash(req)]);
  const actorAliases = actor?.aliases?.length ? actor.aliases : pendingKeys;
  linkPartnerAttributionFromRequest(req, "status").catch(() => {});
  const fs = quotaStore();
  if (!fs) {
    let pending = 0;
    for (const key of pendingKeys) {
      pending += memReferralPending.get(key) || 0;
      memReferralPending.set(key, 0); // deliver-once
    }
    let referredCount = 0;
    for (const [referralCode, owner] of memReferralCodes) {
      const ownerAliases = uniqueReferralKeys([
        ...(memReferralCodeAliases.get(referralCode) || []),
        ...referralAliasesFromOwner(owner),
      ]);
      if (referralAliasesOverlap(ownerAliases, actorAliases)) referredCount += memReferralCount.get(referralCode) || 0;
    }
    return res.json({ code: "", referredCount, pendingDays: pending });
  }
  try {
    const pending = await fs.runTransaction(async (tx) => {
      const refs = pendingKeys.map((key) => fs.collection("referral_pending").doc(key));
      const snaps = await Promise.all(refs.map((ref) => tx.get(ref)));
      let days = 0;
      snaps.forEach((snap, index) => {
        const value = snap.exists ? Number((snap.data() as any)?.days) || 0 : 0;
        days += value;
        if (value > 0) tx.set(refs[index], { days: 0 }, { merge: true }); // deliver-once
      });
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

function assistantWorkdayCalendarReply(changes: any[], fallbackReply: unknown): string {
  const calendarAdds = changes.filter((change) => change?.op === "add" && change.event);
  if (calendarAdds.length >= 5) {
    const event = calendarAdds[0].event || {};
    const title = cleanPortalText(event.title || "that event", 80);
    const time = event.allDay
      ? " all day"
      : event.reminder
        ? event.start ? ` as a reminder at ${String(event.start)}` : " as a reminder"
        : event.start && event.end ? ` from ${String(event.start)} to ${String(event.end)}` : "";
    return `I've added ${title} every weekday${time}.`;
  }
  return assistantRepairedCalendarReply(changes, fallbackReply);
}

function assistantBlockedUnsafeDeleteReply(): string {
  return "I did not delete anything. That sounded like a weekday schedule correction, so I kept your calendar safe. Ask me to add the event every workday and I will create separate Monday-Friday weekly blocks.";
}

function wantsPlannerCalendarMutation(message: unknown): boolean {
  const text = String(message || "");
  const readOnly = /\b(what|when|where|how many|how much|show|list|tell me|do i have|am i|can i|should i|will i|is there|are there|look|check)\b/i;
  const action = /\b(add|schedule|create|book|put|block|remind|move|reschedule|shift|change|edit|rename|delete|remove|cancel|mark|complete|finish|done|undo|rewind|ajoute|deplace|supprime|agrega|mueve|elimina|füge|verschieb|lösche|adiciona|remarca)\b/i;
  const calendarish = /\b(event|events|calendar|schedule|class|lecture|lab|tutorial|shift|work|gym|appointment|meeting|deadline|exam|quiz|assignment|homework|study|task|todo|to-do|reminder|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekday|workday)\b/i;
  return action.test(text) && calendarish.test(text) && !(readOnly.test(text) && !/\b(add|schedule|create|book|put|block|remind|move|reschedule|shift|change|edit|rename|delete|remove|cancel|mark|complete|finish|done|undo|rewind)\b/i.test(text));
}

function replyClaimsCompletedMutation(reply: unknown): boolean {
  return /\b(i'?ve|i have|done|all set|updated|added|scheduled|created|moved|rescheduled|deleted|removed|cancelled|marked|changed|renamed)\b/i.test(String(reply || ""));
}

function uniqueModels(models: string[]): string[] {
  return [...new Set(models.map((model) => String(model || "").trim()).filter(Boolean))];
}

function plannerModelCandidates(input: {
  message: string;
  allowEdits: unknown;
  allowAppChanges: unknown;
  requestedAppMutation: unknown;
  contextSize: number;
}): string[] {
  const complex = assistantRequestLooksComplex(input);
  return complex
    ? uniqueModels([PLANNER_STRONG_MODEL, PLANNER_FALLBACK_MODEL, PLANNER_FAST_MODEL])
    : uniqueModels([PLANNER_FAST_MODEL, PLANNER_STRONG_MODEL, PLANNER_FALLBACK_MODEL]);
}

type PlannerAssistantData = { reply: string; changes: any[]; appChanges: PlannerAppChange[]; plannerReply?: any; plannerMeta?: Record<string, unknown> };

function parsePlannerAssistantData(text: string | undefined | null): PlannerAssistantData | null {
  const data = safeJsonParse<any>(text, null);
  if (!data || typeof data !== "object" || typeof data.reply !== "string") return null;
  return {
    reply: data.reply,
    changes: Array.isArray(data.changes) ? data.changes : [],
    appChanges: Array.isArray(data.appChanges) ? data.appChanges : [],
    // v3 structured-reply envelope (clarify/confirm/notice/suggestions); the
    // client validates it, so pass it through untouched when present.
    ...(data.plannerReply && typeof data.plannerReply === "object" ? { plannerReply: data.plannerReply } : {}),
  };
}

/** Read the client's declared v3 capabilities from the request context so the
 * prompt only offers abilities this client version can actually execute. */
function plannerClientCaps(context: any): { v3: boolean; structuredReply: boolean; genericOps: boolean; unknownFields: boolean } {
  const c = context?.plannerState?.clientContract || {};
  const v3 = Number(c.version) >= 3;
  return {
    v3,
    structuredReply: v3 && c.supportsStructuredReply === true,
    genericOps: v3 && Array.isArray(c.supportedAppOps) && c.supportedAppOps.includes("setPath"),
    unknownFields: v3 && c.unknownCalendarFieldPolicy === "passthrough",
  };
}

/** Capability-aware v3 prompt block — only offers abilities the client can run,
 * so new dialog patterns / ops ship server-only without a client rebuild. */
function plannerV3PromptBlock(caps: ReturnType<typeof plannerClientCaps>, allowAppChanges: boolean): string {
  if (!caps.v3) return "";
  const parts: string[] = ["\nADVANCED (this client supports planner contract v3):"];
  if (caps.structuredReply) {
    parts.push(
      `- You MAY return a "plannerReply" object to drive the conversation:\n` +
      `  • kind:"clarify" with "question" and up to 4 "options":[{"id","label"}] when ONE detail is missing/ambiguous — return NO changes; the user taps an option.\n` +
      `  • kind:"confirm" with "plan":{"steps":[{"label"}]} for a HIGH-BLAST-RADIUS action (bulk delete/edit ≥3 items, clearing a time range, a recurring-series change). Put the actual changes in "changes"/"appChanges"; the client WITHHOLDS them until the user taps Apply, so describe every step.\n` +
      `  • kind:"notice" with "body" to note a self-correction ("I set it to Tuesday — July 5 was a Sunday").\n` +
      `  • kind:"suggestions" with "chips":[{"label","sendPromptText"}] for optional non-mutating next steps.\n` +
      `  Omit plannerReply entirely for ordinary answers/creates.`,
    );
  }
  if (allowAppChanges && caps.genericOps) {
    parts.push(
      `- App-data generic ops (besides add/edit/delete/set/contribute): "increment" {field,value}, "toggle" {field}, "append"/"remove" {field,value}, "merge" (data object), "setPath" {path:"a.b.c",value}. Use them for precise field updates on an existing record (resolve its id first). Never target id/tier/billing/timestamps.`,
    );
  }
  if (caps.unknownFields) {
    parts.push(`- New event fields you emit are stored and shown even if not in the known list — use a clear camelCase key when a detail has no existing field.`);
  }
  return parts.join("\n");
}

/** Summarize the prior turn's apply-result so the model can self-correct. */
function plannerFeedbackDirective(context: any): string {
  const last = context?.plannerState?.lastApplyResult;
  const failed = Array.isArray(last?.app?.failedOps) ? last.app.failedOps : [];
  if (!failed.length) return "";
  const lines = failed.slice(0, 6).map((f: any) => `- ${f.domain}/${f.op}${f.id ? ` (id ${f.id})` : ""}: ${f.code} — ${f.message}`).join("\n");
  return `\nSELF-CORRECTION: your PREVIOUS turn had changes that DID NOT apply:\n${lines}\nThis turn, either fix them (resolve the right id from USER CONTEXT for TARGET_NOT_FOUND, supply the missing value for MISSING_REQUIRED, or drop a FORBIDDEN/UNKNOWN one) or ask one concise question. NEVER claim those succeeded.`;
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
    if (allowEdits && messageText) {
      const deterministicCalendar = deterministicCalendarChangesFromText(messageText, today);
      if (deterministicCalendar) {
        return res.json({
          reply: deterministicCalendar.reply,
          changes: deterministicCalendar.changes,
          appChanges: [],
        });
      }
    }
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
- Resolve relative dates against today. Avoid clashing with existing events. Keep "reply" a short confirmation of what you changed.
- The client supports planner contract v2 calendar fields: tasks, priority, tags, done/cancelled state, recurrenceEnd/recurrenceStepDays, commuteMethod, payRate/commission/actualPayReceived/workProfileId. Use these fields when they match the user's intent instead of hiding details in prose.
- For follow-ups ("it", "that", "same thing", "move the one you just added", "add tasks to it", "actually make it Tuesday", "undo that"): resolve the referent FIRST from USER CONTEXT.plannerState.lastApplyResult (the single item you JUST applied is the default "it" — but if that turn applied >1 item, do NOT guess), then plannerState.recentPlannerActions (match by id/title/date; skip entries with undone:true), then chat history. For "move it 2h"/"add tasks to it" emit an op:edit that changes ONLY the affected fields (never re-send the whole event; append tasks rather than replacing). "undo that" → return NO changes (the app owns undo). If the referent is still ambiguous or was undone, ask one concise question and return no changes.
- "Every workday", "every weekday", "business days", and "Monday-Friday" ALWAYS means Monday, Tuesday, Wednesday, Thursday, and Friday. Return FIVE separate op="add" weekly events, one anchored to each weekday, with the same title/time/details. NEVER represent weekday-only schedules as one weekly event, and NEVER use recurrence="daily" because that includes weekends.
- Do not delete existing calendar events to fix a recurring schedule unless the user explicitly asks to delete/remove/cancel something. Prefer adding the missing weekday blocks or asking a follow-up.`
  : `Do NOT return any changes — answer in words only.`}
${effectiveAllowAppChanges
  ? `You can modify the user's non-calendar app data by returning "appChanges". Put fields in "data" for op "add", or "patch" for op "edit". Use judgment to read intent from natural language — act on conversational statements, not just explicit commands ("I dropped $12 on lunch" = add a $12 food expense; "I get paid 800 every two weeks" = set up biweekly pay). Build EVERY field the user gave you; never paraphrase the data only in the reply.

RESOLVING WHICH ITEM (edit/delete/contribute): the user names items, not ids ("delete Netflix", "bump rent to 1400", "mark Quiz 1 done"). You MUST find the matching record in USER CONTEXT (expenses, debts, userGoals, workspace.courses / courseItems / courseSources, payProfile.workProfiles) by case-insensitive name/title match and copy its "id" into the appChange. NEVER emit an edit/delete/contribute without an id. If nothing matches, do NOT guess — tell the user you couldn't find it. If several match (e.g. two "MATH 101" terms), ask which one before changing anything.
SELF-CORRECTION: If USER CONTEXT.plannerState.lastApplyResult.app.failedOps has failures from the previous turn, use those machine codes before replying. MISSING_REQUIRED -> ask for the exact missing field or retry only if the user provided it. TARGET_NOT_FOUND -> ask which existing item or say you couldn't find it. VALIDATION_REJECTED/NO_EFFECT -> reform the payload using allowed fields/values, or admit nothing changed. Never claim success when failedOps are present.

- domain "expense": add/edit/delete an expense or income line. For every line set:
  • amount: a positive NUMBER (strip currency/commas: "$1,234.50"->1234.5, "CA$95"->95). Never 0/omitted when a price was stated.
  • flow: "expense" or "income" (income categories — refund/sale/gift/tips/bonus/wage/commission — must use flow="income").
  • category: INFER from the merchant — Netflix/Disney+/Spotify/Prime/Apple/Google Play->subscription; rideshare/bus/gas->transport; gym/pharmacy->health; rent/mortgage->housing; phone/internet/utilities/insurance->bills; restaurants->food; groceries->groceries; coffee->coffee. Merchant subscriptions/payments are normal expense records and MAY use category="subscription". (expense: food,groceries,coffee,transport,housing,bills,subscription,shopping,entertainment,health,school,fun,other. income: wage,tips,bonus,commission,refund,sale,gift,other.)
  • recurring: none|daily|weekly|biweekly|monthly from the cadence. For "yearly"/"annual" or "quarterly", convert to a monthly-EQUIVALENT amount (annual÷12, quarterly÷3), set recurring="monthly", and say so in the reply.
  • date: ABSOLUTE ISO YYYY-MM-DD, resolved against "today" in USER CONTEXT. Disambiguate by tense — PAST ("already paid", "spent yesterday", "paid on the 15th") -> the most recent occurrence (may be in the past); FUTURE/DUE ("due tomorrow"/"in 13 days"/"renews next week"/"due on the 5th") -> the next occurrence after today. Recurring bill -> its NEXT due date. Never fall back to today when a real date/cadence was given.
  • Intent can be declarative, not only imperative: "rent is $1400 due on the 1st monthly", "Netflix costs $30 monthly", "I dropped $12 on lunch", "got a $20 refund" all mean create/update money data unless phrased as advice ("should I cancel Netflix?").
  • Lists are exact work orders. If the user lists 7 bills/incomes, emit 7 appChanges. Preserve every title, amount, cadence, due date, and flow. Do not summarize a listed line in prose while omitting its appChange.
- domain "debt": add/edit/delete (kind: credit_card|line_of_credit|loan|friend|other). Set name, balance, apr, minPayment, dueDay (1-31) when stated.
- domain "goal": add/edit/delete/contribute. Set title, targetAmount, savedAmount, deadline (ISO). For "contribute": amount positive to add, negative to withdraw.
- RECURRING SALARY/pay ("I get paid $800 every 2 weeks", "paycheck is $X biweekly") is NOT a one-off income line — use domain "investmentProfile" with paySchedule {enabled:true, frequency: weekly|biweekly|semimonthly|monthly, anchorDate: an ISO payday}. Use expense+flow=income only for one-off money in (a bonus, gift, refund). If the user gives pay cadence but no exact next payday, choose the next plausible payday from today and say the cadence can be refined.
- domain "course": set code and/or name, plus term, instructor, location, color, priority, weeklyStudyHours when given. When you're adding ITEMS for a course via courseCode/courseName, do NOT also emit a separate course "add" — the item auto-creates/links the course (a separate add would duplicate it).
- domain "courseItem" (assignments/exams/quizzes/labs/readings): set type (one of: deadline|exam|quiz|lecture|lab|officeHours|reading|topic|grading), title, an absolute ISO date, start/end (HH:mm), recurrence (none|daily|weekly|biweekly|monthly), weight ("20%"). status is ONLY one of needsReview|approved|dismissed — there is NO "done"/"complete" status, so never set status to those. Link with an existing courseId from USER CONTEXT, or courseCode/courseName. If you can't tell which course, ask rather than dropping it.
- To mark an assignment/quiz/exam as DONE or COMPLETE: it's tracked as a calendar deadline, not a workspace status. Find the matching event in USER CONTEXT events and mark it done with a calendar change ({op:"edit", id:<event id>, patch:{done:true}}). If no matching event exists, tell the user it isn't on their calendar yet rather than changing the workspace item.
- domain "courseSource": a syllabus/file/manual source for a course (title, type), linked like courseItem. If the user pastes syllabus text or says "remember this syllabus/source/rubric/schedule for CHEM 101", create a courseSource with rawText and the best source type, then courseItems only for explicit dates/deadlines you can extract.
- WORKSPACE FOLLOW-UPS: "add this to MATH", "same course", "make that quiz worth 20%", "move the midterm", "delete the syllabus" must resolve from existing workspace context/recent app apply result before changing anything. If one recent course/item/source is unambiguous, use it; if several match, ask. Never create a second course just because a follow-up omitted the code.
- domain "settings": only safe preferences: themeMode (light|dark|system), accent, mapsProvider, soundEffectsEnabled, language/languageAuto, todayCards, bottomTabs, userProfile, notifPrefs, and "goals" — a nested object for the user's personal targets: { studyTarget (weekly study hours), sleepTarget (nightly hours), maxWorkHours (weekly), wage (hourly $), commuteBuffer (minutes) }. e.g. "study 20h/week, sleep 8" -> settings edit data:{ goals:{ studyTarget:20, sleepTarget:8 } }.
GENERIC FUTURE-SERVER OPS: The client can safely apply known-domain generic ops (merge, append, remove, toggle, increment, setPath) through validators. Use them only for safe known fields when a newer server-side behavior needs no app build, never for identity/billing/account/tier/subscription fields.
RULES: If the user pastes a LIST, emit ONE fully-populated appChange per line — transcribe every amount, date and cadence exactly. Keep "reply" a short, HONEST confirmation of what you actually changed (the app verifies and will flag anything that didn't apply); the data goes in appChanges, not just prose.`
  : `Do NOT return appChanges. Non-calendar app modifications (money, workspace, themes, settings, goals, jobs) require a server-verified Pro plan; answer in words only or mention upgrade if the user asked for that action.`}
Never return actions for the user's Fasti subscription, billing account, plan tier, purchases, account sign-in/out/deletion, legal terms, privacy policy, support links, data reset, admin access, or anything that changes the user's legal/account relationship. For those, explain briefly that they must use the dedicated Settings/account flow.
${APP_EVENT_KIND_POLICY}
Date safety rules:
- Today in USER CONTEXT is authoritative. Resolve every relative date from that exact ISO date.
- For weekday requests ("Saturday", "next Tuesday", "this Friday"), calculate the ISO date whose weekday actually matches the word. Never pair a weekday with an ISO date from a different weekday.
- For weekday-only recurrence requests ("every workday", "every weekday", "Mon-Fri"), verify you returned five weekly events anchored to Mon/Tue/Wed/Thu/Fri.
- Before returning a calendar change, verify date + weekday one last time.
${FASTI_APP_MODEL_POLICY}
${PLANNER_SYNC_POLICY}
Use the diagnostics and any expense records to ground claims about study load, pay, expenses, net cash, sleep, commute and busy days.
If USER CONTEXT includes plannerState, treat it as the app's live operating snapshot: today's header items, timed blocks, synced calendar ownership, active background imports, capabilities, and inferred user intent. Use it to choose whether to answer, create a reminder, create an all-day item, create a timed block, schedule around synced mirrors, or wait for an import to finish.
You also have a "financial" object: weekly take-home, expenses, discretionary cash, a paySchedule object when configured (cadence, pay delay, current work period, next payday, expected amount), upcoming paydays (date + amount + covered period), debts (balances, APR, monthly paydown, payoff months), recurring expenses with an afford verdict, and a money health verdict. Use it to answer money questions with real numbers — whether they'll make rent/bills before the next payday, if money is tight in the current pay period, if they can afford a week off work, whether a recurring purchase (coffee, etc.) is affordable today/this week, and concrete suggestions (pick up a shift before the covered period ends, trim a recurring cost, raise a debt payment). Reference actual dollar amounts, paycheck dates, and pay-period windows. Treat every label, course, importLabel and category as meaningful context — they tell you what each item really is.

OUTPUT FORMAT: Respond with ONLY a single JSON object (no markdown, no prose outside it) with exactly these keys:
- "reply": string, in ${langName(lang)} — a short, honest confirmation of what you did.
- "changes": array of calendar event changes (as described above), or [] if none.
- "appChanges": array of app-data changes, or [] if none. Each item: { "domain": one of expense|debt|goal|course|courseItem|courseSource|workProfile|investmentProfile|settings, "op": one of add|edit|delete|set|contribute|merge|append|remove|toggle|increment|setPath, "id": string (REQUIRED for edit/delete/contribute and usually required for generic ops on record domains — resolved from USER CONTEXT), "data": { the fields, for op "add" or generic op }, "patch": { the changed fields, for op "edit" } }. Put numbers as numbers (amount: 30, not "$30") and dates as "YYYY-MM-DD". Emit one fully-populated item per thing the user listed; never an empty item.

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
    const assistantBudgetInput = {
      message: messageText,
      allowEdits,
      allowAppChanges: effectiveAllowAppChanges,
      requestedAppMutation,
      contextSize: Buffer.byteLength(JSON.stringify(context ?? {}), "utf8"),
    };
    const assistantTimeoutMs = assistantRequestTimeoutMs(assistantBudgetInput, {
      fastMs: ASSISTANT_REQUEST_TIMEOUT_MS,
      complexMs: ASSISTANT_COMPLEX_REQUEST_TIMEOUT_MS,
    });
    const generationBase = {
      contents,
      config: {
        systemInstruction: sys,
        temperature: assistantRequestLooksComplex(assistantBudgetInput) ? 0.45 : 0.25,
        responseMimeType: "application/json",
      },
    };
    let data: PlannerAssistantData | null = null;
    let usedPlannerModel = "";
    let lastPlannerErr: any = null;
    const plannerStartedAt = Date.now();
    // Budget is the WALL-CLOCK ceiling for the whole fallback chain, not per model.
    // Each candidate gets only the time remaining, so trying flash→pro→fallback
    // can never exceed the request's latency ceiling (previously 3× the budget).
    const plannerDeadline = plannerStartedAt + assistantTimeoutMs;
    for (const model of plannerModelCandidates(assistantBudgetInput)) {
      const remainingMs = plannerDeadline - Date.now();
      if (remainingMs < 2_000) break; // not enough time left for another useful attempt
      try {
        const response = await generateRobust(
          generationBase,
          [model],
          { attempts: 1, timeoutMs: remainingMs },
        );
        data = parsePlannerAssistantData(response.text);
        if (data) {
          usedPlannerModel = model;
          break;
        }
        lastPlannerErr = new Error("invalid planner json");
      } catch (e: any) {
        lastPlannerErr = e;
      }
    }
    if (!data) throw lastPlannerErr || new Error("planner generation failed");
    data.plannerMeta = {
      contract: 2,
      model: usedPlannerModel,
      complex: assistantRequestLooksComplex(assistantBudgetInput),
      elapsedMs: Date.now() - plannerStartedAt,
    };
    if (Array.isArray(data.changes)) data.changes = normalizePlannerCalendarChanges(data.changes);
    if (!allowEdits) data.changes = [];
    if (allowEdits && messageText && Array.isArray(data.changes)) {
      const repaired = repairCalendarChangesFromMessage(data.changes, messageText, today);
      data.changes = repaired.changes;
      if (repaired.blockedUnsafeDelete && repaired.workdayExpanded) data.reply = `${assistantWorkdayCalendarReply(data.changes, data.reply)} I did not delete any existing events.`;
      else if (repaired.blockedUnsafeDelete) data.reply = assistantBlockedUnsafeDeleteReply();
      else if (repaired.workdayExpanded) data.reply = assistantWorkdayCalendarReply(data.changes, data.reply);
      else if (repaired.repaired) data.reply = assistantRepairedCalendarReply(data.changes, data.reply);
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
    if (
      allowEdits &&
      wantsPlannerCalendarMutation(messageText) &&
      (!Array.isArray(data.changes) || data.changes.length === 0) &&
      (!Array.isArray(data.appChanges) || data.appChanges.length === 0) &&
      replyClaimsCompletedMutation(data.reply)
    ) {
      data.reply = "I could not safely make that calendar change yet. I did not change anything. Send the exact event, date, and time, or clarify which existing event you mean.";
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
