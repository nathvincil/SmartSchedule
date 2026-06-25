import { ApiError, getExtractJob, isQuotaError, type ExtractJob } from "./ai";

export const EXTRACT_JOB_POLL_MS = 2500;
// Poll quickly during the window where most extractions finish so a fast result
// surfaces in ~1s instead of waiting out a full 2.5s tick, then back off to keep
// the connection light on long jobs.
export const EXTRACT_JOB_FAST_POLL_MS = 800;
export const EXTRACT_JOB_FAST_POLL_WINDOW_MS = 20_000;
export const EXTRACT_JOB_MAX_WAIT_MS = 45 * 60 * 1000;

export class ImportCancelledError extends Error {
  constructor() {
    super("import cancelled");
    this.name = "ImportCancelledError";
  }
}

export function isImportCancelledError(error: unknown): error is ImportCancelledError {
  return error instanceof ImportCancelledError || (error instanceof Error && error.name === "ImportCancelledError");
}

export const sleep = (ms: number, shouldCancel?: () => boolean) => new Promise<void>((resolve, reject) => {
  const startedAt = Date.now();
  const tick = () => {
    if (shouldCancel?.()) {
      reject(new ImportCancelledError());
      return;
    }
    const remaining = ms - (Date.now() - startedAt);
    if (remaining <= 0) {
      resolve();
      return;
    }
    globalThis.setTimeout(tick, Math.min(remaining, 300));
  };
  tick();
});

export function shouldKeepPollingExtractJob(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  if (error.status === 408 || error.status === 425 || error.status === 429) return true;
  return error.status >= 500;
}

export async function waitForExtractJob(
  serverJobId: string,
  opts?: {
    isCancelled?: () => boolean;
    getJob?: (id: string) => Promise<ExtractJob>;
    sleepFn?: typeof sleep;
    maxWaitMs?: number;
    now?: () => number;
  },
): Promise<ExtractJob> {
  const startedAt = opts?.now?.() ?? Date.now();
  const now = opts?.now ?? (() => Date.now());
  const getJob = opts?.getJob ?? getExtractJob;
  const sleepFn = opts?.sleepFn ?? sleep;
  const maxWaitMs = opts?.maxWaitMs ?? EXTRACT_JOB_MAX_WAIT_MS;
  let lastError: unknown = null;
  while (now() - startedAt < maxWaitMs) {
    if (opts?.isCancelled?.()) throw new ImportCancelledError();
    try {
      const job = await getJob(serverJobId);
      if (job.status !== "processing") return job;
      lastError = null;
      const elapsed = now() - startedAt;
      await sleepFn(elapsed < EXTRACT_JOB_FAST_POLL_WINDOW_MS ? EXTRACT_JOB_FAST_POLL_MS : EXTRACT_JOB_POLL_MS, opts?.isCancelled);
    } catch (error) {
      if (isImportCancelledError(error) || !shouldKeepPollingExtractJob(error)) throw error;
      // The durable server job keeps running through network changes and app
      // backgrounding. Keep reconnecting instead of turning a brief outage into
      // a failed import while the worker still owns the job.
      lastError = error;
      await sleepFn(5000, opts?.isCancelled);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("extract job timed out");
}

export function importSourceForMessage(input: { source: "file" | "text" | "server" }, jobSource?: "file" | "text"): "file" | "text" {
  if (input.source === "file" || input.source === "text") return input.source;
  return jobSource || "file";
}

export function importErrorMessageKey(error: unknown, source: "file" | "text"): string {
  if (isQuotaError(error, "uploads") || (error instanceof Error && error.message === "quota_exceeded")) return "limit.uploadsTitle";
  if (error instanceof ApiError) {
    if (error.status === 413) return "import.errTooLarge";
    if (error.status === 401 || error.status === 403) return "import.errAuth";
    if (error.status === 404 || error.code === "job_not_found") return "import.errExpired";
    if (error.status >= 500) return "import.errServer";
    if (error.status === 429) return "import.errBusy";
    return source === "file" ? "import.errRead" : "import.errParse";
  }
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    if (message.includes("timed out") || message.includes("timeout") || error.name === "AbortError") return "import.errTimeout";
    if (message.includes("network") || message.includes("failed to fetch")) return "import.errOffline";
  }
  try {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return "import.errOffline";
  } catch {
    /* navigator may be unavailable in tests */
  }
  return source === "file" ? "import.errRead" : "import.errParse";
}
