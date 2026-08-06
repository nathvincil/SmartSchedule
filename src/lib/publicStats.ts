export const PUBLIC_TRUST_STATS_FIELDS = [
  "schedulesImportedThisMonth",
  "activeStudents",
  "updatedAt",
] as const;

export type PublicTrustStats = {
  schedulesImportedThisMonth: number;
  activeStudents: number;
  updatedAt: string;
};

function aggregateCount(value: unknown): number {
  const count = Number(value);
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

/** Keep the unauthenticated stats response aggregate-only even if its source grows. */
export function publicTrustStatsResponse(input: Record<string, unknown>): PublicTrustStats {
  const parsedUpdatedAt = Date.parse(String(input.updatedAt || ""));
  return {
    schedulesImportedThisMonth: aggregateCount(input.schedulesImportedThisMonth),
    activeStudents: aggregateCount(input.activeStudents),
    updatedAt: Number.isFinite(parsedUpdatedAt)
      ? new Date(parsedUpdatedAt).toISOString()
      : new Date(0).toISOString(),
  };
}

export function isPublicTrustStats(value: unknown): value is PublicTrustStats {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Number.isInteger(record.schedulesImportedThisMonth)
    && Number(record.schedulesImportedThisMonth) >= 0
    && Number.isInteger(record.activeStudents)
    && Number(record.activeStudents) >= 0
    && Number.isFinite(Date.parse(String(record.updatedAt || "")));
}
