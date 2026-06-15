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
import { createHash, randomBytes } from "node:crypto";

const PORT = Number(process.env.PORT || 8787);
const PROJECT = process.env.GOOGLE_CLOUD_PROJECT || "ai-studio-applet-webapp-b5618";
const LOCATION = process.env.GOOGLE_CLOUD_LOCATION || "us-central1";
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

// Cap the longest image edge before it reaches the model. Gemini tiles/downscales
// large images internally, so a 4000px phone photo just costs many extra tiles
// (latency + token cost) for no added accuracy. Resizing to a sane max keeps
// schedule text fully legible while cutting per-pass latency roughly in line with
// the pixel reduction — the speedup with no extraction-quality loss. Tunable/escapable
// via env (IMAGE_MAX_DIM=0 disables it entirely).
const IMAGE_MAX_DIM = Number(process.env.IMAGE_MAX_DIM ?? 2000);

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

let planningProvider: PlanningProviderClient | null = null;
function aiClient(): PlanningProviderClient {
  if (!planningProvider) {
    planningProvider = new PlanningProviderClient({
      vertexai: true,
      project: PROJECT,
      location: LOCATION,
    });
  }
  return planningProvider;
}

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", true); // Cloud Run terminates TLS; real client IP is in X-Forwarded-For

// ── CORS: allow the native app shells + local dev origins only (browsers).
// Native fetches send no Origin (or a capacitor:// scheme) — those are allowed.
const WEB_ORIGINS = (process.env.WEB_ORIGINS || process.env.WEB_ORIGIN || "https://getfasti.com,https://www.getfasti.com")
  .split(",")
  .map((origin) => origin.trim())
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
    allowedHeaders: ["Content-Type", "X-SS-Key", "X-SS-Install", "X-SS-Tier", "X-SS-Persona"],
  }),
);
app.use(express.json({ limit: "12mb" }));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, fieldSize: 80 * 1024, fields: 8, files: 1 },
});

// ── App-key gate. The client sends a shared key in X-SS-Key. This filters out
// random internet traffic; rate limiting + the Cloud Run max-instances ceiling
// are what actually bound abuse (a client-embedded key is, by nature, extractable).
const APP_KEY = process.env.APP_API_KEY || "";
const PUBLIC_API_PATHS = new Set(["/api/health", "/api/billing/checkout"]);
if (!APP_KEY) console.warn("[security] APP_API_KEY not set — API is UNAUTHENTICATED (ok for local dev only)");
if (!process.env.GOOGLE_MAPS_API_KEY) console.warn("[maps] GOOGLE_MAPS_API_KEY not set — /api/directions live traffic disabled");
app.use((req, res, next) => {
  if (req.method === "OPTIONS" || PUBLIC_API_PATHS.has(req.path)) return next();
  if (!APP_KEY) return next(); // not configured (local dev) → allow
  if (req.get("x-ss-key") === APP_KEY) return next();
  return res.status(401).json({ error: "unauthorized" });
});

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
    const id = req.ip || req.get("x-forwarded-for") || "unknown";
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
// Broad ceiling for everything, then a much tighter budget for the costly AI uploads.
app.use(rateLimit({ windowMs: 60_000, max: 120 }));
const aiLimit = rateLimit({ windowMs: 60_000, max: 15 });
const billingLimit = rateLimit({ windowMs: 60_000, max: 20 });

const AI_ROUTE_PATHS = ["/api/extract", "/api/syllabus", "/api/assistant", "/api/gameplan", "/api/checkin", "/api/diagnose", "/api/recommend", "/api/links"];
type ServerTier = "free" | "plus" | "pro";
type QuotaBucket = "uploads" | "planner" | "auto";
type QuotaRecord = { month: string; uploads: number; planner: number; auto: number };
type QuotaChargeMeta = { key: string; bucket: QuotaBucket; month: string };

