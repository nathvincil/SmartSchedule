import { createHash, randomUUID } from "node:crypto";
import type { Firestore } from "@google-cloud/firestore";

export type LiveEvent = {
  id: string; title: string; date: string; start: string; end: string;
  startAt: number; endAt: number; location?: string;
};
const text = (v: unknown, n: number) => typeof v === "string" ? v.trim().slice(0, n) : "";
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
export const LIVE_ACTIVITY_LIFETIME = 8 * 60 * 60_000;

/** Only the already privacy-filtered widget queue is uploaded, never the calendar. */
export function cleanLiveEvents(raw: unknown): LiveEvent[] {
  if (!Array.isArray(raw)) throw new Error("invalid_events");
  if (raw.length > 32) throw new Error("too_many_events");
  return raw.map((e): LiveEvent => {
    if (!e || !Number.isFinite(e.startAt) || !Number.isFinite(e.endAt) || e.endAt <= e.startAt) throw new Error("invalid_event_time");
    const id = text(e.id, 256);
    if (!id) throw new Error("invalid_event_id");
    return { id, title: text(e.title, 120) || "Event", date: text(e.date, 10),
      start: text(e.start, 5), end: text(e.end, 5), startAt: e.startAt, endAt: e.endAt,
      ...(e.location ? { location: text(e.location, 120) } : {}) };
  }).sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id));
}

export function liveEventState(events: LiveEvent[], now: number) {
  const queue = events.filter(e => e.endAt > now);
  const event = queue.find(e => e.startAt <= now) || queue[0];
  const next = queue.find(e => e !== event);
  if (!event) return null;
  return { ...event, isCurrent: event.startAt <= now, position: 0, total: queue.length,
    ...(next ? { nextTitle: next.title, nextDate: next.date, nextStart: next.start, nextEnd: next.end,
      nextLocation: next.location ?? null, nextStartAt: next.startAt, nextEndAt: next.endAt } : {}) };
}

export function liveEventBoundaries(events: LiveEvent[], now: number, expiresAt: number) {
  return [...new Set([...events.flatMap(e => [e.startAt, e.endAt]), expiresAt])]
    .filter(t => t > now && t <= expiresAt).sort((a, b) => a - b);
}

export function liveEventMessage(token: string, activityToken: string, events: LiveEvent[], now: number, expiresAt: number) {
  const state = now < expiresAt ? liveEventState(events, now) : null;
  const nextBoundary = liveEventBoundaries(events, now, expiresAt)[0];
  return { message: { token, apns: {
    live_activity_token: activityToken,
    headers: { "apns-push-type": "liveactivity", "apns-topic": "com.getfasti.app.push-type.liveactivity",
      "apns-priority": "10", "apns-expiration": String(Math.floor((nextBoundary ?? now + 60_000) / 1000)) },
    payload: { aps: { timestamp: Math.floor(now / 1000), event: state ? "update" : "end",
      "content-state": state ?? { id: "", title: "No upcoming events", date: "", start: "", isCurrent: false, position: 0, total: 0 },
      ...(state && nextBoundary ? { "stale-date": Math.floor(nextBoundary / 1000) } : { "dismissal-date": Math.floor(now / 1000) }) } },
  } } };
}

type Registration = { uid: string; activityId: string; activityToken: string; fcmToken: string;
  events: LiveEvent[]; revision: string; fingerprint: string; snapshotAt: number;
  expiresAt: number; scheduled: boolean; expireAt: Date };
type Dependencies = {
  store: () => Firestore | null;
  enqueue: (id: string, revision: string, at: number) => Promise<void>;
  send: (message: ReturnType<typeof liveEventMessage>) => Promise<void>;
  now?: () => number;
};

export function eventLiveActivityService(deps: Dependencies) {
  const clock = deps.now ?? Date.now;
  const collection = () => {
    const fs = deps.store();
    if (!fs) throw new Error("store_unavailable");
    return fs.collection("event_live_activities");
  };
  return {
    async register(uid: string, body: any) {
      const now = clock();
      if (!body || typeof body !== "object") throw new Error("invalid_registration");
      const activityId = text(body.activityId, 128);
      const activityToken = text(body.activityToken, 1024);
      const fcmToken = text(body.fcmToken, 4096);
      if (!activityId || !/^[a-f0-9]{32,1024}$/i.test(activityToken) || !fcmToken) throw new Error("invalid_registration");
      const events = cleanLiveEvents(body.events);
      const snapshotAt = Number(body.snapshotAt);
      if (!Number.isFinite(snapshotAt) || Math.abs(snapshotAt - now) > 10 * 60_000) throw new Error("stale_snapshot");
      const id = hash(`${uid}:${activityId}`);
      const ref = collection().doc(id);
      const fingerprint = hash(JSON.stringify({ activityToken, fcmToken, events }));
      const record = await ref.firestore.runTransaction(async tx => {
        const previous = (await tx.get(ref)).data() as Registration | undefined;
        if (previous && previous.snapshotAt > snapshotAt) return previous;
        if (previous?.fingerprint === fingerprint) {
          // Even a no-op refresh moves the high-water mark forward; otherwise
          // an older, different snapshot arriving late could overwrite it.
          tx.update(ref, { snapshotAt });
          return { ...previous, snapshotAt };
        }
        const data: Registration = { uid, activityId, activityToken, fcmToken, events, snapshotAt,
          fingerprint, revision: randomUUID(), scheduled: false,
          expiresAt: previous?.expiresAt ?? Math.min(now, Number(body.createdAt) || now) + LIVE_ACTIVITY_LIFETIME,
          expireAt: new Date(now + LIVE_ACTIVITY_LIFETIME + 60 * 60_000) };
        tx.set(ref, data);
        return data;
      });
      if (record.scheduled) return;
      // Immediate job also retires an empty/deleted queue. Later jobs carry no
      // calendar data and are harmless when edits invalidate their revision.
      for (const at of [now, ...liveEventBoundaries(record.events, now, record.expiresAt)]) {
        // Swift's timeIntervalSince1970 can contain sub-millisecond precision.
        // Task IDs cannot contain '.', and rounding up avoids an early boundary.
        await deps.enqueue(id, record.revision, at === now ? 0 : Math.ceil(at));
      }
      await ref.firestore.runTransaction(async tx => {
        if ((await tx.get(ref)).data()?.revision === record.revision) tx.update(ref, { scheduled: true });
      });
    },
    async run(id: string, revision: string) {
      if (!/^[a-f0-9]{64}$/.test(id)) return;
      const ref = collection().doc(id);
      const record = (await ref.get()).data() as Registration | undefined;
      if (!record || record.revision !== revision) return;
      const now = clock();
      // Resolve at dispatch time: delayed/retried tasks must skip expired events,
      // not replay a precomputed state and put an old zero timer back on screen.
      await deps.send(liveEventMessage(record.fcmToken, record.activityToken, record.events, now, record.expiresAt));
      if (now >= record.expiresAt || !liveEventState(record.events, now)) {
        await ref.firestore.runTransaction(async tx => {
          if ((await tx.get(ref)).data()?.revision === revision) tx.delete(ref);
        });
      }
    },
  };
}
