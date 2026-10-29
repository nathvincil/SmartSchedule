import EventRoom from "./EventRoom";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Pencil, MapPin, Navigation, Clock, FileText, Repeat, Lock, Check, ListChecks, CalendarClock, EyeOff, LogOut, X, Share2, Palette, ChevronDown, type LucideIcon } from "lucide-react";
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
import { sharedEventStoreKey, useStore } from "../lib/store";
import { TIERS } from "../lib/tiers";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import { recurringDonePatchForScope, scopedEventMutationPlan } from "../lib/recurrenceScope";
import { canEditShared, isSharedEvent } from "../lib/shareSync";
import { shareOwnerAccent, shareScopeForEvent } from "../lib/shareScope";
import ShareScheduleFlow from "./ShareScheduleFlow";
import { leaveShare } from "../lib/peopleHub";
import { proposeReschedule, proposeSharedEventEdit } from "../lib/proposals";
import { extraEventDetails } from "../lib/eventDetailFields";
import { IOS_CALENDAR_COLOR_PALETTE, normalizeHexColor } from "../lib/calendarColors";
import { EXTENDED_EVENT_COLORS, resolveEventColor } from "../lib/eventAppearance";
import { setSubtaskProgress, setTaskProgress, taskProgress, taskTracksProgress, taskWeight, toggleSubtaskProgress, toggleTaskProgress } from "../lib/taskProgress";

const PROGRESS_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

function TaskProgressRange({
  value,
  label,
  compact = false,
  onCommit,
}: {
  value: number;
  label: string;
  compact?: boolean;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const activeGesture = useRef(false);
  const draftRef = useRef(value);
  const shown = draft ?? value;

  useEffect(() => {
    if (!activeGesture.current) {
      draftRef.current = value;
      setDraft(null);
    }
  }, [value]);

  const normalizeProgressValue = (next: number) => Number.isFinite(next) ? Math.max(0, Math.min(100, next)) : 0;
  const targetProgressValue = (target: EventTarget | null) => normalizeProgressValue(
    target instanceof HTMLInputElement ? target.valueAsNumber : Number.NaN,
  );
  const begin = (next: number) => {
    activeGesture.current = true;
    draftRef.current = normalizeProgressValue(next);
    // Do not set state here. Replacing a controlled range on pointer-down can
    // cancel WebKit's native drag and has caused iOS render/crash loops.
  };
  const preview = (nextValue: number) => {
    const next = normalizeProgressValue(nextValue);
    draftRef.current = next;
    setDraft(next);
  };
  const finish = (nextValue: number) => {
    if (!activeGesture.current) return;
    activeGesture.current = false;
    const next = normalizeProgressValue(nextValue);
    draftRef.current = next;
    setDraft(null);
    if (next !== value) onCommit(next);
  };
  const commitDraft = (nextValue: number) => {
    const next = normalizeProgressValue(nextValue);
    activeGesture.current = false;
    draftRef.current = next;
    setDraft(null);
    if (next !== value) onCommit(next);
  };
  const cancel = () => {
    activeGesture.current = false;
    draftRef.current = value;
    setDraft(null);
  };

  return (
    <div className="task-progress-shell">
      <input
        type="range"
        min="0"
        max="100"
        step="5"
        value={shown}
        data-home-swipe-lock="true"
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => { event.stopPropagation(); begin(targetProgressValue(event.target)); }}
        onPointerMove={(event) => event.stopPropagation()}
        onPointerUp={(event) => { event.stopPropagation(); finish(targetProgressValue(event.target)); }}
        onPointerCancel={(event) => { event.stopPropagation(); cancel(); }}
        onInput={(event) => { event.stopPropagation(); preview(targetProgressValue(event.target)); }}
        onKeyUp={(event) => {
          event.stopPropagation();
          if (PROGRESS_KEYS.has(event.key)) commitDraft(targetProgressValue(event.target));
        }}
        onBlur={(event) => {
          if (draft !== null || activeGesture.current) commitDraft(targetProgressValue(event.target));
        }}
        className="task-progress-range flex-1 min-w-0"
        style={{ "--task-progress": `${shown}%` } as CSSProperties}
        aria-label={label}
      />
      <span className={`task-progress-value${compact ? " task-progress-value-compact" : ""}`}>{shown}%</span>
    </div>
  );
}

function proposalErrorMessage(error: unknown, t: (key: string) => string): string {
  const code = error instanceof Error ? error.message : "";
  if (
    code === "share_not_found" ||
    code === "event_not_in_share" ||
    code === "share_forbidden" ||
    code === "proposal_unchanged" ||
    code === "share_propose_failed"
  ) {
    return t("people.proposal.failed");
  }
  return t("people.proposal.failed");
}

