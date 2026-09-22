/** Retries one authenticated request after a successful token refresh.
 * The caller owns request construction so the second attempt can rebuild headers. */
export async function retryUnauthorizedOnce(
  request: (forceRefreshAuth: boolean) => Promise<Response>,
  refresh: () => Promise<boolean>,
): Promise<Response> {
  const first = await request(false);
  if (first.status !== 401 || !(await refresh())) return first;
  return request(true);
}

/** Avoid background read loops after a refresh has already failed. Bounded so
 * an externally repaired session can recover without restarting the app. */
export function createAuthReadBackoff(now = Date.now, cooldownMs = 60_000) {
  let failedUid = "";
  let retryAt = 0;
  return {
    allows(uid: string) { return uid !== failedUid || now() >= retryAt; },
    failed(uid: string) { failedUid = uid; retryAt = now() + cooldownMs; },
    clear(uid: string) { if (uid === failedUid) { failedUid = ""; retryAt = 0; } },
  };
}
