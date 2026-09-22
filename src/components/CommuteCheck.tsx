import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import dayjs from "dayjs";
import { Navigation, AlertTriangle, ArrowRight, Lock, MapPin } from "lucide-react";
import { useStore } from "../lib/store";
import { expandEvents, minutes, fmtMins, type EventExpansionOptions } from "../lib/date";
import {
  estimateCommute,
  fastestWithin,
  COMMUTE_METHODS,
  distanceKm,
  resolveCommutePoint,
  type CommuteEstimate,
} from "../lib/commute";
import { liveDirections, type LiveCommute } from "../lib/maps";
import { checkLocation, getCurrentLocation, getLastKnownLocation } from "../lib/permissions";
import { TIERS } from "../lib/tiers";
import type { SchedEvent, CommuteMethod } from "../lib/types";
import { Tap, spring } from "./ui";
import Paywall from "./Paywall";
import DirectionsButton from "./DirectionsButton";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";

interface CommuteCheckProps {
  upcoming?: SchedEvent[];
  activeIndex?: number;
  /** Render as the leave-by section nested under the Up next card. */
  embedded?: boolean;
}

interface Transition {
  fromKind: "current" | "event";
  fromLabel: string;
  fromLocation: string;
  to: SchedEvent;
  toLocation: string;
  gapMin: number;
  originEvent?: SchedEvent;
  alreadyHere?: boolean;
}

type EstimateState = "idle" | "loading" | "ready" | "unavailable";

const ESTIMATE_TIMEOUT_MS = 9000;
// Refresh location/route every 5 min while the card is visible (was 60s — too
// aggressive for a commute card and a steady drain of GPS+geocode+network). The
// card also refreshes on mount and whenever it becomes visible again.
const LOCATION_REFRESH_MS = 300000;
const LOCATION_CACHE_MAX_AGE_MS = 20 * 60_000;
// Hard cap on a single location fetch so a native geolocation call that never resolves
// can't leave the card stuck "calculating" forever.
const LOCATION_HARD_TIMEOUT_MS = 16000;
// Cap on building a single event's plan (geocoding can chain a couple of lookups).
const PLAN_TIMEOUT_MS = 12000;
const NEAR_EVENT_KM = 0.35;

