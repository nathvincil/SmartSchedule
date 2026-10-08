# Fasti — App Store & Google Play Submission Kit

Everything to copy-paste into App Store Connect and Google Play Console. Replace the
few **[PLACEHOLDERS]** before submitting. App display name: **Fasti**. Bundle ID:
`com.getfasti.app`. Studio/seller: **Nathanael Essousse** (Quebec sole proprietor).

---

## 0. Shared metadata (both stores)

| Field | Value |
|---|---|
| App name (icon) | **Fasti** |
| Category (primary) | Productivity |
| Category (secondary) | Education |
| Age rating | Target audience 13+; disclose messaging/UGC and use each store's calculated rating |
| Price | Free (with in-app subscriptions) |
| Languages | English, Spanish, French, German, Portuguese |
| Support URL | https://getfasti.com/support *(or a contact page / mailto)* |
| Marketing URL | https://getfasti.com |
| Privacy Policy URL | https://getfasti.com/privacy |
| Copyright | © 2026 Nathanael Essousse |
| Contact email | getfasti.support@gmail.com |

**Subscriptions (product IDs must match the app code exactly — see `BILLING_SETUP.md`):**
Base-region prices: `fasti_plus_monthly` CA$6.99 · `fasti_plus_yearly` CA$59.99 · `fasti_pro_monthly` CA$13.99 · `fasti_pro_quarterly` CA$34.99 every 3 months (no trial) · `fasti_pro_yearly` CA$119.99. PPP regional prices are configured per storefront; the app displays the store-returned localized amount before checkout.
Entitlements: `Plus`, `Pro`. Single Current offering `default` with all 5 packages.

---

## 0b. ASO strategy (read first)

**Category:** Primary **Productivity**, Secondary **Education** (both stores). Productivity is where "planner/schedule/calendar" searches convert; Education adds student reach.

**What ranks where:**
- **Apple** ranks on the *name + subtitle + keyword field only* (NOT the description). Treat all three as one 30+30+100-char keyword pool with zero repeats. The description is for conversion, not ranking.
- **Google** ranks on the *title + short description + full description*. So keywords must appear naturally in the long description too (the copy below already repeats schedule / planner / timetable / study / shift / syllabus a few times — keep that on edits).

**Conversion (matters as much as ranking):** the first 2 screenshots + their captions drive most installs — lead with the "snap a photo → full week" hero and a benefit caption, not raw UI. See §3.

**Iterate:** keywords/subtitle/promo text can be changed any time without a new build (Apple) or quickly (Google). Ship, watch the App Store Connect / Play "search terms" impressions after ~2 weeks, and swap the weakest keyword for a higher-impression one. Localize the keyword field per language for a free ranking boost later.

---

# 1. APPLE — App Store Connect

### App name (30 max)
```
Fasti: Class Schedule Planner
```
> Current live listing. Keep the product category explicit: this app is a class schedule planner, not a generic grade tracker.

### Subtitle (30 max)
```
Import Your Class Timetable
```
> Current live listing. It reinforces the highest-intent workflow without misrepresenting the app.

### Promotional text (170 max, editable anytime)
```
Snap a photo of your class schedule and your whole week fills itself in — study time, shifts, pay, and commute, all in one calm place.
```
> Not indexed for search; pure conversion copy. Update it for seasonal pushes (e.g. "New semester? Snap your timetable") without resubmitting.

### Keywords (100 max, no spaces after commas)
```
student,college,university,syllabus,semester,lecture,labs,tutorial,course,weekly,academic,school
```
> Current US/Canada keyword field. It targets class-schedule intent while keeping the listing aligned with the actual product.

