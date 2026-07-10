# WP3 — People Hub (client UI)

Prereqs: WP0-2. Read `docs/sharing-plan.md` §1.2, prior WP-CHANGES docs. Client-only. Everything renders behind `sharingConfig.sharing.enabled` (from `/api/config`, cached in store) — when off, ZERO visible change anywhere.

## Design language (match the app exactly)
Study `src/screens/MoneyScreen.tsx` + `src/screens/CourseHubScreen.tsx` + `src/components/ui.tsx` (Sheet, Tap, PrimaryButton, playfulSpring/spring), dark theme CSS vars (--bg, --fill, --card-border, --accent, --grad), motion/react animations, `useT()` i18n (ADD new keys to `src/lib/i18n.ts` for ALL user-facing strings, all supported languages — follow how existing keys are translated), haptics on taps. No new dependencies.

## Surfaces
1. **PeopleScreen** (`src/screens/PeopleScreen.tsx`) — new tab: add `"people"` to `BottomDockTab` + `VALID_BOTTOM_TABS` + tab picker metadata (find where tabs get icons/labels — Users icon from lucide-react). Sections:
   - Header + search-by-handle field (`GET /api/social/profile/:handle` on submit → result card with Add button).
   - Pending requests (accept/decline chips) — from `/api/social/connections`.
   - Connections list: avatar/initials, name, handle, badges: "sharing with them" / "sharing with you" (from `/api/share/mine`), unread dot (chat, WP4). Tap → PersonSheet.
   - Suggestions: "Find friends from contacts" card → contacts permission flow (`@capacitor/contacts` is NOT installed — use the Contacts plugin ONLY if already in package.json; otherwise implement `src/lib/contactMatch.ts` with a `getContactEmails()` that returns [] on web and lazily imports the plugin if present, so the feature degrades to handle-search without the native dep; note the plugin add for the final build in WP3-CHANGES). Hash via WP0 `src/lib/social.ts`, POST match, render matches.
   - Blocked list (collapsed) with unblock.
2. **PersonSheet** (`src/components/PersonSheet.tsx`, Sheet-based): profile header; actions row (Message → WP4 stub toast "coming online soon" if chat flag off; Share my schedule → ShareScopeSheet; Remove; Block with confirm). Sections: "I'm sharing" (each grant: scope summary line, autoSync badge, permissions badge, Edit scope, Send update for snapshot shares, Revoke) and "Sharing with me" (scope summary, hide/show toggle wired to `toggleShareHidden`, Leave).
3. **ShareScopeSheet** (`src/components/ShareScopeSheet.tsx`): the scope builder — audience (preselected person), presets row (Everything / Work / School / Custom); filter controls: imports multi-select (from importJobs), categories multi-select (chips), date range (from/to pickers, optional), time window (optional), toggles (notes/tasks/completion/location/device-events); live preview count + first 5 matching events via `projectEventsForShare` run CLIENT-side (import from shareProjection.ts — same engine, exact preview); permissions (view / edit / edit+delete radio); autoSync toggle (Plus+ gate: show lock + paywall trigger for free tier, reuse existing `setPaywall` pattern); Create/Update via `/api/share/create|update`.
4. **Shared-event provenance in the calendar** (surgical): in the event render path (find where event cards get category color) shared-in events get the owner-badge (small avatar/initials chip + tinted left border using a stable per-owner hue). EventDetailSheet: read-only banner "Shared by {name} · view-only" OR editable indicator; Hide / Leave share actions. Route edits per WP2 `canEditShared`.
5. **Store**: `sharingConfig` cache slice + fetch-on-launch (stale-ok 24h); people/hub data fetched on tab open (SWR-style: cached + refresh).

## Self-test
`scripts/share-hub-self-test.ts` (npm `share-hub:test`), localStorage-shim pattern: store slices (sharingConfig cache, tab registration valid, i18n keys exist for every new string — enumerate them and assert against the i18n catalogs like `scripts/i18n-self-test.ts` does), scope-preset → ShareFilter mapping pure functions (extract them to `src/lib/shareScope.ts` so they're testable), per-owner hue stability.

Acceptance: share-hub:test + i18n:test + all prior tests green; tsc clean; app renders UNCHANGED when flag off (assert: PeopleScreen not in tab list when sharingConfig.sharing.enabled=false); `docs/wp/WP3-CHANGES.md`. Do not commit.
