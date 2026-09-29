# Repository guidance for growth and business reviews

When asked to assess Fasti's growth, conversion, retention, subscriptions, acquisition, or app-store performance, first read [`performance/GROWTH_REVIEW_RUNBOOK.md`](performance/GROWTH_REVIEW_RUNBOOK.md) and follow its source hierarchy, product-specific definitions, platform splits, and reporting rules. Re-read live sources for every review; dated reports and dashboard screenshots are historical evidence, not current truth.

Keep App Store, Google Play, Fasti first-party product analytics, Fasti marketing-site analytics, and RevenueCat results distinct until their populations and metric definitions have been reconciled. For Fasti, device-calendar sync is a paid feature, so app-open retention alone is not a product-retention verdict.

# Local testing and production release integrity

When asked to prepare a local build, deploy, upload, submit, or send a version to production, treat source code, the local app, and the deployed backend as separate deliverables. A change is not "in the build" merely because it exists in the working tree or because a web bundle compiled.

## Before any release or store submission

1. Inspect `git status`, all staged and unstaged diffs, untracked files, the current branch, and the last production release/commit. Inventory every change since that release. Include every in-scope change in the release; never silently omit a file or claim "everything" without reconciling this inventory. Preserve unrelated user work and ask before including changes whose scope/ownership is unclear.
2. Do not deploy, upload, or submit from a dirty working tree. First resolve the inventory, commit all intended release changes, and verify the commit contains them (`git show --stat`, and inspect the relevant diff). Do not use destructive cleanup to make the tree clean.
3. Run the required release gates and platform-specific tests. Build from the exact release commit, then verify the generated web/native artifact and version/build numbers contain the intended changes. For native releases, verify the app archive/AAB/APK—not just `dist`—and inspect the packaged assets/configuration where practical.
4. Verify backend/API changes independently: record the deployed API revision or deploy the matching backend before claiming a client/backend feature is live. A native app can default to the production API (`src/lib/apiBase.ts`, `.env.production`), so rebuilding locally does not make an unshipped local server change available to that app.
5. Before external submission/deployment, compare the release commit and artifact manifest against the inventory from step 1. Report commit SHA, app version/build, platforms, backend revision/API target, test results, and any intentionally excluded files. Never say a release is complete until store upload/deployment status is confirmed.

## Local test builds

Make a local test build production-like: use the same release-mode build pipeline, native sync, feature flags, permissions, assets, and configuration as the production candidate, while keeping the release environment and production data safe. Record the commit SHA and build number installed on the test device.

For client-only changes, verify the local native package includes the fresh web assets and point it at the intended API. For unshipped server changes, the local app must call the matching local or staging API; do not let it silently fall back to the old production API. `VITE_API_BASE` is baked into the client bundle: on a simulator/device, `localhost` may refer to the device rather than the development machine. Use a reachable, explicitly configured local/staging endpoint and verify it in the built app. Never put a local API override in a production artifact. If a safe reachable API or required credentials are unavailable, state that testing is incomplete rather than implying parity.

Only claim a fix is locally testable after installing/running the corresponding native build and confirming the API target/revision. A successful TypeScript check, server bundle, or `dist` build alone is not end-to-end device verification.
