# Fasti — Billing setup (RevenueCat → App Store & Google Play)

This is the **single source of truth** for subscriptions. The app code in `src/lib/billing.ts`
is already written to these identifiers — match them exactly in every dashboard.

## 0. Canonical identifiers (do not improvise)

**Products** (create with these exact IDs in App Store Connect, Google Play, and RevenueCat):

| Plan | Product ID | Price (CAD) |
|---|---|---|
| Plus monthly | `fasti_plus_monthly` | CA$6.99 |
| Plus yearly | `fasti_plus_yearly` | CA$59.99 |
| Pro monthly | `fasti_pro_monthly` | CA$13.99 |
| Pro yearly | `fasti_pro_yearly` | CA$119.99 |

**Intro offer:** every subscription should have a **7-day free trial**. The app already reads
RevenueCat's introductory-offer metadata and shows `Start 7-day free trial` only when the store
product actually reports a free intro period, so the dashboard setup is the source of truth.

**Entitlements** (RevenueCat): `Plus` and `Pro` (capitalized; the app matches case-insensitively).
**Offering:** a single **`default`** (Current) offering containing all 4 packages is enough — the
app falls back to the current offering, so you don't need per-tier offerings.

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
2. **Products:** create 4 products with the IDs in §0. For Test Store products, set a **price**
   (e.g. 6.99) — a missing price is what stalls the sheet.
3. **Entitlements:** create `Plus` and `Pro`. Attach `fasti_plus_*` to `Plus`, `fasti_pro_*` to `Pro`.
4. **Offerings:** create/confirm a `default` offering (mark **Current**) with 4 packages:
   - `$rc_monthly` → `fasti_plus_monthly` (and a Pro package → `fasti_pro_monthly`)
   - `$rc_annual` → `fasti_plus_yearly` (and Pro → `fasti_pro_yearly`)
   *(Package identifiers are free-form; the app picks by tier+interval, so any layout works as
   long as all 4 products are present in the Current offering.)*
5. Rebuild the app (`npm run build && npx cap sync ios`) and tap **Subscribe** — the Test Store
   should now resolve instantly and unlock the tier. If it still errors, read the `console.warn`
   line and cross-check the message against §5.

---

## 2. App Store Connect (real iOS purchases)

1. **Agreements, Tax, and Banking** → *Paid Apps* agreement **Active** (+ Quebec GST/QST + W-8BEN).
2. **Your app → Subscriptions → create a Subscription Group** (e.g. `Fasti Membership`).
3. In the group, create **4 auto-renewable subscriptions** with the §0 IDs:
   - `fasti_plus_monthly` (1 month), `fasti_plus_yearly` (1 year),
     `fasti_pro_monthly` (1 month), `fasti_pro_yearly` (1 year).
   - Put Plus + Pro in the **same group** with ranked levels (Pro above Plus) so users can up/downgrade.
4. For each: set **price** (CA$ base + auto-converted), a **localized display name + description**,
   a **7-day free introductory offer**, and a **review screenshot** (a paywall screenshot — reuse
   `marketing/out/`), then submit them **with the app build** (subscriptions can't be reviewed alone
   for a first release).
5. **Sandbox testing now:** Users & Access → **Sandbox → add a test Apple ID**. On the iPhone,
   sign out of the real App Store account; the purchase sheet prompts the sandbox login.
6. **RevenueCat:** create a **real iOS app** with your **App Store Connect Shared Secret** +
   **In-App Purchase Key (.p8)**; map the 4 products to the `Plus`/`Pro` entitlements; add them to
   the `default` Current offering. Copy the **`appl_…`** public SDK key.

## 3. Google Play (real Android)

1. Play Console → your app → **Monetize → Subscriptions** → create products with the §0 IDs.
   Each subscription gets a **base plan** (monthly auto-renew / yearly auto-renew) + price.
   Add a **7-day free trial offer phase** to each base plan/offer that RevenueCat exposes in the
   Current offering.
