# Fasti: UI/UX and growth review

Date: September 14, 2026. Review only; no application changes or deployment.

## Scope and confidence

Reviewed the current local implementation, manually walked welcome → personalization → import selection → skipped-import/example → onboarding paywall at a 390 × 844 browser viewport, and inspected Today, Hub, calendar-preview, billing, and shared UI source. Used the supplied iPhone screenshots as additional context. Native checkout, notification delivery, device calendar sync, and signed-in daily use were not re-tested end to end in this audit. The local web offer is not evidence of native store configuration.

Business figures below come from the existing September 14 business review, not a fresh production query. Historical cohorts span older onboarding versions and cannot establish how the recently shortened flow performs.

## Decision

Keep the visual identity and the import/calendar moat. Make the interface calmer, the first result more trustworthy, and the subscription's recurring benefit more concrete. Do not add more features, lower prices, or introduce a hard paywall as the first response.

Already present and worth preserving: four-step onboarding, real imported calendar preview, Day/Week/Month switching, collapsed event details, full-duration day blocks with a separate time gutter, a Plus-only onboarding offer, annual total shown ahead of the monthly equivalent, a sticky purchase area, close/free/restore controls, and shared dialog focus management.

## 1. Correct the value demonstration before polishing the pitch

### Verified interaction defect: empty dates reset navigation

In the sample calendar I advanced from September 13–19 to September 20–26 and selected Sunday September 20. The display jumped back to September 13–19. `PreviewCalendar` resets `selectedDate` to `firstDate` whenever the selected date has no occurrences. Empty days are legitimate selections, not invalid dates.

Fix: initialize selection when the imported dataset changes, but preserve intentional navigation to empty dates. Show “No events” and allow continued browsing.

### Source-verified preview limitations

- `PreviewTimeline` has a fixed 08:00–21:00 window. Earlier events are shifted to the top; later portions can be clipped. The user's supplied schedules include a 22:00 shift ending, so this is relevant, not hypothetical.
- All events use the same horizontal position and z-index. Overlapping events can cover each other. Overnight handling and an all-day lane are absent in this preview renderer.
- Minimum event height is one full hour row, even for shorter events. Keep accurate duration geometry and expose short-event details on tap rather than visually inflating duration.
- The “Review or edit events” disclosure contains selection toggles, not title/date/time/category editing. Implement real editing or change the label to “Choose events to keep.” Prefer real corrections before acceptance.
- Example data uses the title “Up next · 9:00” for a 13:00–14:00 event. Replace UI-label-like sample titles with coherent events and times.
- Week-view event titles/times are 9px/8px inside seven narrow columns. On phones, keep the weekly overview, but tapping a day should open a readable day view; tapping an event should open its details.

Implementation locations: `src/screens/Onboarding.tsx`, especially `PreviewCalendar`, `PreviewTimeline`, `ExampleWeekPreview`, and ready-result rows.

Acceptance tests: 07:00 start, 22:00 finish, 22:00–02:00 overnight, overlapping events, 15/30-minute events, all-day events, recurrence ending midweek, empty days/weeks, month/year boundaries, and all supported locales. Compare saved events with the preview, not just screenshots.

## 2. Reduce decisions before the first useful result

Four steps are an improvement, but step count understates effort. The personalization screen presents six personas plus eight life areas; the import screen then requires one of six document types before enabling upload or paste. On the phone viewport, personalization's Continue action requires scrolling and multi-line role cards have uneven heights.

Recommended next variant:

1. Welcome: “Turn your schedule into a calendar.” Supporting text: “Import a screenshot or PDF. Check the dates and times, then plan your week.” Show a small, clearly labeled before/after example instead of Import / Decode / Act terminology.
2. Primary action: “Import my schedule.” Secondary: “Try an example.” Keep existing-account sign-in accessible.
3. Let the user choose photo, file, or paste immediately. Use an optional document-type hint where extraction benefits from it; do not require a full identity/life survey first.
4. Move remaining personalization after a successful result or into relevant features. Any pre-import choice must visibly change the next experience.

