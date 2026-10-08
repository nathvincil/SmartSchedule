# Fasti Store Launch Checklist

Use these values before creating the app records, subscriptions, and RevenueCat products. Apple and Google make several identifiers permanent, so create everything once with the final names.

## Production Identifiers

| Item | Value |
| --- | --- |
| App display name | Fasti |
| iOS bundle ID | `com.getfasti.app` |
| Android package name | `com.getfasti.app` |
| Apple SKU | `fasti-ios-001` |
| Google Play app type | App, free with subscriptions |
| Marketing URL | `https://getfasti.com` |
| Support URL | `https://getfasti.com/support` |
| Privacy Policy URL | `https://getfasti.com/privacy` |
| Terms URL | `https://getfasti.com/terms` |
| Support email | Use the email you want shown to store users |

## Subscription Products

Create matching product identifiers in App Store Connect, Google Play Console, and RevenueCat.

| Tier | Billing | Product ID | Price | Unlocks |
| --- | --- | --- | --- | --- |
| Plus | Monthly | `fasti_plus_monthly` | CA$6.99/mo | Calendar edits from chat, check-in fixes, 60 imports/mo, 100 planner asks/mo, AI syllabus import |
| Plus | Yearly | `fasti_plus_yearly` | CA$59.99/yr | Same as Plus monthly, about 28% less than monthly |
| Pro | Monthly | `fasti_pro_monthly` | CA$13.99/mo | Study game plans, 200 imports/mo, 300 planner asks/mo |
| Pro | Quarterly | `fasti_pro_quarterly` | CA$34.99/3 months | Same as Pro; recurring every 3 months, no free trial |
| Pro | Yearly | `fasti_pro_yearly` | CA$119.99/yr | Same as Pro monthly, about 29% less than monthly |

## RevenueCat Setup

| RevenueCat object | Value / setup |
| --- | --- |
| Project | Fasti |
| iOS app bundle ID | `com.getfasti.app` |
| Android app package | `com.getfasti.app` |
| Entitlement | `Plus` |
| Entitlement | `Pro` |
| Offering option A | One default/current offering containing all five products |
| Offering option B | Two offerings named `plus` and `pro`, each with monthly and yearly packages |
| iOS public SDK key env | `VITE_REVENUECAT_IOS_KEY=appl_...` |
| Android public SDK key env | `VITE_REVENUECAT_ANDROID_KEY=goog_...` |
| Entitlement env | `VITE_RC_ENTITLEMENT_PLUS=Plus` and `VITE_RC_ENTITLEMENT_PRO=Pro` |
| Local Test Store env | `VITE_REVENUECAT_ALLOW_TEST_STORE=true` only for local builds using a `test_...` key |

Recommended structure: create one default RevenueCat offering with four packages. The app code also supports tier-specific offerings named `plus` and `pro`, but the default offering is easier to manage for experiments later.

Attach `fasti_plus_monthly` and `fasti_plus_yearly` to the `Plus` entitlement. Attach `fasti_pro_monthly`, `fasti_pro_quarterly`, and `fasti_pro_yearly` to the `Pro` entitlement. Quarterly must not have a free trial.

For RevenueCat Test Store testing, use the Test Store API key in local `.env` and set `VITE_REVENUECAT_ALLOW_TEST_STORE=true`. Before App Store or Play submission, replace the key with the platform key (`appl_...` or `goog_...`) and remove/disable the test-store flag.

## Apple App Store Connect

1. In Apple Developer, register the Bundle ID `com.getfasti.app`.
   - Use an explicit App ID.
   - Enable Sign in with Apple before review if Google sign-in remains available in the app.
   - In-App Purchase is enabled by default for explicit App IDs, but still add the In-App Purchase capability in Xcode before archive/upload.
2. In App Store Connect, create a new iOS app record:
   - Name: `Fasti`
   - Primary language: English
   - Bundle ID: `com.getfasti.app`
   - SKU: `fasti-ios-001`
   - User access: full access unless you need to restrict team members
