import assert from "node:assert/strict";
import { once } from "node:events";
import catalog from "../src/lib/paddleCatalog.json";

process.env.ALLOW_IN_MEMORY_QUOTA_FALLBACK = "1";
process.env.PORT = "0"; // Established server test mode: all storage stays in memory.
process.env.REVENUECAT_WEBHOOK_SECRET = "local-paddle-webhook-test";
const { app } = await import("../server");
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address() as { port: number };
const url = `http://127.0.0.1:${address.port}/api/billing/revenuecat/webhook`;
async function event(product: string, type: string, authorized = true) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(authorized ? { Authorization: "Bearer local-paddle-webhook-test" } : {}) },
    body: JSON.stringify({ event: { id: `${product}-${type}`, type, app_user_id: "paddle-webhook-test", product_id: product, transaction_id: `test-${product}`, store: "PADDLE", environment: "SANDBOX", purchased_at_ms: Date.now(), expiration_at_ms: Date.now() + 86400000 } }),
  });
  return { status: response.status, body: await response.json() };
}
try {
  const price = Object.keys(catalog.sandbox)[0];
  assert.equal((await event(price, "INITIAL_PURCHASE", false)).status, 401, "unsigned Paddle fulfillment fails closed");
  for (const [price, product] of Object.entries(catalog.sandbox).filter(([, id]) => /^fasti_(plus|pro)_/.test(id))) {
    const purchase = await event(price, "INITIAL_PURCHASE");
    assert.equal(purchase.status, 200);
    assert.equal(purchase.body.entitlementAction, "granted", `${product} grants paid server access`);
    assert.equal((await event(price, "REFUND")).body.entitlementAction, "cleared", `${product} refund clears server access`);
  }
  const upload = Object.entries(catalog.sandbox).find(([, id]) => id === "fasti_upload_pack_2")![0];
  const uploadResult = await event(upload, "NON_RENEWING_PURCHASE");
  assert.equal(uploadResult.status, 200);
  assert.equal(uploadResult.body.entitlementAction, "granted", "opaque Paddle upload price grants its credit lot");
  assert.equal((await event(upload, "NON_RENEWING_PURCHASE")).body.entitlementAction, "ignored", "replayed Paddle credit purchase never grants twice");
  assert.equal((await event(upload, "REFUND")).body.entitlementAction, "cleared", "Paddle refund removes the unconsumed credit lot");
  const theme = Object.entries(catalog.sandbox).find(([, id]) => id.startsWith("fasti_theme_"))![0];
  assert.equal((await event(theme, "REFUND")).body.entitlementAction, "ignored", "theme refund cannot revoke subscription");
  assert.equal((await event("pri_unknown", "INITIAL_PURCHASE")).body.entitlementAction, "ignored", "unknown Paddle price never grants access");
  console.log("Paddle authenticated webhook tests passed (subscriptions, refunds, idempotent credits, and unknown prices)");
} finally {
  server.close();
  server.closeAllConnections();
}
process.exit(0);
