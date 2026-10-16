# Fasti 1.7.24 production release

Recorded 2026-10-16T19:26:43.017015+00:00. All 44 initially pending files were preserved byte-for-byte in `7bd8794` and included in the release history. See [inventory.json](/Users/nathvincil/Desktop/SmartSchedule/performance/release-2026-10-16/inventory.json) and [result.json](/Users/nathvincil/Desktop/SmartSchedule/performance/release-2026-10-16/result.json) for the full inventory, artifact hashes, service revisions, submission IDs and log checksums.

| Deliverable | Committed source | Verified result |
|---|---|---|
| iOS | `b69b83d5d0bda3a307f0bd3ada4826268d6af205` | 1.7.24 build 85, VALID, WAITING_FOR_REVIEW; automatic release after approval |
| Android | `b69b83d5d0bda3a307f0bd3ada4826268d6af205` | 1.7.24 code 85, production review; managed publishing off, full rollout after approval |
| Web / Hosting | `0eb486f0b0d4abcffb6a09cbb0daedaa3e2bc944` | Live Hosting version `f4bde625eba15607`, finalized and deployed |
| Backend | `ff4525ddb1fceefaac802b22e3597953e4b04859` | `smartschedule-api-00312-2qw`, 100% traffic |

Both native packages use `com.getfasti.app` and production API `https://smartschedule-api-896231089376.us-central1.run.app`; neither contains a native server URL override. All 197 expected public payload files matched inside the signed IPA and AAB. Google Play independently reports the exact local AAB SHA256. All 197 canonical web payload files matched production. The later Hosting deployment preserves the concurrent TikTok script cache refresh; its page and script hashes also match production.

## Included work

The release includes pending persistence/filtering optimizations, vertical Up Next navigation, Plus/Pro onboarding offers, localized copy, ASO manifests/research, the cost tracker workbook, fixtures/reports, and reconciled backend/marketing fixes. All six iOS keyword and release-note locales were written and independently verified remotely. Apple reviewer notes now describe build 85 and paid device-calendar sync. Android/web SEO alternatives remain research proposals; additional listing wording was not applied.

The separately deployed TikTok creator flow (`8d00b6e`) and cache refresh (`3d8cba7`) were merged. Production TikTok credential bindings were restored before deployment and preserved. Existing separate product review submissions were retained; no additional unsubmitted IAP/subscription versions were available.

## Validation and fixes

The full release gate passed, including current store/catalog checks, TypeScript, i18n and app regressions. The whole-app matrix passed 18,428 scenarios and 406,608 assertions. Marketing tests passed 33/33, TikTok Direct Post passed 13 assertions, and iOS review UI and performance correctness checks passed. Both native Release builds compiled, exported/signed and passed artifact checks.

Apple initially rejected creation of another review submission: four empty drafts plus an existing product review reached the five-submission limit. Commit `5b3d422` reuses an empty draft and attaches the selected version. Submission `53edbbe5-ce8b-4f57-95fa-fe67a778d645` is now WAITING_FOR_REVIEW. Apple and Google console screens independently confirmed their review states and automatic publishing settings.

The first production smoke exposed deletion timeouts: the server scanned about 536,000 unrelated XP grants and 120,000 analytics events for each account. Commit `ff4525d` uses paginated account-identity queries for these collections. Safety tests cover overlapping identities, multiple pages, unrelated/anonymous record preservation and idempotence. All five live indexed queries passed without index or permission changes. The full application verification suite, server bundle and release preflight passed again before deployment.

The final live smoke passed Firebase authentication, entitlement recovery, sharing, chat, moderation, a real AI Planner request, group/proposal flows and ICS. All disposable accounts/data were removed and repeated deletion verified. All eight deletion requests returned HTTP 200; the slowest took **2.011 seconds**, within the app's 60-second deadline. Earlier sampled requests took 182–201 seconds.

Both public API health endpoints return HTTP 200 with `ok: true`. The production web app boots and opens Settings. Firestore rules compiled and were already current.

## Remaining status and limits

- Mobile store approval and public availability are pending. Both submissions are confirmed and set to publish after approval.
- TikTok Production Login Kit / Content Posting API remains in review from the separate authorized task. Its connection endpoint responds HTTP 200 but is disconnected. The marketing worker still lacks `FASTI_TIKTOK_ACCESS_TOKEN`; authorize its account and configure the token securely after approval. Instagram is verified and the worker reports no error.
- `FEEDBACK_ADMIN_KEY` is absent from the production service, so the admin feedback inbox is disabled. Provision the intended key and configure its service binding securely. No key was invented and no account access permissions were changed.
- No fresh physical-device install/interactive native smoke was performed. Verification covers the signed artifacts, packaged assets/configuration, platform checks and live backend/web behavior.
- Credentials, runtime data, generated caches and iCloud conflict copies are excluded from source. Firebase's generated upload cache was restored after deployment. All intended source work is committed; no Git remote exists, so there was no push.

The client artifact commit, backend fix commit, Hosting reconciliation commit and documentation commit are separate. Later backend, release-script and Hosting changes do not alter the native client payload.
