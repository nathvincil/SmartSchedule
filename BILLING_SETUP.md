# Fasti — Billing setup (RevenueCat → App Store, Google Play, and Web)

This is the **single source of truth** for subscriptions. The app code in `src/lib/billing.ts`
is already written to these identifiers — match them exactly in every dashboard.

> **Production status (verified 2026-10-08):** `fasti_pro_quarterly` is configured in Google
> Play (active P3M base plan, no offer), App Store Connect (P3M, no trial, but still
> `MISSING_METADATA` pending its review screenshot), and RevenueCat iOS/Android. It is mapped
> in RevenueCat's current offering for both the production RevenueCat Billing web app and the
> separate Stripe web app. The sandbox RevenueCat Billing web app has a separate quarterly
> product mapped to the same `$rc_three_month` package. The read-only production verifier passes
> Google Play and RevenueCat on all three platforms; it still fails the Apple approval gate until
> the review screenshot is attached and Apple approves the subscription. Do not treat catalog
> configuration as store approval or as a shipped app build.

## 0. Canonical identifiers (do not improvise)

**Products** (create with these exact IDs in App Store Connect, Google Play, and RevenueCat Billing for Web):

| Plan | Product ID | Price (CAD) |
|---|---|---|
| Plus monthly | `fasti_plus_monthly` | CA$6.99 |
| Plus yearly | `fasti_plus_yearly` | CA$59.99 |
| Pro monthly | `fasti_pro_monthly` | CA$13.99 |
| Pro quarterly | `fasti_pro_quarterly` | CA$34.99 / 3 months |
| Pro yearly | `fasti_pro_yearly` | CA$119.99 |
| Upload pack (consumable) | `fasti_upload_pack_2` | CA$4.99 |

The upload pack is a repeatable, non-expiring consumable that grants exactly two uploads per
purchase. Create it as a consumable in App Store Connect, a one-time consumable product in Google
Play, and a non-subscription product in RevenueCat/Web Billing. Do not attach it to the Plus or Pro
subscription entitlements. The authenticated RevenueCat webhook grants the two credits and handles
refunds/chargebacks idempotently.

**Intro offers:** trial length is store-controlled and must match the product metadata. The Android
launch configuration uses **7 days for monthly** and **14 days for yearly** plans; iOS and Web must
show the exact trial returned by their store configuration. **Pro quarterly has no free trial or
free introductory offer on any platform** and starts billing immediately. The app suppresses quarterly
trial metadata even if a store is accidentally configured with one; the release verifier also fails.

**Entitlements** (RevenueCat): `Plus` and `Pro` (capitalized; the app matches case-insensitively).
**Offering:** a single **`default`** (Current) offering containing all 5 subscription packages is enough — the
app falls back to the current offering, so you don't need per-tier offerings.

## 0.1 PPP pricing policy

Every production release gate runs `npm run production:catalog:verify` before building. That read-only
check verifies the local tier contract, all five App Store/Google Play subscriptions and trial rules, RevenueCat's
Current offering, the upload pack, all theme-shop products on both stores, and all RevenueCat theme mappings.
Do not bypass it when preparing a release; if a price, tier, product, trial, or offering changes, update the
catalog first and make the verifier pass before shipping the app.

The release scripts load the three server-side RevenueCat secrets from GCP Secret Manager when `gcloud` is
authenticated to the Fasti project; they keep those values in memory and never write them to the repository.
The non-secret RevenueCat project/app IDs belong in the ignored `.env.production.local` file.

Fasti's initial PPP pilot is intentionally narrow: **Brazil (BR) and India (IN)**. Existing Plus prices remain
the pilot, with one Pro-quarterly price test; Pro monthly/yearly stay at reference price. Every other storefront
stays on the normal catalog price. Product IDs do not change by region; only their
country-specific store prices change. The app never invents a live charge: App Store Connect, Google Play,
RevenueCat Web Billing, and their checkout sheets are authoritative whenever a real product is available.

| Policy | Regions | Plus monthly / yearly | Pro monthly / quarterly / yearly |
|---|---|---|---|
| Reference | All countries except the pilot | CA$6.99 / CA$59.99 | CA$13.99 / CA$119.99 |
| PPP pilot | BR | R$19.90 / R$199.90 | Reference monthly/yearly; R$99.90 quarterly |
| PPP pilot | IN | ₹299 / ₹2,999 | Reference monthly/yearly; ₹1,499 quarterly |

The PPP pilot is a storefront localization, not an in-app coupon. Configure the chosen local price points in
Apple and Google (and any Web Billing catalog separately), then verify the exact localized amount returned by
each store. Unknown regions stay on the reference policy. Themes and the two-upload pack remain on the normal
store catalog during this first subscription test. Never ship a client-only price that is not configured in the
corresponding store.

