# WP26 — Multi-semester scoping + leaderboard category picker

## 1. Leaderboard category picker

The category chips were a `whitespace-nowrap` horizontal strip inside a section with
`overflow-hidden`, so labels like "Computer Science · Intermediate" were sliced mid-word and
collided with their neighbours. Replaced with a collapsing picker: one row showing the active
category, expanding to a full-width list.

Measured across 5 categories including the longest label ("Nursing & Health Sciences ·
Graduate"): `anyTruncated: false`, `anyOverflow: false`, `bodyScrollsHorizontally: false`.
Degrades to a plain label when only one category exists.

## 2. Multi-semester support

`Course.term` already existed as auto-inferred free text, and `performanceAnalytics.ts`
already grouped by it (WP17). This makes it a scope the user can switch.

- **`src/lib/terms.ts`** (new) — `knownTerms` (newest first, reusing the now-exported
  `semesterSortValue` rather than duplicating season ranking), `defaultTerm`,
  `resolveActiveTerm`, `coursesForTerm`.
- **Store** — `activeTerm` (`""` = all semesters) + `activeTermInitialized`. `setActiveTerm`
  is a view change only: it never touches course or grade data.
- **Hydration** — an install predating this feature opens on its **newest** term, which is
  what a returning student expects. Once the user picks a term the flag is set and the
  default never overrides them again.
- **Cloud sync** — the choice rides in account preferences, so a second device opens on the
  same semester.
- **UI** — `TermPicker` in the workspace, same collapsing pattern as the category picker
  (terms are unbounded free text, so each option needs its own full-width line). Only renders
  when more than one term exists.
- **Scoped surfaces** — the workspace course list and `GradesSheet` (grades + GPA).

### Scope boundary (deliberate)

The active term filters **course-shaped** surfaces only. It must **not** filter:

- **Calendar events** — hiding a real event because it sits outside the selected term reads
  as data loss.
- **XP grants / leaderboard cohorts** — time-based and server-owned.
- **Performance analytics** — its whole purpose is comparing semesters; scoping it to one
  would defeat it. It keeps its own independent selector from WP17.

This is why scoping is applied per-consumer rather than at the store: ~14 files read
`s.courses` (Calendar, Assistant, Pomodoro, EventEditor, notifications, sync…), and a global
filter would silently change all of them.

### Safety properties

Two failure modes were designed against and are covered by tests:

1. **A stale term must never blank the screen.** A stored term whose courses were renamed or
   deleted resolves back to all-semesters (`resolveActiveTerm`), never to an empty workspace.
2. **Switching is non-destructive.** Old semesters are never deleted, only collapsed out of
   view; switching back returns the identical course objects.

Courses with no term (pre-tagging) remain visible under "All semesters" and never leak into
a specific one.

## Validation

- `scripts/terms-self-test.ts` (new, wired into `npm test` → `npm run verify`) — ordering,
  newest-term default, stale-term fallback, non-destructive switching, untermed-course
  handling.
- `npx tsc --noEmit` clean; `npm run i18n:test` passes at 1489 keys (term copy added to all
  5 locales).
- Live-verified: seeded a **pre-feature** install (no `activeTerm` keys) with 3 semesters →
  hydrated to `"Fall 2026"` with `initialized: true`, showing only its 2 courses. Switched to
  Fall 2025 → workspace and GradesSheet both showed only `COMP 248`, while all 5 courses, all
  4 terms, and both calendar events remained stored and untouched.