Do not worsen import accuracy to remove one tap: preserve the user's optional class/shift/syllabus hint and ask a focused clarification when required.

Reset scroll and focus to the new heading on step changes. The local walkthrough arrived partway down subsequent screens after using off-screen footer actions; verify this on native devices too.

## 3. Make the result screen one coherent decision

The current ready screen stacks a success heading, value card, Next Up summary, calendar, sync button, selected/found counters, review disclosure, another upgrade explanation, trial card, transparency card, and footer offer button. Many components repeat the same message.

Proposed hierarchy:

- One heading: “Your schedule is ready to review.” One compact count/date-range summary.
- Calendar as the hero, with a readable expanded view. Preserve correct time geometry and the visible time gutter.
- One collapsed “Review and edit [n] events” control. Surface actual extraction warnings where applicable; do not invent confidence percentages.
- One primary “Keep [n] events” action, explaining where they will be saved. One clearly labeled “Sync with Apple/Google Calendar · Plus” secondary action.
- A compact privacy reassurance beside import; full policy details stay accessible without dominating the result.

For users who skip import, lead with an interactive example or manual event creation, not an abstract “7-day action loop” and multiple subscription explanations. An example should show the outcome, not pretend to be the user's data.

## 4. Improve offer relevance and task continuity, not pressure

Keep Plus as the initial offer. This is already implemented; adding another Plus-first paywall is not a new improvement.

- Lead with the requested outcome. For sync, show “Keep this schedule in Apple Calendar,” then sync, future schedule updates through supported workflows, and backup. Do not lead that offer with upload quotas or money tools.
- The current first four Plus perks are unlimited events, 60 imports, planner edits, and money forecasting. Device-calendar sync is not among those first four despite being a central conversion trigger.
- Replace “For students who work” when the user selected a different use case. Use contextual copy without adding a new survey.
- Keep monthly and annual options easy to compare. Preserve the prominent annual total, localized store price, actual eligible trial, renewal amount, cancellation terms, restore, and free exit. Shorten the purchase label to a complete localized phrase such as “Start free trial,” with actual duration and subsequent charge adjacent. The local offer displayed “Start 7-day,” an incomplete sentence.
- The calendar-triggered offer currently uses the general two-plan layout, whereas the standard onboarding offer shows only Plus. Give this contextual flow the same focus, with Pro comparison available on demand.
- After a successful sync-related purchase, resume calendar setup and its permission/destination choice. The current close callback only dismisses the calendar paywall; there is no explicit purchase-success continuation in this component. Cancellation must not trigger sync.
- Avoid another onboarding offer immediately after a user has just subscribed through the sync offer. Distinguish purchased, dismissed, failed, and restored outcomes.
- Localize all live copy. Hardcoded examples include “Start with a better week,” benefit chips, “See all … features,” “Continue with basic planning,” and non-trial renewal disclosure text.
- Replace the unconditional “Most popular” badge with “Recommended” unless current eligible sales actually support the popularity claim. Replace rotating coffee/bus-fare comparisons with product value; those comparisons are not reliably true across prices and countries.
- Show a loading state while catalog prices load, and a retryable unavailable state if they fail. The local UI briefly showed a purchase-failure message before prices resolved; that should not look like a failed transaction before any attempt.

Apple's subscription guidance supports clear, consistent offers with prominent full renewal pricing, duration, and restore access: https://developer.apple.com/app-store/subscriptions/

## 5. Make daily use calmer and navigation predictable

Source review, not a new signed-in native walkthrough:

- Today can show several prompts/banners before Up Next. Keep essential today information first; show at most one relevant setup suggestion, with dismiss/snooze. The modal-priority queue already exists, but sequential prompts can still feel like a barrage.
- `DEFAULT_TODAY_CARDS` is Up Next then Launch Week, but `HomeScreen` inserts `TodayList` before Launch Week. Treat actual rendered order separately from the stored widget order.
- Keep Launch Week as a compact useful action (“Prepare for tomorrow”), not another large dashboard or mandatory checklist. After setup, let it recede.
- Hub's primary tools are automatically sorted by usage and that count increments on selection. This can move a tool after a tap. Keep a stable order; let users explicitly pin/reorder tools instead.
- Keep Today, Calendar, Import, and Hub easy to find. Place optional money, study, focus, and social tools in Hub with clear labels. Do not delete paid functionality merely to reduce visual density.
- Keep unread badges tied to unseen actionable items, never force navigation because of a badge, and distinguish completed/read states. Re-test the recent message fixes in the native journey.

