import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";

type Context = { signal?: AbortSignal; deadlineAt?: number; requestId: string; operation: string | (() => string); subject?: string;
  actorType?: "internal_test" | "user" | "unknown"; stage?: string; counters: { calls: number } };
const context = new AsyncLocalStorage<Context>();

export function withAiContext<T>(operation: Context["operation"], subject: string | undefined, work: () => T,
  actorType?: Context["actorType"]): T {
  const previous = context.getStore();
  return context.run({ ...previous, requestId: previous?.requestId || randomUUID(), operation,
    counters: previous?.counters || { calls: 0 }, actorType: actorType || previous?.actorType,
    subject: subject ? createHash("sha256").update(subject).digest("hex").slice(0, 24) : previous?.subject }, work);
}

export function withAiStage<T>(stage: string, work: () => T): T {
  const previous = context.getStore();
  if (!previous) return withAiContext("background", undefined, () => withAiStage(stage, work));
  return context.run({ ...previous, stage }, work);
}

/** Numeric allowlist: never serialize provider metadata wholesale. */
export function normalizedAiUsage(value: any) {
  const count = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
  if (!value || typeof value !== "object") return null;
  return {
    inputTokens: count(value.promptTokenCount),
    outputTokens: count(value.candidatesTokenCount),
    reasoningTokens: count(value.thoughtsTokenCount),
    cachedInputTokens: count(value.cachedContentTokenCount),
    toolInputTokens: count(value.toolUsePromptTokenCount),
    totalTokens: count(value.totalTokenCount),
    inputModalities: Array.isArray(value.promptTokensDetails) ? Object.fromEntries(
      value.promptTokensDetails.filter((part: any) => ["TEXT", "IMAGE", "AUDIO", "VIDEO"].includes(part?.modality)
        && count(part?.tokenCount) !== null).map((part: any) => [part.modality, part.tokenCount]),
    ) as Record<string, number> : null,
  };
}

/** USD estimate for known standard Gemini rates, NOT the Cloud invoice. Includes
 * reasoning, discounts cached input, and never calls missing usage zero spend.
 * Excludes provider tools, cache storage, taxes, FX and account-specific credits. */
export function estimateAiTokenCost(model: string, usage: ReturnType<typeof normalizedAiUsage>, at: Date, location = "us") {
  const id = model.split("/").at(-1);
  const promo = at.toISOString().slice(0, 10) <= "2026-12-31";
  const rates: Record<string, [number, number, number]> = {
    "gemini-3.6-flash": promo ? [0.75, 3.75, 0.075] : [1.5, 7.5, 0.15],
    "gemini-3.8-flash": promo ? [0.75, 3.75, 0.075] : [1.5, 7.5, 0.15],
    "gemini-3.7-flash": promo ? [0.75, 3.75, 0.075] : [1.5, 7.5, 0.15],
    "gemini-3.5-flash": [1.5, 9, 0.15],
    "gemini-3.5-flash-lite": [0.3, 2.5, 0.03],
    "gemini-3.1-flash-lite": [0.25, 1.5, 0.025],
  };
  const rate = rates[id || ""];
  if (!rate || !usage || usage.inputTokens === null || usage.outputTokens === null) return null;
  const cached = Math.min(usage.cachedInputTokens || 0, usage.inputTokens);
  const audio = usage.inputModalities?.AUDIO || 0;
  if (id === "gemini-3.1-flash-lite" && (!usage.inputModalities || (audio > 0 && cached > 0))) return null;
  const premium = location === "global" ? 1 : 1.1;
  return ((usage.inputTokens - cached) * rate[0] + cached * rate[2]
    + (id === "gemini-3.1-flash-lite" ? audio * 0.25 : 0)
    + (usage.outputTokens + (usage.reasoningTokens || 0)) * rate[1]) * premium / 1_000_000;
}

let telemetryLocation = "us";
const telemetryObservers = new Set<(event: Record<string, any>) => void>();
export function observeAiTelemetry(observer: (event: Record<string, any>) => void) {
  telemetryObservers.add(observer);
  return () => { telemetryObservers.delete(observer); };
}
export function configureAiTelemetry(location: string) { telemetryLocation = location; }
export function recordAiEvent(kind: string, details: Record<string, unknown>) {
  const ctx = context.getStore();
  const event = { ...details, kind, service: "fasti", schemaVersion: 2,
    timestamp: new Date().toISOString(), requestId: ctx?.requestId,
    operation: typeof ctx?.operation === "function" ? ctx.operation() : ctx?.operation || "background",
    subject: ctx?.subject, actorType: ctx?.actorType || (process.env.K_SERVICE ? "unknown" : "internal_test"),
    stage: ctx?.stage, environment: process.env.K_SERVICE ? "deployed" : "local_test",
    revision: process.env.K_REVISION || "local", location: telemetryLocation };
  console.info(JSON.stringify(event));
  for (const observer of telemetryObservers) { try { observer(event); } catch { /* diagnostics must not break requests */ } }
}

export function aiSignal(): AbortSignal | undefined { return context.getStore()?.signal; }
export function throwIfAiAborted() { aiSignal()?.throwIfAborted(); }
export function aiRemainingMs(): number {
  return Math.max(0, (context.getStore()?.deadlineAt ?? Infinity) - Date.now());
}

