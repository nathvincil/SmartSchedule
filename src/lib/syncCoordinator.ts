import { syncLog } from "./syncDebug";

let tail: Promise<void> = Promise.resolve();

/**
 * Reliability gate for event reconciliation.
 *
 * Local edits may happen anytime, but cloud and device-calendar sync are both
 * bulk reconcilers. Letting them mutate `events` concurrently is how a cleaned
 * calendar copy can be overwritten by a stale cloud snapshot (or vice versa).
 * Queue those reconcilers so every layer sees one settled event graph.
 */
export async function runSyncTransaction<T>(label: string, work: () => Promise<T> | T): Promise<T> {
  const previous = tail;
  let release: () => void = () => {};
  tail = new Promise<void>((resolve) => { release = resolve; });
  await previous.catch(() => {});
  syncLog("sync.tx.start", { label });
  try {
    return await work();
  } finally {
    syncLog("sync.tx.done", { label });
    release();
  }
}