### Review prompt behavior
The app never asks for a review on launch or during onboarding. A native review request can become eligible only after a user has had the app for at least 7 days, opened it in at least 5 sessions, and reached at least 2 genuine value moments such as successfully adding an imported schedule, creating a schedule event, completing a check-in, or accepting a shared schedule. Requests are spaced by at least 120 days and capped at 3 per year. This protects the user experience while giving satisfied, active users a natural opportunity to rate Fasti.
### Description (4000 max)
```
Your schedule, finally sorted.

Snap a screenshot of your timetable or syllabus and Fasti fills in a clean, organized week in seconds — no more typing classes in one by one.

Then it does what a calendar can't: it reviews your week, balances study, work, and rest, tracks your shifts and pay, and even checks your commute so you're never late.

SNAP & IMPORT
• Turn a screenshot, PDF, or pasted text into real events — accurately, to the minute
• Read a full syllabus into deadlines, exams, and class times automatically

PLAN SMARTER
• A weekly review that spots overload, missed study, and conflicts
• Recurring and alternating schedules, reminders, and a focused "today" view
• A planner you can just talk to: "Am I overbooked?" "Make a study plan for my midterm."
• Pro planner edits can help update expenses, goals, courses, workspace details, themes, and safe app preferences

WORK & MONEY
• Track shifts, wages, commission, and expenses
• See expected pay and where your time really goes

STAY IN SYNC
• Two-way sync with your device calendar
• Optional cloud backup across your devices
• Private messages and groups for planning with people you choose

Free to start. Upgrade to Plus or Pro for more imports, planner help, and study game plans.

Subscriptions auto-renew unless cancelled at least 24h before the period ends; manage in your App Store settings. Terms: https://getfasti.com/terms · Privacy: https://getfasti.com/privacy
```
### What's New (version 1.7.19)
```
Fasti Planner and schedule imports are more reliable, with clearer progress, better bounded AI model routing, and resilient fallbacks for complex requests. Room and event details continue to carry through editing, calendar sync, and widgets.
```

### App Review notes (paste into "Notes" — this prevents rejections)
```
Fasti turns a screenshot, photo, PDF, or pasted timetable/syllabus text into calendar events using AI.

How to test core functionality without an account:
1. Launch the app and continue on the free tier.
2. Open Import.
3. Choose Paste text and paste:
   Calculus II — Monday & Wednesday 10:30-11:45, room MB-2.210. Midterm Friday June 12, 18:00.
4. Confirm the extracted events and save them.

Pro planner edits:
- The planner can propose and apply safe app updates for Pro users, such as adding an expense, creating a course, adding a deadline, updating workspace details, changing themes, or adjusting safe app preferences.
- The planner cannot change billing, subscriptions, account credentials, legal terms/privacy consent, admin settings, or destructive account/data deletion actions.
- To test after a sandbox Pro subscription, open Planner and try: "Add a $12 textbook expense for today" or "Create Biology 101 and add a lab report due Friday." Applied planner changes can be undone from the planner chat.

Permissions:
- Photos / Camera are only used when the user chooses to import a schedule image.
- Onboarding explains Notifications, Calendar, and Location, then Continue presents the native iOS permission prompts.
- Calendar is optional and only used for device-calendar sync.
- Location is optional and only used for maps / commute estimates.
- Microphone / speech recognition are optional and only used for voice interaction with the planner.

Account:
- No login is required to use the core app.
- Google Sign-In and Sign in with Apple are optional and are only used for account/cloud sync features.
- Every Sign in with Apple surface uses Apple-provided button artwork, including the required Apple logo and localized title.
- Account deletion is available in-app under Settings -> Account sync -> Delete account.

Social / UGC safety (requires the two review accounts below):
- People -> select a person shows visible Report and Block actions. Reports ask for a reason, optional notes, and include a Safety Support email path.
- In a chat, every incoming text message has Report beneath it and in its action menu. Planner responses and proposal cards also have a visible Report action.
- People -> Groups -> expand a group shows Report group.
- Before an account first sends a message/reaction or creates/renames a group under the current rules, Fasti requires explicit acceptance of the Terms and Community Rules.
- Social posts are checked before submission. Report payloads contain only the target ID, reason, and optional reporter notes; the server captures review evidence. Reported users are not notified.
- Blocking stops direct contact. Existing content in a shared group may remain visible. Published safety contact: getfasti.support@gmail.com.

Billing:
- Subscriptions are handled with StoreKit through RevenueCat.
- Yearly plans display the full billed annual amount as the primary price. The calculated monthly equivalent is smaller supporting text.
- Test with Apple sandbox / TestFlight billing as needed.
```
### Demo accounts
No account is required for the core planner. App Review needs two signed-in accounts to test private social/UGC safety:

```
Reviewer account A: [REVIEWER_A_EMAIL] / [REVIEWER_A_PASSWORD]
Reviewer account B: [REVIEWER_B_EMAIL] / [REVIEWER_B_PASSWORD]
```

Pre-connect both accounts, add both to one non-empty group, and leave one incoming message plus one planner card visible. Confirm the credentials and backend moderation endpoints work in the production review environment before submission.

### App Privacy questionnaire (Data Collection)
Answer **Yes** to "Do you collect data?". **"Used to track you" = NO for every item** (no ads, no cross-app tracking, no ATT).

