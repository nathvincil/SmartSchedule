import assert from "node:assert/strict";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const { registerPushToken, unregisterPushToken, pushTokensForUid, sendPushToUid } = await import("../server.ts");

const uid = `test-uid-${Date.now()}`;
const token = `test-token-${Date.now()}-${Math.random().toString(36).slice(2)}`;

// Register, then look it up.
{
  const res = await registerPushToken(uid, { token, platform: "ios" });
  assert.equal(res.status, 200, "registering a token succeeds");
  const tokens = await pushTokensForUid(uid);
  assert.ok(tokens.includes(token), "the registered token is returned for that uid");
}

// Re-registering the same token (e.g. app relaunch) doesn't duplicate it.
{
  await registerPushToken(uid, { token, platform: "ios" });
  const tokens = await pushTokensForUid(uid);
  assert.equal(tokens.filter((t) => t === token).length, 1, "re-registering the same token does not duplicate it");
}

// A request with no token is rejected, not silently accepted.
{
  const res = await registerPushToken(uid, {});
  assert.equal(res.status, 400, "registering without a token is rejected");
}

// sendPushToUid never throws, even with no real FCM credentials configured in
// this test environment — a misconfigured/unavailable push backend must never
// take down the route that triggered it (chat send, propose, planner, etc.).
{
  await assert.doesNotReject(async () => {
    await sendPushToUid(uid, { title: "Test", body: "hello" });
  }, "sendPushToUid degrades gracefully instead of throwing when FCM isn't reachable/configured");
}

// A uid with no registered tokens is a silent no-op, not an error.
{
  await assert.doesNotReject(async () => {
    await sendPushToUid(`no-such-uid-${Date.now()}`, { title: "Test", body: "hello" });
  });
}

// Unregister removes it.
{
  const res = await unregisterPushToken({ token });
  assert.equal(res.status, 200);
  const tokens = await pushTokensForUid(uid);
  assert.ok(!tokens.includes(token), "unregistering removes the token from lookup");
}

// Unregistering a token that was never registered is a harmless no-op.
{
  const res = await unregisterPushToken({ token: "never-registered-token" });
  assert.equal(res.status, 200, "unregistering an unknown token does not error");
}

console.log("push notify self-test passed");
process.exit(0);