3. Sign/complete Agreements, Tax, and Banking before testing paid subscriptions.
4. Under Monetization > Subscriptions, create one subscription group:
   - Reference name: `Fasti Plans`
   - Display name: `Fasti`
5. Add four auto-renewable subscriptions using the product IDs in the table above.
6. Put Pro above Plus in subscription levels, with monthly and yearly durations at the same tier level for each plan.
7. Add localized subscription names/descriptions and review screenshots.
8. Complete App Privacy, age rating, screenshots, support URL, privacy URL, and review notes.
9. Submit the app build and the first in-app purchases together.

### Apple Review Risk To Fix Before Submission

The app currently has Google/Firebase sign-in. Apple App Review Guideline 4.8 requires apps with third-party/social login for primary accounts to also offer an equivalent privacy-focused login option. The safest path is to add Sign in with Apple in Firebase and the app UI before submitting for review.

Local debug builds intentionally keep Sign in with Apple disabled because Xcode Personal Team profiles cannot provision that entitlement. For TestFlight/App Store, select the paid Apple Developer Program team, set `VITE_ENABLE_APPLE_SIGN_IN=true`, set `CAPACITOR_ENABLE_APPLE_SIGN_IN=true` before `npx cap sync`, and re-enable `CODE_SIGN_ENTITLEMENTS = App/App.entitlements` for the iOS Release build if Xcode does not add it automatically.

### Apple Sign In Firebase Key

| Item | Value |
| --- | --- |
| Key name | `Fasti Firebase Apple Auth` |
| Key ID | `XWMUNA6X9J` |
| Team ID | `YFRGT73H75` |
| Local private key path | `.secrets/apple-signin/AuthKey_XWMUNA6X9J.p8` |

The `.p8` file is private and gitignored. Use it only in Firebase Authentication > Sign-in method > Apple, where Firebase asks for the Apple private key, Key ID, and Team ID.

## Google Play Console

1. Create a new app named `Fasti`.
2. Set app type to App and pricing to Free.
3. Use package name `com.getfasti.app` in the uploaded Android App Bundle.
4. Complete app content:
   - Privacy policy
   - Data safety
   - Content rating
   - Target audience
   - Ads declaration
   - Data deletion/account deletion answers if accounts are enabled
5. Create subscriptions under Monetize with Play > Products > Subscriptions:
   - Use the same four product IDs.
   - Add monthly/yearly base plans and activate at least one base plan per subscription.
6. Create an internal testing release first, upload the signed AAB, and test purchases before production review.

## Firebase Native Config

The checked-in native Firebase files already target `com.getfasti.app`:

1. `ios/App/App/GoogleService-Info.plist` has `BUNDLE_ID = com.getfasti.app`.
2. `android/app/google-services.json` includes the `com.getfasti.app` client.
3. If you rotate Firebase apps or OAuth credentials later, re-download both files and confirm the iOS reversed client ID URL scheme still matches.
4. Re-run `npm run build && npx cap sync` after any Firebase config change.

## Store Metadata Draft

| Field | Draft |
| --- | --- |
| Subtitle | Smart schedule copilot |
| Short description | Import schedules, plan your week, and catch overload before it hits. |
| Category | Productivity |
| Keywords | schedule, planner, student, work, calendar, study, shifts, time |
| Review note | Use the free tier to test manual planning. Upgrade flows use RevenueCat sandbox products for Plus and Pro. |

## Official Setup References

- Apple app record: https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/
- Apple app information and permanent bundle/SKU notes: https://developer.apple.com/help/app-store-connect/reference/app-information/app-information
- Apple auto-renewable subscriptions: https://developer.apple.com/help/app-store-connect/manage-subscriptions/offer-auto-renewable-subscriptions/
- Google Play create app/package name: https://support.google.com/googleplay/android-developer/answer/9859152
- Google Play subscriptions: https://support.google.com/googleplay/android-developer/answer/140504
- RevenueCat store connection: https://www.revenuecat.com/docs/projects/connect-a-store
- RevenueCat products, entitlements, offerings: https://www.revenuecat.com/docs/projects/configuring-products
