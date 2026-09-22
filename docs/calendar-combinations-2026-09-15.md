# Source-preserving calendar combinations

Local/testing implementation. No production deployment, store submission, real-account mutation, or real native-calendar writes were performed.

## Behavior

- “Combine on calendar” replaces the overlap sheet's destructive merge. It stores a relationship between original IDs, not a new event. Both originals retain their individual titles, times, notes, course references, and device connections.
- Calendar/Today expansion displays the linked, overlapping occurrences as one card. The combined duration covers the source intervals. Non-overlapping, cancelled, different-day, all-day versus timed, and reminder versus appointment records are not collapsed into a misleading time block.
- Opening a combined card shows the original sources. Editing is source-specific, and shared-source approval rules remain in force. Aggregate cards cannot be dragged or quick-edited as though they were one original. “Show originals separately” removes the presentation relationship without deleting records.
- Default scope is the selected day. Recurring events offer an explicit all-matching-days option. Excluded dates remain source-specific.
- Combination relationships and explicitly retained originals are account-synchronized. Native event identifiers remain device-local. Cloud tombstones prevent a separated relationship reappearing from stale device data.
- Calendar reconciliation uses stable markers and conservative occurrence matching. Known combinations are not repeatedly proposed for duplicate review. When a marked native event changes ID, retained aliases of that same previous native ID are reconnected. Distinct live native appointments keep their distinct links.
- A retained Apple mirror receives Apple edits without replacing the separate imported syllabus record. Retaining sources is protected from destructive generic hydration deduplication.
- Native widgets use the combined presentation. Combination-only changes trigger widget refreshes and notification rescheduling. Financial records are not rewritten by a presentation-only combination.
- Today source filtering is applied to originals before rebuilding combined cards: selecting “Me” cannot inherit a shared source's title or interval.
- Combination controls are localized in English, French, Spanish, German, and Portuguese. Internal fields are excluded from generic detail rendering, AI-edit fields, and outbound shared projections.

## Verification

- Calendar suite: 78 scenario functions, including six combination scenarios: repeated device-ID changes; recurring/shared privacy; marked rename/re-ID; per-day scope/cloud restore/separation; native edits preserving syllabus details; and distinct native connections.
- Widget snapshot checks confirm combined and separated appointment counts.
- Native-controller checks include combination-only notification refreshes.
- Full `npm test` pipeline passed. `npm run lint`, the standalone widget snapshot test, calendar/cloud/i18n suites, and `git diff --check` also passed. `npm run build:vite` passed; the build was rerun after the final source-filter change.
- Manual browser testing with real overlap/detail components and the real store: combine two originals into one card; open an original and verify its own time/notes; separate back into two unchanged cards. The source chooser was visually inspected at 390 × 844.
- Isolated fixture: `scripts/fixtures/calendar-combination.html`, served by local Vite on a separate unused origin. It contains synthetic browser-local data only and no connected account/native controller. Do not open it on an origin containing a real signed-in session.

## Release limitations

Physical iPhone/iPad and Android calendar behavior has not been verified in this task. Before release, use an isolated account/calendar to repeat combine, sync A → B → A, native edits, app restart, account restore, shared privacy, and separation on hardware. Verify zero unexpected native creates/deletes.

This does not reconstruct originals already deleted by older destructive merges. Automatic matching remains conservative: ambiguous look-alikes require review rather than silently losing legitimate appointments. Combining a calendar presentation does not reconcile independent payroll records.