| Data type (Apple category → type) | Linked to identity? | Purpose |
|---|---|---|
| Contact Info → Email Address *(only if user signs in)* | Linked | App Functionality |
| User Content → Photos or Videos *(uploaded schedule images)* | Not Linked | App Functionality |
| User Content → Other User Content *(events/notes, if synced)* | Linked | App Functionality |
| User Content → Other User Content *(social profile, messages, groups, reactions, report notes)* | Linked | App Functionality, Safety & Security |
| Other Data *(conduct acceptance, report/block records and moderation evidence)* | Linked | Safety & Security, App Functionality |
| Financial Info → Other Financial Info *(wages/expenses user types, if synced)* | Linked | App Functionality |
| Location → Coarse Location | Not Linked | App Functionality |
| Identifiers → Device ID *(install ID for usage limits)* | Not Linked | App Functionality |
| Purchases → Purchase History | Linked | App Functionality |

### Age Rating questionnaire
Do not reuse the old blanket **4+ / None** answers. Declare that the app contains private messaging, user-generated content, and user-to-user groups, and disclose the in-app content controls (pre-post filtering, reporting, and blocking). Answer content-frequency questions from the actual seeded/review environment, keep Unrestricted Web Access = **No**, and use App Store Connect's calculated rating. The product target audience remains **13+**.

### Subscription display metadata (per product — set in App Store Connect)
- **Plus (Monthly)** — Display Name: `Fasti Plus` · Description: `More schedule imports, planner edits, money tools, calendar & cloud sync.`
- **Plus (Yearly)** — `Fasti Plus (Annual)` · `Everything in Plus, billed yearly — best value.`
- **Pro (Monthly)** — `Fasti Pro` · `Everything in Plus, plus app-wide planner edits, study game plans, and all themes.`
- **Pro (Yearly)** — `Fasti Pro (Annual)` · `Everything in Pro, billed yearly — best value.`

---

# 2. GOOGLE — Play Console

### Title (30 max)
```
Fasti: Class Schedule Planner
```
> ASO: Google indexes the title heavily — "class", "schedule", "planner" are all high-volume. (29/30 chars.)

### Short description (80 max)
```
Snap schedules, plan shifts and money, and coordinate with people you choose.
```
> ASO: Google indexes the short description too; keep schedule, shifts, money, and planning language natural and specific.
### Full description (4000 max)
```
Your schedule, finally sorted.

Snap a timetable, syllabus, roster, or schedule and turn it into real calendar events without typing everything one by one. Fasti keeps classes, shifts, reminders, tasks, money, and plans with people in one calm place.

IMPORT A SCHEDULE
- Turn screenshots, PDFs, and pasted text into events
- Pull class times, deadlines, exams, and recurring schedules into your calendar
- Review each import before it is added

PLAN YOUR WEEK
- See day, week, and month views that keep busy days readable
- Add recurring events, reminders, tasks, notes, locations, colors, and priorities
- Ask Planner to create, move, or adjust plans, then preview and rewind the change
- Spot conflicts without treating all-day reminders as timed events

WORK, MONEY, AND SCHOOL
- Track shifts, wages, commissions, expenses, paydays, and expected pay
- Organize courses, sources, deadlines, goals, and study plans in one workspace
- Use commute timing to know when to leave

PLAN WITH PEOPLE YOU CHOOSE
- Share only the schedules or categories you choose
- Invite a contact using your device's message app
- Chat, react, propose a different time, and accept or decline schedule changes
- Control each share, leave it, or stop it at any time

KEEP IT IN SYNC
- Optional cloud backup across your devices
- Optional two-way device-calendar sync
- Your schedule stays yours: sharing is opt-in and you choose what others can see

Free to start. Upgrade to Plus or Pro for more imports, planner help, calendar sync, and study game plans. Subscriptions auto-renew and can be managed in Google Play.

Terms: https://getfasti.com/terms
Privacy: https://getfasti.com/privacy
Support: https://getfasti.com/support
```