export default function CommuteCheck({ upcoming, activeIndex = 0, embedded = false }: CommuteCheckProps) {
  const t = useT();
  const events = useStore((s) => s.events);
  const goals = useStore((s) => s.goals);
  const rotationCycles = useStore((s) => s.rotationCycles);
  const breaks = useStore((s) => s.breaks);
  const tier = useStore((s) => s.tier);
  const updateEvent = useStore((s) => s.updateEvent);
  const canWarn = TIERS[tier].limits.travelWarnings;
  const isPro = TIERS[tier].limits.liveTraffic;
  const yourLocationLabel = t("commute.yourLocation");

  const commuteEvents = useMemo(() => {
    const list = upcoming?.length ? upcoming : upcomingEvents(events, 2, { rotationCycles, breaks });
    return list.filter((e) => !e.cancelled);
  }, [breaks, events, rotationCycles, upcoming]);
  const safeIndex = commuteEvents.length ? Math.min(Math.max(activeIndex, 0), commuteEvents.length - 1) : 0;
  const commuteTarget = useMemo(() => {
    if (!commuteEvents.length) return { event: null as SchedEvent | null, index: 0 };
    const pick = (idx: number) => commuteEvents[idx]?.location?.trim() ? { event: commuteEvents[idx], index: idx } : null;
    const direct = pick(safeIndex);
    if (direct) return direct;
    for (let i = safeIndex; i < commuteEvents.length; i++) {
      const hit = pick(i);
      if (hit) return hit;
    }
    for (let i = 0; i < safeIndex; i++) {
      const hit = pick(i);
      if (hit) return hit;
    }
    return { event: commuteEvents[safeIndex] ?? null, index: safeIndex };
  }, [commuteEvents, safeIndex]);
  const activeEvent = commuteTarget.event;
  const activeCommuteIndex = commuteTarget.index;
  const [currentLocation, setCurrentLocation] = useState<{ lat: number; lng: number } | null>(() => getLastKnownLocation(LOCATION_CACHE_MAX_AGE_MS));
  const [locationReady, setLocationReady] = useState(false);
  const [plans, setPlans] = useState<Record<string, Transition | null>>({});
  const [estimates, setEstimates] = useState<Record<string, CommuteEstimate | null>>({});
  const [statuses, setStatuses] = useState<Record<string, EstimateState>>({});
  const [live, setLive] = useState<LiveCommute | null>(null);
  const [paywall, setPaywall] = useState(false);

  const locationKey = currentLocation ? `${currentLocation.lat.toFixed(4)},${currentLocation.lng.toFixed(4)}` : "no-location";
  const activeCacheKey = activeEvent ? cacheKey(activeEvent, locationKey) : "";
  const orderedEvents = useMemo(() => {
    if (!commuteEvents.length) return [];
    return [...commuteEvents.slice(activeCommuteIndex), ...commuteEvents.slice(0, activeCommuteIndex)];
  }, [commuteEvents, activeCommuteIndex]);
  const orderedSignature = orderedEvents.map((e) => cacheKey(e, locationKey)).join(";");
  const commuteEventsSignature = commuteEvents.map(eventKey).join(";");

  useEffect(() => {
    if (!canWarn || !commuteEvents.some((e) => !!e.location?.trim())) {
      setCurrentLocation(null);
      setLocationReady(true);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof window.setInterval> | null = null;
    const cached = getLastKnownLocation(LOCATION_CACHE_MAX_AGE_MS);
    if (cached) setCurrentLocation(cached);
    setLocationReady(false);
    const refresh = async () => {
      // Race against a hard timeout so a hanging native fix can never spin the card forever.
      const loc = await Promise.race([
        getCurrentLocation({
          allowCached: true,
          cacheMaxAgeMs: LOCATION_CACHE_MAX_AGE_MS,
          highAccuracy: true,
          timeoutMs: 10000,
          maximumAgeMs: 60_000,
        }),
        new Promise<null>((res) => window.setTimeout(() => res(null), LOCATION_HARD_TIMEOUT_MS)),
      ]);
      if (cancelled) return;
      // Keep the last good fix on transient timeouts, but drop it if permission was
      // denied/revoked and the location helper cleared the trusted cache.
      const fallback = loc ? null : await Promise.race([
        checkLocation(),
        new Promise<"prompt">((res) => window.setTimeout(() => res("prompt"), 2500)),
      ]);
      if (cancelled) return;
      setCurrentLocation(loc ?? (fallback === "denied" ? null : getLastKnownLocation(LOCATION_CACHE_MAX_AGE_MS)));
      setLocationReady(true);
    };
    const startInterval = () => {
      if (timer == null) timer = setInterval(refresh, LOCATION_REFRESH_MS);
    };
    const stopInterval = () => {
      if (timer != null) { clearInterval(timer); timer = null; }
    };
    // Pause GPS polling while the app is backgrounded — polling location off-screen is a
    // major battery drain and the estimate isn't visible anyway.
    const onVis = () => {
      if (document.visibilityState === "visible") { void refresh(); startInterval(); }
      else stopInterval();
    };
    void refresh();
    if (document.visibilityState === "visible") startInterval();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      stopInterval();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [canWarn, commuteEventsSignature]);

  useEffect(() => {
    if (!canWarn || !locationReady || !orderedEvents.length) return;
    let cancelled = false;
    (async () => {
      for (const event of orderedEvents) {
        const key = cacheKey(event, locationKey);
        setStatuses((prev) => (prev[key] ? prev : { ...prev, [key]: "loading" }));
        // Every branch below MUST reach a terminal status (ready/unavailable). The outer
        // try/catch + timeout guarantees a single hung geocode can't strand the card on
        // "loading" forever, and a throw can't abort the whole loop mid-flight.
        try {
          const plan = await withTimeout(
            buildPlanForEvent(event, events, currentLocation, yourLocationLabel, { rotationCycles, breaks }),
            PLAN_TIMEOUT_MS,
          );
          if (cancelled) return;
          setPlans((prev) => ({ ...prev, [key]: plan }));
          if (!plan) {
            setEstimates((prev) => ({ ...prev, [key]: null }));
            setStatuses((prev) => ({ ...prev, [key]: "unavailable" }));
            continue;
          }
          if (plan.alreadyHere) {
            setEstimates((prev) => ({ ...prev, [key]: null }));
            setStatuses((prev) => ({ ...prev, [key]: "ready" }));
            continue;
          }
          const estimate = await withTimeout(estimateCommute(plan.fromLocation, plan.toLocation), ESTIMATE_TIMEOUT_MS);
          if (cancelled) return;
          setEstimates((prev) => ({ ...prev, [key]: estimate }));
          setStatuses((prev) => ({ ...prev, [key]: estimate ? "ready" : "unavailable" }));
        } catch {
          if (cancelled) return;
          setPlans((prev) => (key in prev ? prev : { ...prev, [key]: null }));
          setEstimates((prev) => ({ ...prev, [key]: null }));
          setStatuses((prev) => ({ ...prev, [key]: "unavailable" }));
        }
      }
    })();
    return () => { cancelled = true; };
  }, [breaks, canWarn, currentLocation, events, locationKey, locationReady, orderedSignature, rotationCycles, yourLocationLabel]);

  const trans = locationReady && activeCacheKey && Object.prototype.hasOwnProperty.call(plans, activeCacheKey) ? plans[activeCacheKey] : null;
  const est = locationReady && activeCacheKey && Object.prototype.hasOwnProperty.call(estimates, activeCacheKey) ? estimates[activeCacheKey] : null;
  const estimateState: EstimateState = activeCacheKey
    ? (!locationReady && canWarn ? "loading" : statuses[activeCacheKey] ?? (canWarn ? "loading" : "idle"))
    : "idle";
  const activeTarget = trans?.to ?? activeEvent;
  const pref: CommuteMethod = activeTarget ? (activeTarget.commuteMethod || goals.commuteMethod || "transit") : "transit";

  useEffect(() => {
    setLive(null);
    if (!trans || !isPro || trans.alreadyHere) return;
    let cancelled = false;
    withTimeout(liveDirections(trans.fromLocation, trans.toLocation, pref), ESTIMATE_TIMEOUT_MS)
      .then((l) => { if (!cancelled) setLive(l); })
      .catch(() => { if (!cancelled) setLive(null); });
    return () => { cancelled = true; };
  }, [activeCacheKey, isPro, pref, trans?.fromLocation, trans?.toLocation]);

  const hasLocatedUpcoming = commuteEvents.some((e) => !!e.location?.trim());
  if (!commuteEvents.length) return null;
  if (!hasLocatedUpcoming || !activeEvent?.location?.trim()) {
    if (!embedded) return null;
    return (
      <div className="glass rounded-2xl p-3 flex items-center gap-3" style={{ border: "1px solid var(--card-border)" }}>
        <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}><Navigation size={16} color="var(--text-dim)" /></div>
        <div className="min-w-0"><div className="text-[12px] uppercase tracking-wide font-bold" style={{ color: "var(--text-dim)" }}>{t("commute.leaveBy")}</div><div className="text-[12px] truncate" style={{ color: "var(--text-dim)" }}>{t("commute.addLocation")}</div></div>
      </div>
    );
  }

  // Free tier: gentle locked teaser
  if (!canWarn) {
    return (
      <>
        <Tap haptic="light" onClick={() => { haptics.warning(); setPaywall(true); }} className="w-full text-left">
          <div className={`glass ${embedded ? "rounded-2xl p-3" : "rounded-3xl p-4"} flex items-center gap-3`}>
            <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}><Navigation size={18} color="var(--text-dim)" /></div>
            <div className="flex-1 min-w-0"><div className="text-[14px] font-semibold flex items-center gap-1.5"><Lock size={13} /> {embedded ? t("commute.leaveBy") : t("commute.title")}</div>
              <div className="text-[12px] truncate" style={{ color: "var(--text-dim)" }}>{COMMUTE_METHODS[pref].emoji} {t(`commute.${pref}`)} · {activeTarget?.title || activeEvent.title}</div>
              <div className="text-[11px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("commute.upsell")}</div></div>
          </div>
        </Tap>
        <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="plus" source="commute" context="commute" />
      </>
    );
  }

  const staticMin = est?.byMethod[pref];
  // Pro sees the real-time, traffic-adjusted time; everyone else the typical estimate.
  const prefMin = (isPro && live) ? live.liveMin : staticMin;
  const hasRouteEstimate = prefMin != null;
  const buffer = 5;
  const tight = !!trans && prefMin != null && prefMin + buffer > trans.gapMin;
  const fastest = trans && est ? fastestWithin(est, trans.gapMin) : pref;
  const fastestMin = est?.byMethod[fastest];
  const fits = !!trans && fastestMin != null && fastestMin <= trans.gapMin;
  const leaveBy = activeTarget && prefMin != null ? dayjs(`${activeTarget.date}T${activeTarget.start}`).subtract(prefMin, "minute").format("HH:mm") : null;
  const routeKm = est?.km ?? live?.distanceKm ?? null;
  const displayState: EstimateState = estimateState === "unavailable" && hasRouteEstimate ? "ready" : estimateState;

  // The user is essentially standing at the destination already.
  const alreadyHere = !!trans && (trans.alreadyHere || (est != null && trans.fromKind === "current" && est.km < 0.16));
  const accent = !alreadyHere && displayState === "unavailable" ? "#ffb454" : tight ? "#ffb454" : "#18e0c8";
  const fromLabel = trans?.fromLabel ?? yourLocationLabel;
  const toLabel = activeTarget?.title ?? activeEvent.title;
  const directionsTarget = trans?.to ?? activeEvent;
  const directionsDestination = trans?.toLocation || directionsTarget?.location?.trim() || "";
  const directionsOrigin = trans?.fromKind === "current" ? undefined : trans?.fromLocation;

  return (
    <>
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring}
      className={`glass ${embedded ? "rounded-2xl p-3.5" : "rounded-3xl p-4"}`} style={{ border: `1px solid ${accent}55` }}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          {alreadyHere ? <MapPin size={15} color={accent} /> : tight || displayState === "unavailable" ? <AlertTriangle size={15} color={accent} /> : <Navigation size={15} color={accent} />}
          <span className="text-[11px] uppercase tracking-wide font-bold" style={{ color: accent }}>{embedded ? t("commute.leaveBy") : t("commute.title")}</span>
        </div>
        {isPro && live && (
          <span className="text-[10px] uppercase tracking-wide font-bold px-1.5 py-0.5 rounded-md" style={{ color: live.delayMin > 0 ? "#ffb454" : "#18e0c8", background: live.delayMin > 0 ? "#ffb45422" : "#18e0c822" }}>{t("commute.liveBadge")}</span>
        )}
      </div>

      <div className="flex items-center gap-1.5 text-[13px] font-medium mb-1.5">
        <span className="truncate inline-flex items-center gap-1.5 min-w-0"><span className="data-mark" style={{ color: accent }}>{COMMUTE_METHODS[pref].emoji}</span>{fromLabel}</span>
        <ArrowRight size={13} color="var(--text-dim)" className="shrink-0" />
        <span className="truncate">{toLabel}</span>
      </div>

      {displayState === "loading" ? (
        <div className="h-4 w-2/3 rounded shimmer" />
      ) : alreadyHere ? (
        <div className="flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: "#18e0c8" }}>
          <MapPin size={14} className="shrink-0" /> {t("commute.alreadyHere")}
        </div>
      ) : !trans || prefMin == null ? (
        <div className="text-[13px] leading-snug" style={{ color: "var(--text-dim)" }}>
          {t("commute.unavailable")}
        </div>
      ) : (
        <>
          <div className="text-[13px]" style={{ color: "var(--text-dim)" }}>
            {tight
              ? t("commute.tight", { method: t(`commute.${pref}`), pref: fmtMins(prefMin!), gap: fmtMins(trans.gapMin) })
              : t("commute.onTime", { method: t(`commute.${pref}`), min: fmtMins(prefMin!), time: leaveBy || "" })}
          </div>
          {routeKm != null && (
            <div className="mt-1 text-[11.5px]" style={{ color: "var(--text-dim)" }}>
              {trans.fromKind === "current"
                ? t("commute.metaCurrent", { km: routeKm, gap: fmtMins(trans.gapMin) })
                : t("commute.meta", { km: routeKm, gap: fmtMins(trans.gapMin) })}
            </div>
          )}

          {tight && fastest !== pref && fits && (
            <Tap haptic="medium" onClick={() => { updateEvent(trans.to.id, { commuteMethod: fastest }); haptics.success(); }}
              className="mt-2.5 w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[13px] font-semibold"
              style={{ background: "var(--grad)", color: "#fff" }}>
              <span className="data-mark" style={{ color: "#fff" }}>{COMMUTE_METHODS[fastest].emoji}</span>
              {t("commute.faster", { method: t(`commute.${fastest}`), min: fmtMins(fastestMin!) })}
            </Tap>
          )}
          {tight && !fits && (
            <div className="mt-2 text-[12.5px] font-semibold" style={{ color: accent }}>{t("commute.noFit")}</div>
          )}

          {/* Pro: live traffic delay note */}
          {isPro && live && live.delayMin > 0 && (
            <div className="mt-2 flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: "#ffb454" }}>
              <AlertTriangle size={12} className="shrink-0" /> {t("commute.liveDelay", { n: fmtMins(live.delayMin) })}
            </div>
          )}

          {/* Plus: promote to Pro for real-time traffic */}
          {!isPro && (
            <Tap haptic="light" onClick={() => { haptics.warning(); setPaywall(true); }}
              className="mt-2.5 w-full flex items-center justify-center gap-1.5 py-2 rounded-xl text-[12px] font-semibold"
              style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)", color: "var(--accent-soft)" }}>
              <Navigation size={12} /> {t("commute.goProLive")}
            </Tap>
          )}
        </>
      )}
      {directionsDestination && (
        <DirectionsButton
          destination={directionsDestination}
          origin={directionsOrigin}
          method={pref}
          onMethodChange={(method) => {
            if (directionsTarget) updateEvent(directionsTarget.id, { commuteMethod: method });
          }}
          className="mt-3 w-full flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-[13px] font-semibold"
          style={{ background: "var(--grad)", color: "#fff", boxShadow: "0 10px 24px -14px color-mix(in srgb, var(--accent) 65%, transparent)" }}
        >
          <Navigation size={13} />
          <span>{t("commute.go")}</span>
          <span className="text-[10px] font-bold opacity-75">{t("commute.holdToChange")}</span>
        </DirectionsButton>
      )}
    </motion.div>
    <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="pro" source="commute" context="commute" />
    </>
  );
}