/** Scope cancellation to a speculative branch without cancelling its siblings. */
export function withAiSignal<T>(signal: AbortSignal, work: () => T): T {
  const previous = context.getStore();
  if (!previous) return withAiContext("background", undefined, () => withAiSignal(signal, work));
  return context.run({ ...previous, signal: previous.signal ? AbortSignal.any([previous.signal, signal]) : signal }, work);
}

/** A deadline owns the entire retry tree, not just the promise observed by HTTP.
 * Aborting transport does NOT guarantee provider-side cancellation or a refund. */
export async function withAiDeadline<T>(work: () => Promise<T>, timeoutMs: number, label: string): Promise<T> {
  const controller = new AbortController();
  const parent = aiSignal();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  signal.throwIfAborted();
  let rejectAbort!: (reason: unknown) => void;
  const cancelled = new Promise<never>((_, reject) => { rejectAbort = reject; });
  const onAbort = () => rejectAbort(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error(`${label}_timeout`)), timeoutMs);
  const previous = context.getStore() || { requestId: randomUUID(), operation: label, counters: { calls: 0 } };
  try {
    const deadlineAt = Math.min(previous.deadlineAt ?? Infinity, Date.now() + timeoutMs);
    return await context.run({ ...previous, signal, deadlineAt }, () => Promise.race([Promise.resolve().then(work), cancelled]));
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}

export async function runAiCall<T extends { usageMetadata?: unknown }>(
  args: any, timeoutMs: number, generate: (args: any) => Promise<T>,
): Promise<T> {
  if (!context.getStore()) return withAiContext("background", undefined, () => runAiCall(args, timeoutMs, generate));
  throwIfAiAborted();
  const startedAt = Date.now();
  const ctx = context.getStore();
  const callId = randomUUID();
  const attempt = ctx ? ++ctx.counters.calls : 1;
  let response: T | undefined;
  let outcome = "error";
  let recorded = false;
  const emit = (phase: "finished" | "late_response") => {
    const usage = normalizedAiUsage(response?.usageMetadata);
    recordAiEvent("ai_usage", { callId, attempt, phase, model: args.model, outcome,
      elapsedMs: Date.now() - startedAt, usage,
      estimatedTokenCostUsd: estimateAiTokenCost(String(args.model), usage, new Date(startedAt), telemetryLocation),
      pricingVersion: "google-standard-2026-09-14", usageKnown: usage?.inputTokens != null && usage?.outputTokens != null });
  };
  try {
    response = await withAiDeadline(async () => {
      throwIfAiAborted();
      const result = await generate({ ...args, config: { ...args.config, abortSignal: aiSignal() } });
      // Aborting transport doesn't guarantee the provider stopped billing. A
      // late response supersedes the unknown-usage record by the SAME callId.
      response = result;
      if (recorded) emit("late_response");
      return result;
    }, timeoutMs, "ai_generate_content");
    outcome = "success";
    return response;
  } catch (error) {
    outcome = /abort|timeout/i.test(String(error)) ? "cancelled_usage_unknown" : "error_usage_unknown";
    throw error;
  } finally {
    recorded = true;
    emit("finished");
  }
}

export function stableAiKey(scope: string, input: unknown): string {
  const canonical = (value: any): any => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
  return createHash("sha256").update(JSON.stringify([scope, canonical(input)])).digest("hex");
}

/** Bounded, short-lived per-process replay cache. No cross-account reuse; only
 * caller-validated results are admitted. In-flight joins survive HTTP retries. */
export class AiResultCache {
  private entries = new Map<string, { expires: number; value: unknown; bytes: number }>();
  private flights = new Map<string, Promise<unknown>>();
  private bytes = 0;
  constructor(private maxBytes = 16 * 1024 * 1024, private maxEntries = 128) {}
  async run<T>(key: string, ttlMs: number, work: () => Promise<T>, valid: (value: T) => boolean): Promise<{ value: T; reused: boolean }> {
    for (const [k, entry] of this.entries) if (entry.expires <= Date.now()) { this.bytes -= entry.bytes; this.entries.delete(k); }
    const hit = this.entries.get(key);
    if (hit) return { value: structuredClone(hit.value) as T, reused: true };
    const pending = this.flights.get(key);
    if (pending) return { value: structuredClone(await pending) as T, reused: true };
    const promise = Promise.resolve().then(work);
    this.flights.set(key, promise);
    try {
      const value = await promise;
      if (valid(value)) {
        const bytes = Buffer.byteLength(JSON.stringify(value));
        if (bytes <= this.maxBytes) {
          while (this.entries.size && (this.bytes + bytes > this.maxBytes || this.entries.size >= this.maxEntries)) {
            const first = this.entries.keys().next().value!;
            this.bytes -= this.entries.get(first)!.bytes; this.entries.delete(first);
          }
          this.entries.set(key, { value: structuredClone(value), expires: Date.now() + ttlMs, bytes });
          this.bytes += bytes;
        }
      }
      return { value, reused: false };
    } finally { if (this.flights.get(key) === promise) this.flights.delete(key); }
  }
}
