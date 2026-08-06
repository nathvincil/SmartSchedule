# WP20 — Money inside Workspace navigation

## Summary

Money remains a first-class internal App destination under the unchanged `"money"` routing key, but it is no longer eligible for the customizable bottom dock. Workspace is now the canonical discovery path: its navigation surface exposes seven labeled destinations in this order: Courses, Grades, Milestones, Leaderboard, Pomodoro, Performance, and Money.

## Routing and dock behavior

- `App` still declares the `"money"` tab, renders `MoneyScreen`, and accepts every existing `setTab("money")` deep link. The Calendar, Today, goal, schedule-preview, expense, money-calendar, onboarding, tour, retention, nudge, and goal-routing callers were intentionally left on the same internal key.
- `BottomDockTab`, the local valid-tab pool, and the cloud-sync safe-tab pool no longer include Money. The default five tabs remain Today, Calendar, Workspace, People, and Planner.
- Legacy persisted arrays are filtered item by item. A saved `[home, calendar, courses, money, people, assistant]` array becomes `[home, calendar, courses, people, assistant]`; the remaining preferences are preserved instead of resetting the whole array.
- Settings now offers only the existing Workspace and People dock toggles.
- The mobile `+` menu retains exactly one Money shortcut for experienced users. Money is omitted from the desktop primary sidebar so Workspace remains its canonical visible home.

## Workspace navigation before and after

Before WP20, Workspace used a cramped, icon-first horizontal control row for its secondary tools. It did not expose an explicit Courses destination or a Money destination, and the entire row disappeared for a new user with no courses. The mix of local views and sheets was not legible at a glance.

After WP20, the top of Workspace always shows a two-row, four-column grid of seven compact cards. Every card has a recognizable icon and a wrapping text label: Courses, Grades, Milestones, Leaderboard, Pomodoro, Performance, and Money. Courses, Milestones, Leaderboard, and Performance retain the current-view highlight; Grades and Pomodoro open their existing sheets; Money uses the unchanged App navigation route. The grid remains visible in an empty Workspace, so the first-run discovery path does not depend on already having a course.

The route definitions live in one typed `WORKSPACE_NAV_ITEMS` inventory, which is also exercised by the navigation self-test. This preserves the existing split between local Workspace views, modal sheets, and App-level navigation without making that implementation detail part of the UI.

## Tour and localization

- The permanently-false Money dock precondition and its dock-only anchor were removed. Remaining Money tour steps still navigate directly to `tab: "money"` and target controls inside `MoneyScreen`.
- The Settings tour wording now refers to the Workspace and People bottom-bar choices.
- `workspace.courses.title` and `workspace.money.title` have real English, Spanish, French, German, and Portuguese translations. Existing localized titles continue to label Grades, Milestones, Leaderboard, Pomodoro, and Performance.

## Tests and wiring audit

- Persistence coverage asserts that Money is invalid as a dock tab and that only the legacy Money entry is removed during migration.
- Cloud-sync coverage verifies that a remote legacy Money entry is sanitized while every valid tab is retained.
- Tour coverage verifies that remaining Money steps resolve without a dock-membership precondition or removed dock anchor.
- Workspace coverage verifies the exact seven-entry order, labels in all five languages, and the destination type/value for every entry.

The required `grep -rn '"money"' src/` sweep found **91 occurrences across 20 files**. Every occurrence was classified as one of the following:

- the preserved App tab declaration, Money route, mobile overflow shortcut, or direct `setTab("money")` navigation;
- a Money domain/value/analytics key in goals, events, onboarding, calendar, previews, retention, or store state;
- MoneyScreen implementation and tour targets;
- the new Workspace-to-Money route; or
- explicit exclusion/sanitization logic and related types.

No Money occurrence remains in `BottomDockTab`, `VALID_BOTTOM_TABS`, `SAFE_BOTTOM_TABS`, Settings dock toggles, or a tour `hasTab("money")` precondition. The only stale wording found was an internal Today-screen comment saying “Money tab”; it now says “Money page.” No user-facing deep-link copy or caller required a routing change.

## Verification

The final repository gate was run as one command after implementation and this change record:

```sh
npm run i18n:test && npx tsc --noEmit && npm run verify
```

All three gates pass.
