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

# 1. APPLE — App Store Connect

### App name (30 max)
```
Fasti: Schedule & Money
```
### Subtitle (30 max)
```
Snap your timetable, sorted
```
### Promotional text (170 max, editable anytime)
```
Snap a photo of your class schedule and your whole week fills itself in — study time, shifts, pay, and commute, all in one calm place.
```
### Keywords (100 max, no spaces after commas)
```
class,timetable,student,study,syllabus,homework,calendar,shift,commute,semester,uni,college,agenda
```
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
Welcome to Fasti! Snap your schedule, let Fasti organize your week, and keep classes, work, study, and money in one place. We'd love your feedback.
```

### App Review notes (paste into "Notes" — this prevents rejections)
```
Fasti turns a screenshot/photo of a class schedule or syllabus into calendar events using AI (Google Cloud Vertex AI via our backend). To test the import feature:
1. Tap the + (or "Import") → choose "Paste text" and paste:
   "Calculus II — Monday & Wednesday 10:30-11:45, room MB-2.210. Midterm Friday June 12, 18:00."
2. Fasti will extract the events; confirm to save them.

Permissions: Onboarding offers Notifications, Calendar, and Location together on one screen, but every one is optional ("Allow all" or "Maybe later") and the app is fully usable if all are declined. Photos/Camera are used only to import a schedule image. Location is used only for maps/commute estimates. Calendar is optional two-way sync. None are required to use the core app.

Account: Sign-in with Apple and Google are OPTIONAL and only used for cloud backup (offered on the first onboarding screen and in Settings). Account deletion is available in-app at Settings → "Delete account & data" — it removes the account (when signed in) and wipes all data; it does not require a website. No login is required to use or test the app.

Subscriptions are handled via StoreKit/RevenueCat. Please test with a Sandbox account.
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
- **Pro (Monthly)** — `Fasti Pro` · `Everything in Plus, plus study game plans, more planner help, and all themes.`
- **Pro (Yearly)** — `Fasti Pro (Annual)` · `Everything in Pro, billed yearly — best value.`

---

# 2. GOOGLE — Play Console

### Title (30 max)
```
Fasti: Schedule & Money
```
### Short description (80 max)
```
Snap your class schedule — your week, study, shifts, pay & commute, all sorted.
```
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

# 3. SCREENSHOTS — capture plan

Store screenshots must be **real device resolutions** (capture on an iPhone/Android device or simulator running Fasti, *not* a desktop browser). Seed a realistic week first (classes, a couple of café shifts, gym, a midterm) so frames look alive.

### Required sizes
**Apple (one set covers all iPhones):** **6.7"** = **1290 × 2796 px** (portrait). Upload 3–6. *(6.5" 1242×2688 optional.)* iPad only if you ship iPad.
**Google Play:** **2–8 phone screenshots**, 16:9 or 9:16, min 1080px on the short side (e.g. **1080 × 2340**). Plus a **Feature Graphic 1024 × 500** (required).

### The 6 frames (in order) + caption to overlay
1. **Import magic** — the import screen / a screenshot turning into events. Caption: **"Snap your schedule. Sorted in seconds."**
2. **Today view (populated)** — classes, a shift, gym, the "up next" card. Caption: **"Your whole day, at a glance."**
3. **Weekly review** — the weekly diagnosis / time-budget ring. Caption: **"Fasti reviews your week — not just stores it."**
4. **Planner chat** — the Planner tab with example prompts. Caption: **"Just ask: 'Make a study plan for my midterm.'"**
5. **Money/shifts** — wage + expected pay view. Caption: **"Track shifts, pay, and expenses."**
6. **Paywall / plans** — Plus & Pro, annual highlighted. Caption: **"Free to start. Upgrade when you're ready."**

### How to capture + frame
- Run Fasti on a device/simulator, seed data, take native screenshots (iOS: side+volume; Simulator: ⌘S).
- Add the caption + a device frame with a free tool: **Screenshots.pro, Previewed, Shotbot, or Figma** (search "App Store screenshot template 6.7").
- Keep a consistent dark-gradient background matching the app's aurora; one short caption per frame.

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
