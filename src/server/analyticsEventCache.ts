type Event = { id: string; createdAt: string };
type Snapshot<T> = { events: T[]; queriedAt: number; rebuiltAt: number };

/** Bounded raw-event cache. Refresh recent arrivals instead of scanning the
 * complete history every minute. Full rebuilds reconcile late edits/deletions
 * within five minutes; force refresh is available for deliberate drill-down. */
export class AnalyticsEventCache<T extends Event> {
  private snapshots = new Map<string, Snapshot<T>>();
  private pending = new Map<string, Promise<T[]>>();
  constructor(private now = Date.now, private ttlMs = 60_000, private rebuildMs = 300_000) {}

  async read(key: string, since: string, limit: number,
    fetch: (since: string, limit: number) => Promise<T[]>, force = false): Promise<T[]> {
    const pending = this.pending.get(key);
    if (pending) {
      await pending;
      // A manual force refresh must not be satisfied by an older incremental read.
      return this.read(key, since, limit, fetch, force);
    }
    const at = this.now();
    const cached = this.snapshots.get(key);
    if (!force && cached && at - cached.queriedAt < this.ttlMs) return cached.events;
    const rebuild = force || !cached || at - cached.rebuiltAt >= this.rebuildMs;
    const querySince = rebuild ? since : new Date(Math.max(Date.parse(since), cached.queriedAt - 120_000)).toISOString();
    const work = (async () => {
      const fresh = await fetch(querySince, limit);
      const byId = new Map<string, T>();
      if (!rebuild) for (const event of cached.events) if (event.createdAt >= since) byId.set(event.id, event);
      for (const event of fresh) byId.set(event.id, event);
      let events = [...byId.values()].filter(e => e.createdAt >= since)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)).slice(0, limit);
      // If a capped cache loses old rows as the window advances, refill from the
      // source rather than accidentally dropping a cohort from the dashboard.
      if (!rebuild && cached.events.length === limit && events.length < limit) events = await fetch(since, limit);
      if (!this.snapshots.has(key) && this.snapshots.size >= 2) this.snapshots.delete(this.snapshots.keys().next().value!);
      this.snapshots.set(key, { events, queriedAt: at, rebuiltAt: rebuild ? at : cached.rebuiltAt });
      return events;
    })();
    this.pending.set(key, work);
    try { return await work; }
    finally { if (this.pending.get(key) === work) this.pending.delete(key); }
  }
}
