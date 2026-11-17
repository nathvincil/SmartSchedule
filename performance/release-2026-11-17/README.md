# Fasti 1.7.27 production release

Released for web and submitted to the mobile stores on 2026-11-17. Runtime source: `9415417ce6534b192591486cff0a579af6907d88`. The clean deployment commit, `bc79cd40982acd77a4727a041f7edacf107b1e58`, adds only the generated Hosting app bundle.

| Deliverable | Verified status |
| --- | --- |
| Web | Firebase Hosting released 328 files. The live getfasti.com/app JavaScript and CSS hashes matched the verified bundle. |
| App Store | 1.7.27 (88) passed build processing. Review submission `20ccf5ad-7a83-4a7f-b09b-607eafca5970` returned `WAITING_FOR_REVIEW`. Release after approval is configured. No purchase or subscription drafts were included. |
| Google Play | 1.7.27 (88) was accepted on the production track and sent for review in edit `14486747709447657352`, with full rollout configured. The generated APK lookup confirmed version code 88. |
| API | The existing `smartschedule-api-00315-ps2` revision serves 100% of traffic. The production health endpoint returned HTTP 200. Backend source, rules, and Hosting configuration match the previous deployed support release, so no backend or rules redeployment was needed. |

Changes include landscape safe-area spacing for the app dock, wider desktop onboarding with side-by-side import controls, and consistent version and store notes. All four pending source files were included. The release also retains the previously deployed Paddle support code and RevenueCat Billing as the web checkout provider. The separate marketing worker and its runtime data were outside this app release.

- iOS IPA: `ios/build/export-1.7.27-build88/App.ipa`, SHA-256 `456c2c565e0f93e133e8d766491e87552ad2ae6ce20013adcd8537bb89079bce`. Archive and export metadata, distribution signing, production push, and Sign in with Apple passed.
- Android AAB: `android/app/build/outputs/bundle/release/app-release.aab`, SHA-256 `c33b6b8b2e265f3c01837946f61ed1e98ebab6484d2c11ec0218548a039139aa`. Bundletool validation, version metadata, and upload signing identity passed.
- Both packages contain the verified 127 app assets and the production Cloud Run API target.

Release preflight, iOS review UI, production billing catalog, Android sign-in and all four trial offers, dock layout, `npm run verify`, and 48 marketing tests passed. The whole-app matrix passed 18,428 scenarios and 406,608 assertions. The exact web bundle ran in a browser and reached the updated onboarding import screen. A native simulator launch and physical-device smoke test were not confirmed.

The mobile builds await store review. No Git remote is configured, so the commits remain local.
