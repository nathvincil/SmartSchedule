# Fasti App Review Next Steps

## June 2026 rejection (Submission 2620fedb) — fixes & resubmission

Rejected on 2.3.3, 3.1.2(c), 2.1(a), 5.1.1(iv). All four are resolved.

**Code (ships in build 8):**
- **2.1(a) — "error signing in with Apple":** `capacitor.config.ts` `skipNativeAuth: true`. The native auth layer was consuming Apple's single-use credential before the Firebase JS SDK could use it → "invalid credential" error. Also confirm **Apple is enabled as a provider in Firebase Console** (Authentication → Sign-in method).
- **5.1.1(iv) — permission buttons:** the onboarding permission step button is now **"Continue"** (was "Allow all"), and the pre-prompt exit (**"Maybe later"**) is gone — the user always proceeds to the native prompt. Permissions stay optional; the app works if declined.

**Metadata (do in App Store Connect before resubmitting):**
- **2.3.3 — iPad screenshots:** run `./marketing/capture.sh`, then App Store Connect → Previews & Screenshots → **View All Sizes in Media Manager** → replace the **13" iPad** set with `marketing/out/appstore-ipad-13-1..8.png` (they show the app in use, not a login screen). Refresh the 6.9"/6.5" iPhone sets too.
- **3.1.2(c) — EULA in metadata:** put `https://getfasti.com/privacy` in the **Privacy Policy URL** field, and ensure the **App Description** ends with the Terms (EULA) + Privacy links (the description block in `STORE_SUBMISSION.md` already does). In-app paywall already shows title/length/price + Terms/Privacy/Restore.
- **App Review Notes:** remove the promo-code line; use the clean notes from `STORE_SUBMISSION.md` (no account needed; IAP testable via Sandbox).

**Reply in Resolution Center** (attach a ~30s screen recording for 3.1.2 showing the paywall price/terms + tapping the Terms and Privacy links).

**Resubmit:** build number bumped to **8** (`CURRENT_PROJECT_VERSION`). Archive → upload → attach build 8 → save metadata → submit.

---

Current status as of 2026-06-17:

- Web deploy is live.
- iOS release archive succeeded.
- App Store export succeeded.
- TestFlight upload succeeded.
- Delivery UUID: `05001c15-4707-4d07-ad09-0730ee120f99`

## 1. Wait For Build Processing

In App Store Connect:

1. Open `My Apps` -> `Fasti`.
2. Open the TestFlight or App Store version area.
3. Wait until the uploaded build finishes processing.
4. Confirm the build number matches:
   - Version: `1.0`
   - Build: `3`

## 2. Attach The Build

When processing finishes:

1. Add the processed build to the app version you plan to submit.
2. If App Store Connect asks for export compliance, answer based on the app's actual crypto usage already included by Apple/Firebase defaults.
3. Confirm the bundle ID is `com.getfasti.app`.

## 3. Final Metadata To Verify

Use the existing submission copy in [STORE_SUBMISSION.md](/Users/nathvincil/Desktop/SmartSchedule/STORE_SUBMISSION.md).

Before pressing submit, verify:

- App name, subtitle, description, keywords, and What's New are filled in.
- Privacy Policy URL is live.
- Terms URL is live.
- App Description includes the Terms URL, or the EULA field is filled in App Store Connect.
- Support URL is live.
- Support email is correct wherever `support@getfasti.com` appears, or replace it everywhere first.
- Screenshots are uploaded for the required iPhone sizes and the 13-inch iPad size because Fasti supports iPad.
- Age rating is completed.
- App Privacy answers are completed.

## 4. Subscriptions

Before review, verify all four subscriptions exist and are attached correctly:

- `fasti_plus_monthly`
- `fasti_plus_yearly`
- `fasti_pro_monthly`
- `fasti_pro_yearly`

Also verify:

- They are in the right subscription group.
- Review screenshot(s) for the subscriptions are uploaded.
- Localized names/descriptions are filled in.
- RevenueCat entitlements map correctly:
  - `Plus`
  - `Pro`
- The Current offering contains the products you expect.

## 5. Exact App Review Notes

Paste this into App Review Notes:

```text
Fasti turns a screenshot, photo, PDF, or pasted timetable/syllabus text into calendar events using AI.

How to test core functionality without an account:
1. Launch the app and continue on the free tier.
2. Open Import.
3. Choose Paste text and paste:
   Calculus II — Monday & Wednesday 10:30-11:45, room MB-2.210. Midterm Friday June 12, 18:00.
4. Confirm the extracted events and save them.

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

## 6. TestFlight Sanity Check

Before external review, test the processed build on a real iPhone and confirm:

- App launches cleanly.
- User can skip sign-in.
- User can sign in with Google.
- User can sign in with Apple.
- Import from text works.
- Paywall opens and shows Plus/Pro products.
- Manage subscription opens Apple subscriptions.
- Settings shows the active plan correctly after app resume.

## 7. Recommended Last Checks

- Replace any remaining placeholder support email if needed.
- Make sure the support and legal pages match what you want reviewers and users to see.
- Keep `Sign in with Apple` enabled in the release path.
- Do not enable any debug billing/tier flags for the submission build.
