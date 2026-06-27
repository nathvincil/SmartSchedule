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
| Age rating | 4+ (Apple) / Everyone (Google) |
| Price | Free (with in-app subscriptions) |
| Languages | English, Spanish, French, German, Portuguese |
| Support URL | https://getfasti.com/support *(or a contact page / mailto)* |
| Marketing URL | https://getfasti.com |
| Privacy Policy URL | https://getfasti.com/privacy |
| Copyright | © 2026 Nathanael Essousse |
| Contact email | support@getfasti.com |

**Subscriptions (product IDs must match the app code exactly — see `BILLING_SETUP.md`):**
`fasti_plus_monthly` CA$6.99 · `fasti_plus_yearly` CA$59.99 · `fasti_pro_monthly` CA$13.99 · `fasti_pro_yearly` CA$119.99
Entitlements: `Plus`, `Pro`. Single Current offering `default` with all 4 packages.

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
Fasti: Schedule Planner
```
> ASO: the name is the single most-weighted ranking field — leads with the two highest-volume terms ("schedule", "planner"). Brand-only names waste this; "Money" moves to the keyword pool below.

### Subtitle (30 max)
```
Class timetable, study & pay
```
> ASO: the subtitle is weighted nearly as much as the name. Packs four more high-intent terms (class, timetable, study, pay).

### Promotional text (170 max, editable anytime)
```
Snap a photo of your class schedule and your whole week fills itself in — study time, shifts, pay, and commute, all in one calm place.
```
> Not indexed for search; pure conversion copy. Update it for seasonal pushes (e.g. "New semester? Snap your timetable") without resubmitting.

### Keywords (100 max, no spaces after commas)
```
student,college,uni,homework,syllabus,exam,deadline,calendar,agenda,shift,commute,semester,reminder
```
> ASO rules applied: 99/100 chars used; NO word repeated from the name/subtitle (Apple pools name+subtitle+keywords, so repeats are wasted); singular only (Apple auto-matches plurals); no spaces, no "app", no competitor names, no category words Apple adds for you.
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

Free to start. Upgrade to Plus or Pro for more imports, planner help, and study game plans.

Subscriptions auto-renew unless cancelled at least 24h before the period ends; manage in your App Store settings. Terms: https://getfasti.com/terms · Privacy: https://getfasti.com/privacy
```
### What's New (version 1.0)
```
The planner is now much more capable for Pro users: ask Fasti to help update expenses, goals, courses, workspace details, themes, and safe app preferences. This build also adds safer Pro entitlement checks, protected-account safeguards, and release polish across calendar, money, and course workflows.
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
- Account deletion is available in-app under Settings -> Account sync -> Delete account.

Billing:
- Subscriptions are handled with StoreKit through RevenueCat.
- Test with Apple sandbox / TestFlight billing as needed.
```
### Demo account
Not required (no login needed to use the app). If asked, note: "No account required."

### App Privacy questionnaire (Data Collection)
Answer **Yes** to "Do you collect data?". **"Used to track you" = NO for every item** (no ads, no cross-app tracking, no ATT).

| Data type (Apple category → type) | Linked to identity? | Purpose |
|---|---|---|
| Contact Info → Email Address *(only if user signs in)* | Linked | App Functionality |
| User Content → Photos or Videos *(uploaded schedule images)* | Not Linked | App Functionality |
| User Content → Other User Content *(events/notes, if synced)* | Linked | App Functionality |
| Financial Info → Other Financial Info *(wages/expenses user types, if synced)* | Linked | App Functionality |
| Location → Coarse Location | Not Linked | App Functionality |
| Identifiers → Device ID *(install ID for usage limits)* | Not Linked | App Functionality |
| Purchases → Purchase History | Linked | App Functionality |

### Age Rating questionnaire (→ results in 4+)
Answer **None / No** to everything: Cartoon/Fantasy/Realistic Violence = None; Sexual Content/Nudity = None; Profanity = None; Alcohol/Tobacco/Drugs = None; Mature/Suggestive = None; Horror = None; Gambling = No; Contests = No; Unrestricted Web Access = **No**; Medical/Treatment Info = No. → **Age 4+.**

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
Snap your class schedule — study, shifts, pay & commute, planned & in sync.
```
> ASO: Google indexes the short description too; keep the top keywords (schedule, study, shifts, pay) in it.
### Full description (4000 max)
```
Your schedule, finally sorted.

Snap a screenshot of your timetable or syllabus and Fasti fills in a clean, organized week in seconds — no more typing classes in one by one.

Then it does what a calendar can't: it reviews your week, balances study, work and rest, tracks your shifts and pay, and checks your commute so you're never late.

📸 SNAP & IMPORT
• Turn a screenshot, PDF, or pasted text into real events — accurate to the minute
• Read a full syllabus into deadlines, exams, and class times automatically

