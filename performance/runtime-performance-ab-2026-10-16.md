# Local runtime performance A/B review — 16 October 2026

**Kept three internal changes; reverted four UI experiments.** App, Home, Hub, workspace, timeline, CSS and shared animation/effect files exactly match the task-start snapshot. That snapshot includes the user's existing Home/i18n edits. Existing Xcode project changes were preserved.

## All seven decisions

These are milliseconds **per synthetic workload batch**, not app-wide speed or phone FPS. Kept rows use the final current-source Node data test. Reverted rows show earlier completed browser measurements; positive CPU results did not override incomplete final acceptance. Node and browser timings use different workloads/runtime conditions and must not be compared with each other.

| Experiment | Evidence | Before ms | After ms | Lower workload cost | Decision |
|---|---|---:|---:|---:|---|
| 1. Scroll overlay measurements | Earlier browser test | 76.5 | 20.4 | 73.3% | Reverted |
| 2. Home date/range caches | Earlier browser test | 441.4 | 365.1 | 17.3% | Reverted |
| 3. Persisted-state writes | Final Node data test | 228.1 | 6.4 | 97.2% | Kept |
| 4. Visible-event duplicate filtering | Final Node data test | 622.7 | 341.2 | 45.2% | Kept |
| 5. Workspace list summaries | Earlier browser test | 364.9 | 272.2 | 25.4% | Reverted |
| 6. Hub badge calculations | Final Node data test | 60.2 | 1.4 | 97.6% | Kept |
| 7. App-to-Hub render isolation | Earlier browser test | 460.8 | 239.3 | 48.1% | Reverted |

- **1. Scroll overlay measurements — reverted:** Earlier complete render measurements improved, but final frame-driven acceptance runs timed out, including baseline controls. Reverted because final acceptance was incomplete.
- **2. Home date/range caches — reverted:** Earlier CPU measurements improved. A locale invalidation issue was corrected in the candidate, but the final clock/locale acceptance runs did not complete reliably. Reverted in full, preserving the existing user Home edits.
- **3. Persisted-state writes — kept:** Skip serialization/writes for unchanged immutable persisted projections. Durable changes still save immediately; backing-storage comparison preserves repair after direct cloud/rollback writes. Tests cover quota failures/retry, hydration, clearing, versions, streaming chat settlement and async completion races.
- **4. Visible-event duplicate filtering — kept:** Bucket candidate groups by the date/reminder fields already required by the duplicate predicate. Preserve full confidence rules, representative selection and output order. Exact differential comparisons passed across 500 mixed datasets.
- **5. Workspace list summaries — reverted:** The initial gain was about 10%, below the 15% threshold. Later measurements varied and a fixed-phase screenshot comparison differed. Reverted.
- **6. Hub badge calculations — kept:** Memoize counts by all source references and seen keys; preserve prefix semantics. Invalidation tests cover changed jobs, resolved matches, seen keys, zero counts, overlapping prefixes and interleaved states.
- **7. App-to-Hub render isolation — reverted:** Earlier render measurements improved, but expanded modal/navigation acceptance checks did not complete reliably. Reverted. Harness timeouts do not establish a product regression.

## Final retained-set comparison

The actual baseline and current store implementations ran in Node v25.9.0, without a CPU throttle, against independent memory-backed localStorage objects. External fetches were blocked. Each mode used three warmups and 15 alternating paired samples, with 5,000 deterministic paired bootstrap resamples. Acceptance required at least 15% lower median workload cost, a positive lower endpoint of the paired 95% improvement interval, and exact output equality. All three passed against the final retained source, whose SHA-256 is recorded in the JSON evidence.

- Persistence: 60 transient store updates with 800 events, 2,000 course items and 60 chats. Baseline performed 60 storage writes; current performed zero redundant writes. A subsequent durable language update saved immediately and produced identical stored JSON.
- Duplicates: 30 cold visible-event projections over 800 events, with fresh event-array references.
- Badges: 1,000 sets of four prefix queries over 12 imports, eight course imports, eight flashcard jobs and 24 calendar matches. This measures repeated reads with stable source references.

- **Persisted-state writes:** paired median savings 95% bootstrap interval 193.7–259.6 ms per batch.
- **Visible-event duplicate filtering:** paired median savings 95% bootstrap interval 248.3–356.5 ms per batch.
- **Hub badge calculations:** paired median savings 95% bootstrap interval 52.5–59.7 ms per batch.

Memory-backed storage measures serialization and implementation overhead; it does not measure iPhone disk latency. These large percentages apply to the specified workloads, not the whole application.

## Individual browser experiments and limits

Each sequential candidate was compared with its immediate predecessor, holding earlier changes constant. Production React profiling builds ran in Chrome 155 at 390×844 with 4× CPU throttling, three warmups, 15 alternating paired samples and 5,000 bootstrap resamples. Synthetic data and blocked external requests isolated the workloads. Fixed-phase screenshots pinned decorative animation only inside the fixture.

All seven had before/after measurements. Later expanded frame/clock/modal/navigation runs intermittently timed out, including baseline controls. Those incomplete checks were not counted as passes. The workspace screenshot mismatch and all incomplete UI acceptance paths resulted in reversion. The earlier App render result also lacked the expanded final interaction/screenshot gate. This does not establish a product regression.

The browser rerun of the final combined set did not complete for every mode. The final current-source validation therefore uses the completed direct implementation comparisons above, supported by the earlier individual browser comparisons and correctness contracts. No claim is made that a full end-to-end browser or native acceptance suite passed.

## Correctness and build checks

Passed: TypeScript, whitespace checks, storage durability/recovery contracts, 500 mixed baseline/current selector datasets, Hub badge invalidation, share projection matrix (112 combinations), share store, account hydration, Android performance and weekly-review self-tests, and exact animation/style/shared-effects checks. The normal production web pipeline completed with 126 assets in an isolated temporary output directory. This build used the regular application bundler rather than the React profiling fixture.

Only production source files changed by this task: `src/lib/store.ts` and new `src/lib/persistStorage.ts`. Shared UI, animation and effects source is unchanged relative to the task-start snapshot. In-memory caches assume the store's existing immutable update model; contract tests exercise relevant invalidation paths.

The user chose local comparisons. No native package was installed and no backend was deployed. **Stable iPhone 60 FPS and thermal behavior remain unverified.** The performance harness cannot establish a no-overheating guarantee.

## Evidence and reproduction

- [Detailed JSON evidence](runtime-performance-ab-2026-10-16.json): all seven measurements, final paired samples/confidence intervals and source hashes.
- Reference HEAD: `4f74a58f4b526b705019737c317954ddc8067939`; task-start working-tree edits preserved. No release commit or production submission was created.
- Temporary snapshots/builds/raw reports: `/tmp/fasti-performance-ab`. Preserve the baseline snapshot before deleting this temporary directory.
- Re-run final data tests: `node --import tsx scripts/runtime-data-performance-benchmark.ts /tmp/fasti-performance-ab/sources/baseline/src/lib/store.ts`.
- Browser reproduction: `node scripts/runtime-performance-benchmark.mjs build before`; apply one candidate; build `after`; then `node scripts/runtime-performance-benchmark.mjs compare before after persistence` (or another fixture mode). Each build captures current source, so preserve the intended before state first.
- Contracts: `scripts/performance-storage-self-test.ts`, `scripts/performance-selector-differential.ts`, `scripts/performance-visual-contract-test.mjs`, and `scripts/hub-attention-self-test.ts`.

