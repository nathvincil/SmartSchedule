# Schedule trust and growth experience — local test candidate

Date: 2026-09-15. No production deployment, store submission, live purchase, or live calendar mutation was performed. Subscription prices and allowance values are unchanged. Existing unrelated work in this checkout was preserved.

## Implemented

### Revised schedule imports

After uploading a schedule, choose **Update an existing schedule** in the review screen. Select the original import of the same category. Syllabus imports do not enter this schedule-update path.

- Review changed, new and unchanged rows before applying.
- Matching uses normalized titles, date, recurrence and all-day status. Multiple candidates require an explicit choice; moving/renaming an event can be matched manually. Similarity alone does not silently overwrite an unrelated event.
- Existing events retain their IDs, native sync links, notes, tasks, reminders and course associations. Accepted schedule changes use the existing dirty/revision mechanism for subsequent device sync.
- Personal edits, and legacy records without an original baseline, start unchecked. Users must approve replacing their schedule fields.
- Events missing from a crop/partial screenshot are preserved. There is no automatic deletion step.
- A concurrent calendar edit or changed extraction invalidates the review. Reopen it to compare current data.
- Repeat application is rejected after acceptance. Additions respect existing plan limits; updates without additions still work at or above the event cap.
- New records cannot inherit another event's native IDs, sharing authority or combination membership. New school events link into Course Hub without reassigning older event/course links.
- Original records retain up to ten revision-history entries, visible in event details. This private history is excluded from shared projections and AI-editable fields.
- Saved revision records do not expose repeat controls that would otherwise appear to update a schedule but only change the revision record.

### Onboarding and upgrades

- The welcome path was already skipping the old personalization step; that was verified rather than adding another onboarding variant.
- The primary welcome action is **Import my schedule**, with an explicit **Try an example** alternative.
- A new account signing in from the welcome screen now goes directly to import as well.
- Keeping a real first import saves the result and opens the app without requiring the upgrade sheet first. An example returns the user to import.
- Removed the remaining eight-second post-import paywall timer from Today.
- Added a dismissible inline Plus offer after useful Today content. It does not change purchase prices or entitlement rules.

### Calendar confidence and sharing

- Calendar connection panel shows in-progress, completed, pending/review and failed states, plus the persisted last-sync time and existing sync settings.
- Source-preserving combined-event details from the preceding calendar work remain intact.
- Invitation preview presents event dates/times and explains what is shared. Accepting does not publish the recipient's calendar or enable device sync.
- Successful claims open a confirmation with access to Calendar. A failed event refresh can be retried without claiming the invitation again. Requests that finish after the preview changes do not overwrite its state.
- Public share landing page no longer redirects to an app store after a fixed 900 ms. Explicit store links and the fallback code remain available, with a no-referrer policy.

### Readability and measurement

- New app copy is provided in English, Spanish, French, German and Portuguese. Hard-coded source-photo/review/deletion text in the touched import screen was also translated.
- New review controls use readable text, wrapping, visible keyboard focus and generous touch targets. The app motion provider respects the system's reduced-motion preference; new surfaces disable decorative CSS motion under that preference.
- Analytics tag this candidate as `schedule-trust-v1`, reserving that tag before the metadata size cap.
- Inline-offer views require at least half the card to enter the viewport. Rendering a card below the fold is not recorded as a view.
- Dashboard separates reviewed/applied updates, viewed/selected offers, and claimed/loaded shares, grouped by experience version and existing dashboard filters.
- Metrics use distinct reconciled users. They are observed adoption counts, not ordered conversion funnels, revenue, or proof of an improvement. Users may appear in multiple versions.
- Invite credentials are redacted from event paths/referrers; URL queries and fragments are excluded from those fields. Explicit marketing attribution is handled separately.

## Verification performed

- Full `npm test` suite passed, including calendar, native-controller mocks, sharing, cloud, analytics, onboarding, billing, widget and AI regression suites.
- After the final integration edits, reran TypeScript checking, calendar/revision tests, course-import tests, translation validation and app-review UI checks: passed.
- New `scripts/schedule-revision-self-test.ts` runs as part of `npm run calendar:test`. It covers identity and personal-data preservation, cropped input, ambiguous matches, explicit date moves, concurrent changes, atomic cap failures, new native-identity stripping, new-course linking, recurrence fields, privacy and analytics version tagging.
- Local Capacitor web bundle and server bundle built successfully. Public sharing and portal JavaScript syntax checks passed. `git diff --check` passed.
- Manually operated real review, offer and connection components against synthetic data in Chrome, including a 390×844 viewport: approved changes applied; protected changes remained unchanged until checked; notes/reminders survived; stale review was rejected; simulated failure displayed “Sync needs attention”; inline offer dismissed successfully.
- Reusable isolated fixture: `scripts/fixtures/growth-review.html` (Vite on port 5188). It uses synthetic records and blocks external connections. It is not a production test account or an end-to-end server test.

## Remaining release validation

Physical iPhone/iPad/Android sync, native permissions, live invite acceptance between accounts and store checkout were not exercised in this pass. Run those against a testing build before shipping. No conversion or retention uplift is claimed until actual user cohorts produce evidence in the dashboard. These changes add no AI calls for schedule matching/review.
