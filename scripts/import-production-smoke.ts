import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env.production", ".env", ".env.local"]) {
  const full = path.join(root, file);
  if (existsSync(full)) dotenv.config({ path: full, override: false, quiet: true });
}

const PROD_API_BASE = "https://smartschedule-api-896231089376.us-central1.run.app";
const API_BASE = (process.env.IMPORT_SMOKE_API_BASE || process.env.VITE_API_BASE || PROD_API_BASE).replace(/\/$/, "");
const APP_KEY = process.env.IMPORT_SMOKE_APP_KEY || process.env.APP_API_KEY || process.env.VITE_APP_API_KEY || "";
const ENTITLEMENT_KEY = process.env.IMPORT_SMOKE_ENTITLEMENT_KEY || process.env.SERVER_TIER_OVERRIDE_KEY || "";
const AUTH_TOKEN = process.env.IMPORT_SMOKE_AUTH_TOKEN || "";
const REVENUECAT_USER = process.env.IMPORT_SMOKE_REVENUECAT_USER || "";
const INSTALL_ID = process.env.IMPORT_SMOKE_INSTALL_ID || `codex-import-smoke-${Date.now().toString(36)}`;
const TODAY = process.env.IMPORT_SMOKE_TODAY || "2026-06-25";
const TIMEOUT_MS = Number(process.env.IMPORT_SMOKE_TIMEOUT_MS || 240_000);
const DIRECT_EXTRACT = process.env.IMPORT_SMOKE_DIRECT === "1";
const FILTER = (process.env.IMPORT_SMOKE_FILTER || "").trim().toLowerCase();
const REPEAT = Math.max(1, Math.floor(Number(process.env.IMPORT_SMOKE_REPEAT || 1)));
const CONFIRM_PROD = process.env.IMPORT_SMOKE_CONFIRM_PROD === "1";
const HITS_PRODUCTION = API_BASE === PROD_API_BASE;

type ExpectedEvent = { title: string; date: string; start: string; end: string };
type SmokeFixture = {
  name: string;
  file: string;
  expectedCount: number;
  expectedEvents?: ExpectedEvent[];
  expectedTitleTimeCounts?: Record<string, number>;
  expectedTitleCounts?: Record<string, number>;
};

