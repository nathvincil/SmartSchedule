# Platform health repair — October 16, 2026

## Scope and release inventory

Base source commit: 4f74a58f4b526b705019737c317954ddc8067939 (Fasti 1.7.23).
Production API: smartschedule-api-00305-gcg, 100% traffic, us-central1.
Production Hosting baseline: sites/ai-studio-applet-webapp-b5618/versions/30abac3c17e4563a,
released October 11, 2026, 327 files.

This repair changes:
- launchd logs to ~/Library/Logs/FastiGrowthStudio, outside the macOS-protected Desktop; the installer persists an explicitly selected MARKETING_DATA_DIR.
- publishing to persist the platform request ID immediately after creating a container, before an upload can fail.
- Instagram status reconciliation for PUBLISHED and EXPIRED containers, with caption/time matching and no duplicate publish for an already-published container.
- Firebase Hosting /api/** routing to the existing smartschedule-api Cloud Run service.
- immutable, content-hashed public promotional video hosting in the existing Firebase Storage bucket before Instagram creates a container; future generated clips no longer require a Firebase Hosting deploy. The worker uses existing Google ADC; storage ACLs and account permissions are unchanged.
- live Instagram media insights reads, preserving unavailable counters rather than converting them to zero.
- regression tests for interrupted uploads, invalid local request IDs, and already-published container recovery.

The Hosting artifact is a clone of the current production version with the rewrite inserted and one new validated audio-bearing MP4 added at /social-media/5c9cb9155bcc8b624c43a631.mp4 (SHA-256 3e63b885aeea3aa3b4dc2023651708f660e03547827e6a130cd016c3ceaf5efa). Its existing 327 file hashes and all other configuration must remain identical; the resulting manifest has 328 files. This new clip is needed by the repaired Instagram queue and would otherwise return HTTP 404. No native app or web client bundle is rebuilt or submitted; app version/build remain unchanged. The backend revision remains unchanged.

Existing unrelated work in the primary checkout is intentionally excluded and preserved: ios/App/App.xcodeproj/project.pbxproj; scripts/hub-attention-self-test.ts; src/lib/i18n.ts; src/lib/store.ts; src/screens/HomeScreen.tsx; performance/runtime-performance-ab-2026-10-16.{json,md}; scripts/fixtures/runtime-performance.{html,tsx}; scripts/performance-selector-differential.ts; scripts/performance-storage-self-test.ts; scripts/performance-visual-contract-test.mjs; scripts/runtime-data-performance-benchmark.ts; scripts/runtime-performance-benchmark.mjs; src/lib/persistStorage.ts. No native release or unrelated application change is included.

## Runtime repairs and safety

The SQLite database was backed up before pausing publishing. Seven Instagram review records were checked against live media history and remote container status: two confirmed published records recovered their real media IDs, URLs, and timestamps; three confirmed ERROR containers were cancelled; two attempts without a persisted remote ID were quarantined as cancelled with an explicit uncertainty reason. Those assets remain held and are never automatically retried. Failed/uncertain records were retained, not deleted.

The Google Play credential file was restricted from 0644 to 0600. The exposed Routes API key was replaced with a new key with the same routes.googleapis.com restriction; matching local env files were updated and the old Google key was deleted (recoverable under Google's key deletion window). No key value is included in this record.

APP_API_KEY was verified to be the active production key embedded in released clients by scripts/build-capacitor-app.mjs and used by src/lib/ai.ts. It is a public client identifier/abuse filter, not a private server authentication credential. Immediate replacement would reject existing released clients. It must not be rotated independently of a compatible client migration. Existing identity, rate limiting, and entitlement controls remain necessary.

TikTok is independently gated on current developer approval and creator OAuth. Missing owner-worker tokens must not be filled from an external creator's encrypted session or bypass the submitted external-creator use case.

Current TikTok portal evidence: signed-in Chrome, app 7688324793464064018, production Not approved, October 9 rejection for missing full website URL in demo. The old local-dashboard demo is unsuitable for the external-creator application; TIKTOK_REVIEW.md now specifies the genuine sandbox flow and scope alignment required.

## Authorized sandbox draft verification

The user explicitly approved one existing assignment-tracker video as a sandbox draft to the existing @getfasti sandbox target account. No public TikTok post is authorized. The existing sandbox app and target account were verified in the signed-in developer portal; no target user or permission is added.

The test temporarily substitutes only FASTI_TIKTOK_CLIENT_KEY and FASTI_TIKTOK_CLIENT_SECRET on the existing API service, using the already-deployed image and preserving all other environment variables and secret references. The two original secret references must be restored immediately after the single draft test, including on failure. Any resulting Cloud Run configuration revisions must be recorded separately from the unchanged backend source image. Production app approval is still required; a successful sandbox draft is not production approval. The corrected review video requires a separate final review/submission decision.

The authorized sandbox connection and one draft upload succeeded as @getfasti (publish ID v_inbox_file~v2.7697297727793596424). Production credential restoration was requested immediately afterward. The real review captures exposed low contrast in the creator form under dark mode; the card now explicitly sets its foreground color. This CSS-only follow-up is deployed as an overlay of the already repaired Hosting version, changing only tiktok-connect.html. No additional draft is sent.

## Final repair verification, October 16, 2026

The repaired launchd worker is running from the managed repair worktree, writes logs under `~/Library/Logs/FastiGrowthStudio`, and uses the primary checkout's marketing database. A fresh `npm run marketing:status` reports live mode, 40 assets, four future plans, verified Instagram `@getfasti`, and no current worker error. The local dashboard responds with HTTP 200 and a fresh heartbeat; old error events remain historical. Local TikTok automation remains unverified because `FASTI_TIKTOK_ACCESS_TOKEN` is absent. The successful sandbox creator session must not be copied into the owner worker.

The one authorized sandbox draft returned publish ID `v_inbox_file~v2.7697297727793596424`. Cloud Run was restored to production secrets and compared with the pre-test environment snapshot: identical image, secret references, and inline environment values; ready revision `smartschedule-api-00307-bzq` receives 100% traffic. Public health and TikTok connection endpoints return HTTP 200.

Hosting release `9c6b4b31397ee17c` adds the `/api/**` route and validated video while preserving all prior files. Follow-up release `8eb5e39ce9fc708f` clones that version and changes only `/tiktok-connect.html` to correct low-contrast text; the 328-file manifest and unchanged file hashes were verified. Fresh browser capture confirms the deployed page remains connected as `@getfasti` and is readable. The Maps key rotation and Play credential permission repair are complete. Existing lint, localization, marketing, auth, release-check, mapping, and verify gates passed as recorded above; iOS theme checks passed on a bounded retry after transient network failures.

TikTok production approval remains unresolved. The reviewer requires the full Website URL in demo evidence; the signed-in portal says the app is Not approved and the demo upload control is disabled until the app returns to Draft. The locally prepared screenshot-based preview at `marketing/automation/data/repair-2026-10-16/tiktok-demo/fasti-tiktok-sandbox-review-2026-10-16.mp4` displays both the root URL and integration URL but is not a continuous browser recording and must not be presented as compliant evidence. The current creator UI demonstrates drafts only while production also selects Direct Post / `video.publish`. A second sandbox upload and portal submission have not been authorized.
