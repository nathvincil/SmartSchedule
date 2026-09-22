export type SubscriptionOutcomeEvent = {
  id: string; userIds: string[]; transaction: string; type: string; environment: string;
  at: number; purchasedAt: number; expiresAt: number | null; period: string; trialConversion: boolean;
  cancelReason: string; price: number | null;
};
export function buildSubscriptionOutcomes(input: SubscriptionOutcomeEvent[], since: number, now: number, excluded = new Set<string>()) {
  const all = [...new Map(input.map((event) => [event.id, event])).values()].filter((event) => event.environment === "PRODUCTION" && Number.isFinite(event.at) && event.at <= now).sort((a, b) => b.at - a.at);
  // Exclusion follows every known alias, not just the current RevenueCat ID.
  const blocked = new Set(excluded);
  let changed = true;
  while (changed) { changed = false; for (const event of all) if (event.userIds.some((id) => blocked.has(id))) for (const id of event.userIds) if (!blocked.has(id)) { blocked.add(id); changed = true; } }
  const events = all.filter((event) => !event.userIds.some((id) => blocked.has(id)));
  const transactions = new Map<string, SubscriptionOutcomeEvent[]>();
  for (const event of events) {
    if (!event.transaction) continue;
    if (!transactions.has(event.transaction)) transactions.set(event.transaction, []);
    transactions.get(event.transaction)!.push(event);
  }
  const trials = events.filter((event) => event.type === "INITIAL_PURCHASE" && event.period === "TRIAL" && event.purchasedAt >= since && event.purchasedAt <= now);
  const uniqueTrials = [...new Map(trials.filter((event) => event.transaction).map((event) => [event.transaction, event])).values()];
  let matured = 0, converted = 0, earlyCancelled = 0;
  for (const trial of uniqueTrials) {
    const followup = (transactions.get(trial.transaction) || []).filter((event) => event.at >= trial.purchasedAt);
    // Extensions change the observation window. A 48h buffer avoids classifying
    // billing retry/webhook delivery delay as an immediate conversion failure.
    const extended = followup.filter((event) => event.type === "SUBSCRIPTION_EXTENDED" && event.period === "TRIAL").map((event) => event.expiresAt || 0);
    const expiry = Math.max(trial.expiresAt || 0, ...extended);
    if (expiry && now >= expiry + 2 * 86400000) {
      matured++;
      if (followup.some((event) => event.type === "RENEWAL" && event.trialConversion && (event.price ?? 0) > 0)) converted++;
    }
    if (followup.some((event) => event.type === "CANCELLATION" && event.cancelReason === "UNSUBSCRIBE" && event.at - trial.purchasedAt < 86400000)) earlyCancelled++;
  }
  const refundEvents = events.filter((event) => event.at >= since && (["REFUND", "CHARGEBACK", "SUBSCRIPTION_REVOKED"].includes(event.type) || event.type === "CANCELLATION" && event.cancelReason === "CUSTOMER_SUPPORT"));
  return { productionEvents: events.length, observedFrom: events.length ? Math.min(...events.map((event) => event.at)) : null, trials: uniqueTrials.length, missingTrialIdentity: trials.filter((trial) => !trial.transaction).length, maturedTrials: matured, convertedTrials: converted, pendingTrials: uniqueTrials.length - matured, trialConversionRate: matured ? converted / matured : null, trialCancelledWithin24h: earlyCancelled, refundOrRevocationEvents: refundEvents.length };
}
