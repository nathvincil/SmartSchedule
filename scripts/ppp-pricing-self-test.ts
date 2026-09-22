import assert from "node:assert/strict";
import { pppBandForRegion, pppMonthlyEquivalent, pppPriceFor, pppProfileForRegion, pppThemePriceFor, pppUploadPackPriceForRegion } from "../src/lib/pppPricing";
import { PURCHASEABLE_THEMES, THEME_FALLBACK_PRICES } from "../src/lib/themeCatalog";

assert.equal(pppBandForRegion("CA"), "base");
assert.equal(pppBandForRegion("BR"), "access");
assert.equal(pppBandForRegion("in"), "deepAccess");
assert.equal(pppBandForRegion("MX"), "base", "PPP stays off outside the pilot countries");
assert.equal(pppBandForRegion("ZZ"), "base");
assert.equal(pppPriceFor("plus", "monthly", "BR"), "R$19.90");
assert.equal(pppPriceFor("pro", "yearly", "IN"), "CA$119.99", "Pro stays at the reference price during the pilot");
assert.equal(pppMonthlyEquivalent("plus", "BR"), "R$16.66");
assert.equal(pppPriceFor("plus", "monthly", "IN"), "₹299");
assert.equal(pppProfileForRegion("CA").adjusted, false);
assert.equal(pppProfileForRegion("BR").adjusted, true);
assert.equal(pppThemePriceFor(PURCHASEABLE_THEMES[0], "BR"), THEME_FALLBACK_PRICES[PURCHASEABLE_THEMES[0]]);
assert.equal(pppUploadPackPriceForRegion("IN"), "CA$4.99");
assert.ok(PURCHASEABLE_THEMES.every((theme) => /^CA\$[0-9]+\.[0-9]{2}$/.test(pppThemePriceFor(theme, "CA"))), "every theme has a valid base fallback price");

console.log("PPP pricing self-test passed");
