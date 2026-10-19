export type PurchasedCreditLot = { purchaseId: string; remaining: number };

export function normalizePurchasedCreditLots(value: unknown, purchasedRemaining: number): PurchasedCreditLot[] {
  if (!Array.isArray(value)) return [];
  let available = Math.max(0, Math.floor(purchasedRemaining));
  const lots: PurchasedCreditLot[] = [];
  for (const item of value) {
    const purchaseId = typeof item?.purchaseId === "string" ? item.purchaseId.slice(0, 120) : "";
    const remaining = Math.min(available, Math.max(0, Math.floor(Number(item?.remaining) || 0)));
    if (purchaseId) {
      lots.push({ purchaseId, remaining });
      available -= remaining;
    }
  }
  return lots;
}

export function consumePurchasedCredit(balance: { purchasedRemaining: number; purchasedLots: PurchasedCreditLot[] }): string | null {
  if (balance.purchasedRemaining <= 0) return null;
  const tracked = balance.purchasedLots.reduce((sum, lot) => sum + lot.remaining, 0);
  // Older balances have no per-pack records. Consume those credits first so a
  // later refund cannot take credits from a newer, independently tracked pack.
  if (balance.purchasedRemaining > tracked) {
    balance.purchasedRemaining -= 1;
    return "";
  }
  const lot = balance.purchasedLots.find((item) => item.remaining > 0);
  if (!lot) return null;
  const purchaseId = lot.purchaseId;
  lot.remaining -= 1;
  balance.purchasedRemaining -= 1;
  return purchaseId;
}

export function restorePurchasedCredit(balance: { purchasedRemaining: number; purchasedLots: PurchasedCreditLot[] }, purchaseId?: string): void {
  balance.purchasedRemaining += 1;
  if (!purchaseId) return;
  const lot = balance.purchasedLots.find((item) => item.purchaseId === purchaseId);
  if (lot) lot.remaining += 1;
  else balance.purchasedLots.push({ purchaseId, remaining: 1 });
}

export function addPurchasedCreditLot(balance: { purchasedRemaining: number; purchasedLots: PurchasedCreditLot[] }, purchaseId: string, credits: number): void {
  const amount = Math.max(0, Math.floor(credits));
  if (!amount || balance.purchasedLots.some((lot) => lot.purchaseId === purchaseId)) return;
  balance.purchasedRemaining += amount;
  balance.purchasedLots.push({ purchaseId, remaining: amount });
}

export function refundPurchasedCreditLot(balance: { purchasedRemaining: number; purchasedLots: PurchasedCreditLot[] }, purchaseId: string, credits: number): number {
  const lot = balance.purchasedLots.find((item) => item.purchaseId === purchaseId);
  if (!lot) return 0;
  const amount = Math.min(lot.remaining, Math.max(0, Math.floor(credits)));
  lot.remaining -= amount;
  balance.purchasedRemaining = Math.max(0, balance.purchasedRemaining - amount);
  return amount;
}

export function refundUntrackedPurchasedCredits(balance: { purchasedRemaining: number; purchasedLots: PurchasedCreditLot[] }, credits: number): number {
  const tracked = balance.purchasedLots.reduce((sum, lot) => sum + lot.remaining, 0);
  const amount = Math.min(Math.max(0, balance.purchasedRemaining - tracked), Math.max(0, Math.floor(credits)));
  balance.purchasedRemaining -= amount;
  return amount;
}

export function transferPurchasedCreditLots(
  source: { purchasedRemaining: number; purchasedLots: PurchasedCreditLot[] },
  destination: { purchasedRemaining: number; purchasedLots: PurchasedCreditLot[] },
): number {
  const amount = source.purchasedRemaining;
  const destinationIds = new Set(destination.purchasedLots.map((lot) => lot.purchaseId));
  for (const lot of source.purchasedLots) {
    if (!destinationIds.has(lot.purchaseId)) destination.purchasedLots.push({ ...lot });
  }
  destination.purchasedRemaining += amount;
  source.purchasedRemaining = 0;
  source.purchasedLots = [];
  // Legacy untracked credits transfer in the aggregate balance above.
  return amount;
}