Run `npm run ppp:stores:check` to verify BR/IN Plus prices and the Pro quarterly pilot. Use
`npm run ppp:stores:provision` only when intentionally scheduling the pilot price changes; Apple may
schedule them for the next eligible date, while Google Play applies its regional base-plan update.

> The app exact-matches the product IDs above; if you already created differently-named
> products (e.g. `Plus_monthly`), the code still matches by keyword (`plus`+`monthly`), but
> renaming to `fasti_*` removes all ambiguity. Override entitlement names via
> `VITE_RC_ENTITLEMENT_PLUS` / `VITE_RC_ENTITLEMENT_PRO` if you must use different ones.

---

## 1. Why it was "loading forever" (Test Store)

Your keys are RevenueCat **Test-Store keys** (`test_…`) with `VITE_REVENUECAT_ALLOW_TEST_STORE=true`,
so the app runs the real purchase flow. It hung because the Test-Store **offering/products weren't
fully configured** (a package with no price → the purchase sheet can't open). The code now **fails
fast** with a clear message instead of spinning, and logs the real error (`console.warn`) — open
**Safari → Develop → [your iPhone] → Console** (or Xcode console) to see it.

### Make the Test Store actually complete a purchase on-device
In the RevenueCat dashboard:
1. **Project → Apps:** confirm a Test Store app exists and your `test_…` key belongs to it.
2. **Products:** create the 5 subscription products plus `fasti_upload_pack_2` from §0. For Test Store products, set a **price**
   (e.g. 6.99) — a missing price is what stalls the sheet.
3. **Entitlements:** create `Plus` and `Pro`. Attach `fasti_plus_*` to `Plus`, `fasti_pro_*` to `Pro`.
4. **Offerings:** create/confirm a `default` offering (mark **Current**) with 5 packages:
   - `$rc_monthly` → `fasti_plus_monthly` (and a Pro package → `fasti_pro_monthly`)
   - `$rc_annual` → `fasti_plus_yearly` (and Pro → `fasti_pro_yearly`)
   - A Pro quarterly package → `fasti_pro_quarterly` (no trial/intro offer).
   *(Package identifiers are free-form; the app picks by tier+interval, so any layout works as
   long as all 5 products are present in the Current offering.)*
5. Rebuild the app (`npm run build && npx cap sync ios`) and tap **Subscribe** — the Test Store
   should now resolve instantly and unlock the tier. If it still errors, read the `console.warn`
   line and cross-check the message against §5.

---

## 2. App Store Connect (real iOS purchases)

1. **Agreements, Tax, and Banking** → *Paid Apps* agreement **Active** (+ Quebec GST/QST + W-8BEN).
2. **Your app → Subscriptions → create a Subscription Group** (e.g. `Fasti Membership`).
3. In the group, create **5 auto-renewable subscriptions** with the §0 IDs:
   - `fasti_plus_monthly` (1 month), `fasti_plus_yearly` (1 year),
     `fasti_pro_monthly` (1 month), `fasti_pro_quarterly` (3 months), `fasti_pro_yearly` (1 year).
   - Put Plus + Pro in the **same group** with ranked levels (Pro above Plus) so users can up/downgrade.
4. For each: set **price** (CA$ base + auto-converted), a **localized display name + description**;
   quarterly gets no introductory offer, while other products get the intended trial, and all need a **review screenshot** (a paywall screenshot — reuse
   `marketing/out/`), then submit them **with the app build** (subscriptions can't be reviewed alone
   for a first release).
5. **Sandbox testing now:** Users & Access → **Sandbox → add a test Apple ID**. On the iPhone,
   sign out of the real App Store account; the purchase sheet prompts the sandbox login.
6. **RevenueCat:** create a **real iOS app** with your **App Store Connect Shared Secret** +
   **In-App Purchase Key (.p8)**; map all 5 products to the `Plus`/`Pro` entitlements; add them to
   the `default` Current offering. Copy the **`appl_…`** public SDK key.

## 3. Google Play (real Android)

1. Play Console → your app → **Monetize → Subscriptions** → create products with the §0 IDs.
   Each subscription gets a **base plan** (monthly auto-renew / quarterly auto-renew / yearly auto-renew) + price.
   Add the intended free-trial offer phase to each base plan/offer that RevenueCat exposes in the
   Current offering: **7 days for monthly** and **14 days for yearly** at launch. Do not create any free offer for quarterly.
2. **Monetization setup:** link a merchant account.
3. **License testers:** Play Console → *Setup → License testing* → add your Google account for
   test purchases (no real charge).
4. **RevenueCat:** create the **Android app**, upload the **Play service-account JSON** (Pub/Sub
   RTDN for renewals), map products → `Plus`/`Pro` entitlements, add to the `default` offering.
   Copy the **`goog_…`** public SDK key.

## 4. RevenueCat Billing (website)

The website is a first-class checkout platform. Customers choose Plus or Pro, complete payment,
open the billing portal, and buy individual themes without installing iOS or Android. Do not add
app-download redirects to the paywall or Theme Shop.

1. In RevenueCat, add a **Web Billing app**, connect its Stripe account/payment gateway, and finish
   the tax, currency, legal-link, and email configuration required for production checkout.
2. In that Web Billing app, create all five subscription products from §0 with the **same product
   IDs**. Attach `fasti_plus_*` to `Plus` and `fasti_pro_*` to `Pro`.
3. Add all five web products to a Current offering. A `default` offering works; Fasti exact-matches
   the product ID even when the web and native packages are in different RevenueCat offerings.
4. Configure the RevenueCat Customer Portal. The website's **Manage subscription** action opens the
   signed-in customer's RevenueCat `managementURL` for invoices, payment-method changes, and
   subscription management.
5. Copy the production **`rcb_…`** public key. `rcb_sb_…` is a Web Billing sandbox key and is accepted
   only for local development when `VITE_REVENUECAT_ALLOW_TEST_STORE=true`.
   For local sandbox checkout, use the **Sandbox API Key generated inside the same production
   RevenueCat Billing app that has the connected Stripe account**. Do not use a separate test Web
   app with no payment gateway: its offerings can load while checkout fails with gateway error 7773.
6. Keep the existing authenticated RevenueCat webhook pointed at
   `/api/billing/revenuecat/webhook`. Web, iOS, and Android must all use the same Firebase UID as the
   RevenueCat App User ID, so a purchase on any platform unlocks the same Fasti account everywhere.

Theme products require additional web offering setup; see `THEME_BILLING_SETUP.md`.

### Paddle web checkout

The same `@revenuecat/purchases-js` purchase flow supports Paddle. Configure a separate
Paddle provider in RevenueCat for sandbox and production. Attach its imported Paddle prices
to the existing `Plus` / `Pro` entitlements and `default` / `themes` packages, preserving
iOS, Google Play, and existing billing-provider associations. A Paddle price maps to a
RevenueCat product; its opaque `pri_…` ID is not a Fasti SKU.

`src/lib/paddleCatalog.json` records the independently verified price-to-SKU bindings for
both environments. `billingProducts.ts` applies that mapping to package selection, restored
themes, subscription lookup, server webhooks, credits, and refund handling. Unknown prices
never gain a Fasti mapping. Pass the original SDK package to checkout.

Use the RevenueCat Paddle provider's public SDK key (not its secret integration key):

```ini
VITE_REVENUECAT_WEB_KEY=pdl_your_public_sdk_key
VITE_WEB_BILLING_ENVIRONMENT=production
VITE_REVENUECAT_ALLOW_TEST_STORE=false
```

For isolated local testing, use the sandbox provider's public SDK key, set the environment
to `sandbox`, and explicitly allow test stores. Never put that configuration in a production
build. Paddle keys do not encode their environment; release gates additionally reject the
known Fasti sandbox key. The provider's configured Paddle environment is authoritative.

Before production cutover, verify Paddle seller/domain approval, a connected **live**
RevenueCat Paddle provider, all 66 price mappings and package/entitlement associations,
active provider webhooks, and the authenticated RevenueCat-to-Fasti webhook. Test a purchase
through the actual Fasti paywall, verify the server and browser entitlement, reload/restore,
and open subscription management. `npm run billing:test` covers mappings, key isolation,
authenticated subscription/refund webhooks, and idempotent upload-credit grants/refunds in isolated in-memory storage.
The Firebase CSP permits Paddle's CDN and live/sandbox checkout origins.

A sandbox success is not proof that the seller or production checkout is approved.

## 5. Flip development billing → production billing

In `.env` (and your CI/build env):
```ini
VITE_REVENUECAT_IOS_KEY=appl_xxxxxxxxxxxxxxxxxxxxxxxx
VITE_REVENUECAT_ANDROID_KEY=goog_xxxxxxxxxxxxxxxxxxxxxxxx
VITE_REVENUECAT_WEB_KEY=rcb_xxxxxxxxxxxxxxxxxxxxxxxx
```
In `.env.local`, turn the Test-Store override **off** (so a stray `test_` key can never ship):
```ini
VITE_REVENUECAT_ALLOW_TEST_STORE=false
```
Then rebuild: `npm run build && npx cap sync ios && npx cap sync android`.
Native builds enter `revenuecat` mode with `appl_…`/`goog_…`; web builds use `rcb_…`. In dev builds,
`test_…` native keys are accepted automatically. A Web Billing `rcb_sb_…` key requires
`VITE_REVENUECAT_ALLOW_TEST_STORE=true`. Production release checks reject all test/sandbox keys.
Native development without a valid key can use **simulated** billing; web simulation must be
explicitly enabled with `VITE_WEB_BILLING=simulated` and is rejected by the production preflight.

## 6. Local Xcode / Simulator testing (before App Store Connect is live)

The repo includes `ios/App/Fasti.storekit` with the four subscription products, the two-upload
consumable, and every one-time theme product. The shared `App.xcscheme` wires it automatically so
RevenueCat can fetch products while you develop. Run `npm run themes:storekit:test` to confirm the
catalog remains in sync.

**Verify in Xcode:** Product → Scheme → Edit Scheme → **Run → Options → StoreKit Configuration**
should show **Fasti.storekit**. If it says *None*, pick `Fasti.storekit` manually once.

StoreKit only supplies the Apple-side catalog locally; RevenueCat still has to know the matching
store products. Keep the four subscription IDs in the Current offering. Permanent
`fasti_theme_*` purchases are fetched directly by identifier, so map them to both the iOS and
Android RevenueCat apps but do **not** put them in an Offering or subscription entitlement.
Add `fasti_upload_pack_2` to the native and web product catalogs as a consumable/non-subscription
product. The app fetches it directly by identifier; it must not be mapped to a subscription
entitlement.

For all native purchases, Fasti requires a signed-in Firebase account and confirms that exact
UID against RevenueCat before and after the store sheet. In RevenueCat **Project settings →
General**, set **Restore behavior** to **Keep with original App User ID**. This prevents a
different Fasti account from claiming an existing subscription or permanent theme during Restore
Purchases.

For zero-ASC setup you can instead use a RevenueCat **Test Store** key (`test_…`) and set
`VITE_REVENUECAT_ALLOW_TEST_STORE=true` in `.env.local`.

## 7. Troubleshooting (symptom → cause)

| What you see | Cause | Fix |
|---|---|---|
| "Error fetching offerings" / "None of the products … could be fetched" | `appl_` key but no ASC products **and** no StoreKit config in the scheme | Enable `Fasti.storekit` in the scheme (§6) **or** finish ASC + RevenueCat product mapping |
| "No package found — add these products to an Offering" | Current offering empty / wrong product IDs | Add `fasti_*` products to the **Current** offering |
| "This plan isn't available from the store yet" | Package exists but product has **no price** (not Approved / no sandbox / Test-Store price unset) | Approve the product in ASC/Play, set a price, sign into sandbox |
| "The store didn't respond" (after ~45s) | Purchase sheet couldn't load the product | Same as above; check `console.warn` for the raw error |
| Subscribe unlocks instantly with no sheet | App is in **simulated** mode | Expected when no `appl_`/`goog_` key — set real keys for real purchases |
| Web checkout says billing is not configured | Missing/invalid `VITE_REVENUECAT_WEB_KEY` | Use the Web Billing app's public `rcb_…` key and rebuild the website |
| Web plan or theme is unavailable | Product is absent from all web offerings | Add the exact product ID to a Web Billing offering and make the intended plan offering Current |
| Spins, then nothing | (Fixed) old build without timeouts | Rebuild with current `billing.ts` |

## 8. Pre-submit billing checklist
- [ ] 5 subscription products plus `fasti_upload_pack_2` created with exact IDs in ASC, Play, and RevenueCat Web Billing
- [ ] `Plus`/`Pro` entitlements mapped to the right products
- [ ] All 5 available through RevenueCat offerings for iOS, Android, and web
- [ ] Quarterly is CA$34.99 / 3 months in Canada, has PPP price points in BR/IN, and has no trial anywhere
- [ ] Real `appl_`/`goog_`/`rcb_` keys in `.env`; `ALLOW_TEST_STORE=false`; no production `VITE_WEB_BILLING`
- [ ] Sandbox (iOS) / license tester (Android) purchase completes end-to-end
- [ ] Web monthly and yearly checkout complete in-browser; Plus and Pro unlock without an app download
- [ ] Web **Manage subscription** opens the RevenueCat Customer Portal for the signed-in account
- [ ] Buying on web unlocks the same signed-in account on iOS/Android, and vice versa
- [ ] Restore purchases works (Settings → Restore)
- [ ] Upload-limit paywall offers exactly 2 extra uploads at the configured regional store price, and the RevenueCat webhook grants the credits
- [ ] Subscriptions submitted **with** the app build (iOS first release)
