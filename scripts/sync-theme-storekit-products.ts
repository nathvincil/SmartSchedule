import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { ACCENT_META, PURCHASEABLE_THEMES, THEME_FALLBACK_PRICES, THEME_PRODUCT_IDS, type PurchasableTheme } from "../src/lib/themeCatalog";
import { UPLOAD_PACK_PRODUCT_ID } from "../src/lib/uploadCredits";

const root = resolve(import.meta.dirname, "..");
const storeKitPaths = [
  resolve(root, "ios/Fasti.storekit"),
  resolve(root, "ios/App/Fasti.storekit"),
];
const command = process.argv[2] || "--check";

type StoreKitProduct = {
  displayPrice: string;
  familyShareable: boolean;
  internalID: string;
  localizations: Array<{ description: string; displayName: string; locale: string }>;
  productID: string;
  referenceName: string;
  type: "NonConsumable" | "Consumable";
};

function numericPrice(theme: PurchasableTheme): string {
  const amount = THEME_FALLBACK_PRICES[theme].replace(/[^0-9.]/g, "");
  if (!/^\d+\.\d{2}$/.test(amount)) throw new Error(`Invalid fallback price for ${theme}.`);
  return amount;
}

function themeProduct(theme: PurchasableTheme, index: number): StoreKitProduct {
  const meta = ACCENT_META[theme];
  return {
    displayPrice: numericPrice(theme),
    familyShareable: false,
    internalID: String(50_000_000 + index + 1),
    localizations: [{
      description: `Permanently unlock the ${meta.label} theme in Fasti.`,
      displayName: `Fasti Theme: ${meta.label}`,
      locale: "en_CA",
    }],
    productID: THEME_PRODUCT_IDS[theme],
    referenceName: `Fasti Theme ${meta.label}`,
    type: "NonConsumable",
  };
}

function uploadPackProduct(): StoreKitProduct {
  return {
    displayPrice: "4.99",
    familyShareable: false,
    internalID: "60_000_001",
    localizations: [{
      description: "Get two extra schedule uploads in Fasti. Upload credits never expire.",
      displayName: "Fasti Upload Pack: 2",
      locale: "en_CA",
    }],
    productID: UPLOAD_PACK_PRODUCT_ID,
    referenceName: "Fasti Upload Pack 2",
    type: "Consumable",
  };
}

function expectedThemeProducts(): StoreKitProduct[] {
  return PURCHASEABLE_THEMES.map(themeProduct);
}

function expectedProducts(): StoreKitProduct[] {
  return [uploadPackProduct(), ...expectedThemeProducts()];
}

function readStoreKit(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

function syncStoreKit(path: string): void {
  const config = readStoreKit(path);
  const products = Array.isArray(config.products) ? config.products as Array<Record<string, unknown>> : [];
  const nonThemeProducts = products.filter((product) => !String(product.productID || "").startsWith("fasti_theme_") && !String(product.productID || "").startsWith("fasti_upload_pack_"));
  config.products = [...nonThemeProducts, ...expectedProducts()];
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
}

function checkStoreKit(path: string): void {
  const config = readStoreKit(path);
  const products = Array.isArray(config.products) ? config.products as Array<Record<string, unknown>> : [];
  const themeProducts = products.filter((product) => String(product.productID || "").startsWith("fasti_theme_"));
  const expected = expectedThemeProducts();
  const byId = new Map(themeProducts.map((product) => [String(product.productID), product]));

  if (themeProducts.length !== expected.length || byId.size !== expected.length) {
    throw new Error(`${path} must contain exactly ${expected.length} distinct Fasti theme products; found ${themeProducts.length}.`);
  }

  for (const product of expected) {
    const actual = byId.get(product.productID);
    if (!actual) throw new Error(`${path} is missing ${product.productID}.`);
    if (actual.type !== "NonConsumable") throw new Error(`${product.productID} must be a NonConsumable product.`);
    if (String(actual.displayPrice) !== product.displayPrice) throw new Error(`${product.productID} price must be ${product.displayPrice}.`);
    if (actual.familyShareable !== false) throw new Error(`${product.productID} must not be family-shareable.`);
  }

  const uploadPack = products.find((product) => String(product.productID || "") === UPLOAD_PACK_PRODUCT_ID);
  if (!uploadPack) throw new Error(`${path} is missing ${UPLOAD_PACK_PRODUCT_ID}.`);
  if (uploadPack.type !== "Consumable") throw new Error(`${UPLOAD_PACK_PRODUCT_ID} must be a Consumable product.`);
  if (String(uploadPack.displayPrice) !== "4.99") throw new Error(`${UPLOAD_PACK_PRODUCT_ID} price must be 4.99.`);
  if (uploadPack.familyShareable !== false) throw new Error(`${UPLOAD_PACK_PRODUCT_ID} must not be family-shareable.`);
}

function markdownCatalog(): string {
  return [
    "| Theme | Product ID | CAD price |",
    "| --- | --- | ---: |",
    `| Upload pack (2) | \`${UPLOAD_PACK_PRODUCT_ID}\` | CA$4.99 |`,
    ...PURCHASEABLE_THEMES.map((theme) => `| ${ACCENT_META[theme].label} | \`${THEME_PRODUCT_IDS[theme]}\` | ${THEME_FALLBACK_PRICES[theme]} |`),
  ].join("\n");
}

if (command === "--write") {
  for (const path of storeKitPaths) syncStoreKit(path);
  console.log(`Synced ${PURCHASEABLE_THEMES.length} Fasti theme products to both StoreKit catalogs.`);
} else if (command === "--check") {
  for (const path of storeKitPaths) checkStoreKit(path);
  console.log(`Verified ${PURCHASEABLE_THEMES.length} Fasti theme products in both StoreKit catalogs.`);
} else if (command === "--markdown") {
  console.log(markdownCatalog());
} else {
  throw new Error("Use --write, --check, or --markdown.");
}
