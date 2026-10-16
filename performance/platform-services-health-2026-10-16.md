# Fasti app and production service verification — October 16, 2026

Checked approximately 10:48–10:54 a.m. America/Toronto (14:48–14:54 UTC).

The tested core app services passed real production requests and the full local regression suite. This is not an all-clear for social publishing or an end-to-end native-device certification.

## Production checks

| Check | Evidence |
|---|---|
| Cloud Run | Ready; revision `smartschedule-api-00305-gcg` receives 100% traffic. |
| API | Configured production `/api/health` returns 200 with `ok:true`; authenticated `/api/config` returns 200. |
| Real image upload and AI extraction | Existing production import smoke ran only `academic-timetable-june-1-7-2026.png` through `/api/extract/jobs`; all 11 expected events, dates, and times passed in 9.8 seconds. No calendar events applied. |
| Real planner model call | `/api/assistant` returned HTTP 200 in 1.244 seconds; planner metadata names `gemini-3.5-flash-lite` (987 ms model-path duration); response contained no calendar or app changes. |
| Firebase Authentication | Disposable account creation, password sign-in, and ID-token verification passed. Test account deleted afterward. |
| Firestore client rules | Disposable owner document write/read roundtrip passed in the production `smartschedule` database; another-user path returned 403. Test document deleted afterward. |
| Firebase / Google Cloud | Firebase project ACTIVE; Firestore database accessible (`nam5`); billing enabled; production storage bucket accessible (`US-CENTRAL1`). |
| Android Google sign-in configuration | Existing live `android-auth:test` passed, including bundled OAuth clients, upload-keystore identity, and Google Play signing certificate checks. This does not exercise interactive device sign-in. |
| Browser/native API CORS | OPTIONS returned 204 with the matching allowed origin for apex, www, `capacitor://localhost`, and `http://localhost`. Expected client headers allowed. |
| Deployed web app | Apex and www return 200 and the same `index-ZQSKUQND.js` entry. All 125 recursively referenced JS modules fetched successfully (4,898,114 characters). Deployed modules contain the configured production Cloud Run API URL. |
| Public connection/deep-link assets | TikTok connect and callback pages, Android assetlinks, and Apple app-site association all return 200. Document availability is not device-level deep-link verification. |
| Runtime logs | Sanitized Cloud Run inspection found successful AI usage and no server errors in the checked window. This is a snapshot, not a reliability guarantee. |

The first planner smoke assertion assumed every successful response included planner metadata. A short request took a guarded response path without that field; this was a test-assumption failure, not evidence of an AI outage. A separate explicit explanatory prompt then verified a real model response and its model metadata. No credentials or user data are included in this report.

## Local verification

Passed `npm test` (including its pretest chain), `npm run lint`, `npm run i18n:test` (2104 literal keys), and `npm run marketing:test` (26/26). Also passed explicit AI model migration/fallback/routing, AI, course import, cloud sync, CORS, Android auth, planner vision, cost-control, and study-companion checks. `git diff --check` passed.

Source checks ran against the existing working tree at HEAD `4f74a58f4b526b705019737c317954ddc8067939`, including the user's existing uncommitted work. Nothing was deployed from that tree. There was no native build, installation, store upload, or device run in this verification. Native file pickers, permissions, Google/Apple interactive sign-in, device calendar sync, push notifications, purchases, and arbitrary upload accuracy are not certified by these checks. The live upload result covers one known timetable fixture.

Raw local verification artifacts are in ignored `tmp/`: `app-health-regressions.log`, `platform-health-live-smoke-results.json`, `platform-health-planner-result.json`, `platform-health-web-assets.json`, and `platform-health-worker.json`.

## Publishing and website issues still under repair

The other active chat named “Daily Fasti platform and services health check” is handling these repairs; this verification did not duplicate its writes or deployments.

As of 14:53:59 UTC:

- Dashboard returns 200 and launchd is running after the repair chat moved logs outside Desktop. Worker heartbeat is fresh, but mode remains paused; saved worker read error `-11` and creative rendering failure remain visible. No healthy live publishing cycle verified here.
- All 39 available marketing videos passed full SHA-256 comparison against stored asset hashes.
- Instagram account was verified live in the earlier check. The repair chat reconciled the seven review items: local state now has seven published, 29 cancelled, three planned, and zero review posts. Publication retries were not performed by this verification.
- TikTok local access token remains missing. Cloud Run connection endpoint responds 200 with `connected:false` for an anonymous session; this does not establish the status of every creator session or approval. Current Content Posting API approval still needs portal verification.
- `https://getfasti.com/api/health` and `/api/tiktok/connection` still return 404 HTML. Actual configured Cloud Run endpoints work. Website routing repair is in progress in the other chat.
- Play service-account file is now mode 600 after the repair chat restricted it. Credential exposure/restriction review is owned by that chat.

Next focus: finish publishing/routing repairs in the existing repair chat and verify their deployed result. Use a native device for remaining end-to-end device checks before claiming the entire app functions as intended.
