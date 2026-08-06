# WP25 — Forced dock reset, overlap legibility, Workspace motion

## 1. One-time forced reset of the bottom dock

Every install is moved onto `DEFAULT_BOTTOM_TABS` exactly once; people re-customize from
Settings afterwards and that choice then sticks permanently.

- `store.ts` — new `bottomDockForcedResetApplied` flag and `migrateBottomTabs()`, which
  returns the default layout unconditionally while the flag is false, then defers to the
  existing `migrateLegacyBottomTabs()` afterwards. Set true at all three init points
  (fresh install, account reset, post-hydration).
- `cloudSync.ts` — the flag rides along in synced account preferences and the same reset
  runs in `accountPreferencesToState`. Without this, signing in on a second device would
  restore the pre-reset dock and undo the migration; it parses as `false` by default so
  accounts written before the migration still get reset once.

Deliberately does **not** bump `accountPrefsUpdatedAt`. Doing so would make this device's
whole preference set win the last-write-wins merge and could clobber unrelated settings
changed on another device. The reset is idempotent, so it simply re-applies until it
naturally publishes.

## 2. Overlapping event cards were unreadable

Reported with a screenshot: three concurrent cards rendered their titles and times through
one another.

Two independent causes:

- **Translucency.** Cards use `var(--glass)` (0.62 alpha dark / 0.84 light), and Today's
  "overlapping" style set `background: var(--fill-2)` — only **9% opaque**. A card tucked
  over another composited the lower card's text straight through it. Fixed by backing a
  stacked card with the opaque page colour on its *wrapper*, so the card composites exactly
  as an unstacked one does. Done on the wrapper specifically so per-event custom appearance
  colours survive untouched.
- **Tuck depth.** Measured in the DOM: the shortest card is **56px** tall with its title row
  ending **39px** from the top, while the tuck pulled up **42px** — mathematically guaranteed
  to slice the title. Added `MAX_OVERLAP_TUCK = 16` (`components/ui.tsx`, shared by both
  lists so they cannot drift), which keeps every title and time visible while the offset,
  opaque backing and lift shadow still read as "these run at the same time".

Also applied WP23's shared-vs-own split to the **Today** list, which had been missed — shared
events were still getting the amber `AlertTriangle` "Fix" pill for an overlap the viewer
cannot unilaterally resolve. Today now matches the calendar day list.

Verified in the browser against a seeded stack (own-vs-own + shared-vs-own): all three
titles measured `titleRowCoveredByNextCardPx: 0`, stacked wrappers reported an opaque
backing, and only the own-vs-own pair kept the amber Fix pill.

## 3. Workspace nav motion

Nav icons now animate in with a staggered rise/scale, and the active destination's ring
springs rather than snapping. `Tap` already supplied press/hover feedback.

Two real bugs were found and fixed while verifying, both of which silently produced *no*
animation:

1. A static `style={{ opacity: 1 }}` on the same element that animates opacity **pins** the
   value and cancels the animation.
2. The nav renders inside the page-level `<AnimatePresence initial={false}>`, and that flag
   propagates through context to suppress descendants' mount animations — so an `initial`
   prop is silently ignored. Declaring the start state as **keyframe arrays** in `animate`
   runs the entrance regardless.

Both are documented inline so the next edit doesn't reintroduce them.

Confirmed by sampling computed styles per frame across a real remount: **25 distinct
transforms, 24 distinct opacities**, and stagger observed (first icon at 0.32 opacity while
the last was still 0). Before the fix the same probe showed `transform: none` and
`opacity: 1` from the first frame — i.e. the earlier "animation" genuinely never ran.

Only transform/opacity/box-shadow animate, so the work stays on the compositor and cannot
reflow the grid. Reduced-motion users get the resting state with no animation.

## Not done

**App lag** was not diagnosed. Ruled out by inspection: `backdrop-filter` is already
confined to a few on-demand chrome surfaces (`.glass-chrome`) with an explicit comment about
having removed it from the ~100 `.glass` cards; only 2 components subscribe to the whole
store; there is one `@keyframes` (a shimmer) and no always-on background animation. Nothing
conclusive was found, and I did not want to claim a fix I had not measured — this needs a
real profile on-device.

## Validation

- `npx tsc --noEmit` — clean.
- `npm run cloud:test` — passes, including new coverage that a pre-migration account restore
  is forced onto the default dock **and** that a post-reset customization is then preserved
  (the reset must be one-time, not a permanent override).
- Existing `cloud-sync-self-test` fixtures were marked post-migration so they keep testing
  dock sanitization/merging rather than accidentally testing the reset.