const fixtures: SmokeFixture[] = [
  {
    name: "class schedule grid",
    file: "class-schedule-week-grid.png",
    expectedCount: 14,
    expectedTitleTimeCounts: {
      "MATH 205 LEC|08:45|10:00": 2,
      "COEN 212 LEC|08:45|10:00": 2,
      "MATH 205 TUT|08:45|10:00": 1,
      "COEN 231 TUT|10:15|11:15": 1,
      "COEN 244 LEC|13:15|14:30": 2,
      "COEN 212 TUT|13:15|15:00": 1,
      "COEN 231 LEC|14:45|16:00": 2,
      "COEN 244 TUT|16:15|18:00": 1,
      "ENCS 282 LEC|17:45|20:15": 1,
      "ENCS 282 TUT|17:45|19:30": 1,
    },
    expectedTitleCounts: {
      "MATH 205 LEC": 2,
      "COEN 212 LEC": 2,
      "MATH 205 TUT": 1,
      "COEN 231 TUT": 1,
      "COEN 244 LEC": 2,
      "COEN 212 TUT": 1,
      "COEN 231 LEC": 2,
      "COEN 244 TUT": 1,
      "ENCS 282 LEC": 1,
      "ENCS 282 TUT": 1,
    },
  },
  {
    name: "cropped four-column academic timetable",
    file: "academic-timetable-cropped-four-columns.jpeg",
    expectedCount: 10,
    expectedTitleTimeCounts: {
      "ENGR 213 TUT|08:15|10:00": 2,
      "ENGR 213 LEC|10:15|13:00": 2,
      "COEN 311 LEC|11:45|14:30": 2,
      "COEN 352 LEC|14:45|17:30": 2,
      "COEN 311 TUT|17:45|19:30": 1,
      "COEN 352 TUT|17:45|19:30": 1,
    },
    expectedTitleCounts: {
      "ENGR 213 TUT": 2,
      "ENGR 213 LEC": 2,
      "COEN 311 LEC": 2,
      "COEN 352 LEC": 2,
      "COEN 311 TUT": 1,
      "COEN 352 TUT": 1,
    },
  },
  {
    name: "full academic timetable with labs",
    file: "academic-timetable-full-labs.png",
    expectedCount: 15,
    expectedTitleTimeCounts: {
      "MATH 205 LEC|08:45|10:00": 2,
      "COEN 212 LEC|08:45|10:00": 2,
      "MATH 205 TUT|08:45|10:00": 1,
      "COEN 231 TUT|10:15|11:15": 1,
      "COEN 244 LEC|13:15|14:30": 2,
      "COEN 212 TUT|13:15|15:00": 1,
      "COEN 231 LEC|14:45|16:00": 2,
      "COEN 244 TUT|16:15|18:00": 1,
      "COEN 212 LAB|17:45|20:30": 1,
      "ENCS 282 LEC|17:45|20:15": 1,
      "ENCS 282 TUT|17:45|19:30": 1,
    },
    expectedTitleCounts: {
      "MATH 205 LEC": 2,
      "COEN 212 LEC": 2,
      "MATH 205 TUT": 1,
      "COEN 231 TUT": 1,
      "COEN 244 LEC": 2,
      "COEN 212 TUT": 1,
      "COEN 231 LEC": 2,
      "COEN 244 TUT": 1,
      "COEN 212 LAB": 1,
      "ENCS 282 LEC": 1,
      "ENCS 282 TUT": 1,
    },
  },
  {
    name: "dated academic timetable June 1-7 2026",
    file: "academic-timetable-june-1-7-2026.png",
    expectedCount: 11,
    expectedEvents: [
      { title: "COEN 311 LEC", date: "2026-06-01", start: "11:45", end: "14:30" },
      { title: "COEN 352 LEC", date: "2026-06-01", start: "14:45", end: "17:30" },
      { title: "COEN 311 TUT", date: "2026-06-01", start: "17:45", end: "19:30" },
      { title: "ENGR 213 TUT", date: "2026-06-02", start: "08:15", end: "10:00" },
      { title: "ENGR 213 LEC", date: "2026-06-02", start: "10:15", end: "13:00" },
      { title: "COEN 311 LEC", date: "2026-06-03", start: "11:45", end: "14:30" },
      { title: "COEN 352 LEC", date: "2026-06-03", start: "14:45", end: "17:30" },
      { title: "COEN 352 TUT", date: "2026-06-03", start: "17:45", end: "19:30" },
      { title: "ENGR 213 TUT", date: "2026-06-04", start: "08:15", end: "10:00" },
      { title: "ENGR 213 LEC", date: "2026-06-04", start: "10:15", end: "13:00" },
      { title: "COEN 311 LAB", date: "2026-06-05", start: "10:15", end: "13:00" },
    ],
  },
  {
    name: "BX286 June 2026",
    file: "bx286-june-2026-month.png",
    expectedCount: 22,
    expectedEvents: [
      { title: "BX286", date: "2026-06-02", start: "14:30", end: "21:15" },
      { title: "BX286", date: "2026-06-04", start: "16:15", end: "21:00" },
      { title: "BX286", date: "2026-06-05", start: "16:45", end: "21:15" },
      { title: "BX286", date: "2026-06-06", start: "11:00", end: "19:15" },
      { title: "BX286", date: "2026-06-07", start: "10:45", end: "18:30" },
      { title: "BX286", date: "2026-06-09", start: "14:15", end: "21:30" },
      { title: "BX286", date: "2026-06-11", start: "14:15", end: "21:00" },
      { title: "BX286", date: "2026-06-12", start: "14:15", end: "21:00" },
      { title: "BX286", date: "2026-06-13", start: "10:00", end: "19:15" },
      { title: "BX286", date: "2026-06-14", start: "10:45", end: "18:15" },
      { title: "BX286", date: "2026-06-16", start: "14:45", end: "21:15" },
      { title: "BX286", date: "2026-06-17", start: "18:00", end: "21:00" },
      { title: "BX286", date: "2026-06-18", start: "15:30", end: "21:15" },
      { title: "BX286", date: "2026-06-19", start: "14:00", end: "21:00" },
      { title: "BX286", date: "2026-06-20", start: "10:00", end: "18:15" },
      { title: "BX286", date: "2026-06-21", start: "10:45", end: "18:15" },
      { title: "BX286", date: "2026-06-23", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-06-25", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-06-26", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-06-27", start: "09:45", end: "18:00" },
      { title: "BX286", date: "2026-06-28", start: "10:45", end: "18:15" },
      { title: "BX286", date: "2026-06-30", start: "14:30", end: "21:15" },
    ],
  },
  {
    name: "BX286 July 2026",
    file: "bx286-july-2026-month.png",
    expectedCount: 13,
    expectedEvents: [
      { title: "BX286", date: "2026-07-02", start: "15:30", end: "21:15" },
      { title: "BX286", date: "2026-07-03", start: "15:00", end: "21:15" },
      { title: "BX286", date: "2026-07-04", start: "09:45", end: "18:00" },
      { title: "BX286", date: "2026-07-05", start: "10:45", end: "18:15" },
      { title: "BX286", date: "2026-07-07", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-09", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-10", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-11", start: "12:00", end: "19:15" },
      { title: "BX286", date: "2026-07-12", start: "10:45", end: "18:15" },
      { title: "BX286", date: "2026-07-14", start: "15:00", end: "21:15" },
      { title: "BX286", date: "2026-07-16", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-17", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-18", start: "09:45", end: "18:00" },
    ],
  },
  {
    name: "BX286 July 2026 full selected 18",
    file: "bx286-july-2026-full-selected-18.png",
    expectedCount: 20,
    expectedEvents: [
      { title: "BX286", date: "2026-07-02", start: "15:30", end: "21:30" },
      { title: "BX286", date: "2026-07-03", start: "15:00", end: "21:00" },
      { title: "BX286", date: "2026-07-04", start: "09:45", end: "19:15" },
      { title: "BX286", date: "2026-07-05", start: "10:45", end: "18:30" },
      { title: "BX286", date: "2026-07-07", start: "14:30", end: "21:00" },
      { title: "BX286", date: "2026-07-09", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-10", start: "14:30", end: "20:45" },
      { title: "BX286", date: "2026-07-11", start: "12:15", end: "19:15" },
      { title: "BX286", date: "2026-07-12", start: "11:00", end: "18:15" },
      { title: "BX286", date: "2026-07-14", start: "15:00", end: "21:15" },
      { title: "BX286", date: "2026-07-16", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-17", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-18", start: "09:45", end: "18:00" },
      { title: "BX286", date: "2026-07-19", start: "10:45", end: "18:15" },
      { title: "BX286", date: "2026-07-23", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-24", start: "15:30", end: "21:15" },
      { title: "BX286", date: "2026-07-25", start: "09:45", end: "17:30" },
      { title: "BX286", date: "2026-07-26", start: "10:45", end: "18:15" },
      { title: "BX286", date: "2026-07-28", start: "15:30", end: "21:15" },
      { title: "BX286", date: "2026-07-30", start: "14:00", end: "21:15" },
    ],
  },
  {
    name: "BX286 July 2026 full selected 13",
    file: "bx286-july-2026-full-selected-13.png",
    expectedCount: 20,
    expectedEvents: [
      { title: "BX286", date: "2026-07-02", start: "15:30", end: "21:30" },
      { title: "BX286", date: "2026-07-03", start: "15:00", end: "21:00" },
      { title: "BX286", date: "2026-07-04", start: "09:45", end: "19:15" },
      { title: "BX286", date: "2026-07-05", start: "10:45", end: "18:30" },
      { title: "BX286", date: "2026-07-07", start: "14:30", end: "21:00" },
      { title: "BX286", date: "2026-07-09", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-10", start: "14:30", end: "20:45" },
      { title: "BX286", date: "2026-07-11", start: "12:15", end: "19:15" },
      { title: "BX286", date: "2026-07-12", start: "10:45", end: "18:15" },
      { title: "BX286", date: "2026-07-14", start: "15:00", end: "21:15" },
      { title: "BX286", date: "2026-07-16", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-17", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-18", start: "09:45", end: "18:00" },
      { title: "BX286", date: "2026-07-19", start: "10:45", end: "18:15" },
      { title: "BX286", date: "2026-07-23", start: "14:00", end: "21:15" },
      { title: "BX286", date: "2026-07-24", start: "15:30", end: "21:15" },
      { title: "BX286", date: "2026-07-25", start: "09:45", end: "17:30" },
      { title: "BX286", date: "2026-07-26", start: "10:45", end: "18:15" },
      { title: "BX286", date: "2026-07-28", start: "15:30", end: "21:15" },
      { title: "BX286", date: "2026-07-30", start: "14:00", end: "21:15" },
    ],
  },
];

function headers(jobKey?: string): Record<string, string> {
  return {
    "X-SS-Key": APP_KEY,
    "X-SS-Install": INSTALL_ID,
    "X-SS-Tier": "pro",
    "X-SS-Persona": "studentJob",
    ...(AUTH_TOKEN ? { Authorization: `Bearer ${AUTH_TOKEN}` } : {}),
    ...(REVENUECAT_USER ? { "X-SS-RevenueCat-User": REVENUECAT_USER } : {}),
    ...(jobKey ? { "X-SS-Job-Key": jobKey } : {}),
    ...(ENTITLEMENT_KEY ? { "X-SS-Entitlement-Key": ENTITLEMENT_KEY, "X-SS-Entitlement-Tier": "pro" } : {}),
  };
}

async function readJson(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return { error: await res.text().catch(() => "") };
  }
}

function eventKey(event: any): string {
  return `${normalizeTitle(event?.title)}|${String(event?.date || "")}|${String(event?.start || "")}|${String(event?.end || "")}`;
}

function normalizeTitle(value: unknown): string {
  return String(value || "")
    .toUpperCase()
    .replace(/\bLECTURE\b/g, "LEC")
    .replace(/\bTUTORIAL\b/g, "TUT")
    .replace(/\bTUTORIALS\b/g, "TUT")
    .replace(/\s+/g, " ")
    .trim();
}

function expectedKey(event: ExpectedEvent): string {
  return `${normalizeTitle(event.title)}|${event.date}|${event.start}|${event.end}`;
}

function assertValidTime(event: any) {
  assert.match(String(event?.date || ""), /^\d{4}-\d{2}-\d{2}$/, `invalid date for ${JSON.stringify(event)}`);
  assert.match(String(event?.start || ""), /^\d{2}:\d{2}$/, `invalid start for ${JSON.stringify(event)}`);
  assert.match(String(event?.end || ""), /^\d{2}:\d{2}$/, `invalid end for ${JSON.stringify(event)}`);
  assert.notEqual(event.start, event.end, `event should have duration: ${JSON.stringify(event)}`);
}

function validateFixture(fixture: SmokeFixture, events: any[]) {
  assert.equal(events.length, fixture.expectedCount, `${fixture.name} should extract ${fixture.expectedCount} events`);
  events.forEach(assertValidTime);

  if (fixture.expectedEvents) {
    const actual = new Set(events.map(eventKey));
    const missing = fixture.expectedEvents.filter((event) => !actual.has(expectedKey(event)));
    assert.deepEqual(missing, [], `${fixture.name} is missing expected shifts`);
  }

  if (fixture.expectedTitleCounts) {
    const counts = new Map<string, number>();
    for (const event of events) {
      const title = normalizeTitle(event.title);
      counts.set(title, (counts.get(title) || 0) + 1);
    }
    for (const [title, count] of Object.entries(fixture.expectedTitleCounts)) {
      assert.equal(counts.get(title) || 0, count, `${fixture.name} should extract ${count} × ${title}`);
    }
  }

  if (fixture.expectedTitleTimeCounts) {
    const counts = new Map<string, number>();
    for (const event of events) {
      const key = `${normalizeTitle(event.title)}|${String(event.start || "")}|${String(event.end || "")}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    for (const [key, count] of Object.entries(fixture.expectedTitleTimeCounts)) {
      assert.equal(
        counts.get(key) || 0,
        count,
        `${fixture.name} should extract ${count} × ${key}; actual=${JSON.stringify(Object.fromEntries(counts))}`,
      );
    }
  }
}

async function startFixture(fixture: SmokeFixture) {
  const fd = fixtureFormData(fixture);
  const jobKey = `prod-smoke-${fixture.file}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const startedAt = Date.now();
  const res = await fetch(`${API_BASE}/api/extract/jobs`, {
    method: "POST",
    headers: headers(jobKey),
    body: fd,
  });
  const data = await readJson(res);
  if (!res.ok) {
    const detail = data?.error || data?.message || `${res.status}`;
    if (detail === "quota_exceeded") {
      throw new Error(`${fixture.name} start blocked by production upload quota. Set IMPORT_SMOKE_AUTH_TOKEN, IMPORT_SMOKE_REVENUECAT_USER, or IMPORT_SMOKE_ENTITLEMENT_KEY to run all fixtures against production.`);
    }
    throw new Error(`${fixture.name} start failed: ${res.status} ${detail}`);
  }
  if (!data?.id) throw new Error(`${fixture.name} start did not return a job id`);
  return { fixture, id: String(data.id), startedAt };
}

function fixtureFormData(fixture: SmokeFixture): FormData {
  const file = path.join(root, "test-fixtures/import-screenshots", fixture.file);
  assert.ok(existsSync(file), `missing fixture ${file}`);

  const fd = new FormData();
  fd.append("today", TODAY);
  fd.append("mode", "schedule");
  const mime = /\.(?:jpe?g)$/i.test(fixture.file) ? "image/jpeg" : "image/png";
  fd.append("file", new Blob([new Uint8Array(readFileSync(file))], { type: mime }), fixture.file);
  return fd;
}

async function extractFixtureDirect(fixture: SmokeFixture) {
  const startedAt = Date.now();
  const res = await fetch(`${API_BASE}/api/extract`, {
    method: "POST",
    headers: headers(),
    body: fixtureFormData(fixture),
  });
  const data = await readJson(res);
  if (!res.ok) {
    const detail = data?.error || data?.message || `${res.status}`;
    if (detail === "quota_exceeded") {
      throw new Error(`${fixture.name} direct extract blocked by upload quota. Set IMPORT_SMOKE_AUTH_TOKEN, IMPORT_SMOKE_REVENUECAT_USER, or IMPORT_SMOKE_ENTITLEMENT_KEY.`);
    }
    throw new Error(`${fixture.name} direct extract failed: ${res.status} ${detail}`);
  }
  const events = Array.isArray(data?.events) ? data.events : [];
  validateFixture(fixture, events);
  console.log(`${fixture.name}: ok, ${events.length} events, ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
}

async function pollFixture(job: Awaited<ReturnType<typeof startFixture>>) {
  let last: any = null;
  while (Date.now() - job.startedAt < TIMEOUT_MS) {
    const res = await fetch(`${API_BASE}/api/extract/jobs/${encodeURIComponent(job.id)}`, {
      headers: headers(),
    });
    const data = await readJson(res);
    if (!res.ok) {
      const detail = data?.error || data?.message || `${res.status}`;
      if (res.status === 429 && detail === "rate_limited") {
        const retryAfter = Number(res.headers.get("Retry-After")) || 8;
        await new Promise((resolve) => setTimeout(resolve, Math.min(Math.max(retryAfter, 3), 20) * 1000));
        continue;
      }
      throw new Error(`${job.fixture.name} poll failed: ${res.status} ${detail}`);
    }
    last = data;
    if (data.status === "done") {
      const elapsed = Date.now() - job.startedAt;
      const events = Array.isArray(data?.result?.events) ? data.result.events : [];
      validateFixture(job.fixture, events);
      console.log(`${job.fixture.name}: ok, ${events.length} events, ${(elapsed / 1000).toFixed(1)}s`);
      return;
    }
    if (data.status === "error") {
      throw new Error(`${job.fixture.name} extraction failed: ${data.error || "unknown error"}`);
    }
    await new Promise((resolve) => setTimeout(resolve, Date.now() - job.startedAt < 20_000 ? 2500 : 5000));
  }
  throw new Error(`${job.fixture.name} timed out after ${(TIMEOUT_MS / 1000).toFixed(0)}s; last=${JSON.stringify(last)}`);
}

function selectedFixtures(): SmokeFixture[] {
  if (!FILTER) return fixtures;
  const terms = FILTER.split(",").map((term) => term.trim()).filter(Boolean);
  const selected = fixtures.filter((fixture) => {
    const haystack = `${fixture.name} ${fixture.file}`.toLowerCase();
    return terms.some((term) => haystack.includes(term));
  });
  assert.ok(selected.length, `IMPORT_SMOKE_FILTER="${FILTER}" did not match any fixture`);
  return selected;
}

async function main() {
  if (!APP_KEY) throw new Error("Missing APP_API_KEY/VITE_APP_API_KEY for production smoke");
  const runFixtures = selectedFixtures();
  const callCount = runFixtures.length * REPEAT;
  if (HITS_PRODUCTION && !CONFIRM_PROD) {
    console.error(
      `\nThis script sends ${callCount} real extraction request(s) to PRODUCTION Vertex AI (project ai-studio-applet-webapp-b5618).\n` +
      "Each run bills real money to the live billing account — a single QA pass has already cost $50+ from this script.\n\n" +
      "To proceed anyway, re-run with IMPORT_SMOKE_CONFIRM_PROD=1.\n" +
      "To test locally instead (no cost), point IMPORT_SMOKE_API_BASE at a local `npm run dev` server, e.g.:\n" +
      "  IMPORT_SMOKE_API_BASE=http://localhost:8787 npm run import:prod-smoke\n",
    );
    process.exitCode = 1;
    return;
  }
  console.log(`Production import smoke: ${API_BASE}${DIRECT_EXTRACT ? " (direct mode)" : ""}`);
  if (HITS_PRODUCTION) {
    console.log(`⚠️  Hitting PRODUCTION billing — ${callCount} real Vertex AI call(s) about to run.`);
  }
  console.log(`Fixtures: ${runFixtures.map((fixture) => fixture.file).join(", ")}${FILTER ? ` (filter=${FILTER})` : ""}${REPEAT > 1 ? ` x${REPEAT}` : ""}`);
  for (let run = 1; run <= REPEAT; run++) {
    if (REPEAT > 1) console.log(`Run ${run}/${REPEAT}`);
    for (const fixture of runFixtures) {
      if (DIRECT_EXTRACT) {
        await extractFixtureDirect(fixture);
      } else {
        const job = await startFixture(fixture);
        await pollFixture(job);
      }
    }
  }
  console.log("production import smoke passed");
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exitCode = 1;
});
