import type { ShareGrantSummary } from "./types";

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).sort().join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stable(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Older versions could create duplicate offers on an interrupted retry. A person
 * should only ever need to answer one offer for one identical sharing scope. */
export function dedupePendingShareOffers(grants: ShareGrantSummary[]): ShareGrantSummary[] {
  const winners = new Map<string, ShareGrantSummary>();
  const acceptedKeys = new Set<string>();
  for (const grant of grants) {
    if (grant.status !== "active") continue;
    const key = stable({
      ownerUid: grant.ownerUid,
      audience: { type: grant.audience.type, groupId: grant.audience.groupId || "", uids: [...grant.audience.uids].sort() },
      filter: grant.filter || {},
      permissions: grant.permissions || {},
      autoSync: !!grant.autoSync,
    });
    if (grant.offerStatus === "accepted") acceptedKeys.add(key);
    if (grant.offerStatus !== "pending") continue;
    const previous = winners.get(key);
    if (!previous || String(grant.updatedAt || grant.createdAt || "") > String(previous.updatedAt || previous.createdAt || "")) winners.set(key, grant);
  }
  return [...winners.entries()]
    .filter(([key]) => !acceptedKeys.has(key))
    .map(([, grant]) => grant)
    .sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
}