const SERVER_QUOTAS: Record<ServerTier, Record<QuotaBucket, number>> = {
  free: { uploads: 2, planner: 5, auto: 30 },
  plus: { uploads: 10, planner: 100, auto: 120 },
  pro: { uploads: 30, planner: 300, auto: 300 },
};
const quotaHits = new Map<string, QuotaRecord>();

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

/** Add extra usage to the uploads bucket (e.g. when one image held 2 schedules). */
async function addUploadUsage(req: Request, extra: number): Promise<void> {
  await adjustUploadUsage(req, Math.max(0, extra));
}

/** Refund upload usage when extraction fails or produces nothing usable. */
async function refundUploadUsage(req: Request, count = 1): Promise<void> {
  await adjustUploadUsage(req, -Math.max(0, count));
}

async function adjustUploadUsage(req: Request, delta: number): Promise<void> {
  if (delta === 0) return;
  const install = (req.get("x-ss-install") || req.ip || req.get("x-forwarded-for") || "unknown").slice(0, 160);
  const key = `${quotaMonth()}_${hashId(install)}`;
  const fs = quotaStore();
  if (fs) {
    try {
      const ref = fs.collection("ai_usage").doc(key);
      if (delta > 0) {
        await ref.set({ uploads: FieldValue.increment(delta), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      } else {
        await fs.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          const data = (snap.exists ? snap.data() : null) || {};
          const used = typeof (data as any).uploads === "number" ? (data as any).uploads : 0;
          tx.set(ref, { uploads: Math.max(0, used + delta), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        });
      }
      return;
    } catch { /* fall through to memory */ }
  }
  const rec = quotaHits.get(key);
  if (rec) rec.uploads = Math.max(0, rec.uploads + delta);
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

function quotaBucket(path: string): QuotaBucket | null {
  if (path === "/api/extract" || path === "/api/syllabus") return "uploads";
  if (path === "/api/assistant" || path === "/api/gameplan" || path === "/api/checkin") return "planner";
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

// Monthly per-install quotas mirror the product tiers and add a separate budget
// for automatic AI helpers — the cost guard that bounds Vertex spend per device.
async function serverQuotaGuard(req: Request, res: Response, next: NextFunction) {
  const bucket = quotaBucket(routePath(req));
  if (!bucket) return next();
  const tier = normalizeServerTier(req.get("x-ss-tier"));
  const install = (req.get("x-ss-install") || req.ip || req.get("x-forwarded-for") || "unknown").slice(0, 160);
  const month = quotaMonth();
  const key = `${month}_${hashId(install)}`;
  const limit = SERVER_QUOTAS[tier][bucket];

  let result: QuotaCheck;
  try {
    result = await consumeFirestoreQuota(key, bucket, limit, month);
  } catch {
    // Firestore unreachable → degrade to the per-instance in-memory guard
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
  res.locals.ssQuota = { key, bucket, month } satisfies QuotaChargeMeta;
  next();
}

setInterval(() => {
  const current = quotaMonth();
  for (const [key, record] of quotaHits) {
    if (record.month !== current || !key.startsWith(`${current}_`)) quotaHits.delete(key);
  }
}, 6 * 60 * 60 * 1000).unref();

app.use(AI_ROUTE_PATHS, aiLimit, jsonPayloadGuard, serverQuotaGuard);

// ── Reset a device's upload quota (used after "delete all data"). Capped at
// MAX_QUOTA_RESETS per install per month so it can't be abused for free uploads.
const MAX_QUOTA_RESETS = 2;
app.post("/api/quota/reset", async (req, res) => {
  const install = (req.get("x-ss-install") || req.ip || req.get("x-forwarded-for") || "unknown").slice(0, 160);
  const month = quotaMonth();
  const usageKey = `${month}_${hashId(install)}`;
  const fs = quotaStore();

  if (!fs) {
    quotaHits.delete(usageKey); // best-effort in-memory reset
    return res.json({ ok: true, remaining: MAX_QUOTA_RESETS });
  }
  try {
    const result = await fs.runTransaction(async (tx) => {
      const resetRef = fs.collection("quota_resets").doc(usageKey);
      const snap = await tx.get(resetRef);
      const count = (snap.exists ? (snap.data() as any).count : 0) || 0;
      if (count >= MAX_QUOTA_RESETS) return { ok: false, remaining: 0 };
      tx.set(resetRef, { month, count: count + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      tx.set(fs.collection("ai_usage").doc(usageKey), { month, uploads: 0, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return { ok: true, remaining: MAX_QUOTA_RESETS - (count + 1) };
    });
    if (!result.ok) return res.status(403).json({ error: "reset_limit", message: "Monthly quota-reset limit reached" });
    quotaHits.delete(usageKey);
    return res.json(result);
  } catch {
    return res.status(500).json({ error: "reset_failed" });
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

/**
 * Run generateContent with retries and model fallback. Tries each model in
 * `models` up to `attempts` times before moving to the next, so a transient
 * error or an overloaded strong model never breaks an upload.
 */
async function generateRobust(
  base: { contents: any; config: any },
  models: string[],
  attempts = 2,
): Promise<any> {
  let lastErr: any;
  for (const model of models) {
    for (let i = 0; i < attempts; i++) {
      try {
        const r = await aiClient().models.generateContent({ ...base, model });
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
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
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
    const date = normalizeDate(e.date, todayISO) || todayISO;
    const start = normalizeTime(e.start) || "09:00";
    let end = normalizeTime(e.end);
    let conf = typeof e.confidence === "number" ? Math.max(0, Math.min(1, e.confidence)) : 0.6;
    if (!end) { end = fromMin(toMin(start) + 60); conf = Math.min(conf, 0.5); }
    else if (toMin(end) <= toMin(start)) { end = fromMin(toMin(start) + 60); conf = Math.min(conf, 0.55); }
    const ev: any = {
      title,
      category: clampEnum(e.category, CATEGORIES, "other", CATEGORY_SYNONYMS),
      date, start, end,
      recurrence: clampEnum(e.recurrence, RECURRENCES, "none"),
      confidence: Math.round(conf * 100) / 100,
    };
    const loc = e.location ? String(e.location).trim() : "";
    const notes = e.notes ? String(e.notes).trim() : "";
    if (loc) ev.location = loc;
    if (notes) ev.notes = notes;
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
    start: { type: Type.STRING, description: "24h time HH:mm" },
    end: { type: Type.STRING, description: "24h time HH:mm" },
    location: { type: Type.STRING },
    notes: { type: Type.STRING },
    recurrence: { type: Type.STRING, description: "none | daily | weekly | biweekly" },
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
    location: { type: Type.STRING },
    notes: { type: Type.STRING },
    recurrence: { type: Type.STRING },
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

// ── Syllabus intelligence: typed course items + course context
const COURSE_ITEM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    type: { type: Type.STRING, description: "one of: deadline, exam, quiz, lecture, lab, officeHours, reading, topic, grading" },
    title: { type: Type.STRING, description: "concise item title, no date inside" },
    date: { type: Type.STRING, description: "ISO date YYYY-MM-DD if known" },
    start: { type: Type.STRING, description: "24h HH:mm if a time is given" },
    end: { type: Type.STRING, description: "24h HH:mm if a time is given" },
    recurrence: { type: Type.STRING, description: "none | daily | weekly | biweekly for repeating meetings" },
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

app.post("/api/billing/checkout", billingLimit, async (req, res) => {
  try {
    const tier = req.body?.tier === "pro" ? "pro" : req.body?.tier === "plus" ? "plus" : null;
    const interval = req.body?.interval === "yearly" ? "yearly" : req.body?.interval === "monthly" ? "monthly" : null;
    if (!tier || !interval) return res.status(400).json({ error: "Choose a valid Fasti plan" });

    const planId = process.env[`SQUARE_PLAN_${tier.toUpperCase()}_${interval.toUpperCase()}`];
    const client = await squareClient();
    if (!client || !planId) return res.status(400).json({ error: "Square is not configured for web subscriptions" });

    const checkout = await client.checkout.paymentLinks.create({
      idempotencyKey: `sub_${tier}_${interval}_${randomBytes(12).toString("hex")}`,
      checkoutOptions: {
        subscriptionPlanId: planId,
        redirectUrl: process.env.SQUARE_CHECKOUT_REDIRECT_URL || undefined,
      },
      description: `Fasti ${tier} (${interval})`,
    } as any);
    const anyRes = checkout as any;
    const url = anyRes?.paymentLink?.url || anyRes?.result?.paymentLink?.url;
    if (!url) return res.status(502).json({ error: "Square did not return a checkout URL" });
    res.json({ ok: true, url, checkoutUrl: url, tier, interval });
  } catch (err: any) {
    console.error("[billing] checkout error:", err?.message || err);
    res.status(500).json({ error: err?.message || "Checkout failed" });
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
- items: every dated or scheduled thing a student must act on — assignment/project DEADLINES, EXAMS, QUIZZES, recurring LECTURE/LAB/TUTORIAL meeting times (set recurrence "weekly"), OFFICE HOURS, READINGS with due dates, weekly TOPICS, and GRADING weights.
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

// ───────────────────────────────────────── extract events from image / pdf / text
app.post("/api/extract", upload.single("file"), async (req, res) => {
  try {
    const text: string | undefined = req.body?.text;
    const todayISO: string = req.body?.today || new Date().toISOString().slice(0, 10);
    const mode: "schedule" | "syllabus" = req.body?.mode === "syllabus" ? "syllabus" : "schedule";

    const prepped = req.file ? await prepImageBuffer(req.file.buffer, req.file.mimetype) : null;
    const imagePart = prepped
      ? { inlineData: { mimeType: prepped.mimeType, data: prepped.data.toString("base64") } }
      : null;
    const TIME_RULES = `TIME PRECISION — this is the most important part, be exact:
- Read the exact START and END time of every event, to the minute. NEVER round to the nearest hour or half hour (a class from 10:30 to 11:45 must be "10:30"–"11:45", not "10:00"–"12:00").
- In a timetable / grid, align each block to the precise time-axis labels and the gridlines it spans. A block that starts on the 9:35 line and ends on the 10:50 line is 09:35–10:50. Count rows/slots carefully so you never shift a class up or down by a row.
- Calendar grids often have unlabeled 15-minute or 30-minute sub-lines between hour labels. Use those sub-lines. A block can start/end at :15, :30, or :45 even if only hour labels are printed.
- Do not assume a default class length. University blocks are often 75 minutes, 90 minutes, 150 minutes, or 3 hours. The visible block height decides the duration.
- In calendar screenshots, the event title is centered inside the colored rectangle. Do NOT infer start/end from where the text sits. Use the colored rectangle's top and bottom edges.
- Respect AM/PM and 24-hour notation; always OUTPUT 24-hour "HH:mm" (e.g. 08:05, 13:05, 14:50, 18:30). Midnight is 00:00, noon is 12:00.
- Keep the exact minutes shown (08:05 stays 08:05, not 08:00). If a range uses a dash/en-dash/"to"/"–", the left value is start and the right value is end.
- If only a start time is given, infer a sensible end and lower that event's confidence. If a block clearly spans multiple slots, use its full span.
- For a dated week-view calendar screenshot, output each visible block as a concrete occurrence with recurrence "none". Only set recurrence "weekly" when the source is an undated repeating template or explicitly says the item repeats weekly.`;
    const instruction = `You are a ${mode === "syllabus" ? "syllabus intelligence parser" : "precise schedule & timetable parser"}. Today is ${todayISO}.
${mode === "syllabus"
  ? "Extract useful app-ready calendar items from the syllabus: class meeting times, exams, quizzes, assignment deadlines, project milestones, office hours, and important course logistics. Put non-date course details into notes on the most relevant event. Ignore boilerplate policies unless they create a date or actionable reminder."
  : `Extract every distinct calendar event you can find from the provided ${req.file ? "document/image" : "text"}. Read carefully and do not merge or drop classes.`}
${TIME_RULES}
For each event return title, category, date (resolve relative dates against today), start/end in 24h HH:mm,
location, notes, recurrence, and a confidence score 0-1 (lower it when a time is ambiguous or inferred). If a year is missing assume the nearest future date.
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

    // ── Pass 1 (generic extract) and the visual-grid reconstruction read the SAME
    // image INDEPENDENTLY — the grid pass doesn't consume pass 1's output, it re-reads
    // the picture from scratch. So we run them CONCURRENTLY and merge, which removes a
    // whole model round-trip from the critical path with zero change to either result.
    const gridEnabled = !!imagePart && mode === "schedule";
    const pass1Parts: any[] = [];
    if (imagePart) pass1Parts.push(imagePart);
    pass1Parts.push({ text: instruction });

    // ── Visual calendar grids need a different strategy than generic OCR: reconstruct
    // the geometry (week/day columns/time axis/blocks), then convert blocks into events.
    // This catches the "found some blocks but missed the week structure" failure mode
    // common in university timetable screenshots.
    const gridInstruction = `You are reconstructing a VISUAL CALENDAR GRID for a planner import. Today is ${todayISO}.
The screenshot may show a weekly class schedule: a header like "June 1 - 7, 2026", day columns (Mon/Tue/Wed...), a vertical time axis (7:00, 8:00...), and colored event blocks.

Do this in order:
1. Decide if this is a visual calendar grid. If yes, read the visible week/date range and each visible day column.
2. Read the vertical time axis. Use the block's TOP and BOTTOM edges against the gridlines to infer exact start/end. Do not round to whole hours unless the block edge is exactly on that line.
   Important: event text is vertically centered inside each colored rectangle. Do not use the text's vertical position as the event time. Use the rectangle's top edge and bottom edge.
3. Inventory EVERY visible colored event block, including repeated courses on different days. A Tue and Thu copy are two separate blocks. A Mon and Wed copy are two separate blocks.
4. Preserve each visible block as a concrete occurrence with its own date. Do NOT collapse repeated classes into one weekly recurring event unless the source explicitly says this is a recurring template rather than a dated week view.
5. Output only the reconstruction JSON. If part of a block is cut off by the screenshot edge or app chrome, include it only if title, day, start, and end are still readable; otherwise omit or lower confidence.

For this app, university blocks usually have titles like ENGR 213 TUT, ENGR 213 LEC, COEN 311 LEC, COEN 311 LAB, COEN 352 TUT. Keep those exact course/component titles.`;

    // Tier 1 routes by input type. IMAGES run the fast model first (the two independent
    // image reads below cross-check each other for completeness, and disagreement escalates
    // to pro) — this is where the latency lived. TEXT/PDF stays on pro: it's already only a
    // few seconds, and a single fast read has no second read to catch a silently-dropped
    // line, so there's no speed reason to risk completeness there.
    const pass1Models = imagePart ? [EXTRACT_FAST_MODEL, EXTRACT_MODEL] : [EXTRACT_MODEL, EXTRACT_FALLBACK_MODEL];
    const [r1, gridResponse] = await Promise.all([
      generateRobust(
        { contents: [{ role: "user", parts: pass1Parts }], config: extractConfig },
        pass1Models,
      ),
      gridEnabled
        ? generateRobust(
            {
              contents: [{ role: "user", parts: [imagePart!, { text: gridInstruction }] }],
              config: {
                responseMimeType: "application/json",
                responseSchema: GRID_RECONSTRUCTION_SCHEMA,
                temperature: 0,
              },
            },
            [EXTRACT_FAST_MODEL, EXTRACT_GRID_MODEL, EXTRACT_MODEL],
          ).catch((e: any) => {
            console.warn("[extract] grid reconstruction skipped:", e?.message || e);
            return null;
          })
        : Promise.resolve(null),
    ]);

    const r1obj = safeJsonParse<any>(r1.text, {});
    let events = normalizeEvents(r1obj?.events ?? r1obj, todayISO);
    const pass1Events = events; // the generic read, kept for the agreement check below
    const scheduleCount = Math.max(1, Math.min(5, Math.round(Number(r1obj?.scheduleCount) || 1)));

    let gridDraft: any = null;
    let gridEvents: any[] = [];
    if (gridResponse) {
      gridDraft = safeJsonParse<any>(gridResponse.text, null);
      gridEvents = normalizeGridEvents(gridDraft, todayISO);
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
    const needsVerify = process.env.EXTRACT_ALWAYS_VERIFY === "1"
      ? (!!imagePart || (events.length > 0 && minConfidence < 0.7))
      : ((!!imagePart && !confidentAgreement) || (events.length > 0 && minConfidence < 0.7));
    if (needsVerify) try {
      const verifyInstruction = `You previously extracted the events below from the SAME ${req.file ? "image/document" : "text"}. Today is ${todayISO}.
Carefully RE-READ the source and AUDIT the draft for every kind of mistake:
- MISSED events (a class/block/deadline that is present but not in the draft) — add it.
- INVENTED events that aren't actually in the source — remove them.
- WRONG times — re-check each block against the time axis & gridlines and fix any row-shift, AM/PM, or rounding error to the exact minute.
- Wrong date/weekday/recurrence, or events that were wrongly merged or duplicated.
${TIME_RULES}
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
      );
      const r2obj = safeJsonParse<any>(r2.text, {});
      const verified = normalizeEvents(r2obj?.events ?? r2obj, todayISO);
      // Trust the corrected pass unless it came back empty (then keep the draft).
      if (verified.length) events = imagePart && mode === "schedule" && (gridEvents.length || gridDraft?.isCalendarGrid)
        ? concreteGridOccurrences(verified)
        : verified;
    } catch (e: any) {
      console.warn("[extract] verify pass skipped:", e?.message || e);
    }

    if (!events.length) {
      await refundUploadUsage(req, 1);
    } else if (scheduleCount > 1) {
      // Two schedules in one upload = two uploads. The quota guard already charged
      // one; add the rest so the device's monthly count stays fair.
      await addUploadUsage(req, scheduleCount - 1);
    }
    res.json({ events, scheduleCount });
  } catch (err: any) {
    await refundUploadUsage(req, 1);
    console.error("[extract] error:", err?.message || err);
    res.status(500).json({ error: "extraction failed", events: [] });
  }
});

// ───────────────────────────────────────── Planner assistant (chat + optional actions)
app.post("/api/assistant", async (req, res) => {
  try {
    const { message, context, history, lang, allowEdits } = req.body || {};
    const sys = `You are the Fasti copilot — a sharp, warm, concise schedule strategist. You see the user's upcoming events (each with an "id"), goals, and computed diagnostics.
${personaLine(req)}
Answer in a friendly, confident, plain-spoken way (no markdown headers, keep it short).
Always write the "reply" field in ${langName(lang)}.
${allowEdits
  ? `When the user clearly wants to create/edit/delete events, return them in "changes":
- op "add" with an "event"; op "edit" with the target "id" and a "patch" of only the fields that change; op "delete" with "id".
- Resolve relative dates against today. Avoid clashing with existing events. Keep "reply" a short confirmation of what you changed.`
  : `Do NOT return any changes — answer in words only.`}
Use the diagnostics and any expense records to ground claims about study load, pay, expenses, net cash, sleep, commute and busy days.
You also have a "financial" object: weekly take-home, expenses, discretionary cash, a paySchedule object when configured (cadence, pay delay, current work period, next payday, expected amount), upcoming paydays (date + amount + covered period), debts (balances, APR, monthly paydown, payoff months), recurring expenses with an afford verdict, and a money health verdict. Use it to answer money questions with real numbers — whether they'll make rent/bills before the next payday, if money is tight in the current pay period, if they can afford a week off work, whether a recurring purchase (coffee, etc.) is affordable today/this week, and concrete suggestions (pick up a shift before the covered period ends, trim a recurring cost, raise a debt payment). Reference actual dollar amounts, paycheck dates, and pay-period windows. Treat every label, course, importLabel and category as meaningful context — they tell you what each item really is.

USER CONTEXT (JSON):
${JSON.stringify(context ?? {}, null, 0)}`;

    const contents: any[] = [];
    for (const h of (history || []).slice(-8)) {
      contents.push({ role: h.role === "assistant" ? "model" : "user", parts: [{ text: h.text }] });
    }
    contents.push({ role: "user", parts: [{ text: message }] });

    const response = await aiClient().models.generateContent({
      model: MODEL,
      contents,
      config: {
        systemInstruction: sys,
        temperature: 0.6,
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

    const data = safeJsonParse(response.text, { reply: "Sorry, I couldn't think that through.", changes: [] });
    if (!allowEdits) data.changes = [];
    res.json(data);
  } catch (err: any) {
    console.error("[assistant] error:", err?.message || err);
    res.status(500).json({ reply: "I hit a snag reaching the planning service. Try again in a moment.", actions: [] });
  }
});

// ───────────────────────────────────────── weekly narrative diagnosis
app.post("/api/diagnose", async (req, res) => {
  try {
    const { metrics, events, goals, lang } = req.body || {};
    const prompt = `Given these computed weekly metrics, events and goals, write a short, punchy weekly diagnosis.
${personaLine(req)} Be specific and reference real numbers. Lead with the single most important insight.
Then give 2-4 crisp, actionable bullet insights. Warm but honest. No markdown headers.
Write ALL text (headline, summary, insight text) in ${langName(lang)}.

METRICS: ${JSON.stringify(metrics ?? {})}
GOALS: ${JSON.stringify(goals ?? {})}
EVENTS: ${JSON.stringify((events ?? []).slice(0, 60))}`;

    const response = await aiClient().models.generateContent({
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
    const { metrics, events, goals, lang } = req.body || {};
    const prompt = `You are a schedule coach. From the user's week, produce 3-5 short, fresh, actionable
recommendations or tips tailored to THEIR specific data (study gap, pay, sleep, busy days, commutes, balance).
${personaLine(req)}
Each: a 2-4 word title and one concise sentence. Vary them; be practical and encouraging.
Write ALL text in ${langName(lang)}.

METRICS: ${JSON.stringify(metrics ?? {})}
GOALS: ${JSON.stringify(goals ?? {})}
EVENTS: ${JSON.stringify((events ?? []).slice(0, 50))}`;

    const response = await aiClient().models.generateContent({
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
    res.status(500).json({ recommendations: [] });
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

NEW_EVENTS: ${JSON.stringify((newEvents ?? []).map((e: any) => ({ id: e.id, title: e.title, date: e.date, category: e.category })))}
EXISTING_EVENTS: ${JSON.stringify((events ?? []).map((e: any) => ({ id: e.id, title: e.title, date: e.date, category: e.category })))}`;

    const response = await aiClient().models.generateContent({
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
    const { request, courseName, midtermDate, syllabus, priorSessions, events, goals, today, lang } = req.body || {};
    const prompt = `You are a focused-prep planner. ${personaLine(req)}
Build (or REVISE) a "game plan" of concrete prep/study sessions
leading up to an exam/midterm, returned as calendar events in "changes" (all op "add").

Rules:
- Spread the syllabus topics EVENLY across the available days from today up to (and not past) the exam date.
- Put each session in the user's FREE time — never overlap existing events. Sessions are 60–120 min.
- Title each session like "Study: <Course> — <topic>" and put the topic in notes too. category = "school".
- Honor the user's instructions EXACTLY and dynamically: number of days to cram into, more/less time on weekends,
  specific hours on specific weekdays, moving a topic to a chosen day, etc.
- If revising a prior plan, keep what still fits and only adjust per the new instruction.
- Today is ${today}. Write "reply" (a one-line summary) in ${langName(lang)}.

REQUEST: ${request}
COURSE: ${courseName || "(infer from request)"}
EXAM/MIDTERM DATE: ${midtermDate || "(infer from request)"}
SYLLABUS / TOPICS: ${syllabus || "(not provided — infer a sensible topic breakdown for this course and note it)"}
PRIOR PLAN SESSIONS: ${JSON.stringify(priorSessions ?? [])}
EXISTING EVENTS: ${JSON.stringify((events ?? []).map((e: any) => ({ id: e.id, title: e.title, date: e.date, start: e.start, end: e.end })))}
GOALS: ${JSON.stringify(goals ?? {})}`;

    const response = await aiClient().models.generateContent({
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
    const { answers, dayEvents, events, goals, today, lang } = req.body || {};
    const prompt = `The user just did an end-of-day reflection. Turn it into a SHORT, empathetic note plus concrete
calendar fixes returned in "changes".
${personaLine(req)}

Guidance:
- If events were MISSED, reschedule them to the soonest realistic free slot (op "edit" with the id + a patch of date/start/end),
  or if recurring/optional, suggest it gently. Prefer edits over deletes.
- If they needed more commute time, propose a small earlier "leave-by"/buffer (a short op "add" event before the trip, or shift the event's start a bit).
- If the day felt rough/overloaded, lighten the next day where possible.
- Keep it minimal — only the few changes that matter. Write "reply" in ${langName(lang)} (2-3 warm sentences).
- Today is ${today}.

REFLECTION: ${JSON.stringify(answers ?? {})}
TODAY'S EVENTS (with ids): ${JSON.stringify((dayEvents ?? []).map((e: any) => ({ id: e.id, title: e.title, date: e.date, start: e.start, end: e.end, location: e.location })))}
UPCOMING EVENTS: ${JSON.stringify((events ?? []).slice(0, 40).map((e: any) => ({ id: e.id, title: e.title, date: e.date, start: e.start, end: e.end })))}
GOALS: ${JSON.stringify(goals ?? {})}`;

    const response = await aiClient().models.generateContent({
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
app.get("/api/geocode", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    if (!q) return res.json({ result: null });
    const near = parseNear(req.query.lat, req.query.lng);
    const cacheKey = near ? `${q}|${near.lat.toFixed(2)},${near.lon.toFixed(2)}` : q;
    if (geoCache.has(cacheKey)) return res.json({ result: geoCache.get(cacheKey) });

    const arr = near
      ? await nominatimSearch(q, near, true).then((hits) => hits.length ? hits : nominatimSearch(q, near, false))
      : await nominatimSearch(q, null, false);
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
  const r = await fetch(url, { headers: { "User-Agent": "Fasti/0.1 (schedule app)" } });
  const arr: any[] = r.ok ? await r.json() : [];
  return arr
    .map((x) => ({ lat: Number(x.lat), lon: Number(x.lon), label: String(x.display_name || q) }))
    .filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lon));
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
  const r = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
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
  });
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
  const r = await fetch(url);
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
    const tier = req.get("X-SS-Tier") || "free";
    if (tier !== "plus" && tier !== "pro") return res.json({ error: "plus_only" });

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

app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    return res.status(413).json({
      error: "payload_too_large",
      limit: err.field,
      message: err.message || "Upload is too large",
    });
  }
  next(err);
});

app.listen(PORT, () => {
  console.log(`\n  Fasti API → http://localhost:${PORT}`);
  console.log(`  Planning service · project=${PROJECT} · location=${LOCATION} · model=${MODEL}\n`);
});
