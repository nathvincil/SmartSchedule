import { useEffect, useState } from "react";
import { Pencil, MapPin, Navigation, Clock, FileText, Repeat, Lock, Check, ListChecks, CalendarClock, type LucideIcon } from "lucide-react";
import dayjs from "dayjs";
import { Sheet, PrimaryButton, Tap } from "./ui";
import Paywall from "./Paywall";
import MiniMap from "./MiniMap";
import WeatherChip from "./WeatherChip";
import DirectionsButton from "./DirectionsButton";
import EventCalendarSyncRow from "./EventCalendarSyncRow";
import type { SchedEvent } from "../lib/types";
import { CATEGORY_META } from "../lib/theme";
import { fmtTime, durationH, fmtMins } from "../lib/date";
import { geocode, placeUrl, openExternal, resolveProvider, liveDirections, type GeoPoint, type LiveCommute } from "../lib/maps";
import { getCurrentLocation } from "../lib/permissions";
import { distanceKm } from "../lib/commute";
import { useStore } from "../lib/store";
import { TIERS } from "../lib/tiers";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import { recurringOccurrenceDonePatch, recurringSeriesDonePatch } from "../lib/recurrenceScope";

/** Read-only summary card for an event. Edit opens the full editor. */
export default function EventDetailSheet({
  event: initialEvent,
  onClose,
  onEdit,
}: {
  event: SchedEvent | null;
  onClose: () => void;
  onEdit: (e: SchedEvent) => void;
}) {
  const t = useT();
  const mapsProvider = useStore((s) => s.mapsProvider);
  const goals = useStore((s) => s.goals);
  const updateEvent = useStore((s) => s.updateEvent);
  const tier = useStore((s) => s.tier);
  const eventId = initialEvent?.id;
  const storeEvent = useStore((s) => eventId ? s.events.find((e) => e.id === eventId) : null);
  const tasks = storeEvent?.tasks || initialEvent?.tasks || [];
  const event = initialEvent && storeEvent
    ? { ...storeEvent, date: initialEvent.date, start: initialEvent.start, end: initialEvent.end, tasks }
    : initialEvent ? { ...initialEvent, tasks } : null;
  const hasLiveTraffic = TIERS[tier].limits.liveTraffic;
  const [geo, setGeo] = useState<GeoPoint | null>(null);
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [dist, setDist] = useState<number | null>(null);
  const [live, setLive] = useState<LiveCommute | null>(null);
  const [paywall, setPaywall] = useState(false);
  const [doneScopePrompt, setDoneScopePrompt] = useState(false);

  const open = !!event;
  const loc = event?.location?.trim();

  // Resolve the location near the user when possible. This prevents ambiguous
  // place strings from jumping hundreds of km away.
  useEffect(() => {
    setGeo(null); setDist(null); setLive(null); setUserCoords(null);
    if (!open || !loc) return;
    let cancelled = false;
    (async () => {
      const me = await getCurrentLocation();
      if (cancelled) return;
      setUserCoords(me);
      const g = await geocode(loc, me);
      if (!cancelled) setGeo(g);
    })();
    return () => { cancelled = true; };
  }, [open, loc]);

  // Pro: distance + live traffic-aware ETA from the user's current location
  useEffect(() => {
    if (!open || !hasLiveTraffic || !geo || !userCoords) return;
    let cancelled = false;
    setLive(null);
    setDist(distanceKm({ lat: userCoords.lat, lon: userCoords.lng }, { lat: geo.lat, lon: geo.lon }));
    const destination = `${geo.lat},${geo.lon}`;
    liveDirections(`${userCoords.lat},${userCoords.lng}`, destination, event?.commuteMethod || goals.commuteMethod || "car").then((l) => { if (!cancelled) setLive(l); });
    return () => { cancelled = true; };
  }, [open, hasLiveTraffic, geo, userCoords, event?.commuteMethod, goals.commuteMethod]);

  useEffect(() => {
    if (!open) setDoneScopePrompt(false);
  }, [open]);

  if (!event) return <Sheet open={false} onClose={onClose} title=""><div /></Sheet>;

  const m = CATEGORY_META[event.category] || CATEGORY_META.other;
  const eventColor = event.color || m.color;
  const target = resolveProvider(mapsProvider);
  const when = dayjs(`${event.date}T${event.start}`);
  // Distance from the user right now (all tiers) — drives the "you're already here" state.
  const hereKm = userCoords && geo ? distanceKm({ lat: userCoords.lat, lon: userCoords.lng }, { lat: geo.lat, lon: geo.lon }) : null;
  const alreadyHere = hereKm != null && hereKm < 0.16;
  const dur = Math.round(durationH(event) * 10) / 10;
  const recurs = event.recurrence && event.recurrence !== "none";
  const allDay = !!event.allDay && !event.reminder;
  const reminder = !!event.reminder;
  const series = storeEvent || event;
  const applyDoneScope = (scope: "this" | "series") => {
    const nextDone = !event.done;
    if (scope === "this") {
      updateEvent(event.id, recurringOccurrenceDonePatch(series, event.date, nextDone));
    } else {
      updateEvent(event.id, recurringSeriesDonePatch(nextDone));
    }
    setDoneScopePrompt(false);
    haptics.success();
  };
  const timeLabel = allDay
    ? "All day"
    : reminder
      ? fmtTime(event.start)
      : `${fmtTime(event.start)} – ${fmtTime(event.end)} · ${dur}h`;
  const mapDestination = geo ? `${geo.lat},${geo.lon}` : (loc || "");
  const eventCommuteMethod = event.commuteMethod || goals.commuteMethod || "transit";

  return (
    <>
      <Sheet open={open} onClose={onClose} title="">
        <div className="space-y-4 pb-2">
          {/* header */}
          <div className="flex items-start gap-3">
            <Tap haptic="selection" onClick={() => {
              if (recurs) {
                haptics.warning();
                setDoneScopePrompt(true);
              } else {
                updateEvent(event.id, { done: !event.done });
              }
            }}
              className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 text-2xl relative"
              style={{ background: event.done ? "color-mix(in srgb, #4ade80 18%, transparent)" : m.glow, border: `1px solid ${eventColor}55` }}>
              {event.done ? <Check size={24} color="#4ade80" strokeWidth={3} /> : m.emoji}
            </Tap>
            <div className="min-w-0 flex-1">
              <h2 className="text-[21px] font-bold leading-tight break-words" style={{ textDecoration: event.cancelled || event.done ? "line-through" : "none" }}>{event.title}</h2>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[12.5px]" style={{ color: "var(--text-dim)" }}>
                <span style={{ color: eventColor }}>{t(`area.${event.category}`)}</span>
                {recurs && <span className="inline-flex items-center gap-1"><Repeat size={11} /> {t(`recur.${event.recurrence}`)}</span>}
                {event.priority === "urgent" && <span className="font-semibold" style={{ color: "#ff6b6b" }}>{t("editor.priorityUrgent")}</span>}
                {event.priority === "important" && <span className="font-semibold" style={{ color: "#ffb454" }}>{t("editor.priorityImportant")}</span>}
                {event.done && <span className="inline-flex items-center gap-1" style={{ color: "#4ade80" }}><Check size={11} /> Done</span>}
              </div>
              {event.tags && event.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {event.tags.map((tag) => (
                    <span key={tag} className="px-2 py-0.5 rounded-full text-[11px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>#{tag}</span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* attached photo */}
          {event.image && (
            <img src={event.image} alt="" className="w-full rounded-2xl object-cover max-h-56" style={{ border: "1px solid var(--card-border)" }} />
          )}

          {/* time */}
          <div className="glass rounded-2xl p-3.5 flex items-center gap-3">
            <Clock size={18} color="var(--accent-soft)" className="shrink-0" />
            <div className="text-[14px]">
              <div className="font-semibold">{when.format("ddd, MMM D")}</div>
              <div style={{ color: "var(--text-dim)" }}>{timeLabel}</div>
            </div>
          </div>
          <WeatherChip dateISO={event.date} time={allDay ? undefined : event.start} location={event.location} eventTitle={event.title} variant="card" />

          {/* location + minimap */}
          {loc && (
            <div className="glass rounded-2xl p-3.5 space-y-3">
              <div className="flex items-start gap-3">
                <MapPin size={18} color="var(--accent-soft)" className="shrink-0 mt-0.5" />
                <div className="text-[14px] font-medium flex-1 min-w-0 break-words">{loc}</div>
              </div>
              {geo && (
                <MiniMap location={loc} height={156} point={geo} near={userCoords} />
              )}
              {/* You're already here! */}
              {alreadyHere ? (
                <div className="flex items-center gap-2 text-[13.5px] font-semibold" style={{ color: "var(--accent-soft)" }}>
                  <MapPin size={15} className="shrink-0" /> {t("detail.alreadyHere")}
                </div>
              ) : hasLiveTraffic ? (
                (live || dist != null) && (
                  <div className="space-y-1.5">
                    {live && (
                      <div className="flex items-center gap-2 text-[13.5px] font-semibold" style={{ color: live.delayMin > 0 ? "#ffb454" : "var(--accent-soft)" }}>
                        <Navigation size={15} className="shrink-0" />
                        <span>{fmtMins(live.liveMin)}{live.delayMin > 0 ? ` · +${fmtMins(live.delayMin)} ${t("detail.traffic")}` : ` · ${t("detail.clear")}`}</span>
                      </div>
                    )}
                    {dist != null && (
                      <div className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--text-dim)" }}>
                        <MapPin size={13} className="shrink-0" /> {dist < 1 ? `${Math.round(dist * 1000)} m` : `${dist.toFixed(1)} km`} {t("detail.away")}
                      </div>
                    )}
                  </div>
                )
              ) : (
                <Tap haptic="light" onClick={() => { haptics.warning(); setPaywall(true); }} className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-[12.5px] font-semibold"
                  style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)", color: "var(--accent-soft)" }}>
                  <Lock size={13} /> {t("detail.proDistance")}
                </Tap>
              )}
              <div className="flex flex-col min-[390px]:flex-row gap-2">
                <DirectionsButton
                  destination={mapDestination}
                  origin={userCoords ? `${userCoords.lat},${userCoords.lng}` : undefined}
                  method={eventCommuteMethod}
                  onMethodChange={(method) => updateEvent(event.id, { commuteMethod: method })}
                  className="min-w-0 flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-[13px] font-semibold"
                  style={{ background: "var(--grad)", color: "#fff" }}
                >
                  <Navigation size={14} /> {t("detail.directions")}
                </DirectionsButton>
                <Tap haptic="light" onClick={() => openExternal(placeUrl(mapDestination, target))} className="min-w-0 px-3 py-2.5 rounded-xl text-[13px] font-semibold text-center" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
                  <span className="block truncate">{t("detail.openMaps")}</span>
                </Tap>
              </div>
            </div>
          )}

          {/* notes */}
          {event.notes?.trim() && (
            <div className="glass rounded-2xl p-3.5 flex items-start gap-3">
              <FileText size={18} color="var(--accent-soft)" className="shrink-0 mt-0.5" />
              <div className="text-[14px] whitespace-pre-wrap leading-relaxed">{event.notes}</div>
            </div>
          )}

          {tasks.length > 0 && (
            <div className="glass rounded-2xl p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-[13px] font-bold" style={{ color: "var(--accent-soft)" }}>
                <ListChecks size={15} /> Tasks
              </div>
              {tasks.map((task) => (
                <Tap key={task.id} haptic="selection" onClick={() => updateEvent(event.id, { tasks: tasks.map((t) => t.id === task.id ? { ...t, done: !t.done } : t) })}
                  className="w-full flex items-center gap-2 rounded-xl p-2 text-left"
                  style={{ background: "var(--fill)", border: "1px solid var(--card-border)", opacity: task.done ? 0.72 : 1 }}>
                  <span className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0" style={{ background: task.done ? "var(--grad)" : "var(--fill-2)" }}>
                    {task.done && <Check size={13} color="#fff" strokeWidth={3} />}
                  </span>
                  <span className="text-[13.5px] flex-1 min-w-0 truncate" style={{ textDecoration: task.done ? "line-through" : "none" }}>{task.text}</span>
                </Tap>
              ))}
            </div>
          )}

          <EventCalendarSyncRow event={event} />

          <PrimaryButton onClick={() => { haptics.impact("light"); onEdit(event); }}>
            <span className="inline-flex items-center gap-2"><Pencil size={16} /> {t("detail.edit")}</span>
          </PrimaryButton>
        </div>
      </Sheet>
      <Sheet open={doneScopePrompt} onClose={() => setDoneScopePrompt(false)} title={t("recur.title")}>
        <p className="text-[13px] mb-4" style={{ color: "var(--text-dim)" }}>{t("recur.sub")}</p>
        <div className="space-y-2.5 pb-1">
          <DoneScopeOption icon={CalendarClock} title={t("recur.thisOnly")} sub={t("recur.thisSub")} onClick={() => applyDoneScope("this")} />
          <DoneScopeOption icon={Repeat} title={t("recur.all")} sub={t("recur.allSub")} grad onClick={() => applyDoneScope("series")} />
          <Tap haptic="light" onClick={() => setDoneScopePrompt(false)} className="w-full py-3 rounded-2xl text-[13px] font-semibold text-center" style={{ color: "var(--text-dim)" }}>
            {t("common.cancel")}
          </Tap>
        </div>
      </Sheet>
      <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="pro" />
    </>
  );
}

function DoneScopeOption({
  icon: Icon,
  title,
  sub,
  onClick,
  grad,
}: {
  icon: LucideIcon;
  title: string;
  sub: string;
  onClick: () => void;
  grad?: boolean;
}) {
  return (
    <Tap haptic="medium" onClick={onClick} className="w-full rounded-2xl p-3.5 flex items-center gap-3 text-left"
      style={{ background: grad ? "var(--grad)" : "var(--fill)", color: grad ? "#fff" : "var(--text)", border: "1px solid var(--card-border)" }}>
      <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: grad ? "rgba(255,255,255,0.18)" : "var(--fill-2)" }}>
        <Icon size={18} color={grad ? "#fff" : "var(--accent-soft)"} />
      </div>
      <div className="min-w-0">
        <div className="text-[13.5px] font-semibold">{title}</div>
        <div className="text-[12px] leading-snug" style={{ color: grad ? "rgba(255,255,255,0.74)" : "var(--text-dim)" }}>{sub}</div>
      </div>
    </Tap>
  );
}
