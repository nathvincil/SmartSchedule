import { plannerModelAttemptBudgetMs } from "../lib/plannerRequestBudget";
import { aiRemainingMs, recordAiEvent, throwIfAiAborted, withAiDeadline } from "./aiExecution";

export interface AiFallbackOptions {
  attempts?: number;
  timeoutMs?: number | ((model: string) => number);
  totalTimeoutMs?: number;
}

/** Distinct providers first, bounded wall time, and no repeat of a timed-out call.
 * The same prompt/schema is used on every attempt; downstream quality gates stay in place. */
export async function withModelFallback<T>(models: string[], generate: (model: string, timeoutMs: number) => Promise<T>,
  options: AiFallbackOptions = {}): Promise<T> {
  const candidates = [...new Set(models.map(model => model.trim()).filter(Boolean))];
  if (!candidates.length) throw new Error("ai_models_required");
  const modelCap = (model: string) => Math.max(1, typeof options.timeoutMs === "function"
    ? options.timeoutMs(model) : options.timeoutMs ?? 60_000);
  const total = Math.min(options.totalTimeoutMs ?? Math.max(...candidates.map(modelCap)), aiRemainingMs());
  if (total <= 0) { throwIfAiAborted(); throw new Error("ai_budget_timeout"); }
  return withAiDeadline(async () => {
    let lastError: unknown;
    const exhausted = new Set<string>();
    const rounds = Math.max(1, Math.min(2, options.attempts ?? 1));
    for (let round = 0; round < rounds; round++) {
      const available = candidates.filter(model => !exhausted.has(model));
      for (const [index, model] of available.entries()) {
        throwIfAiAborted();
        const remaining = aiRemainingMs();
        if (remaining < 1) throw new Error("ai_budget_timeout");
        const budget = Math.min(modelCap(model), plannerModelAttemptBudgetMs(remaining, available.length - index));
        if (budget < 1) throw new Error("ai_budget_timeout");
        recordAiEvent("ai_model_attempt", { model, round: round + 1, budgetMs: budget, remainingMs: remaining });
        try {
          // Own the deadline even when the SDK ignores cancellation; late responses
          // cannot replace the winning result. runAiCall retains late-usage accounting.
          return await withAiDeadline(() => generate(model, budget), budget, "ai_candidate");
        } catch (error) {
          throwIfAiAborted();
          lastError = error;
          const timedOut = /timeout|abort/i.test(String(error));
          if (timedOut) exhausted.add(model);
          recordAiEvent("ai_model_fallback", { model, reason: timedOut ? "timeout" : "provider_or_invalid_response",
            remainingMs: aiRemainingMs() });
        }
      }
    }
    throw lastError || new Error("ai_generation_failed");
  }, total, "ai_fallback");
}
