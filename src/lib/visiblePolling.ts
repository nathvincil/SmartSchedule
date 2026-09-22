/** A sequential, foreground-only safety net. Realtime triggers are coalesced,
 * including one trailing refresh when activity arrives during a request. */
export function startVisiblePolling(
  refresh: () => Promise<boolean | void>,
  options: { minMs: number; maxMs: number; delay?: () => number; immediate?: boolean },
) {
  let stopped = false;
  let running = false;
  let queued = false;
  let delay = options.minMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";
  const schedule = () => {
    clearTimeout(timer);
    if (!stopped && visible()) timer = setTimeout(() => void run(), options.delay?.() ?? delay);
  };
  const run = async () => {
    clearTimeout(timer);
    if (stopped || !visible()) return;
    if (running) { queued = true; return; }
    running = true;
    try {
      const changed = await refresh();
      delay = changed ? options.minMs : Math.min(options.maxMs, delay * 2);
    } catch {
      delay = Math.min(options.maxMs, delay * 2);
    } finally {
      running = false;
      if (queued && !stopped && visible()) { queued = false; void run(); }
      else { queued = false; schedule(); }
    }
  };
  const onVisibility = () => {
    clearTimeout(timer);
    if (visible()) { delay = options.minMs; void run(); }
  };
  document.addEventListener("visibilitychange", onVisibility);
  if (options.immediate !== false) void run();
  else schedule();
  return {
    trigger: () => { delay = options.minMs; void run(); },
    stop: () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisibility); },
  };
}