/** Read-only summary card for an event. Edit opens the full editor. */
export default function EventDetailSheet(props: { event: SchedEvent | null; onClose: () => void; onEdit: (event: SchedEvent) => void; readOnly?: boolean }) {
  const t = useT();
  const [selected, setSelected] = useState<SchedEvent | null>(null);
  const separate = useStore((s) => s.separateEvents);
  const own = useStore((s) => s.events);
  const shared = useStore((s) => s.sharedEvents);
  useEffect(() => { setSelected(null); }, [props.event]);
  if (props.event?.combinedSources?.length && !selected) {
    return <Sheet open onClose={props.onClose} title={t("calendar.combinedSources")}>
      <div className="space-y-3 pb-3">
        <p className="text-sm" style={{ color: "var(--text-dim)" }}>{t("calendar.combineHelp")}</p>
        {props.event.combinedSources.map((source) => {
          const current = isSharedEvent(source) ? shared[sharedEventStoreKey(source.shareId, source.id)] : own.find((event) => event.id === source.id);
          if (!current) return null;
          const occurrence = { ...current, date: source.date };
          return <Tap key={`${isSharedEvent(source) ? source.shareId : "own"}:${source.id}`} onClick={() => setSelected(occurrence)} className="w-full rounded-2xl p-4 text-left" style={{ background: "var(--fill)" }}>
            <div className="font-semibold">{current.title}</div>
            <div className="text-xs mt-1" style={{ color: "var(--text-dim)" }}>{source.date} · {fmtTime(current.start)}–{fmtTime(current.end)}{isSharedEvent(current) ? ` · ${current.shareOwnerName || t("ui.calendar")}` : ""}</div>
          </Tap>;
        })}
        <Tap onClick={() => { separate(props.event?.combinedGroupIds || []); props.onClose(); }} className="w-full py-3 text-center">{t("calendar.separate")}</Tap>
      </div>
    </Sheet>;
  }
  return <SingleEventDetailSheet event={selected || props.event} onClose={selected ? () => setSelected(null) : props.onClose} onEdit={props.onEdit} readOnly={props.readOnly}/>;
}

