# WP24 — On-device import outage: missing CORS allowlist entry

## Impact

Every AI-backed feature (import/extract, planner, assistant, recommend) failed on **native
builds only** — iOS and Android — with a generic "check your connection" / "Import needs
another try" error. The backend logged **nothing at all** for these attempts, because the
requests were never sent.

## Root cause

`apiHeaders()` in `src/lib/ai.ts` was given a new `X-SS-Platform` header earlier in this
session. `server.ts`'s CORS `allowedHeaders` list was not updated to match.

In the native shell the webview origin is `capacitor://localhost`, so every `/api/*` call is
cross-origin and triggers a real CORS preflight. The preflight response's
`Access-Control-Allow-Headers` did not list `X-SS-Platform`, so the WebView **blocked the
actual request before sending it**. Zero bytes reached Cloud Run.

## Why it survived so much testing

This bug is invisible to every cheap check, which is what made it expensive to find:

| Check | Why it passed anyway |
| --- | --- |
| `curl` against production | Sends no `Origin`, so CORS is never evaluated |
| Local web app on `localhost:5173` | Vite proxies `/api` **same-origin** — no preflight exists |
| `npx tsc --noEmit`, `npm run build` | No cross-origin request is ever issued |
| Full `npm run verify` suite | Same — nothing performed a preflight |
| Cloud Run logs | Correctly empty; the request genuinely never arrived |

The empty logs actively misled the investigation toward a network/billing/device explanation,
since "client reports failure + server sees nothing" reads like connectivity loss.

## Fix

- `server.ts` — extracted the list to an exported `CORS_ALLOWED_HEADERS` and added
  `X-SS-Platform`. The header is genuinely consumed server-side (portal route, ~line 12710),
  so allowing it is the correct fix rather than dropping it client-side.
- Documented the failure mode inline at the definition so the next person adding a header
  sees the consequence of forgetting.

**This is a server-only fix.** Existing installed app builds start working the moment the
Cloud Run revision goes live — no app rebuild, resubmission, or user update required.

## Regression guard

`scripts/cors-headers-self-test.ts` (wired into `npm test` → `npm run verify`) imports the
real `CORS_ALLOWED_HEADERS` from `server.ts` (using the existing `PORT=0` in-process test
mode) and statically scans the client sources for every `X-SS-*` header it can attach,
asserting each one is allowed.

Verified the guard genuinely fails, not just passes:

- With the fix: `CORS header self-test passed (7 client headers all allowed)`.
- With `X-SS-Platform` removed from the server list again: fails with
  `these client headers are missing from server.ts CORS_ALLOWED_HEADERS: X-SS-Platform`.

## Validation

- `npx tsc --noEmit` — clean.
- `npm run cors-headers:test` — passes; proven to fail on the reintroduced bug.
- Production probe of the real endpoints confirmed the backend itself was always healthy:
  `POST /api/extract/jobs` → `202`, polled to `done` with correctly extracted events.
