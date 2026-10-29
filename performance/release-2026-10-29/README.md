# Fasti 1.7.26 production release

Recorded 2026-10-29. The complete release inventory is committed locally through `5f7a20b985c30551748a82b7721933639149fb98`; the final commit adds the freshly built production web bundle. There is no Git remote configured, so the branch was not pushed.

| Deliverable | Version/source | Verified result |
|---|---|---|
| iOS | 1.7.26 build 87 | App Store Connect build is VALID and submission `18bb4610-b35e-43a6-a093-c4416831cd86` is WAITING_FOR_REVIEW. |
| Android | 1.7.26 code 87 | Production AAB upload/edit `13822305935850743952` was committed and sent for review; full rollout is configured. |
| Web / Hosting | Release bundle from `5f7a20b` | Firebase Hosting deploy completed; getfasti.com serves the new app and TikTok pages. |
| Production API | Source from `112959e` (server source unchanged by later web-bundle commit) | `smartschedule-api-00314-flg` is healthy and serves 100% of traffic. Service min instances remain zero. |
| TikTok review sandbox | Dedicated service | `fasti-tiktok-sandbox-00002-jzv` is healthy at 100%; sandbox OAuth and connection routes work through Hosting. Production TikTok traffic remains on the production API. |

## Artifacts

- iOS local final-source archive: `ios/build/export-1.7.26-build87/App.ipa`, SHA256 `a967a3ae0233004bc9dbd87fbed13604e0d3bd24132e449284e93d848aab3593`. It passes the distribution signing and Apple Sign In artifact checks. App Store Connect build 87 was uploaded earlier in the same release before the isolated TikTok sandbox commits; those later commits changed only server/Hosting/TikTok website code, tests, and the web bundle, not native app source.
- Android: `android/app/build/outputs/bundle/release/app-release.aab`, SHA256 `8124143b0db6ff08ae39649332b61d47fa200fefc364d9069d159f59d990df4f`. The upload signing identity matches the registered Play upload certificate and `android-auth-preflight` passes.

## Included work

The release includes the weather readability and calendar overlap improvements, LMS connection work, AI and retention updates, guest purchase recovery, store/release integrity updates, and the isolated TikTok sandbox/reconnect updates. The generated web app bundle is committed so the Hosting payload corresponds to the release source. The separate TikTok sandbox Cloud Run service is restricted to TikTok routes and its verified demo account; it does not replace the production API.

## Validation

- `npm run release:gate` passed, including store catalog checks and the whole-app release matrix: 18,428 scenarios and 406,608 assertions.
- `npm run marketing:test` passed 40/40 tests.
- `npm run tiktok:sandbox:test` passed; `npm run tiktok:direct-post:test` passed 13 assertions without network requests.
- iOS archive/export succeeded and passed `verify-ios-apple-signin-artifact.mjs`.
- Android release build succeeded and passed `android-auth-preflight.mjs`.
- Firebase Hosting deployed 328 files; Firestore rules compiled and were already current.
- Production API health returned HTTP 200. TikTok sandbox connection returned HTTP 200 and OAuth start returned HTTP 302 with the sandbox-scoped session cookie.

## Remaining status

Both mobile platforms are awaiting store review; public store availability is not yet confirmed. The repository has no Git remote, so only the local commits and production deployments are confirmed. No fresh physical-device installation or interactive native smoke test was performed.
