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
