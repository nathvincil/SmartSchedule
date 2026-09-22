# Fasti Theme Purchases

Fasti supports permanent, one-time theme unlocks in addition to the Plus and Pro subscriptions.

- Aurora is free.
- Plus includes all 11 evergreen themes.
- Pro includes every purchasable theme: evergreen, seasonal, holiday, and event releases.
- A Free or Plus member can permanently unlock any individual purchasable theme on the website, iOS, or Android. Checkout requires a signed-in Fasti account; the app confirms that Firebase UID against RevenueCat immediately before and after the store action. The theme is only unlocked after RevenueCat attributes its product ID to that exact account.
- The Founding Contributor theme is not sold. It remains an account reward for implemented feedback.

The app has **60** individual non-consumable products. The catalog is defined in [src/lib/themeCatalog.ts](src/lib/themeCatalog.ts), and the StoreKit catalogs are generated from it so product IDs cannot drift.

## Local StoreKit Testing

Both `ios/Fasti.storekit` and `ios/App/Fasti.storekit` contain every theme product. Regenerate them after a catalog change:

```bash
npm run themes:storekit:sync
npm run themes:storekit:test
```

The shared iOS scheme already references `ios/App/Fasti.storekit`. This enables StoreKit testing in Xcode and prevents the local "theme not available" failure caused by an empty product list.

Print the exact publishable catalog at any time:

```bash
npm run themes:storekit:catalog
```

This is the authoritative table of product IDs and CAD reference prices. Do not rename a product ID after publishing it.

## Live Store Setup Required

Local StoreKit configuration cannot create products in live stores. The repository provides an idempotent mobile-store provisioning script that creates and verifies the full catalog in App Store Connect and Google Play:

```bash
npm run themes:stores:check
npm run themes:stores:provision
npm run themes:stores:check
```

For a long Apple catalog run on a laptop, use the checkpointed runner instead:

```bash
npm run themes:stores:resume -- --ios --chunk-size 1
```

It saves progress in ignored `.scratch/store-provision-progress.json`, keeps macOS awake while
each active chunk runs, and retries only the unfinished product after sleep or a network failure.
Explicit system sleep or a closed lid still pauses local execution; rerunning the command resumes
from the saved offset.

The script creates only missing `fasti_theme_*` products, never alters an existing product's identifier, type, or price, and verifies all 60 product IDs afterwards. It creates Apple non-consumables with all-territory availability, `en-CA` review metadata, the Canadian base price, a 1024px store-promotion image, a 6.5-inch review screenshot, and reviewer instructions. On Google Play it creates managed one-time products with Play's converted regional pricing and an active `buy` option.

The matching 60 products must also exist in **RevenueCat** before checkout can return them:

1. **RevenueCat native catalog:** add the iOS and Android products with those exact identifiers. They do not need a subscription entitlement or a native Offering because the native SDK fetches and purchases them directly; RevenueCat must still know each product so it can return the product and restore ownership. Use the idempotent API-v2 script once a project-configuration key is available:

   ```bash
   npm run themes:revenuecat:check
   npm run themes:revenuecat:provision
   npm run themes:revenuecat:check
   ```

   Set `REVENUECAT_V2_SECRET_API_KEY`, `REVENUECAT_PROJECT_ID`, `REVENUECAT_IOS_APP_ID`, and `REVENUECAT_ANDROID_APP_ID` first. A public `appl_`/`goog_` key or legacy `sk_` key is intentionally rejected because it cannot safely configure the catalog.

2. **RevenueCat Web Billing catalog:** create the same 60 identifiers as one-time,
   non-consumable web products. Put every web theme product in one or more RevenueCat offerings;
   the browser SDK exposes web products through offerings, so a web theme product that is not in
   an offering cannot be purchased. A dedicated `themes` offering with one custom package per
   product is recommended. The existing provisioning script covers the native stores only; verify
   and configure the Web Billing catalog in RevenueCat separately.

3. **RevenueCat Restore behavior:** In **Project settings → General**, set **Restore behavior** to **Keep with original App User ID**. Fasti requires account sign-in before checkout and native restore, so this is the only setting that fails closed when a different Fasti account attempts to claim an existing Apple or Google purchase. Do not use a transfer behavior for permanent theme products.

   **Legacy-purchase rollout:** before changing this setting in production, ask customers who bought before account-bound checkout existed to open the current app and sign in to their Fasti account once. The app's existing RevenueCat login then associates the prior anonymous customer record with that Firebase UID. Verify a small sample of those legacy customers first, then enable **Keep with original App User ID**. This preserves legitimate historical ownership while preventing a receipt from being moved to a different Fasti account afterward.

The StoreKit reference catalog contains 11 standard-price products at `CA$3.99` and 49 premium products at `CA$5.99`. Storefront prices shown to customers always come from RevenueCat's Apple, Google, or Web Billing product data, not from hard-coded display prices. The local/simulated preview applies the shared PPP price bands from `src/lib/pppPricing.ts`; copy those prices into each production store's regional price schedule.

The App Store product records still need to be submitted for App Review before real App Store customers can purchase them. Creating the products and price schedules makes them testable in the catalog; it does not bypass Apple's review requirement. Submit the first in-app purchase with a new app version, then submit the remaining products using App Store Connect's in-app-purchase workflow.

## Required Verification

Use a separate Apple sandbox account, Google license-test account, and RevenueCat Web Billing sandbox customer. For at least one standard and one premium theme on each platform, verify:

1. The exact localized store price is shown before checkout.
2. The native Apple/Google sheet or browser RevenueCat checkout opens and completion immediately applies the selected theme.
3. Restoring purchases after reinstall and on a second signed-in device preserves ownership.
4. A Pro entitlement unlocks all catalog themes without individual purchases.
5. Signing out or switching accounts never transfers an owned theme to another user.
6. A refunded/revoked product is removed after RevenueCat refreshes the customer record.
7. Attempt a purchase, restore, and app resume while switching from account A to account B. Each action must stop with an account-changed/syncing message and must never update B from A's receipt.
8. For one pre-account legacy buyer, sign in once before the Restore behavior rollout and verify that the historical entitlement remains available to that same Fasti account after reinstall.
9. A theme bought on the website appears for the same signed-in account on iOS/Android, and a native purchase appears on web after sync.
10. Refunding a theme removes only that theme and never clears an unrelated Plus or Pro subscription.