🧠 PLAN SMARTER
• A weekly review that spots overload, missed study, and conflicts
• Recurring and alternating schedules, reminders, and a focused "today" view
• A planner you can talk to: "Am I overbooked?" "Make a study plan for my midterm."

💼 WORK & MONEY
• Track shifts, wages, commission, and expenses
• See expected pay and where your time really goes

☁️ STAY IN SYNC
• Two-way sync with your device calendar
• Optional cloud backup across devices

Free to start. Upgrade to Plus or Pro for more imports, planner help, and study game plans. Subscriptions auto-renew; manage in Google Play. Terms: https://getfasti.com/terms · Privacy: https://getfasti.com/privacy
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
| App activity → other actions | Optional | usage limits |
| Device or other IDs | Yes | install ID for fair-use limits |
| Purchases (handled by Google Play) | — | billing |

- **Processed ephemerally?** Mark uploaded images/files as **not stored** where the option exists.

### Content rating (IARC questionnaire → Everyone / PEGI 3)
Category: **Utility/Productivity**. Answer **No** to: violence, sexual content, profanity, controlled substances, gambling, user-to-user communication, sharing user content publicly. **Does the app share the user's location with others?** No (location stays with the user). → **Everyone / PEGI 3.**

### Other required declarations
- **App category:** Productivity. **Tags:** calendar, planner, education, students.
- **Target audience & content:** Ages 13+ (avoid the "designed for children" / Families program).
- **Ads:** **No, this app does not contain ads.**
- **Government app:** No. **COVID/health:** No.
- **News app:** No.

### Subscriptions
Create subscription products with base plans using the exact IDs `fasti_plus_monthly`, `fasti_plus_yearly`, `fasti_pro_monthly`, `fasti_pro_yearly` (see `BILLING_SETUP.md`). Same display names/descriptions as the Apple list above.

---

# 3. SCREENSHOTS — generated assets

Store screenshots are generated from real local Fasti UI via `./marketing/capture.sh`.
The script seeds a realistic week, captures iPhone and Android mobile viewports, then
frames them at store-ready sizes in `marketing/out/`.

### Generated sizes
**Apple:** `appstore-69-1..8.png` at **1320 × 2868 px** and `appstore-65-1..8.png` at **1242 × 2688 px**.
**Apple iPad:** `appstore-ipad-13-1..8.png` at **2064 × 2752 px**.
**Google Play:** `play-phone-1..8.png` at **1080 × 1920 px** plus `play-feature-1024x500.png`.

### The 8 frames (in order)
1. **Import review** — Caption: **"Snap your schedule. Sorted in seconds."**
2. **Today view** — Caption: **"Your whole week, already handled."**
3. **Money/shifts** — Caption: **"Know what your shifts pay."**
4. **Planner update** — Caption: **"Ask Fasti to change your week."**
5. **Course workspace** — Caption: **"Turn syllabi into deadlines."**
6. **Weekly calendar** — Caption: **"A full week, calmly tamed."**
7. **Planner chat** — Caption: **"Plan study around your shifts."**
8. **Commute timing** — Caption: **"Know when to leave."**

### How to regenerate
```bash
./marketing/capture.sh
```

### Feature graphic (Google, 1024×500)
Dark aurora background, the **Fasti** wordmark + tagline **"Snap your schedule. Sorted."**

### App icon
1024×1024, no transparency, no rounded corners (stores round it). Use the Fasti mark on the purple→teal gradient.

---

# 4. Pre-submission checklist

**Apple**
- [ ] Business → Paid Apps agreement + Banking + **Quebec tax form** (GST/QST numbers) + US W-8BEN — all green
- [ ] App record created (bundle `com.getfasti.app`)
- [ ] 4 subscriptions created with exact IDs + prices + localized names + review screenshot
- [ ] RevenueCat connected (In-App Purchase Key, Shared Secret, Server Notifications V2); `appl_` key in `.env`; rebuilt
- [ ] App Privacy answers entered · Age rating 4+ · Privacy URL set
- [ ] 6.7" screenshots + icon uploaded
- [ ] Build archived & uploaded via Xcode; subscriptions attached to the version
- [ ] Review notes pasted; Submit

**Google**
- [ ] Play Console app created; store listing (title/short/full) + feature graphic + screenshots + icon
- [ ] Data safety form completed · Content rating (Everyone) · Target audience 13+ · Ads = No
- [ ] Subscriptions created (base plans) matching RevenueCat; `goog_` key in `.env`; rebuilt
- [ ] RevenueCat ↔ Play connected (service account + RTDN)
- [ ] Signed AAB uploaded to Internal testing; license testers added; tested a purchase
- [ ] Promote to production

**Both**
- [ ] Host `privacy.html`, `terms.html`, `delete-account.html`, and `support.html` at getfasti.com (clean URLs: `/privacy`, `/terms`, `/delete-account`, `/support`)
- [ ] Set up a working `support@getfasti.com` (or swap the email in the legal pages)
```
