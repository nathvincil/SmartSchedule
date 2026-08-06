# WP23 Changes — Graceful overlap treatment for shared events

**Note:** Codex hit its usage limit immediately on launch (resets Aug 8, 2026) and never started
work — this WP was implemented directly instead of delegated, using the same spec.

## Distinguishing overlap kinds

- `src/lib/shareSync.ts` — added `overlapInvolvesShared(a, b)`, true when either event in an
  overlapping pair is a shared event per the existing `isSharedEvent()`.
- `src/lib/date.ts` — added `overlapRatio(aStart, aEnd, bStart, bEnd)`: overlap minutes divided by
  the *shorter* event's own duration, capped at 1. This is the basis for the proportional blend —
  a 5-minute overlap on two 1-hour events reads as minor; a 45-minute overlap reads as
  substantially concurrent.
- `src/screens/CalendarScreen.tsx`'s day-list loop now computes `sharedOverlap` (overlap + either
  side is shared) separately from `ownOverlap` (overlap + neither side is shared). **Own-vs-own
  overlap behavior is completely unchanged** — same fixed-cap stacking offset
  (`-Math.min(42, Math.round(prevOv * 0.7))`), same amber `#ffb454` border/shadow, same
  `AlertTriangle` "Fix" pill opening `OverlapFixSheet`.

## The graceful blend for shared overlaps

- Replaced the fixed-cap stacking for the shared case with a ratio-scaled offset
  (`-Math.round(overlapRatio * 26)`) — genuinely proportional to how much of the shorter event's
  duration is consumed, not a constant. The 26px ceiling is deliberately more conservative than the
  own-vs-own 42px cap so the earlier card's title/time/shared-owner-badge (which render in the
  card's natural top-to-bottom flow, not pinned to a fixed height) never get covered — verified live
  with an 83%-ratio overlap (50 of 60 min) and it stayed fully legible.
- No amber border, no `AlertTriangle`, no "Fix" pill for the shared case — `CalendarEventCard` now
  takes `overlapKind: "none" | "own" | "shared"` instead of a boolean, and only `"own"` gets the
  warning border/shadow. `"shared"` gets a soft neutral shadow (a gentle lift, no amber) so it reads
  as "two things are happening" rather than an error, while keeping the shared event's existing
  accent-color left-border and owner badge fully visible.

## EventEditor and weekly review

- `EventEditor.tsx`'s conflict banner/`"Time conflict"` sheet needed **no changes** — its
  `conflictsFor()` call already only checks against `s.events` (the user's own events), never
  `s.sharedEvents`, so it was already correctly scoped to own-vs-own overlaps only.
- `src/lib/weeklyReview.ts`'s `countConflicts` now skips any pair where `overlapInvolvesShared()` is
  true, so the high-severity "needs a look before it turns into a real scheduling problem" insight
  only ever escalates genuine own-vs-own conflicts, never a shared-vs-own overlap the user can't
  unilaterally fix.

## i18n

No new copy was needed — the shared case removes the warning pill/copy rather than adding new
text, so no new translation keys were required.

## Tests

Extended `scripts/weekly-review-self-test.ts`:
- A shared-vs-own overlap no longer produces an "overlap" insight in the weekly review.
- `overlapInvolvesShared` correctly detects a shared event on either side and correctly returns
  false for two of the user's own events.
- Four `overlapRatio` cases (small ratio, large ratio, zero/non-overlapping, full/identical ranges)
  confirming the proportional math.

## Live verification

Seeded two own-vs-own overlapping events and one own-vs-shared overlapping pair in the same day
view. Confirmed: the own-vs-own pair kept the exact prior amber border + "Fix 20min" pill; the
shared pair showed no warning styling, a smaller graceful stacking offset, and both events' titles,
times, and the shared owner's name ("Jordan") remained fully visible.

## Validation

- `npm run i18n:test` — passed (1487 literal keys, unchanged).
- `npx tsc --noEmit` — passed.
- `npm run verify` — passed, including the extended weekly-review self-test and the whole-app
  release gate (18,431 scenarios, 406,614+ assertions).
