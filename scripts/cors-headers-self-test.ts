// Guards the client↔server custom-header contract.
//
// Why this exists: a header added to apiHeaders() in src/lib/ai.ts but NOT added to
// the server's CORS allowedHeaders list is invisible in every cheap test —
//   * curl sends no Origin, so CORS is never evaluated;
//   * the Vite dev proxy makes /api same-origin, so there is no preflight at all;
//   * `npm run build` / tsc / unit tests never issue a cross-origin request.
// It only breaks in the native shell (origin capacitor://localhost), where the
// WKWebView/Android WebView runs a real preflight, sees the header is not allowed,
// and blocks the request BEFORE it is sent. The backend logs stay completely empty
// while every AI call on device fails as "check your connection" — which looks like
// a network/outage problem and costs hours to trace back to a one-line client edit.
//
// This test makes that failure mode impossible to ship.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// PORT=0 keeps importing server.ts from opening a socket (see its listen guard).
process.env.PORT = "0";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const { CORS_ALLOWED_HEADERS } = await import("../server");

const allowed = new Set(CORS_ALLOWED_HEADERS.map((h) => h.toLowerCase()));

// Scan the client for every custom header it can attach to an API request.
const CLIENT_SOURCES = ["src/lib/ai.ts", "src/lib/apiBase.ts", "src/lib/cloudSync.ts", "src/lib/billing.ts"];
const sent = new Set<string>();
for (const rel of CLIENT_SOURCES) {
  let source: string;
  try {
    source = readFileSync(path.join(root, rel), "utf8");
  } catch {
    continue; // an optional module moved; the remaining sources still gate
  }
  for (const match of source.matchAll(/"(X-SS-[A-Za-z-]+)"/g)) sent.add(match[1]);
}

assert.ok(sent.size > 0, "expected to find custom X-SS-* headers in the client sources");

const missing = [...sent].filter((header) => !allowed.has(header.toLowerCase()));
assert.deepEqual(
  missing,
  [],
  `these client headers are missing from server.ts CORS_ALLOWED_HEADERS: ${missing.join(", ")}. `
    + "Add them, or the native app's CORS preflight will block EVERY request carrying them "
    + "(the backend will log nothing at all while the app reports a connection error).",
);

// The specific header whose absence caused the on-device import outage. Kept as an
// explicit named case so a careless edit to the scan above cannot silently drop it.
assert.ok(allowed.has("x-ss-platform"), "X-SS-Platform must stay in the CORS allowlist");
assert.ok(allowed.has("x-ss-key"), "X-SS-Key must stay in the CORS allowlist");
assert.ok(allowed.has("x-ss-install"), "X-SS-Install must stay in the CORS allowlist");
assert.ok(allowed.has("authorization"), "Authorization must stay in the CORS allowlist");

console.log(`CORS header self-test passed (${sent.size} client headers all allowed)`);