2. **Monetization setup:** link a merchant account.
3. **License testers:** Play Console → *Setup → License testing* → add your Google account for
   test purchases (no real charge).
4. **RevenueCat:** create the **Android app**, upload the **Play service-account JSON** (Pub/Sub
   RTDN for renewals), map products → `Plus`/`Pro` entitlements, add to the `default` offering.
   Copy the **`goog_…`** public SDK key.

## 4. Flip the app from Test Store → real stores

In `.env` (and your CI/build env):
```ini
VITE_REVENUECAT_IOS_KEY=appl_xxxxxxxxxxxxxxxxxxxxxxxx
VITE_REVENUECAT_ANDROID_KEY=goog_xxxxxxxxxxxxxxxxxxxxxxxx
```
In `.env.local`, turn the Test-Store override **off** (so a stray `test_` key can never ship):
```ini
VITE_REVENUECAT_ALLOW_TEST_STORE=false
```
Then rebuild: `npm run build && npx cap sync ios && npx cap sync android`.
The app enters `revenuecat` mode when the key is `appl_…`/`goog_…`. In dev builds, `test_…`
RevenueCat Test Store keys are also accepted automatically; in production they require
`VITE_REVENUECAT_ALLOW_TEST_STORE=true` so a test key cannot ship by accident. With no valid native
key it falls back to **simulated** (instant unlock) so preview never breaks.

## 5. Local Xcode / Simulator testing (before App Store Connect is live)

The repo includes `ios/App/Fasti.storekit` with all four `fasti_*` products. The shared
`App.xcscheme` wires it automatically so RevenueCat can fetch products while you develop.

**Verify in Xcode:** Product → Scheme → Edit Scheme → **Run → Options → StoreKit Configuration**
should show **Fasti.storekit**. If it says *None*, pick `Fasti.storekit` manually once.

RevenueCat dashboard must still list the **same** `fasti_*` product IDs in the Current offering.
StoreKit only supplies the Apple-side catalog locally; RevenueCat still has to know those IDs.

For zero-ASC setup you can instead use a RevenueCat **Test Store** key (`test_…`) and set
`VITE_REVENUECAT_ALLOW_TEST_STORE=true` in `.env.local`.

## 6. Troubleshooting (symptom → cause)

| What you see | Cause | Fix |
|---|---|---|
| "Error fetching offerings" / "None of the products … could be fetched" | `appl_` key but no ASC products **and** no StoreKit config in the scheme | Enable `Fasti.storekit` in the scheme (§5) **or** finish ASC + RevenueCat product mapping |
| "No package found — add these products to an Offering" | Current offering empty / wrong product IDs | Add `fasti_*` products to the **Current** offering |
| "This plan isn't available from the store yet" | Package exists but product has **no price** (not Approved / no sandbox / Test-Store price unset) | Approve the product in ASC/Play, set a price, sign into sandbox |
| "The store didn't respond" (after ~45s) | Purchase sheet couldn't load the product | Same as above; check `console.warn` for the raw error |
| Subscribe unlocks instantly with no sheet | App is in **simulated** mode | Expected when no `appl_`/`goog_` key — set real keys for real purchases |
| Spins, then nothing | (Fixed) old build without timeouts | Rebuild with current `billing.ts` |

## 7. Pre-submit billing checklist
- [ ] 4 products created with **exact** `fasti_*` IDs in ASC **and** Play **and** RevenueCat
- [ ] `Plus`/`Pro` entitlements mapped to the right products
- [ ] All 4 in the **Current** `default` offering (prices visible in RevenueCat)
- [ ] Real `appl_`/`goog_` keys in `.env`; `ALLOW_TEST_STORE=false`
- [ ] Sandbox (iOS) / license tester (Android) purchase completes end-to-end
- [ ] Restore purchases works (Settings → Restore)
- [ ] Subscriptions submitted **with** the app build (iOS first release)
