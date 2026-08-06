# WP12 — Changes

Implemented in the order specified in `WP12.md`: §1, then §2a, §2b, §2c, and §2d.

## 1. Honest trust signals

- Added the unauthenticated `GET /api/stats/public` route. It returns only `schedulesImportedThisMonth`, `activeStudents`, and `updatedAt`; a response whitelist prevents source records, identities, email addresses, or other fields from leaking.
- The counters reuse real analytics already produced by the app and admin dashboard. Monthly imports count server-authored `schedule_upload_received` records whose status is `done` in the current UTC month. Active students are distinct app-open identities from the last 30 days. Synthetic, internal/test, and sandbox records are excluded.
- The server computes the aggregate at most once per hour, deduplicates concurrent refreshes, and supplies public CDN/browser cache headers.
- Added a client with a 15-minute memory/local-storage TTL, payload validation, request timeout, and a fail-closed `null` result. Paywall and onboarding renders never wait on it and omit the line on a failed request, malformed response, missing count, or zero count.
- Added one trust line near the top of the Paywall and on the onboarding welcome screen. It is localized in English, Spanish, French, German, and Portuguese.
- Exact English trust-stat phrasing: **`{n} schedules imported this month`**. The displayed value is the API's real successful-import count for the current UTC month; it is not rounded up, projected, or described as a lifetime count.
- No named testimonials were built. There is no testimonial model, collection/admin flow, or testimonial UI.

## 2a. UID attribution migration

- Referral register, redeem, and status resolve an authenticated Firebase UID as the primary identity when a valid bearer token is available. Canonical-email and current-install identities remain aliases; signed-out users continue through the existing install-id fallback and are not forced to sign in.
- Referral code documents are upgraded additively to UID ownership when the same install later signs in. Redemption documents now add `uid` while retaining `installHash`, aliases, and the existing redemption fields.
- Existing referral-code fields and install-key paths remain readable, so old clients/data continue to work during migration.

### Pending-grant safety confirmation

The UID migration does **not** break any existing pending referral grant:

- A signed-in status lookup checks the UID/email/install aliases **and** the unprefixed legacy install hash used as the old `referral_pending` document id.
- Firestore reads the old pending rows, extends/writes the new alias-backed grant, and zeroes the pending rows in one transaction. A failed grant write therefore cannot consume the pending days.
- An active install-key grant is copied to missing UID/email aliases with the exact existing expiry; migration does not mint or extend days.
- Legacy redemption-only records recover the original redemption timestamp plus the original 14-day duration, rather than starting a new 14-day window.
- The referral security self-test explicitly verifies that signed UID migration retains `installHash` and includes the raw legacy install pending key.

## 2b. Referral tracker

- Extended `ReferralStatus` with an optional signed-in tracker containing only `friendsJoined` and `daysEarned`.
- Server aggregation follows every referral-code document owned by or aliased to the signed-in UID, deduplicates documents, sums successful uses, and derives earned days at 14 days per friend.
- The full existing `ReferralCard` now displays the two aggregate metrics. Settings uses the full render; compact mode still omits the tracker. No redeemer names, UIDs, emails, or other identities reach the client.
- Localized all ReferralCard and tracker copy in the five supported languages.

## 2c. Contextual referral prompts

- Added `fasti-referral-prompt-v1`, following `review.ts`'s existing single-record cadence pattern: seven-day minimum install age, at least five sessions, at least two genuine positive outcomes, a 14-day minimum gap, a rolling 365-day history, and at most 12 referral prompts in that window.
- Launch only increments mature-use session state; it never opens referral UI. Prompts can be considered only after successful import acceptance, accepted shared plans/proposals, or a surfaced Healthy week result.
- Referral and review eligibility are evaluated together. The eligible system shown less recently wins; exact ties use a stable target-derived choice. A shared in-memory session claim prevents the other automatic ask from appearing later in the same session.
- Added a dismissible referral sheet using the existing full `ReferralCard`. View, unavailable, dismiss, copy, and share outcomes are analytics-tracked.
- Localized all prompt copy in the five supported languages.

## 2d. Post-expiry Plus paywall

- The existing billing reconciliation branch detects only an active-to-expired `promo.kind === "referral"` transition, clears the promo, and emits a stable expiry id.
- A persisted handled-id guard opens the conversion paywall once per distinct expiry, with Plus highlighted, monthly preselected, and analytics source/paywallSource `referral_expired`.
- Trial copy for this source uses only the introductory trial actually returned for the current store account and selected plan. An eligible monthly seven-day offer is shown as seven days; if StoreKit/Play does not return an eligible offer, the UI does not promise a trial.

## New files

- `docs/wp/WP12-CHANGES.md`
- `scripts/referral-prompt-self-test.ts`
- `scripts/trust-stats-self-test.ts`
- `src/components/ReferralPrompt.tsx`
- `src/lib/publicStats.ts`
- `src/lib/referralExpiry.ts`
- `src/lib/referralPrompt.ts`
- `src/lib/trustStats.ts`

## Self-tests

New self-tests:

- `scripts/trust-stats-self-test.ts`: aggregate-only response whitelist, public route/client render wiring, memory and local cache TTLs, refresh, silent failure, and missing/zero omission.
- `scripts/referral-prompt-self-test.ts`: cadence and rolling cap, real-success maturity gates, referral/review choice and same-session mutex, every contextual trigger, one-shot expiry handling, monthly Plus/source wiring, and actual store trial eligibility.

Existing self-tests extended:

- `scripts/referral-security-self-test.ts`: additive UID plus install fields, raw legacy pending-key compatibility, aggregate-only tracker, and exact grant deadlines.
- `scripts/referral-self-test.ts`: tracker normalization strips unexpected identity data and rejects malformed aggregates.

The package test scripts that still invoked the standalone `tsx` CLI were normalized to the repository's existing `node --import tsx` form so the complete gate also runs under Node 25 without changing test semantics. Existing server self-tests already select `PORT=0`; that mode now explicitly avoids opening a socket or constructing a Firestore client, removing sandbox/network nondeterminism while positive-port development and production behavior remains unchanged.

## Final gates

- `npm run i18n:test`

  `npm run i18n:test: PASS`

- `npx tsc --noEmit`

  `npx tsc --noEmit: PASS`

- `npm run verify`

  `npm run verify: PASS`
