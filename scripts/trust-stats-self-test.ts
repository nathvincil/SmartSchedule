import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PUBLIC_TRUST_STATS_FIELDS, publicTrustStatsResponse } from "../src/lib/publicStats";
import { createTrustStatsClient, visibleScheduleImportCount } from "../src/lib/trustStats";

const aggregate = publicTrustStatsResponse({
  schedulesImportedThisMonth: 12.9,
  activeStudents: 8,
  updatedAt: "2026-08-01T12:00:00.000Z",
  email: "must-not-leak@example.com",
  users: [{ uid: "private" }],
  rawEvents: [{ installId: "private" }],
});
assert.deepEqual(Object.keys(aggregate).sort(), [...PUBLIC_TRUST_STATS_FIELDS].sort(), "public endpoint payload is aggregate-only");
assert.deepEqual(aggregate, {
  schedulesImportedThisMonth: 12,
  activeStudents: 8,
  updatedAt: "2026-08-01T12:00:00.000Z",
});

const stored = new Map<string, string>();
const storage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => { stored.set(key, value); },
};
let now = Date.UTC(2026, 7, 1, 12);
let fetches = 0;
const fetcher = async () => {
  fetches += 1;
  return new Response(JSON.stringify({ ...aggregate, schedulesImportedThisMonth: fetches }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};
const getStats = createTrustStatsClient({ fetcher, storage, now: () => now, ttlMs: 1_000 });
assert.equal((await getStats())?.schedulesImportedThisMonth, 1, "first read fetches the public endpoint");
assert.equal((await getStats())?.schedulesImportedThisMonth, 1, "memory cache is reused within the TTL");
assert.equal(fetches, 1, "cache prevents a duplicate fetch");

const getFromPersistedCache = createTrustStatsClient({
  fetcher: async () => { throw new Error("fresh client should use persisted cache"); },
  storage,
  now: () => now,
  ttlMs: 1_000,
});
assert.equal((await getFromPersistedCache())?.schedulesImportedThisMonth, 1, "local cache is reused within the TTL");

now += 1_001;
assert.equal((await getStats())?.schedulesImportedThisMonth, 2, "expired cache refreshes from the endpoint");
assert.equal(fetches, 2, "TTL expiry performs exactly one new fetch");

const getFailedStats = createTrustStatsClient({
  fetcher: async () => { throw new Error("offline"); },
  storage: null,
});
await assert.doesNotReject(() => getFailedStats(), "network failure never throws into a render");
assert.equal(await getFailedStats(), null, "network failure silently omits the trust line");
assert.equal(visibleScheduleImportCount(null), null, "missing stats render nothing");
assert.equal(visibleScheduleImportCount({ ...aggregate, schedulesImportedThisMonth: 0 }), null, "zero renders nothing");
assert.equal(visibleScheduleImportCount(aggregate), 12, "a real positive count is displayable");

const [serverSource, paywallSource, onboardingSource] = await Promise.all([
  readFile(new URL("../server.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/components/Paywall.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/screens/Onboarding.tsx", import.meta.url), "utf8"),
]);
assert.match(serverSource, /app\.get\("\/api\/stats\/public", async \(_req, res\) =>/, "the aggregate endpoint is public and has no auth middleware");
assert.match(serverSource, /return res\.json\(await loadPublicTrustStats\(\)\)/, "the public route returns only the cached aggregate payload");
assert.match(paywallSource, /visibleScheduleImportCount\(stats\)/, "the paywall hides missing or zero trust counts");
assert.match(onboardingSource, /visibleScheduleImportCount\(stats\)/, "onboarding hides missing or zero trust counts");

console.log("trust stats self-test passed");
