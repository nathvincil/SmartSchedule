# WP15 — Changes

## Completed scope

Localized all hardcoded user-facing copy in:

- `src/screens/CourseHubScreen.tsx`
- `src/components/GradesSheet.tsx`
- `src/components/FlashcardReview.tsx`

All three components now bind translations with `useT()`. Dynamic copy follows the existing named-placeholder convention from `src/lib/i18n.ts`, for example `t("workspace.milestones.progress", { done, total })`, with matching `{name}` placeholders in English, Spanish, French, German, and Portuguese. No behavior, layout, or product logic was intentionally changed.

## Key-prefix convention

- `CourseHubScreen.tsx`: new screen-owned copy uses `workspace.*`, grouped further by area (`workspace.action.*`, `workspace.form.*`, `workspace.item.*`, `workspace.source.*`, `workspace.milestones.*`, `workspace.leaderboard.*`, and `workspace.plan.*`). Exact existing terminology was reused through keys such as `nav.courses`, `grades.*`, `pomodoro.*`, `import.*`, `rec.*`, `editor.*`, `home.today`, `home.tomorrow`, and `common.*`.
- `GradesSheet.tsx`: new calculator and tracking copy uses `grades.*`. The existing `sync.unlock` wording is reused for the Plus unlock action.
- `FlashcardReview.tsx`: new review-session copy uses `flashcards.*`. The existing `common.continue` key is reused for the continue action.

The five-language additions live in the `workspaceLabels` and `gradesFlashcardLabels` dictionaries in `src/lib/i18n.ts` and are spread into every language dictionary.

## Manual missed-string audit

After the extraction pass, I manually read the rendered JSX and user-notice paths in all three files and ran four complementary literal scans:

1. JSX text nodes containing alphabetic text (`>...<`).
2. Literal `aria-label`/`ariaLabel`, `placeholder`, and `title` attributes.
3. User-message paths through `setNotice`, `setFlashcardsError`, `setFileNote`, `confirm`, and `window.confirm`.
4. Remaining quoted and template literals, manually classifying non-user-facing values such as CSS classes/colors, enum values, analytics identifiers, storage keys, date-format tokens, and parsing/search terms.

This audit found two strings that the automated i18n test could not detect: the `B+ or 87%` target-grade placeholder and the visible `XP` label. Both were extracted and translated. A final rerun of the JSX/attribute scans found no remaining hardcoded user-facing copy. I also compared interpolation-variable sets across all five languages; placeholder parity passed for all 312 scoped `workspace.*`, `grades.*`, and `flashcards.*` keys referenced by these files.

## Key count

- Before WP15: 1,133 literal keys
- After WP15: 1,449 literal keys
- Net increase in the i18n coverage count: 316

## Final gates

The exact chain `npm run i18n:test && npx tsc --noEmit && npm run verify` completed with exit code 0.

- `npm run i18n:test` — `i18n self-test passed (1449 literal keys)`
- `npx tsc --noEmit` — `PASS (exit 0; no output on success)`
- `npm run verify` — `whole-app release gate passed (seed=whole-app-release-v1, date=2026-07-13)`

Final verification total: `TOTAL: 18,432 scenarios, 406,606 assertions, 0 network calls`.
