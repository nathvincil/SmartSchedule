import assert from "node:assert/strict";
import { retryUnauthorizedOnce } from "../src/lib/authRetry";

function response(status: number): Response {
  return new Response(null, { status });
}

{
  const calls: boolean[] = [];
  let refreshes = 0;
  const result = await retryUnauthorizedOnce(
    async (forceRefresh) => {
      calls.push(forceRefresh);
      return response(calls.length === 1 ? 401 : 200);
    },
    async () => { refreshes += 1; return true; },
  );
  assert.equal(result.status, 200, "a renewed Firebase session retries the People request successfully");
  assert.deepEqual(calls, [false, true], "the retry forces a fresh bearer token exactly once");
  assert.equal(refreshes, 1, "one 401 performs one refresh");
}

{
  let calls = 0;
  const result = await retryUnauthorizedOnce(
    async () => { calls += 1; return response(401); },
    async () => false,
  );
  assert.equal(result.status, 401, "an unrecoverable session stays an auth error for the UI to surface");
  assert.equal(calls, 1, "a failed token refresh never loops");
}

{
  let refreshes = 0;
  const result = await retryUnauthorizedOnce(
    async () => response(404),
    async () => { refreshes += 1; return true; },
  );
  assert.equal(result.status, 404, "real not-found responses are preserved");
  assert.equal(refreshes, 0, "non-auth failures never refresh or retry");
}

console.log("people auth retry self-test passed");