function SingleEventDetailSheet({
  event: initialEvent,
  onClose,
  onEdit,
  readOnly,
}: {
  event: SchedEvent | null;
  onClose: () => void;
  onEdit: (e: SchedEvent) => void;
  readOnly?: boolean;
}) {
  const t = useT();
  const mapsProvider = useStore((s) => s.mapsProvider);
  const goals = useStore((s) => s.goals);
  const updateEvent = useStore((s) => s.updateEvent);
  const setSharedEventLocalColor = useStore((s) => s.setSharedEventLocalColor);
  const addEvent = useStore((s) => s.addEvent);
  const toggleShareHidden = useStore((s) => s.toggleShareHidden);
  const sharingConfig = useStore((s) => s.sharingConfig);
  const tier = useStore((s) => s.tier);
  const eventId = initialEvent?.id;
  const initialSharedKey = initialEvent && isSharedEvent(initialEvent) ? sharedEventStoreKey(initialEvent.shareId, initialEvent.id) : null;
  const storeEvent = useStore((s) =>
    initialSharedKey ? s.sharedEvents[initialSharedKey] || null : eventId ? s.events.find((e) => e.id === eventId) : null
  );
  const tasks = storeEvent?.tasks || initialEvent?.tasks || [];
  const event = initialEvent && storeEvent
    ? { ...storeEvent, date: initialEvent.date, start: initialEvent.start, end: initialEvent.end, tasks }
    : initialEvent ? { ...initialEvent, tasks } : null;
  const [schoolNote, setSchoolNote] = useState("");
  useEffect(() => setSchoolNote(event?.notes || ""), [event?.id, event?.notes]);
  const sharedLocalColor = useStore((s) => initialSharedKey ? s.sharedEventLocalOverrides[initialSharedKey]?.color : undefined);
  const hasLiveTraffic = TIERS[tier].limits.liveTraffic;
  const [geo, setGeo] = useState<GeoPoint | null>(null);
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [dist, setDist] = useState<number | null>(null);
  const [live, setLive] = useState<LiveCommute | null>(null);
  const [paywall, setPaywall] = useState(false);
  const [doneScopePrompt, setDoneScopePrompt] = useState(false);
  const [scopedPatch, setScopedPatch] = useState<Partial<SchedEvent> | null>(null);
  const [shareBusy, setShareBusy] = useState<"hide" | "leave" | null>(null);
  const [shareFlowOpen, setShareFlowOpen] = useState(false);
  const [proposeOpen, setProposeOpen] = useState(false);
  const [proposeDraft, setProposeDraft] = useState<{ date: string; start: string; end: string; note: string } | null>(null);
  const [proposeBusy, setProposeBusy] = useState(false);
  const [proposeError, setProposeError] = useState("");
  const [proposeSent, setProposeSent] = useState(false);
  const [taskProposal, setTaskProposal] = useState<{ taskId: string; state: "sending" | "sent" | "failed" } | null>(null);
  const [sharedMoreColorsOpen, setSharedMoreColorsOpen] = useState(false);
  const [sharedHexColorDraft, setSharedHexColorDraft] = useState("");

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
    if (open) setSharedHexColorDraft(sharedLocalColor || "");
    if (!open) {
      setDoneScopePrompt(false);
      setScopedPatch(null);
      setProposeOpen(false);
      setProposeDraft(null);
      setProposeError("");
      setProposeSent(false);
      setTaskProposal(null);
      setSharedMoreColorsOpen(false);
      setSharedHexColorDraft("");
    }
  }, [open, sharedLocalColor]);

  if (!event) return <Sheet open={false} onClose={onClose} title=""><div /></Sheet>;

  const m = CATEGORY_META[event.category] || CATEGORY_META.other;
  const sharedEvent = isSharedEvent(event) ? event : null;
  const shared = !!sharedEvent;
  const sharedEditable = sharedEvent ? canEditShared(sharedEvent) : false;
  const sharedAccent = sharedEvent ? shareOwnerAccent(sharedEvent.shareOwnerUid) : null;
  const eventColor = resolveEventColor(event, sharedAccent?.border || m.color);
  const target = resolveProvider(mapsProvider);
  const when = dayjs(`${event.date}T${event.start}`);
  // Distance from the user right now (all tiers) — drives the "you're already here" state.
  const hereKm = userCoords && geo ? distanceKm({ lat: userCoords.lat, lon: userCoords.lng }, { lat: geo.lat, lon: geo.lon }) : null;
  const alreadyHere = hereKm != null && hereKm < 0.16;
  const dur = Math.round(durationH(event) * 10) / 10;
  const recurs = (!!event.recurrence && event.recurrence !== "none") || (!!event.rotationCycleId && Number.isInteger(event.rotationDayIndex));
  const allDay = !!event.allDay && !event.reminder;
  const reminder = !!event.reminder;
  const series = storeEvent || event;
  const proposeSharedPatch = (patch: Partial<SchedEvent>) => {
    if (!shared) return false;
    if (!sharedEditable) {
      haptics.warning();
      return true;
    }
    void proposeSharedEventEdit({ shareId: sharedEvent.shareId, eventId: sharedEvent.id, patch })
      .then(() => haptics.success())
      .catch(() => haptics.error());
    haptics.selection();
    return true;
  };
  const applyScopedPatch = (patch: Partial<SchedEvent>) => {
    if (proposeSharedPatch(patch)) return;
    if (recurs) {
      haptics.warning();
      setScopedPatch(patch);
      return;
    }
    updateEvent(event.id, patch);
    haptics.selection();
  };
  const commitTaskPatch = (patch: Pick<SchedEvent, "tasks">, taskId: string) => {
    if (!shared) {
      applyScopedPatch(patch);
      return;
    }
    // A shared checklist is opt-in. Even with edit access, changes remain a
    // proposal so the owner confirms before their event changes for everyone.
    if (!sharedEditable || sharedEvent.shareCapabilities?.tasks === false) {
      haptics.warning();
      setTaskProposal({ taskId, state: "failed" });
      return;
    }
    if (taskProposal?.state === "sending") return;
    setTaskProposal({ taskId, state: "sending" });
    void proposeSharedEventEdit({ shareId: sharedEvent.shareId, eventId: sharedEvent.id, patch })
      .then(() => {
        setTaskProposal({ taskId, state: "sent" });
        haptics.success();
      })
      .catch(() => {
        setTaskProposal({ taskId, state: "failed" });
        haptics.error();
    });
    haptics.selection();
  };
  const toggleTask = (taskId: string) => {
    const patch = {
      tasks: tasks.map((task) => task.id === taskId ? toggleTaskProgress(task) : task),
    };
    commitTaskPatch(patch, taskId);
  };
  const toggleSubtask = (taskId: string, subtaskId: string) => {
    const patch = {
      tasks: tasks.map((task) => task.id === taskId ? {
        ...toggleSubtaskProgress(task, subtaskId),
      } : task),
    };
    commitTaskPatch(patch, subtaskId);
  };
  const setTaskProgressDirect = (taskId: string, progress: number) => {
    if (shared) return;
    applyScopedPatch({ tasks: tasks.map((task) => task.id === taskId ? setTaskProgress(task, progress) : task) });
  };
  const setSubtaskProgressDirect = (taskId: string, subtaskId: string, progress: number) => {
    if (shared) return;
    applyScopedPatch({ tasks: tasks.map((task) => task.id === taskId ? setSubtaskProgress(task, subtaskId, progress) : task) });
  };
  const applyPatchScope = (scope: "this" | "series") => {
    if (!scopedPatch) return;
    const plan = scopedEventMutationPlan(series, event, scopedPatch, scope);
    if (plan.kind === "detach") {
      updateEvent(plan.eventId, plan.seriesPatch);
      addEvent(plan.detached);
    } else {
      updateEvent(plan.eventId, plan.patch);
    }
    setScopedPatch(null);
    haptics.success();
  };
  const applyDoneScope = (scope: "this" | "series") => {
    const nextDone = !event.done;
    if (shared) {
      if (!sharedEditable) {
        haptics.warning();
        setDoneScopePrompt(false);
        return;
      }
      const patch = { ...recurringDonePatchForScope(series, event.date, nextDone, scope), ...(nextDone ? { cancelled: false } : {}) };
      void proposeSharedEventEdit({ shareId: sharedEvent.shareId, eventId: sharedEvent.id, patch }).catch(() => haptics.error());
      setDoneScopePrompt(false);
      haptics.success();
      return;
    }
    updateEvent(event.id, { ...recurringDonePatchForScope(series, event.date, nextDone, scope), ...(nextDone ? { cancelled: false } : {}) });
    setDoneScopePrompt(false);
    haptics.success();
  };
  const timeLabel = allDay
    ? t("detail.allDay")
    : reminder
      ? fmtTime(event.start)
      : `${fmtTime(event.start)} – ${fmtTime(event.end)} · ${dur}h`;
  const mapDestination = geo ? `${geo.lat},${geo.lon}` : (loc || "");
  const eventCommuteMethod = event.commuteMethod || goals.commuteMethod || "transit";
  const hideSharedEvent = () => {
    if (!shared) return;
    toggleShareHidden("event", sharedEventStoreKey(sharedEvent.shareId, sharedEvent.id), true);
    haptics.selection();
    onClose();
  };
  const openProposeReschedule = () => {
    if (!shared) return;
    setProposeDraft({ date: event.date, start: event.start, end: event.end, note: "" });
    setProposeError("");
    setProposeSent(false);
    setProposeOpen(true);
    haptics.selection();
  };
  const submitProposeReschedule = async () => {
    if (!shared || !proposeDraft || proposeBusy) return;
    if (proposeDraft.end <= proposeDraft.start) {
      setProposeError(t("people.proposal.invalidTime"));
      return;
    }
    setProposeBusy(true);
    setProposeError("");
    try {
      await proposeReschedule({
        shareId: sharedEvent.shareId,
        eventId: sharedEvent.id,
        proposed: { date: proposeDraft.date, start: proposeDraft.start, end: proposeDraft.end },
        note: proposeDraft.note.trim() || undefined,
      });
      setProposeSent(true);
      haptics.success();
    } catch (err) {
      setProposeError(proposalErrorMessage(err, t));
      haptics.error();
    } finally {
      setProposeBusy(false);
    }
  };
  const leaveSharedShare = async () => {
    if (!shared || shareBusy) return;
    setShareBusy("leave");
    try {
      await leaveShare(sharedEvent.shareId);
      toggleShareHidden("share", sharedEvent.shareId, true);
      haptics.success();
      onClose();
    } catch {
      haptics.error();
    } finally {
      setShareBusy(null);
    }
  };

  return (
    <>
      <Sheet open={open} onClose={onClose} title="">
        <div className="space-y-4 pb-2">
          {shared && (
            <div className="rounded-2xl p-3 flex items-center gap-3" style={{ background: sharedAccent?.background, border: `1px solid ${sharedAccent?.border || "var(--card-border)"}` }}>
              <div className="w-9 h-9 rounded-xl flex items-center justify-center text-[12px] font-black text-white shrink-0" style={{ background: sharedAccent?.border }}>
                {(sharedEvent.shareOwnerName || sharedEvent.shareOwnerHandle || "?").split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?"}
              </div>
              <div className="min-w-0 text-[13px] leading-snug">
                <div className="font-semibold">{sharedEditable ? t("people.event.editableBy", { name: sharedEvent.shareOwnerName }) : t("people.event.viewOnlyBy", { name: sharedEvent.shareOwnerName })}</div>
                <div className="truncate" style={{ color: "var(--text-dim)" }}>{sharedEvent.shareOwnerHandle ? `@${sharedEvent.shareOwnerHandle}` : sharedEvent.shareOwnerUid}</div>
              </div>
            </div>
          )}

          {shared && (
            <div className="rounded-2xl p-3.5 space-y-2.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <div className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: "var(--accent-soft)" }}>
                <Palette size={15} />
                <span>{t("workspace.form.color")}</span>
                <span className="ml-auto text-[11px] font-medium" style={{ color: "var(--text-dim)" }}>{t("eventDetail.onlyYouColor")}</span>
              </div>
              <div className="grid grid-cols-6 gap-2">
                <Tap
                  haptic="selection"
                  onClick={() => setSharedEventLocalColor(sharedEvent.shareId, sharedEvent.id)}
                  ariaLabel="Use shared color"
                  className="min-h-[34px] rounded-xl flex items-center justify-center text-[10px] font-semibold"
                  style={{ background: !sharedLocalColor ? "var(--grad)" : "var(--fill-2)", color: !sharedLocalColor ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}
                >
                  Auto
                </Tap>
                {IOS_CALENDAR_COLOR_PALETTE.map(({ color, label }) => {
                  const active = sharedLocalColor === color;
                  return (
                    <Tap
                      key={color}
                      haptic="selection"
                      onClick={() => setSharedEventLocalColor(sharedEvent.shareId, sharedEvent.id, color)}
                      ariaLabel={`Use ${label.toLowerCase()} for me`}
                      className="min-h-[34px] rounded-xl flex items-center justify-center"
                      style={{ background: color, boxShadow: active ? `0 0 0 3px ${color}55` : "none", border: active ? "2px solid #fff" : "1px solid rgba(255,255,255,0.25)" }}
                    >
                      {active && <Check size={14} color="#fff" strokeWidth={3} />}
                    </Tap>
                  );
                })}
              </div>
              <Tap haptic="selection" onClick={() => setSharedMoreColorsOpen((open) => !open)} className="w-full rounded-xl px-3 py-2.5 flex items-center gap-2 text-left" style={{ background: "var(--fill-2)", border: "1px solid var(--card-border)" }}>
                <span className="w-5 h-5 rounded-full shrink-0" style={{ background: sharedLocalColor || sharedAccent?.border || "var(--grad)", border: "1px solid var(--card-border)" }} />
                <span className="flex-1 text-[11.5px] font-semibold">{t("eventDetail.moreColorsExact")}</span>
                <ChevronDown size={14} color="var(--text-dim)" style={{ transform: sharedMoreColorsOpen ? "rotate(180deg)" : undefined, transition: "transform 160ms ease" }} />
              </Tap>
              {sharedMoreColorsOpen && (
                <div className="rounded-xl p-2.5 space-y-2.5" style={{ background: "var(--fill-2)", border: "1px solid var(--card-border)" }}>
                  <div className="grid grid-cols-6 gap-1.5">
                    {EXTENDED_EVENT_COLORS.map(({ color, label }) => {
                      const active = sharedLocalColor === color;
                      return <Tap key={color} haptic="selection" onClick={() => setSharedEventLocalColor(sharedEvent.shareId, sharedEvent.id, color)} ariaLabel={`Use ${label.toLowerCase()} for me`} className="h-7 rounded-lg flex items-center justify-center" style={{ background: color, border: active ? "2px solid #fff" : "1px solid rgba(255,255,255,0.2)", boxShadow: active ? `0 0 0 2px ${color}66` : "none" }}>{active && <Check size={12} color="#fff" strokeWidth={3} />}</Tap>;
                    })}
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="relative w-9 h-9 rounded-full shrink-0 cursor-pointer overflow-hidden" style={{ background: sharedLocalColor || sharedAccent?.border || "var(--grad)", border: "2px solid var(--card-border)" }} aria-label={t("eventDetail.chooseExactAria")}>
                      <input type="color" value={normalizeHexColor(sharedLocalColor) || "#7c5cff"} onChange={(ev) => setSharedEventLocalColor(sharedEvent.shareId, sharedEvent.id, normalizeHexColor(ev.target.value))} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" />
                    </label>
                    <input
                      value={sharedHexColorDraft}
                      onChange={(ev) => {
                        const raw = ev.target.value;
                        setSharedHexColorDraft(raw);
                        if (!raw.trim()) setSharedEventLocalColor(sharedEvent.shareId, sharedEvent.id);
                        else {
                          const normalized = normalizeHexColor(raw);
                          if (normalized) setSharedEventLocalColor(sharedEvent.shareId, sharedEvent.id, normalized);
                        }
                      }}
                      placeholder="#RRGGBB"
                      inputMode="text"
                      spellCheck={false}
                      className="input h-9 flex-1 text-[12px]"
                      aria-label={t("eventDetail.exactHexAria")}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* header */}
          <div className="flex items-start gap-3">
            <Tap haptic="selection" onClick={() => {
              if (shared && !sharedEditable) {
                haptics.warning();
                return;
              }
              if (recurs) {
                haptics.warning();
                setDoneScopePrompt(true);
              } else if (shared) {
                const nextDone = !event.done;
                void proposeSharedEventEdit({ shareId: sharedEvent.shareId, eventId: sharedEvent.id, patch: { done: nextDone, ...(nextDone ? { cancelled: false } : {}) } }).catch(() => haptics.error());
              } else {
                const nextDone = !event.done;
                updateEvent(event.id, { done: nextDone, completedAt: nextDone ? Date.now() : undefined });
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
                {recurs && <span className="inline-flex items-center gap-1"><Repeat size={11} /> {t(`rec.${event.recurrence}`)}</span>}
                {event.priority === "urgent" && <span className="font-semibold" style={{ color: "#ff6b6b" }}>{t("editor.priorityUrgent")}</span>}
                {event.priority === "important" && <span className="font-semibold" style={{ color: "#ffb454" }}>{t("editor.priorityImportant")}</span>}
                {event.done && <span className="inline-flex items-center gap-1" style={{ color: "#4ade80" }}><Check size={11} /> {t("detail.done")}</span>}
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
          {readOnly && (
            <div className="rounded-2xl px-3.5 py-3 text-[12px] leading-snug" style={{ color: "var(--text-dim)", background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <strong style={{ color: "var(--text)" }}>School schedule item</strong><br />Date and time come from the connected school platform. Track completion or add a personal note in Fasti; edit the schedule in your school portal.
              <textarea aria-label="Personal Fasti note" value={schoolNote} onChange={(e) => setSchoolNote(e.target.value)} placeholder="Add a personal note…" maxLength={2000} className="w-full mt-2 rounded-xl px-3 py-2 text-[12px] outline-none" style={{ color: "var(--text)", background: "var(--card)", border: "1px solid var(--card-border)" }} />
              <Tap haptic="light" onClick={() => { if (event) updateEvent(event.id, { notes: schoolNote.trim() || undefined }); }} className="mt-2 rounded-xl px-3 py-2 text-[11px] font-semibold" style={{ color: "var(--accent-soft)", background: "var(--card)", border: "1px solid var(--card-border)" }}>Save personal note</Tap>
            </div>
          )}
          <div className="glass rounded-2xl p-3.5 flex items-center gap-3">
            <Clock size={18} color="var(--accent-soft)" className="shrink-0" />
            <div className="text-[14px]">
              <div className="font-semibold">{when.format("ddd, MMM D")}</div>
              <div style={{ color: "var(--text-dim)" }}>{timeLabel}</div>
            </div>
          </div>
          <WeatherChip dateISO={event.date} time={allDay ? undefined : event.start} location={event.location} eventTitle={event.title} variant="card" />

          <EventRoom room={event.room} />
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
                  onMethodChange={(method) => applyScopedPatch({ commuteMethod: method })}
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
          {Array.isArray(event.importRevisionHistory) && !!event.importRevisionHistory.length && <details className="growth-surface">
            <summary className="min-h-11 cursor-pointer font-semibold">{t("growth.history")}</summary>
            {[...event.importRevisionHistory].filter((revision) => revision?.before && revision?.after).reverse().map((revision, index) => <div key={`${revision.jobId}:${index}`} className="growth-review-row mt-2">
              <strong className="text-sm">{t("growth.updatedAt", { date: new Date(revision.at).toLocaleString() })}</strong>
              <p className="growth-secondary mt-1">{revision.before.title} · {revision.before.date} · {revision.before.start}–{revision.before.end}</p>
              <p className="growth-secondary">→ {revision.after.title} · {revision.after.date} · {revision.after.start}–{revision.after.end}</p>
            </div>)}
          </details>}
          {event.notes?.trim() && (
            <div className="glass rounded-2xl p-3.5 flex items-start gap-3">
              <FileText size={18} color="var(--accent-soft)" className="shrink-0 mt-0.5" />
              <div className="text-[14px] whitespace-pre-wrap leading-relaxed">{event.notes}</div>
            </div>
          )}

          {/* v3: generically render any extra fields the server attached to this
              event (a new field ships server-only and still shows up here). */}
          {extraEventDetails(event).length > 0 && (
            <div className="glass rounded-2xl p-3.5 space-y-1.5">
              {extraEventDetails(event).map(({ label, value }) => (
                <div key={label} className="flex items-baseline justify-between gap-3 text-[13.5px]">
                  <span style={{ color: "var(--text-dim)" }}>{label}</span>
                  <span className="text-right font-medium break-words">{value}</span>
                </div>
              ))}
            </div>
          )}

          {tasks.length > 0 && (
            <div className="glass rounded-2xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[13px] font-bold" style={{ color: "var(--accent-soft)" }}>
                <span className="inline-flex items-center gap-2"><ListChecks size={15} /> {t("detail.tasks")}</span>
                {taskProposal?.state === "sending" && <span className="text-[11px]">{t("people.proposal.sending")}</span>}
                {taskProposal?.state === "sent" && <span className="text-[11px]">{t("people.proposal.sent")}</span>}
                {taskProposal?.state === "failed" && <span className="text-[11px]" style={{ color: "#ff8f9b" }}>{t("people.proposal.failed")}</span>}
              </div>
              {tasks.map((task) => {
                const percent = taskProgress(task);
                const complete = percent >= 100;
                const tracksProgress = taskTracksProgress(task);
                return (
                  <div key={task.id} className="rounded-xl overflow-hidden" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", opacity: complete ? 0.72 : 1 }}>
                    <Tap haptic="selection" disabled={taskProposal?.state === "sending"} onClick={() => toggleTask(task.id)}
                      className="w-full flex items-start gap-2 p-2 text-left">
                      <span className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0" style={{ background: complete ? "var(--grad)" : "var(--fill-2)", border: complete ? "1px solid transparent" : "1px solid var(--card-border)", color: complete ? "#fff" : "var(--accent-soft)" }}>
                        {complete && <Check size={13} strokeWidth={3} />}
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[13.5px] flex-1 min-w-0 truncate" style={{ textDecoration: complete ? "line-through" : "none" }}>{task.text}</span>
                          {task.type && <span className="px-1.5 py-0.5 rounded-md text-[9px] font-bold uppercase shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent-soft)" }}>{t(`task.type.${task.type}`)}</span>}
                        </span>
                      </span>
                    </Tap>
                    {!shared && tracksProgress && <div className="px-2 pb-2 pl-10">
                      <TaskProgressRange
                        value={percent}
                        label={`${t("task.progress")}: ${task.text}`}
                        onCommit={(next) => setTaskProgressDirect(task.id, next)}
                      />
                    </div>}
                    {!!task.subtasks?.length && (
                      <div className="px-2 pb-2 pl-12 space-y-1">
                        {task.subtasks.map((subtask) => {
                          const subPercent = taskProgress(subtask);
                          const subComplete = subPercent >= 100;
                          return (
                            <div key={subtask.id} className="rounded-lg px-2 py-1.5" style={{ background: "var(--fill-2)" }}>
                              <Tap haptic="selection" disabled={taskProposal?.state === "sending"} onClick={() => toggleSubtask(task.id, subtask.id)} className="w-full flex items-center gap-2 text-left">
                                <span className="w-5 h-5 rounded-md flex items-center justify-center shrink-0" style={{ background: subComplete ? "var(--grad)" : "var(--fill)", border: subComplete ? "1px solid transparent" : "1px solid var(--card-border)", color: subComplete ? "#fff" : "var(--accent-soft)" }}>
                                  {subComplete && <Check size={11} strokeWidth={3} />}
                                </span>
                                <span className="text-[12px] flex-1 min-w-0 truncate" style={{ textDecoration: subComplete ? "line-through" : "none" }}>{subtask.text}</span>
                                <span className="text-[9px] tabular-nums shrink-0" style={{ color: "var(--text-dim)" }}>×{taskWeight(subtask)}</span>
                                {subtask.type && <span className="px-1 py-0.5 rounded text-[8px] font-bold uppercase shrink-0" style={{ color: "var(--accent-soft)" }}>{t(`task.type.${subtask.type}`)}</span>}
                              </Tap>
                              {!shared && tracksProgress && <div className="mt-1">
                                <TaskProgressRange
                                  value={subPercent}
                                  compact
                                  label={`${t("task.progress")}: ${subtask.text}`}
                                  onCommit={(next) => setSubtaskProgressDirect(task.id, subtask.id, next)}
                                />
                              </div>}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {!shared && <EventCalendarSyncRow event={event} />}

          {shared && sharingConfig?.sharing.proposals && !proposeOpen && (
            <Tap haptic="light" onClick={openProposeReschedule} className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl text-[13px] font-semibold" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
              <CalendarClock size={15} /> {t("people.proposal.propose")}
            </Tap>
          )}

          {shared && proposeOpen && proposeDraft && (
            <div className="glass rounded-2xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[13px] font-bold" style={{ color: "var(--accent-soft)" }}>
                  <CalendarClock size={15} /> {t("people.proposal.propose")}
                </div>
                <Tap haptic="light" onClick={() => setProposeOpen(false)} className="w-6 h-6 rounded-full flex items-center justify-center" style={{ background: "var(--fill)" }}>
                  <X size={13} />
                </Tap>
              </div>
              {proposeSent ? (
                <div className="text-[13px] font-semibold text-center py-2" style={{ color: "var(--accent-soft)" }}>{t("people.proposal.sent")}</div>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    <input type="date" value={proposeDraft.date} onChange={(e) => setProposeDraft({ ...proposeDraft, date: e.target.value })}
                      className="col-span-3 rounded-xl px-2.5 py-2 text-[13px]" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }} />
                    <input type="time" value={proposeDraft.start} onChange={(e) => setProposeDraft({ ...proposeDraft, start: e.target.value })}
                      className="rounded-xl px-2.5 py-2 text-[13px] col-span-1" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }} />
                    <input type="time" value={proposeDraft.end} onChange={(e) => setProposeDraft({ ...proposeDraft, end: e.target.value })}
                      className="rounded-xl px-2.5 py-2 text-[13px] col-span-1" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }} />
                  </div>
                  <input type="text" value={proposeDraft.note} maxLength={200} onChange={(e) => setProposeDraft({ ...proposeDraft, note: e.target.value })}
                    placeholder={t("people.proposal.notePlaceholder")}
                    className="w-full rounded-xl px-2.5 py-2 text-[13px]" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }} />
                  {proposeError && <div className="text-[12px] font-semibold text-center" style={{ color: "#ff8f9b" }}>{proposeError}</div>}
                  <PrimaryButton onClick={() => void submitProposeReschedule()} disabled={proposeBusy}>
                    {proposeBusy ? t("people.proposal.sending") : t("people.proposal.send")}
                  </PrimaryButton>
                </>
              )}
            </div>
          )}

          {shared && (
            <div className="grid grid-cols-2 gap-2">
              <Tap haptic="light" onClick={hideSharedEvent} className="min-w-0 flex items-center justify-center gap-2 py-3 rounded-2xl text-[13px] font-semibold" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
                <EyeOff size={15} /> <span className="truncate">{t("people.event.hide")}</span>
              </Tap>
              <Tap haptic="light" onClick={() => void leaveSharedShare()} className="min-w-0 flex items-center justify-center gap-2 py-3 rounded-2xl text-[13px] font-semibold" style={{ background: "color-mix(in srgb, #ff6b6b 14%, transparent)", border: "1px solid color-mix(in srgb, #ff6b6b 32%, transparent)", color: "#ff8f8f", opacity: shareBusy === "leave" ? 0.7 : 1 }}>
                <LogOut size={15} /> <span className="truncate">{t("people.event.leave")}</span>
              </Tap>
            </div>
          )}

          {(!shared || sharedEditable) && !readOnly && (
            <div className="grid grid-cols-2 gap-2">
              {sharingConfig?.sharing.enabled && !shared && (
                <Tap haptic="selection" onClick={() => { haptics.selection(); setShareFlowOpen(true); }} className="min-w-0 flex items-center justify-center gap-2 py-3 rounded-2xl text-[13px] font-semibold" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
                  <Share2 size={15} /> <span className="truncate">{t("detail.share")}</span>
                </Tap>
              )}
              <PrimaryButton onClick={() => { haptics.impact("light"); onEdit(event); }} className={sharingConfig?.sharing.enabled && !shared ? "" : "col-span-2"}>
                <span className="inline-flex items-center gap-2"><Pencil size={16} /> {t("detail.edit")}</span>
              </PrimaryButton>
            </div>
          )}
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
      <Sheet open={!!scopedPatch} onClose={() => setScopedPatch(null)} title={t("recur.title")}>
        <p className="text-[13px] mb-4" style={{ color: "var(--text-dim)" }}>{t("recur.sub")}</p>
        <div className="space-y-2.5 pb-1">
          <DoneScopeOption icon={CalendarClock} title={t("recur.thisOnly")} sub={t("recur.thisSub")} onClick={() => applyPatchScope("this")} />
          <DoneScopeOption icon={Repeat} title={t("recur.all")} sub={t("recur.allSub")} grad onClick={() => applyPatchScope("series")} />
          <Tap haptic="light" onClick={() => setScopedPatch(null)} className="w-full py-3 rounded-2xl text-[13px] font-semibold text-center" style={{ color: "var(--text-dim)" }}>
            {t("common.cancel")}
          </Tap>
        </div>
      </Sheet>
      <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="pro" source="event_detail" context="commute" />
      <ShareScheduleFlow
        open={shareFlowOpen}
        onClose={() => setShareFlowOpen(false)}
        initialScope={event ? shareScopeForEvent(event.id) : null}
      />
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