### Data safety form
- **Does your app collect or share user data?** Yes (collect). **Share with third parties? No** (service providers processing on our behalf aren't "sharing").
- **Is all data encrypted in transit?** Yes.
- **Do you provide a way to request data deletion?** Yes (in-app: Settings → "Delete account & data", which deletes the account and all data; and via email).
- **Data types collected** (purpose = App functionality for all; none for ads):

| Google data type | Collected | Notes |
|---|---|---|
| Personal info → Email address | Yes (if user signs in) | account / cloud sync |
| Financial info → Other financial info | Yes (if synced) | user-entered wages/expenses |
| Location → Approximate location | Yes | maps/commute, when used |
| Photos and videos → Photos | Yes | uploaded schedule images (processed, not stored) |
| Files & docs | Yes | uploaded PDFs/text for import |
| Calendar → Calendar events | Yes (if enabled) | optional two-way sync |
| Contacts | Yes (only if enabled) | optional matching uses contact email hashes; selected names and phone numbers stay on-device for a system message invite |
| App activity → User-generated content | Yes | social profiles, private messages, groups, reactions, and optional report notes |
| App info and performance → Other app activity | Yes | conduct acceptance and report/block status for safety enforcement |
| App activity → other actions | Optional | usage limits |
| Device or other IDs | Yes | install ID for fair-use limits |
| Purchases (handled by Google Play) | — | billing |

- **Processed ephemerally?** Mark uploaded images/files as **not stored** where the option exists.

### Content rating (IARC questionnaire)
Category: **Utility/Productivity**. Answer **Yes** to user-to-user communication / digital user interaction and disclose private messages, groups, UGC reporting, filtering, and blocking. Public posting remains **No** and location sharing with other users remains **No**. Answer content questions from actual app behavior and use the calculated rating and interactive-content descriptors; do not force the former **Everyone / PEGI 3** result.

### Other required declarations
- **App category:** Productivity. **Tags:** calendar, planner, education, students. Select only the matching built-in Play tags; do not add an unrelated tag just for keyword reach.
- **Target audience & content:** Ages 13+ (avoid the "designed for children" / Families program).
- **Ads:** **No, this app does not contain ads.**
- **Government app:** No. **COVID/health:** No.
- **News app:** No.

### Subscriptions
Create subscription products with base plans using the exact IDs `fasti_plus_monthly`, `fasti_plus_yearly`, `fasti_pro_monthly`, `fasti_pro_quarterly`, `fasti_pro_yearly` (see `BILLING_SETUP.md`). Quarterly renews every three months and has no free trial.

---

# 3. SCREENSHOTS — generated assets

Store screenshots are generated from real local Fasti UI via `./marketing/capture.sh`.
The script seeds a realistic week, captures iPhone and Android mobile viewports, then
frames them at store-ready sizes in `marketing/out/`.

France (`fr-FR`), Spain (`es-ES`), Germany (`de-DE`), and Portugal (`pt-PT`) have
fully localized App Store and Play Store metadata, screenshot captions, in-app screenshot
UI, and Play feature graphics. Their upload-ready assets live under
`marketing/localized/<locale>/`.

### Generated sizes
**Apple:** `appstore-69-1..8.png` at **1320 × 2868 px** and `appstore-65-1..8.png` at **1242 × 2688 px**.
**Apple iPad:** `appstore-ipad-13-1..8.png` at **2064 × 2752 px**.
**Google Play:** `marketing/playstore-upload/01-*.png` through `08-*.png` at **1080 × 1920 px**, `feature-graphic-1024x500.png`, and `app-icon-512.png`. This is the white storefront set that matches the Apple screenshots.

### The 8 frames (in order)
1. **Import review** — Caption: **"Snap your schedule. Sorted in seconds."**
2. **Today view** — Caption: **"Your whole week, already handled."**
3. **Grades & GPA** — Caption: **"Know your grade before the final."**
4. **Leaderboard** — Caption: **"Turn studying into a competition."**
5. **AI flashcards** — Caption: **"Flashcards made from your own syllabus."**
6. **Weekly calendar** — Caption: **"A full week, calmly tamed."**
7. **People sharing** — Caption: **"Plan with people you choose."**
8. **Money forecast** — Caption: **"Know what your shifts pay."**

### How to regenerate
```bash
./marketing/capture.sh
npm run store:locales:capture
```

### Feature graphic (Google, 1024×500)
Bright white grid background, the **Fasti** wordmark, icon, and tagline **"Your classes, shifts, money, and plans with people in one calm schedule."**

### Play Console uploader
`marketing/playstore-listing.<locale>.json` files are the source of truth for each Play listing. Generate and validate every locale before writing to Play:
```bash
./marketing/capture.sh
npm run store:locales:capture
npm run android:listing:check
npm run store:locales:publish:android
```
The uploader updates all five localized listings and replaces each locale's own phone screenshots, feature graphic, and icon in one validated edit. It follows the Play Console account's review policy without changing the Android release track.

### App Store Connect localization uploader
`marketing/appstore-listing.<locale>.json` files contain localized name, subtitle,
promotional text, keywords, description, release notes, and URLs. Publish metadata first,
then the matching iPhone 6.5-inch and iPad 13-inch screenshot sets:

```bash
npm run ios:listing:check
npm run ios:listing:publish -- 1.7.7
npm run ios:screenshots:upload -- 1.7.7
npm run ios:listing:verify-remote -- 1.7.7
```

### App icon
1024×1024, no transparency, no rounded corners (stores round it). Use the Fasti mark on the purple→teal gradient.

---

# 4. Pre-submission checklist

**Apple**
- [ ] Business → Paid Apps agreement + Banking + **Quebec tax form** (GST/QST numbers) + US W-8BEN — all green
- [ ] App record created (bundle `com.getfasti.app`)
- [ ] 5 subscriptions created with exact IDs + prices + localized names + review screenshot; quarterly has no trial
- [ ] App description includes a functional Terms of Use (EULA) link; the app purchase flow shows Terms of Use (EULA) and Privacy Policy links before checkout
- [ ] RevenueCat connected (In-App Purchase Key, Shared Secret, Server Notifications V2); `appl_` key in `.env`; rebuilt
- [ ] PPP prices entered and verified: BR/IN Plus pilot plus Pro quarterly only; Pro monthly/yearly, themes, and upload pack remain at reference prices
- [ ] App Privacy answers include social/safety data · messaging/UGC age-rating answers are accurate · Privacy URL set
- [ ] Two working review accounts are pre-connected with a group, message, and planner card
- [ ] Review notes include exact Report, Block, Community Rules, and Safety Support paths
- [ ] 6.7" screenshots + icon uploaded
- [ ] Build archived & uploaded via Xcode; subscriptions attached to the version
- [ ] Review notes pasted; Submit

**Google**
- [ ] Play Console app created; store listing (title/short/full) + feature graphic + screenshots + icon
- [ ] Data safety form includes social/safety data · IARC declares user interaction · Target audience 13+ · Ads = No
- [ ] UGC policy declaration and in-app reporting/blocking paths verified on the production backend
- [ ] Subscriptions created (base plans) matching RevenueCat; `goog_` key in `.env`; rebuilt
- [ ] RevenueCat ↔ Play connected (service account + RTDN)
- [ ] Signed AAB uploaded to Internal testing; license testers added; tested a purchase
- [ ] Promote to production

**Both**
- [ ] Host `privacy.html`, `terms.html`, `delete-account.html`, and `support.html` at getfasti.com (clean URLs: `/privacy`, `/terms`, `/delete-account`, `/support`)
- [ ] Confirm `getfasti.support@gmail.com` remains monitored.
- [ ] Run the UGC backend release gate below; do not submit with client-only moderation

---

# 5. UGC backend release gate

The client contract is defined in `src/lib/moderation.ts`. Every endpoint requires Firebase authentication and JSON responses. The preflight endpoint is only immediate UX feedback; mutation endpoints must repeat conduct and content checks server-side so a modified client cannot bypass them.

| Endpoint | Request JSON | Success JSON |
|---|---|---|
| `POST /api/moderation/conduct/accept` | `{ "version": "2026-07-13" }` | `{ "ok": true, "acceptedVersion": "2026-07-13", "acceptedAt": "<server ISO timestamp>" }` |
| `POST /api/moderation/preflight` | `{ "surface": "chat_message" \| "chat_reaction" \| "group_name" \| "group_photo", "text": "<candidate>" }` | `{ "ok": true, "allowed": true \| false }` |
| `POST /api/moderation/report` | `{ "targetType": "user" \| "message" \| "group", "targetId": "<id>", "reason": "harassment" \| "hate_or_threats" \| "sexual_content" \| "privacy_or_impersonation" \| "spam_or_scam" \| "other", "details"?: "<max 1000 chars>" }` | `{ "ok": true, "reportId": "<id>", "createdAt": "<server ISO timestamp>" }` |
| `POST /api/moderation/block` | `{ "targetUid": "<uid>" }` | `{ "ok": true, "pairId": "<social pair id>", "blockedAt": "<server ISO timestamp>" }` |

Backend requirements:

- `conduct/accept` stores account ID, exact policy version, and a server timestamp. Reject unsupported versions.
- `preflight` fails closed and returns no rule internals or flagged-text echo. Rate-limit it without logging unrelated user data.
- `report` verifies the reporter could access the target, prevents target probing, snapshots the target and only the context needed for review server-side, supports idempotency/deduplication, and queues prompt human review. Never trust client-supplied content as evidence.
- `block` must create/update the existing social pair so the current `/api/social/respond` `{ "pairId": "...", "action": "unblock" }` path still works. Enforce the block both ways for direct messages, connection requests, direct shares, group invitations/adds, notifications, and typing signals.
- Existing `POST /api/chat/send`, `/api/chat/edit`, `/api/chat/react`, `/api/group/create`, and `/api/group/update` mutations must reject accounts that have not accepted version `2026-07-13` and must repeat authoritative moderation before writing.
- Reports and blocks must be auditable, access-controlled, retained under the Privacy Policy, and excluded from analytics payloads.
