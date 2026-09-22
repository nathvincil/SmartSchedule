/** Coalesce reads only within one account and invalidation generation. A read
 * overtaken by a mutation joins the fresh read; it never publishes old data. */
export function createAccountRefresh<T>(
  account: () => string,
  read: (uid: string) => Promise<T>,
  publish: (data: T, uid: string) => void,
  freshMs = 1_000,
) {
  let uid = account();
  let generation = 0;
  let cached: { data: T; at: number } | null = null;
  let pending: { generation: number; promise: Promise<T> } | null = null;
  const invalidate = () => { generation++; cached = null; };
  const syncAccount = () => {
    if (uid !== account()) { uid = account(); invalidate(); }
  };
  const get = (): Promise<T> => {
    syncAccount();
    if (!uid) return Promise.reject(new Error("Sign in before refreshing account data"));
    if (cached && Date.now() - cached.at < freshMs) return Promise.resolve(cached.data);
    if (pending?.generation === generation) return pending.promise;
    const startedUid = uid;
    const startedGeneration = generation;
    const promise = Promise.resolve().then(() => {
      syncAccount();
      if (uid !== startedUid) throw new Error("Account changed during refresh");
      return read(startedUid);
    }).then((data) => {
      syncAccount();
      if (uid !== startedUid) throw new Error("Account changed during refresh");
      if (generation !== startedGeneration) return get();
      cached = { data, at: Date.now() };
      publish(data, uid);
      return data;
    }).finally(() => {
      if (pending?.promise === promise) pending = null;
    });
    pending = { generation, promise };
    return promise;
  };
  return {
    get,
    invalidate,
    peek: () => { syncAccount(); return cached?.data || null; },
    prime: (data: T, at = Date.now()) => { syncAccount(); cached = { data, at }; },
  };
}
