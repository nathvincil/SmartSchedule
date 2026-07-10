import assert from "node:assert/strict";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const { clientErrorFingerprint, saveClientError, listClientErrors } = await import("../server.ts");

// Fingerprint is stable for the same bug, distinct for a different one.
{
  const a = clientErrorFingerprint("Maximum update depth exceeded", "    at HomeScreen (HomeScreen.tsx:10)\n    at App");
  const b = clientErrorFingerprint("Maximum update depth exceeded", "    at HomeScreen (HomeScreen.tsx:10)\n    at App");
  const c = clientErrorFingerprint("Maximum update depth exceeded", "    at ChatScreen (ChatScreen.tsx:5)\n    at App");
  assert.equal(a, b, "same message + same first component -> same fingerprint");
  assert.notEqual(a, c, "different component in the stack -> different fingerprint");
}

// Saving stores the entry and it round-trips through listClientErrors.
{
  const fp = clientErrorFingerprint(`unique test error ${Date.now()}`, "    at TestComponent (Test.tsx:1)");
  const saved = await saveClientError({
    message: "unique test error",
    stack: "Error: unique test error\n    at TestComponent",
    componentStack: "    at TestComponent (Test.tsx:1)",
    label: "test",
    createdAt: new Date().toISOString(),
    installHash: "abc123",
    tier: "free",
    appVersion: "1.6.2",
    platform: "test-agent",
    page: "/home",
    fingerprint: fp,
  });
  assert.ok(saved, "a fresh fingerprint is saved, not deduped");
  assert.equal(saved!.message, "unique test error");
  const entries = await listClientErrors(500);
  assert.ok(entries.some((e) => e.id === saved!.id), "saved entry appears in the list");
}

// The SAME fingerprint reported again within the window is deduped (a crash loop
// retried by the user must not flood storage with the identical report).
{
  const fp = clientErrorFingerprint(`dedupe test ${Date.now()}`, "    at LoopyComponent (Loopy.tsx:1)");
  const first = await saveClientError({
    message: "dedupe test", stack: "", componentStack: "    at LoopyComponent (Loopy.tsx:1)", label: "test",
    createdAt: new Date().toISOString(), installHash: "abc123", tier: "free", appVersion: "1.6.2", platform: "test-agent", page: "/home", fingerprint: fp,
  });
  const second = await saveClientError({
    message: "dedupe test", stack: "", componentStack: "    at LoopyComponent (Loopy.tsx:1)", label: "test",
    createdAt: new Date().toISOString(), installHash: "abc123", tier: "free", appVersion: "1.6.2", platform: "test-agent", page: "/home", fingerprint: fp,
  });
  assert.ok(first, "first report of a fingerprint is saved");
  assert.equal(second, null, "an immediate repeat of the same fingerprint is deduped, not double-stored");
}

console.log("client error self-test passed");
process.exit(0);
