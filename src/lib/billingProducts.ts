import paddleCatalog from "./paddleCatalog.json";

// Paddle prices are opaque IDs. Use the same verified mapping for package
// selection, restored purchases, refunds, and server-side fulfillment.
const paddleProducts: Record<string, string> = { ...paddleCatalog.production, ...paddleCatalog.sandbox };
export const PADDLE_SANDBOX_PUBLIC_KEY = "pdl_LrXxkkufgVupRkDOAfmFXaVBEseD";

export function canonicalBillingProductId(value: unknown): string {
  const id = String(value || "").trim();
  return Object.hasOwn(paddleProducts, id) ? paddleProducts[id] : id;
}

export function validWebBillingKey(key: string | undefined, allowSandbox: boolean, environment?: string): boolean {
  if (!key) return false;
  if (/^rcb_(?!sb_)[A-Za-z0-9]+$/.test(key)) return true;
  if (/^rcb_sb_[A-Za-z0-9]+$/.test(key)) return allowSandbox;
  if (!/^pdl_[A-Za-z0-9]+$/.test(key)) return false;
  if (key === PADDLE_SANDBOX_PUBLIC_KEY || environment === "sandbox") return allowSandbox && environment === "sandbox";
  return environment === "production";
}
