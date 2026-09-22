/** Summarize structured logs; late usage replaces the timeout record for the
 * same call. Unknown charges remain explicit instead of disappearing as $0. */
export function summarizeAiUsage(events: Record<string, any>[]) {
  const calls = new Map<string, Record<string, any>>();
  for (const raw of events) {
    const e = raw.jsonPayload || raw;
    if (e.kind !== "ai_usage" || !e.callId) continue;
    const previous = calls.get(e.callId);
    if (!previous || previous.phase !== "late_response" || e.phase === "late_response") calls.set(e.callId, e);
  }
  const groups = new Map<string, { operation: string; model: string; environment: string; actorType: string;
    calls: number; unknownUsage: number; unpricedCalls: number; failedOrTimedOut: number;
    inputTokens: number; outputTokens: number; reasoningTokens: number; cachedInputTokens: number; estimatedTokenCostUsd: number }>();
  for (const e of calls.values()) {
    const scope = { operation: e.operation || "unknown", model: e.model || "unknown",
      environment: e.environment || "unknown", actorType: e.actorType || "unknown" };
    const key = JSON.stringify(scope);
    const row = groups.get(key) || { ...scope, calls: 0, unknownUsage: 0, unpricedCalls: 0,
      failedOrTimedOut: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedInputTokens: 0, estimatedTokenCostUsd: 0 };
    row.calls++;
    if (!e.usageKnown) row.unknownUsage++;
    if (e.outcome !== "success") row.failedOrTimedOut++;
    if (typeof e.estimatedTokenCostUsd === "number" && Number.isFinite(e.estimatedTokenCostUsd)) row.estimatedTokenCostUsd += e.estimatedTokenCostUsd;
    else row.unpricedCalls++;
    for (const field of ["inputTokens", "outputTokens", "reasoningTokens", "cachedInputTokens"] as const) {
      if (typeof e.usage?.[field] === "number" && Number.isFinite(e.usage[field])) row[field] += e.usage[field];
    }
    groups.set(key, row);
  }
  return { calls: calls.size, note: "USD token estimates only; unknown/unpriced calls, provider tools, storage, FX, taxes and account credits are not included. Reconcile with Cloud Billing.",
    groups: [...groups.values()].sort((a, b) => b.estimatedTokenCostUsd - a.estimatedTokenCostUsd) };
}