/** Upcoming events from now through the next 2 days (occurrences expanded), soonest first. */
function upcomingEvents(events: SchedEvent[], untilDays = 2, options: EventExpansionOptions = {}): SchedEvent[] {
  const now = dayjs();
  const until = now.add(untilDays, "day");
  return expandEvents(events, now.subtract(1, "day"), until, options)
    .filter((e) => {
      const start = dayjs(`${e.date}T${e.start}`);
      return !e.cancelled && start.isAfter(now) && start.isBefore(until);
    })
    .sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`));
}

async function buildPlanForEvent(
  active: SchedEvent,
  allEvents: SchedEvent[],
  currentLocation: { lat: number; lng: number } | null,
  yourLocationLabel: string,
  options: EventExpansionOptions = {},
): Promise<Transition | null> {
  const activeLocation = active.location?.trim();
  if (!activeLocation) return null;

  if (currentLocation) {
    if (isCurrentLocationLabel(activeLocation)) {
      return {
        fromKind: "current",
        fromLabel: yourLocationLabel,
        fromLocation: pointLocation(currentLocation),
        to: active,
        toLocation: activeLocation,
        gapMin: Math.max(0, dayjs(`${active.date}T${active.start}`).diff(dayjs(), "minute")),
        alreadyHere: true,
      };
    }

    const currentPoint = { lat: currentLocation.lat, lon: currentLocation.lng };
    const near = { lat: currentLocation.lat, lng: currentLocation.lng };
    const activePoint = await resolveCommutePoint(activeLocation, near);
    if (activePoint && distanceKm(currentPoint, activePoint) <= NEAR_EVENT_KM) {
      return {
        fromKind: "current",
        fromLabel: yourLocationLabel,
        fromLocation: pointLocation(currentLocation),
        to: active,
        toLocation: activeLocation,
        gapMin: Math.max(0, dayjs(`${active.date}T${active.start}`).diff(dayjs(), "minute")),
        alreadyHere: true,
      };
    }

    const previous = previousLocatedBefore(active, allEvents, options);
    if (previous?.location?.trim()) {
      const previousPoint = await resolveCommutePoint(previous.location, near);
      if (previousPoint && distanceKm(currentPoint, previousPoint) <= NEAR_EVENT_KM) {
        const plan = eventToEventPlan(previous, active);
        if (plan) return plan;
      }
    }

    return {
      fromKind: "current",
      fromLabel: yourLocationLabel,
      fromLocation: pointLocation(currentLocation),
      to: active,
      toLocation: activeLocation,
      gapMin: Math.max(0, dayjs(`${active.date}T${active.start}`).diff(dayjs(), "minute")),
    };
  }

  const previous = previousLocatedBefore(active, allEvents, options);
  return previous ? eventToEventPlan(previous, active) : null;
}

function isCurrentLocationLabel(value: string): boolean {
  const v = value.trim();
  return /^(current|my|your)\s+location$/i.test(v) || /^here$/i.test(v);
}

function eventToEventPlan(from: SchedEvent, to: SchedEvent): Transition | null {
  const fromLocation = from.location?.trim();
  const toLocation = to.location?.trim();
  if (!fromLocation || !toLocation) return null;
  if (from.date !== to.date) return null;
  if (fromLocation.toLowerCase() === toLocation.toLowerCase()) {
    return {
      fromKind: "event",
      fromLabel: from.title,
      fromLocation,
      to,
      toLocation,
      gapMin: minutes(from.end, to.start),
      originEvent: from,
      alreadyHere: true,
    };
  }
  return {
    fromKind: "event",
    fromLabel: from.title,
    fromLocation,
    to,
    toLocation,
    gapMin: minutes(from.end, to.start),
    originEvent: from,
  };
}

function previousLocatedBefore(target: SchedEvent, allEvents: SchedEvent[], options: EventExpansionOptions = {}): SchedEvent | null {
  const targetStart = dayjs(`${target.date}T${target.start}`);
  return sameDayLocatedEvents(allEvents, target.date, options)
    .filter((e) => !sameOccurrence(e, target) && dayjs(`${e.date}T${e.start}`).isBefore(targetStart))
    .at(-1) ?? null;
}

function sameDayLocatedEvents(events: SchedEvent[], dateISO: string, options: EventExpansionOptions = {}): SchedEvent[] {
  const day = dayjs(dateISO);
  return expandEvents(events, day.startOf("day"), day.endOf("day"), options)
    .filter((e) => e.date === dateISO && !e.cancelled && !!e.location?.trim())
    .sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`));
}

function sameOccurrence(a: SchedEvent, b: SchedEvent): boolean {
  return a.id === b.id && a.date === b.date && a.start === b.start && a.end === b.end;
}

function pointLocation(point: { lat: number; lng: number }): string {
  return `${point.lat},${point.lng}`;
}

function eventKey(event: SchedEvent): string {
  return [event.id, event.date, event.start, event.end, event.location || "", event.title].join("|");
}

function cacheKey(event: SchedEvent, locationKey: string): string {
  return `${eventKey(event)}::${locationKey}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      }
    );
  });
}