Visual system: retain purple/teal branding, but use the gradient chiefly for primary actions and selection. Prefer quieter solid content surfaces, fewer nested rounded cards, consistent spacing/radii, and a defined type scale. Body/event information should be readable without 8–11px text. Reduce decorative motion behind forms and calendar data; extend existing reduced-motion support to onboarding and paywall animations.

Accessibility release checks: 200% text scaling, VoiceOver/TalkBack labels and focus, no nested interactive buttons, no essential information represented only by color, theme-specific contrast, and appropriately sized targets. Preview arrows currently use 32px boxes without minimum-size expansion in `Tap`.

References: normal-text contrast guidance https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum ; Android recommends 48dp touch targets https://developer.android.com/guide/topics/ui/accessibility/views/apps-views . Validate native sizing rather than assuming CSS pixels equal native points/dp in every configuration.

## 6. Growth and retention should follow successful utility

After a verified import, offer one next action: reminder, widget, or calendar sync appropriate to the user's intent. Request permissions when that action explains their value. Use reminders tied to real commitments, not generic daily re-engagement spam. A weekly review should highlight actual schedule changes, conflicts, or approaching deadlines and link directly to the affected item.

Make sharing a useful acquisition path after success: selectively share a schedule or availability, let the recipient understand it before requiring signup, preserve privacy, and measure whether the recipient reaches their own useful result. Do not equate a share-sheet opening with an acquired user. Rate/review requests should follow successful use rather than precede the first result.

Subscription value must be truthful about ongoing updates: importing a screenshot cannot automatically learn that an employer changed a roster unless a supported data source or new import supplies that change.

## Rollout and measurement

The previous audit recorded 182 completions among 286 onboarding starters (63.6%), and 64 import acceptors among 142 new-user import starters (45.1%). Those are historical identity-based aggregates, not a clean ordered funnel for this new UI. They justify investigating activation, not blaming the current variant. Six conservative active payers are insufficient for confident price elasticity conclusions.

First ship correctness/localization/accessibility fixes to testing. Then compare one coherent simplified activation variant with the existing flow. Hold prices, allowances, trial duration, and acquisition mix as stable as practical. At this volume, use a small consented usability round first and avoid splitting traffic among many simultaneous variants.

Track by reconciled non-test identity, onboarding version, assignment, platform, locale, acquisition source, and import session:

- Start → file selected → extraction ready → preview actually viewed → correction/selection → import accepted.
- Time to first accepted usable result; failure, retry, ambiguity, and abandonment reason.
- Contextual offer → store-confirmed trial → paid conversion → refund-adjusted retained payment.
- Sync requested → entitlement verified → permission result → first sync succeeded; measure widget/reminder value where observable, without pretending app opens capture all use.
- Useful second action and days 7–13 return; cancellations/refunds, crashes, latency, and cost per successful import as guardrails.

Existing analytics are extensive, but the preview view-switch/date-selection handlers do not emit dedicated events in this component. Add concise outcome-oriented events, not document text or excessive personal telemetry. Purchase-success client events must not be counted as paid conversions without RevenueCat reconciliation.

Suggested experiment goals, not industry averages or forecasts: improve completion and accepted-import rates, shorten time to value, and increase retained paid users per eligible new user without worsening accuracy, refunds, accessibility, or contribution margin. Calculate sample requirements before claiming an A/B winner; small early differences are directional only.

RevenueCat's 2026 cross-app report is useful context but does not prove switching this app to a hard paywall will cause the same lift: https://www.revenuecat.com/state-of-subscription-apps . Prioritize demonstrated value and reliability, then test offer framing; leave pricing and feature deletion for later evidence.
