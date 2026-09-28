import { useMemo, useState, useEffect, type CSSProperties } from "react";
import dayjs from "dayjs";
import { Trash2, Lock, Link2, ArrowRight, X, Plus, GraduationCap, Repeat, Layers, CalendarClock, Search, MapPin, AlertTriangle, ChevronDown, Check, ImagePlus, Palette, ListChecks, BriefcaseBusiness } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Sheet, PrimaryButton, Tap } from "./ui";
import { CATEGORY_META } from "../lib/theme";
import type { SchedEvent, Category, Recurrence, EventTask, EventPriority, EventAppearance, TaskType } from "../lib/types";
import { TAG_PRESETS } from "../lib/types";
import { haptics } from "../lib/haptics";
import { todayISO, conflictsFor, fmtTime, toMin, fromMin } from "../lib/date";
import { MULTI_DAY_MAX_SPAN_DAYS } from "../lib/eventSanitize";
import { useStore } from "../lib/store";
import { inferCategory, linksFor, otherId } from "../lib/links";
import { useT } from "../lib/useT";
import { CommuteMethodMark, RIDESHARE_METHODS, STANDARD_COMMUTE_METHODS } from "./CommuteMethodMark";
import { isPayEvent } from "../lib/finance";
import { IOS_CALENDAR_COLOR_PALETTE, normalizeHexColor } from "../lib/calendarColors";
import { EVENT_APPEARANCE_ANGLES, EVENT_APPEARANCE_GROUPS, EVENT_APPEARANCE_SCALES, EXTENDED_EVENT_COLORS, appearancePatternLabel, eventAppearanceStyle, normalizeEventAppearance, resolveEventColor } from "../lib/eventAppearance";
import { matchingMeetingGroupSiblings, recurringDonePatchForScope, scopedEventDeletePlan, scopedEventMutationPlan } from "../lib/recurrenceScope";
import { flushAnalytics, trackAnalyticsEvent } from "../lib/analytics";
import { setSubtaskProgress, setTaskProgress, setTaskProgressTracking, taskProgress, taskTracksProgress, taskWeight, toggleSubtaskProgress, toggleTaskProgress } from "../lib/taskProgress";
import { isReceivedSharedProjection } from "../lib/sharedEventIdentity";
import { isConflictAlertSuppressed } from "../lib/retention";

const CATS = Object.keys(CATEGORY_META) as Category[];
const RECUR: Recurrence[] = ["none", "daily", "weekly", "biweekly", "monthly"];
const REMINDERS: (number | null | undefined)[] = [undefined, null, 10, 15, 30, 60];
const PRIORITIES: { value: EventPriority; key: string; tone: string }[] = [
  { value: "normal", key: "editor.priorityNormal", tone: "var(--accent)" },
  { value: "important", key: "editor.priorityImportant", tone: "#ffb454" },
  { value: "urgent", key: "editor.priorityUrgent", tone: "#ff6b6b" },
];
const EVENT_COLORS = IOS_CALENDAR_COLOR_PALETTE.map((entry) => entry.color);
const taskId = () => Math.random().toString(36).slice(2, 9);
const TASK_TYPES: TaskType[] = ["todo", "reading", "essay", "project", "revision"];

const clampSpanDays = (days: number) => Math.min(MULTI_DAY_MAX_SPAN_DAYS, Math.max(1, Math.round(days || 1)));
const addDaysISO = (date: string, days: number) => {
  const start = dayjs(date || todayISO());
  return (start.isValid() ? start : dayjs(todayISO())).add(clampSpanDays(days), "day").format("YYYY-MM-DD");
};

export default function EventEditor({
  open,
  onClose,
  initial,
  onSave,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  initial?: Partial<SchedEvent> | null;
  onSave: (e: Omit<SchedEvent, "id">) => void;
  onDelete?: () => void;
}) {
  const t = useT();
  const investmentProfile = useStore((s) => s.investmentProfile);
  const courses = useStore((s) => s.courses);
  const allEvents = useStore((s) => s.events);
  const retention = useStore((s) => s.retention);
  const personalEvents = useMemo(() => allEvents.filter((event) => !isReceivedSharedProjection(event)), [allEvents]);
  const rotationCycles = useStore((s) => s.rotationCycles);
  const breaks = useStore((s) => s.breaks);
  const links = useStore((s) => s.links);
  const addLink = useStore((s) => s.addLink);
  const removeLink = useStore((s) => s.removeLink);
  const updateEvent = useStore((s) => s.updateEvent);
  const addEvent = useStore((s) => s.addEvent);
  const canRecur = true;
  const [catTouched, setCatTouched] = useState(false);
  const [linkPicker, setLinkPicker] = useState(false);
  const [reschedule, setReschedule] = useState<{ deltaMs: number; targets: SchedEvent[] } | null>(null);
  const [scopePrompt, setScopePrompt] = useState(false);
  const [locationPrompt, setLocationPrompt] = useState(false);
  const [titlePrompt, setTitlePrompt] = useState(false);
  const [colorPrompt, setColorPrompt] = useState(false);
  const [appearanceEditorOpen, setAppearanceEditorOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [appearanceMoreOpen, setAppearanceMoreOpen] = useState(false);
  const [appearanceDrawer, setAppearanceDrawer] = useState<"colors" | "patterns" | null>(null);
  const [hexColorDraft, setHexColorDraft] = useState("");
  const [patternHexDraft, setPatternHexDraft] = useState("");
  const [conflictPrompt, setConflictPrompt] = useState(false);
  const [deleteScopePrompt, setDeleteScopePrompt] = useState(false);
  const [pendingPushFollowing, setPendingPushFollowing] = useState(false);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [e, setE] = useState<Omit<SchedEvent, "id">>(blank());
  const initialResetKey = useMemo(() => editorInitialKey(initial), [initial]);
  useEffect(() => {
    if (open) {
      // Drop the stored `deviceDirty` flag when loading an event to edit. If the synced value
      // (false) survived into the save payload, the store's `patch.deviceDirty ?? …` would keep
      // it false and the edit would never queue to push — so the next calendar pull would mirror
      // the device's old values back over the change (the all-day revert bug). Leaving it
      // undefined lets updateEvent recompute dirtiness from the actual field changes.
      setE({ ...blank(), ...initial, deviceDirty: undefined } as Omit<SchedEvent, "id">);
      setCatTouched(!!initial?.id); // existing events keep their category
      setTitlePrompt(false);
      setLocationPrompt(false);
      setColorPrompt(false);
      setAppearanceEditorOpen(false);
      setAdvancedOpen(false);
      setAppearanceMoreOpen(false);
      setAppearanceDrawer(null);
      setHexColorDraft(initial?.color || "");
      setPatternHexDraft(initial?.appearance?.patternColor || "");
      setScopePrompt(false);
      setConflictPrompt(false);
      setDeleteScopePrompt(false);
      setPendingPushFollowing(false);
      setOpenTaskId(null);
    }
  }, [open, initialResetKey]);

  const set = <K extends keyof SchedEvent>(k: K, v: SchedEvent[K]) => setE((p) => ({ ...p, [k]: v }));
  const setEventColor = (color?: string) => {
    set("color", color);
    setHexColorDraft(color || "");
  };
  const patchAppearance = (patch: Partial<EventAppearance>) => {
    set("appearance", normalizeEventAppearance({ ...(e.appearance || {}), ...patch }));
  };
  const choosePattern = (pattern: NonNullable<EventAppearance["pattern"]>) => {
    if (pattern === "solid") {
      set("appearance", undefined);
      return;
    }
    patchAppearance({ pattern });
  };

  // auto-categorize while typing the title (until the user picks a category)
  const onTitle = (title: string) => {
    setE((p) => {
      if (catTouched) return { ...p, title };
      const guess = inferCategory(title);
      return { ...p, title, category: guess ?? p.category };
    });
  };
  const pickCategory = (c: Category) => { setCatTouched(true); set("category", c); };
  const setDateKeepingSpan = (date: string) => setE((p) => {
    const nextDate = date || p.date || todayISO();
    if (p.allDay && p.endDate && p.endDate > p.date) {
      const spanDays = clampSpanDays(dayjs(p.endDate).diff(dayjs(p.date), "day"));
      return { ...p, date: nextDate, endDate: addDaysISO(nextDate, spanDays) };
    }
    return { ...p, date: nextDate };
  });

  const myId = initial?.id;
  const myLinks = myId ? linksFor(myId, links) : [];
  const countsAsPay = isPayEvent({ ...e, id: myId || "__draft__" } as SchedEvent, investmentProfile);
  const linkedCourse = e.courseId ? courses.find((course) => course.id === e.courseId) : null;
  const editingSharedEvent = !!initial && isReceivedSharedProjection(initial);

  const seriesBase = myId ? allEvents.find((x) => x.id === myId) : null;
  const hasRotation = (event?: Partial<SchedEvent> | null) => !!event?.rotationCycleId && Number.isInteger(event.rotationDayIndex);
  const wasRecurringEvent = !!(seriesBase?.recurrence && seriesBase.recurrence !== "none") || !!(initial?.recurrence && initial.recurrence !== "none") || hasRotation(seriesBase) || hasRotation(initial);
  const isRecurringEvent = wasRecurringEvent || (!!e.recurrence && e.recurrence !== "none") || hasRotation(e);
  const savePayload = (draft: Omit<SchedEvent, "id">): Omit<SchedEvent, "id"> => {
    const {
      deviceDirty: _deviceDirty,
      deviceDeletePending: _deviceDeletePending,
      deviceLocalEditAt: _deviceLocalEditAt,
      deviceLocalRevision: _deviceLocalRevision,
      deviceRemoteModifiedAt: _deviceRemoteModifiedAt,
      deviceSyncBaseline: _deviceSyncBaseline,
      deviceObservedContent: _deviceObservedContent,
      ...editableDraft
    } = draft;
    if (wasRecurringEvent && seriesBase && initial?.date && initial.date !== seriesBase.date) {
      return { ...editableDraft, date: seriesBase.date };
    }
    return editableDraft;
  };
  const occurrenceDate = initial?.date || e.date;
  const invalidTimedRange = !e.allDay && !e.reminder && !!e.start && !!e.end && toMin(e.end) <= toMin(e.start);

  // "Same meeting" matching for the scope prompt. Sharing a course/import is NOT enough —
  // ENGR LEC and ENGR TUT live under the same course but are different meetings, and a 9am
  // section is different from a 2pm one. So we key on the event's real identity — its title,
  // its weekday, and its start time-of-day — kept inside the same course/import family when
  // one exists. Imported events can also carry a stable seriesKey so Week A/Week B,
  // lecture/tutorial, and section variants stay separate while still being editable as a set.
  const norm = (s?: string) => (s || "").trim().toLowerCase().replace(/\s+/g, " ");
  const sigTitle = norm(initial?.title ?? e.title);          // identity = the original title
  const sigStart = (initial?.start ?? e.start) || "";        // …at its original time-of-day
  const sigSeries = initial?.seriesKey ?? e.seriesKey;
  const sameFamily = (x: SchedEvent) =>
    e.courseId ? x.courseId === e.courseId
      : e.importLabel ? x.importLabel === e.importLabel
        : true; // hand-made events: the title+weekday+time identity below is the only guard
  const groupSiblings = myId
    ? matchingMeetingGroupSiblings(personalEvents, {
        id: myId,
        title: sigTitle,
        start: sigStart,
        date: initial?.date ?? e.date,
        seriesKey: sigSeries,
        courseId: e.courseId,
        importLabel: e.importLabel,
      })
    : [];
  const groupLabel =
    (initial?.title || e.title || "").trim() ||
    (linkedCourse ? linkedCourse.code || linkedCourse.name : e.importLabel) ||
    e.title;
  const timeChanged = !!myId && (initial!.start !== e.start || initial!.end !== e.end);
  const groupScopeAvailable = timeChanged && groupSiblings.length > 0;

  // live time-clash detection — any other event (recurring ones expanded) that
  // overlaps this one on its date. Warns as the user picks the date/time.
  const conflicts = editingSharedEvent ? [] : conflictsFor({
    id: myId,
    date: e.date,
    start: e.start,
    end: e.end,
    allDay: e.allDay,
    reminder: e.reminder,
  }, personalEvents, { rotationCycles, breaks }).filter((other) => !isConflictAlertSuppressed(retention, { ...e, id: myId || "unsaved-event" }, other));

  // changing a title → offer to rename the same-named siblings too. This is
  // intentionally based on the original title, so typing the new name does not
  // make the matching set drift while the user edits.
  const titleTrim = e.title.trim();
  const initialTitleNorm = norm(initial?.title);
  const titleChanged = !!myId && !!titleTrim && initialTitleNorm !== norm(titleTrim);
  const titleSiblings = titleChanged
    ? personalEvents.filter((x) => x.id !== myId && !x.cancelled && norm(x.title) === initialTitleNorm && sameFamily(x))
    : [];

  // setting/changing a location → offer to copy it onto same-named events that don't already have it
  const locTrim = (e.location || "").trim();
  const locNorm = norm(locTrim);
  const initialLocNorm = norm(initial?.location);
  const locationChanged = !!myId && !!locTrim && locNorm !== initialLocNorm;
  const locationSiblings = myId && locTrim
    ? personalEvents.filter(
        (x) =>
          x.id !== myId &&
          !x.cancelled &&
          norm(x.location) !== locNorm &&
          (
            norm(x.title) === norm(e.title) ||
            (!!initialLocNorm && norm(x.location) === initialLocNorm)
          ),
      )
    : [];

  const appearanceChanged = !!myId && JSON.stringify(initial?.appearance || {}) !== JSON.stringify(e.appearance || {});
  const colorChanged = !!myId && ((initial?.color || "") !== (e.color || "") || appearanceChanged);
  const colorSiblings = colorChanged
    ? (groupSiblings.length ? groupSiblings : personalEvents.filter((x) => x.id !== myId && !x.cancelled && norm(x.title) === initialTitleNorm && sameFamily(x)))
    : [];
  const scheduleChanged = !!myId && (
    initial!.date !== e.date ||
    initial!.start !== e.start ||
    initial!.end !== e.end ||
    (initial!.endDate || "") !== (e.endDate || "") ||
    !!initial!.allDay !== !!e.allDay ||
    !!initial!.reminder !== !!e.reminder
  );
  const doneChanged = !!myId && !!wasRecurringEvent && !!initial && !!initial.done !== !!e.done;
  const recurringScopedChanged = !!myId && !!wasRecurringEvent && !!initial && (
    scheduleChanged ||
    initial.title !== e.title ||
    initial.category !== e.category ||
    (initial.location || "") !== (e.location || "") ||
    (initial.room || "") !== (e.room || "") ||
    (initial.notes || "") !== (e.notes || "") ||
    (initial.color || "") !== (e.color || "") ||
    JSON.stringify(initial.appearance || {}) !== JSON.stringify(e.appearance || {}) ||
    !!initial.cancelled !== !!e.cancelled ||
    (initial.recurrence || "none") !== (e.recurrence || "none") ||
    (initial.recurrenceEnd || "") !== (e.recurrenceEnd || "") ||
    (initial.recurrenceStepDays || 0) !== (e.recurrenceStepDays || 0) ||
    (initial.rotationCycleId || "") !== (e.rotationCycleId || "") ||
    (initial.rotationDayIndex ?? -1) !== (e.rotationDayIndex ?? -1) ||
    initial.reminderLeadMinutes !== e.reminderLeadMinutes ||
    (initial.commuteMethod || "") !== (e.commuteMethod || "") ||
    (initial.image || "") !== (e.image || "") ||
    (initial.priority || "normal") !== (e.priority || "normal") ||
    JSON.stringify(initial.tags || []) !== JSON.stringify(e.tags || []) ||
    (initial.payRate ?? null) !== (e.payRate ?? null) ||
    (initial.commission ?? null) !== (e.commission ?? null) ||
    (initial.actualPayReceived ?? null) !== (e.actualPayReceived ?? null) ||
    (initial.workProfileId || "") !== (e.workProfileId || "") ||
    JSON.stringify(initial.tasks || []) !== JSON.stringify(e.tasks || [])
  );
  const onlyRecurringDoneChanged = doneChanged && !recurringScopedChanged;

  const trackEventSave = (source: string) => {
    const taskCount = (e.tasks || []).filter((task) => task.text.trim()).length;
    const doneTaskCount = (e.tasks || []).filter((task) => task.text.trim() && taskProgress(task) >= 100).length;
    trackAnalyticsEvent({
      name: "event_saved",
      category: "feature",
      feature: "calendar",
      screen: "event_editor",
      target: initial?.id ? "edit" : "create",
      meta: {
        source,
        eventCategory: e.category,
        allDay: !!e.allDay,
        recurrence: e.recurrence || "none",
        reminder: !!e.reminder || !!e.reminderLeadMinutes,
        taskCount,
      },
    });
    if (taskCount) {
      trackAnalyticsEvent({
        name: "event_tasks_saved",
        category: "feature",
        feature: "calendar",
        screen: "event_editor",
        target: initial?.id ? "edit" : "create",
        meta: { source, taskCount, doneTaskCount },
      });
    }
    // Positive schedule creation/edit events are decision-critical; attempt an
    // immediate send while retaining the durable local queue on failure.
    void flushAnalytics();
  };

  const toggleRecurringDoneForOccurrence = () => {
    if (!myId || !wasRecurringEvent) return false;
    const base = allEvents.find((x) => x.id === myId);
    if (!base) return false;
    updateEvent(myId, recurringDonePatchForScope(base, occurrenceDate, !!e.done, "this"));
    return true;
  };

  const saveDirect = () => {
    haptics.success();
    const changed = !!myId && (initial!.date !== e.date || initial!.start !== e.start);
    trackEventSave("direct");
    onSave(savePayload(e));
    if (myId && changed && myLinks.length) {
      const oldStart = dayjs(`${initial!.date}T${initial!.start || "00:00"}`);
      const newStart = dayjs(`${e.date}T${e.start || "00:00"}`);
      const deltaMs = newStart.diff(oldStart);
      const targets = myLinks.map((l) => allEvents.find((x) => x.id === otherId(myId, l))).filter(Boolean) as SchedEvent[];
      if (deltaMs !== 0 && targets.length) {
        setReschedule({ deltaMs, targets });
        return; // keep editor open to ask about linked events
      }
    }
    onClose();
  };

  // Cascade-push the day's later events so they no longer overlap this one.
  const pushFollowing = () => {
    const sameDay = allEvents
      .filter((x) => x.id !== myId && x.date === e.date && x.start && x.end && !x.cancelled)
      .sort((a, b) => toMin(a.start) - toMin(b.start));
    let boundary = toMin(e.end);
    for (const x of sameDay) {
      const dur = toMin(x.end) - toMin(x.start);
      if (toMin(x.start) < boundary) {
        updateEvent(x.id, { start: fromMin(boundary), end: fromMin(boundary + dur) });
        boundary += dur;
      } else {
        boundary = toMin(x.end);
      }
    }
  };

  const handleSave = (forced = false, pushAfterConfirm = false) => {
    if (invalidTimedRange) {
      haptics.warning();
      return;
    }
    const shouldPushFollowing = pendingPushFollowing || pushAfterConfirm;
    // a clash with another event → offer to push the later events or keep the overlap
    if (!forced && conflicts.length > 0) {
      haptics.warning();
      setConflictPrompt(true);
      return;
    }
    // recurring / grouped edits need a scope, including completion changes.
    if (recurringScopedChanged || groupScopeAvailable || onlyRecurringDoneChanged) {
      if (shouldPushFollowing) setPendingPushFollowing(true);
      haptics.warning();
      setScopePrompt(true);
      return;
    }
    if (shouldPushFollowing) {
      pushFollowing();
      setPendingPushFollowing(false);
    }
    // renaming an event that shares its original title → ask whether to rename
    // all matching siblings, too.
    if (titleChanged && titleSiblings.length > 0) {
      updateEvent(myId, savePayload(e));
      trackEventSave("title_prompt");
      haptics.warning();
      setTitlePrompt(true);
      return;
    }
    // setting a location on an event that shares its name with others → offer to copy it across
    if (locationChanged && locationSiblings.length > 0) {
      updateEvent(myId, savePayload(e)); // persist this event without unmounting the editor first
      trackEventSave("location_prompt");
      haptics.warning();
      setLocationPrompt(true); // …then ask about the similar events
      return;
    }
    // Color/pattern edits → offer to apply the full appearance to matching events too.
    if (colorChanged && colorSiblings.length > 0) {
      updateEvent(myId, savePayload(e));
      trackEventSave("appearance_prompt");
      haptics.warning();
      setColorPrompt(true);
      return;
    }
    saveDirect();
  };

  const applyLocationToSiblings = () => {
    for (const sib of locationSiblings) {
      updateEvent(sib.id, { location: locTrim, commuteMethod: e.commuteMethod });
    }
    haptics.success();
    setLocationPrompt(false);
    onClose();
  };

  const applyTitleToSiblings = () => {
    for (const sib of titleSiblings) {
      updateEvent(sib.id, { title: titleTrim });
    }
    haptics.success();
    setTitlePrompt(false);
    onClose();
  };

  const applyColorToSiblings = () => {
    for (const sib of colorSiblings) updateEvent(sib.id, { color: e.color, appearance: e.appearance });
    haptics.success();
    setColorPrompt(false);
    onClose();
  };

  const addTask = () => {
    trackAnalyticsEvent({ name: "event_task_added", category: "feature", feature: "calendar", screen: "event_editor" });
    setE((p) => ({ ...p, tasks: [...(p.tasks || []), { id: taskId(), text: "", done: false }] }));
  };
  const patchTask = (id: string, patch: Partial<EventTask>) => setE((p) => ({
    ...p,
    tasks: (p.tasks || [])
      .map((task) => (task.id === id ? { ...task, ...patch } : task))
      .filter((task) => task.text.trim() || !Object.prototype.hasOwnProperty.call(patch, "text")),
  }));
  const removeTask = (id: string) => setE((p) => ({ ...p, tasks: (p.tasks || []).filter((task) => task.id !== id) }));
  const addSubtask = (parentId: string) => setE((p) => ({ ...p, tasks: (p.tasks || []).map((task) => task.id === parentId ? { ...task, subtasks: [...(task.subtasks || []), { id: taskId(), text: "", done: false, weight: 1 }] } : task) }));
  const patchSubtask = (parentId: string, subtaskId: string, patch: Partial<EventTask>) => setE((p) => ({
    ...p,
    tasks: (p.tasks || []).map((task) => task.id === parentId ? { ...task, subtasks: (task.subtasks || []).map((subtask) => subtask.id === subtaskId ? { ...subtask, ...patch, subtasks: undefined } : subtask) } : task),
  }));
  const removeSubtask = (parentId: string, subtaskId: string) => setE((p) => ({ ...p, tasks: (p.tasks || []).map((task) => task.id === parentId ? { ...task, subtasks: (task.subtasks || []).filter((subtask) => subtask.id !== subtaskId) } : task) }));
  const replaceTask = (id: string, updater: (task: EventTask) => EventTask) => setE((p) => ({
    ...p,
    tasks: (p.tasks || []).map((task) => task.id === id ? updater(task) : task),
  }));
  const setTaskProgressDirect = (id: string, progress: number) => replaceTask(id, (task) => setTaskProgress(task, progress));
  const setTaskProgressTrackingDirect = (id: string, enabled: boolean) => replaceTask(id, (task) => setTaskProgressTracking(task, enabled));
  const toggleTaskDirect = (id: string) => replaceTask(id, toggleTaskProgress);
  const toggleSubtaskDirect = (parentId: string, subtaskId: string) => replaceTask(parentId, (task) => toggleSubtaskProgress(task, subtaskId));
  const setSubtaskProgressDirect = (parentId: string, subtaskId: string, progress: number) => replaceTask(parentId, (task) => setSubtaskProgress(task, subtaskId, progress));

  /** Apply the edit at the chosen scope: just this date, the whole series, or every meeting in the group. */
  const applyScope = (scope: "this" | "series" | "group") => {
    trackEventSave(`scope_${scope}`);
    if (scope === "this" && wasRecurringEvent && myId) {
      if (onlyRecurringDoneChanged) {
        toggleRecurringDoneForOccurrence();
        haptics.success();
        setScopePrompt(false);
        onClose();
        return;
      }
      const base = allEvents.find((x) => x.id === myId);
      if (base) {
        const occurrence = { ...base, ...initial, id: myId, date: occurrenceDate } as SchedEvent;
        const plan = scopedEventMutationPlan(base, occurrence, e, "this");
        if (plan.kind === "detach") {
          updateEvent(plan.eventId, plan.seriesPatch);
          addEvent(plan.detached);
        }
      }
    } else if (scope === "group") {
      // save THIS event with the new values, then copy the new start/end onto
      // every sibling meeting so they all match the time you just entered.
      if (myId) updateEvent(myId, { start: e.start, end: e.end });
      onSave(savePayload(e));
      for (const sib of groupSiblings) {
        updateEvent(sib.id, { start: e.start, end: e.end });
      }
    } else if (scope === "series" && onlyRecurringDoneChanged && myId) {
      const base = allEvents.find((x) => x.id === myId) || ({ done: initial?.done } as SchedEvent);
      updateEvent(myId, recurringDonePatchForScope(base, occurrenceDate, !!e.done, "series"));
    } else {
      const payload = doneChanged
        ? { ...savePayload(e), ...recurringDonePatchForScope(seriesBase || e, occurrenceDate, !!e.done, "series") }
        : savePayload(e);
      onSave(payload); // "series" (recurring) or "only this event" (non-recurring)
    }
    if (pendingPushFollowing) {
      pushFollowing();
      setPendingPushFollowing(false);
    }
    haptics.success();
    setScopePrompt(false);
    onClose();
  };

  const deleteThisOccurrence = () => {
    if (!myId || !wasRecurringEvent) return;
    const base = allEvents.find((x) => x.id === myId);
    if (!base) return;
    const occurrence = { ...base, ...initial, id: myId, date: occurrenceDate } as SchedEvent;
    const plan = scopedEventDeletePlan(base, occurrence, "this");
    if (plan.kind === "exclude") updateEvent(plan.eventId, plan.seriesPatch);
    haptics.warning();
    setDeleteScopePrompt(false);
    onClose();
  };

  const deleteAllOccurrences = () => {
    haptics.warning();
    onDelete?.();
    setDeleteScopePrompt(false);
    onClose();
  };

  const applyReschedule = () => {
    if (!reschedule) return;
    for (const ev of reschedule.targets) {
      const s = dayjs(`${ev.date}T${ev.start}`).add(reschedule.deltaMs, "ms");
      const en = dayjs(`${ev.date}T${ev.end}`).add(reschedule.deltaMs, "ms");
      updateEvent(ev.id, { date: s.format("YYYY-MM-DD"), start: s.format("HH:mm"), end: en.format("HH:mm") });
    }
    haptics.success();
    setReschedule(null);
    onClose();
  };

  const advancedCount = [
    !!e.color || !!e.appearance,
    !!e.priority && e.priority !== "normal",
    !!e.tags?.length,
    e.reminderLeadMinutes !== undefined,
    !!e.rotationCycleId || (!!e.recurrence && e.recurrence !== "none"),
    !!e.notes?.trim(),
    !!e.tasks?.some((task) => task.text.trim()),
    !!e.image,
    !!myLinks.length,
  ].filter(Boolean).length;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={initial?.id ? t("editor.edit") : t("editor.new")}
      headerAction={(
        <Tap ariaLabel={t("common.close")} haptic="light" onClick={onClose} className="w-11 h-11 -mt-2 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}>
          <X size={18} />
        </Tap>
      )}
    >
      <div className="event-editor-form space-y-5 pb-2 min-w-0">
        <Field label={t("editor.title")}>
          <input
            value={e.title}
            onChange={(ev) => onTitle(ev.target.value)}
            placeholder={t("editor.titlePh")}
            className="input"
          />
        </Field>

        {linkedCourse && (
          <div className="rounded-2xl p-3 flex items-center gap-3" style={{ background: "color-mix(in srgb, var(--accent) 12%, var(--fill))", border: "1px solid color-mix(in srgb, var(--accent) 24%, transparent)" }}>
            <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: `${linkedCourse.color}22`, color: linkedCourse.color }}>
              <GraduationCap size={16} />
            </div>
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold truncate">{linkedCourse.code || linkedCourse.name}</div>
              <div className="text-[11px] truncate" style={{ color: "var(--text-dim)" }}>{linkedCourse.name}</div>
            </div>
          </div>
        )}

        <Field label={t("editor.category")}>
          <EventCategoryDropdown value={e.category} onChange={pickCategory} autoGuess={!catTouched} />
        </Field>

        {advancedOpen && (
        <Field label="Appearance">
          <Tap
            haptic="selection"
            onClick={() => setAppearanceEditorOpen((value) => !value)}
            className="w-full min-h-12 rounded-2xl px-3.5 py-3 flex items-center gap-3 text-left"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}
          >
            <span className="w-8 h-8 rounded-xl shrink-0" style={eventAppearanceStyle(e, resolveEventColor(e, CATEGORY_META[e.category]?.color || "var(--accent)"))} />
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] font-semibold">Customize appearance</span>
              <span className="block text-[11px] truncate" style={{ color: "var(--text-dim)" }}>{e.appearance ? appearancePatternLabel(e.appearance.pattern) : e.color ? "Custom color" : "Automatic category color"}</span>
            </span>
            <ChevronDown size={16} color="var(--text-dim)" style={{ transform: appearanceEditorOpen ? "rotate(180deg)" : undefined, transition: "transform 160ms ease" }} />
          </Tap>
          <AnimatePresence initial={false}>
          {appearanceEditorOpen && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden pt-2.5">
          <div className="grid grid-cols-[repeat(5,minmax(0,1fr))] gap-2">
            <Tap haptic="selection" onClick={() => setEventColor()} className="min-h-[42px] rounded-xl text-[11.5px] font-semibold"
              style={{ background: !e.color ? "var(--grad)" : "var(--fill)", color: !e.color ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
              Auto
            </Tap>
            {EVENT_COLORS.map((color) => {
              const active = e.color === color;
              return (
                <Tap key={color} ariaLabel={`Use color ${color}`} haptic="selection" onClick={() => setEventColor(color)}
                  className="min-h-[42px] rounded-xl flex items-center justify-center"
                  style={{ background: color, boxShadow: active ? `0 0 0 3px ${color}55` : "none", border: active ? "2px solid #fff" : "1px solid rgba(255,255,255,0.25)" }}>
                  {active && <Check size={15} color="#fff" strokeWidth={3} />}
                </Tap>
              );
            })}
          </div>
          <Tap
            haptic="selection"
            onClick={() => setAppearanceMoreOpen((open) => !open)}
            className="w-full mt-2.5 rounded-2xl px-3.5 py-3 flex items-center gap-2.5 text-left"
            style={{ background: appearanceMoreOpen ? "color-mix(in srgb, var(--accent) 10%, var(--fill))" : "var(--fill)", border: "1px solid var(--card-border)" }}
          >
            <Palette size={16} color="var(--accent-soft)" />
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] font-semibold">{t("editor.moreAppearance")}</span>
              <span className="block text-[11px] truncate" style={{ color: "var(--text-dim)" }}>
                {e.appearance ? appearancePatternLabel(e.appearance.pattern) : e.color ? "More colors and exact color" : "More colors, exact color, and patterns"}
              </span>
            </span>
            <ChevronDown size={16} color="var(--text-dim)" style={{ transform: appearanceMoreOpen ? "rotate(180deg)" : undefined, transition: "transform 160ms ease" }} />
          </Tap>
          <AnimatePresence initial={false}>
            {appearanceMoreOpen && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                <div className="pt-2.5 space-y-2">
                  <Tap haptic="selection" onClick={() => setAppearanceDrawer((open) => open === "colors" ? null : "colors")} className="w-full rounded-2xl px-3.5 py-3 flex items-center gap-2.5 text-left" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                    <span className="w-6 h-6 rounded-full shrink-0" style={{ background: resolveEventColor(e, CATEGORY_META[e.category]?.color || "var(--accent)"), border: "1px solid var(--card-border)" }} />
                    <span className="flex-1 text-[12.5px] font-semibold">{t("editor.moreColors")}</span>
                    <ChevronDown size={15} color="var(--text-dim)" style={{ transform: appearanceDrawer === "colors" ? "rotate(180deg)" : undefined, transition: "transform 160ms ease" }} />
                  </Tap>
                  <AnimatePresence initial={false}>
                    {appearanceDrawer === "colors" && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="rounded-2xl p-3 space-y-3 overflow-hidden" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                        <div className="grid grid-cols-6 gap-2">
                          {EXTENDED_EVENT_COLORS.map(({ color, label }) => {
                            const active = e.color === color;
                            return (
                              <Tap key={color} haptic="selection" onClick={() => setEventColor(color)} ariaLabel={`Use ${label.toLowerCase()} color`} className="h-8 rounded-lg flex items-center justify-center" style={{ background: color, border: active ? "2px solid #fff" : "1px solid rgba(255,255,255,0.2)", boxShadow: active ? `0 0 0 2px ${color}66` : "none" }}>
                                {active && <Check size={13} color="#fff" strokeWidth={3} />}
                              </Tap>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-2.5">
                          <span className="w-10 h-10 rounded-full shrink-0" style={{ background: resolveEventColor(e, CATEGORY_META[e.category]?.color || "var(--accent)"), border: "2px solid var(--card-border)" }} aria-hidden="true" />
                          <div className="flex-1 min-w-0">
                            <div className="text-[11px] font-semibold mb-1" style={{ color: "var(--text-dim)" }}>Exact color</div>
                            <input
                              value={hexColorDraft}
                              onChange={(ev) => {
                                const raw = ev.target.value;
                                setHexColorDraft(raw);
                                if (!raw.trim()) setEventColor();
                                else {
                                  const normalized = normalizeHexColor(raw);
                                  if (normalized) setEventColor(normalized);
                                }
                              }}
                              placeholder="#RRGGBB"
                              inputMode="text"
                              spellCheck={false}
                              className="input h-9 text-[12px]"
                              aria-label={t("editor.exactHexAria")}
                            />
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <Tap haptic="selection" onClick={() => setAppearanceDrawer((open) => open === "patterns" ? null : "patterns")} className="w-full rounded-2xl px-3.5 py-3 flex items-center gap-2.5 text-left" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                    <span className="w-6 h-6 rounded-lg shrink-0" style={eventAppearanceStyle(e, resolveEventColor(e, CATEGORY_META[e.category]?.color || "var(--accent)"))} />
                    <span className="flex-1 text-[12.5px] font-semibold">{t("editor.patternsThemes")}</span>
                    <ChevronDown size={15} color="var(--text-dim)" style={{ transform: appearanceDrawer === "patterns" ? "rotate(180deg)" : undefined, transition: "transform 160ms ease" }} />
                  </Tap>
                  <AnimatePresence initial={false}>
                    {appearanceDrawer === "patterns" && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="rounded-2xl p-3 space-y-3 overflow-hidden" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                        <div className="flex items-center gap-2">
                          <Tap haptic="selection" onClick={() => choosePattern("solid")} className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold" style={{ background: !e.appearance ? "var(--grad)" : "var(--fill-2)", color: !e.appearance ? "#fff" : "var(--text-dim)" }}>None</Tap>
                          <span className="text-[11px]" style={{ color: "var(--text-dim)" }}>{e.appearance ? appearancePatternLabel(e.appearance.pattern) : "No pattern"}</span>
                        </div>
                        {EVENT_APPEARANCE_GROUPS.map((group) => (
                          <div key={group.key}>
                            <div className="text-[10px] font-bold uppercase tracking-[0.14em] mb-1.5" style={{ color: "var(--text-dim)" }}>{group.label}</div>
                            <div className="grid grid-cols-2 gap-2">
                              {group.items.map((item) => {
                                const active = e.appearance?.pattern === item.key;
                                const preview = eventAppearanceStyle({ color: e.color, appearance: { ...(e.appearance || {}), pattern: item.key } }, resolveEventColor(e, (CATEGORY_META[e.category] || CATEGORY_META.other).color));
                                return (
                                  <Tap key={item.key} haptic="selection" onClick={() => choosePattern(item.key)} className="min-w-0 rounded-xl px-2.5 py-2 flex items-center gap-2 text-left" style={{ ...preview, border: active ? "1.5px solid var(--accent)" : "1px solid var(--card-border)", boxShadow: active ? "0 0 0 2px color-mix(in srgb, var(--accent) 20%, transparent)" : "none" }}>
                                    <span className="w-6 h-6 rounded-lg shrink-0" style={preview} />
                                    <span className="truncate text-[11px] font-semibold">{item.label}</span>
                                  </Tap>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                        {e.appearance?.pattern === "stripes" && (
                          <div>
                            <div className="text-[10px] font-bold uppercase tracking-[0.14em] mb-1.5" style={{ color: "var(--text-dim)" }}>Stripe angle</div>
                            <div className="flex flex-wrap gap-1.5">
                              {EVENT_APPEARANCE_ANGLES.map((angle) => <Tap key={angle} haptic="selection" onClick={() => patchAppearance({ angle })} className="px-2 py-1.5 rounded-lg text-[10.5px] font-semibold" style={{ background: (e.appearance?.angle ?? 45) === angle ? "var(--grad)" : "var(--fill-2)", color: (e.appearance?.angle ?? 45) === angle ? "#fff" : "var(--text-dim)" }}>{angle}°</Tap>)}
                            </div>
                          </div>
                        )}
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-[0.14em] mb-1.5" style={{ color: "var(--text-dim)" }}>Pattern scale</div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {EVENT_APPEARANCE_SCALES.map((scale) => <Tap key={scale} haptic="selection" onClick={() => patchAppearance({ scale })} className="py-1.5 rounded-lg text-[10.5px] font-semibold capitalize" style={{ background: (e.appearance?.scale ?? "medium") === scale ? "var(--grad)" : "var(--fill-2)", color: (e.appearance?.scale ?? "medium") === scale ? "#fff" : "var(--text-dim)" }}>{scale}</Tap>)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <span className="w-8 h-8 rounded-full shrink-0" style={{ background: e.appearance?.patternColor || "#ffffff", border: "1px solid var(--card-border)" }} aria-hidden="true" />
                          <div className="flex-1 min-w-0">
                            <div className="text-[11px] font-semibold mb-1" style={{ color: "var(--text-dim)" }}>Pattern ink color</div>
                            <input
                              value={patternHexDraft}
                              onChange={(ev) => {
                                const raw = ev.target.value;
                                setPatternHexDraft(raw);
                                if (!raw.trim()) patchAppearance({ patternColor: undefined });
                                else {
                                  const normalized = normalizeHexColor(raw);
                                  if (normalized) patchAppearance({ patternColor: normalized });
                                }
                              }}
                              placeholder="#RRGGBB"
                              inputMode="text"
                              spellCheck={false}
                              className="input h-9 text-[12px]"
                              aria-label={t("editor.patternInkAria")}
                            />
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          </motion.div>
          )}
          </AnimatePresence>
        </Field>
        )}

        <Field label={t("editor.type")} className="col-span-full">
          <div className="grid grid-cols-2 min-[430px]:grid-cols-4 gap-2">
            {([
              { key: "event", label: t("editor.typeEvent"), on: !e.allDay && !e.reminder },
              { key: "allday", label: t("editor.typeAllDay"), on: !!e.allDay && !e.reminder && !(e.endDate && e.endDate > e.date) },
              { key: "multiday", label: t("editor.typeMultiDay"), on: !!e.allDay && !e.reminder && !!e.endDate && e.endDate > e.date },
              { key: "reminder", label: t("editor.typeReminder"), on: !!e.reminder },
            ] as const).map((opt) => (
              <Tap
                key={opt.key}
                haptic="selection"
                onClick={() => setE((p) => {
                  if (opt.key === "event") return { ...p, allDay: undefined, reminder: undefined, endDate: undefined };
                  if (opt.key === "allday") return { ...p, allDay: true, reminder: undefined, endDate: undefined, start: "00:00", end: "23:59" };
                  if (opt.key === "multiday") {
                    const date = p.date || todayISO();
                    const spanDays = p.endDate && p.endDate > date ? dayjs(p.endDate).diff(dayjs(date), "day") : 1;
                    return { ...p, date, allDay: true, reminder: undefined, start: "00:00", end: "23:59", endDate: addDaysISO(date, spanDays) };
                  }
                  return { ...p, reminder: true, allDay: undefined, endDate: undefined, end: p.start || "09:00" };
                })}
                className="min-w-0 px-1.5 py-2.5 rounded-xl text-[13px] font-semibold text-center"
                style={{ background: opt.on ? "var(--grad)" : "var(--fill)", color: opt.on ? "#fff" : "var(--text-dim)", border: `1px solid ${opt.on ? "transparent" : "var(--card-border)"}` }}
              >
                {opt.label}
              </Tap>
            ))}
          </div>
        </Field>

        <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-3">
          <Field label={t("editor.date")} className={e.allDay ? undefined : "col-span-full"}>
            <input type="date" value={e.date} onChange={(ev) => setDateKeepingSpan(ev.target.value)} className="input" />
          </Field>
          {e.allDay && (
            <Field label={t("editor.endDate")}>
              <input
                type="date"
                value={e.endDate || e.date}
                min={e.date}
                max={addDaysISO(e.date, MULTI_DAY_MAX_SPAN_DAYS)}
                onChange={(ev) => set("endDate", ev.target.value === e.date ? undefined : ev.target.value)}
                className="input"
              />
            </Field>
          )}
          {!e.allDay && (
            <Field label={e.reminder ? "Time" : t("editor.start")} className={e.reminder ? "col-span-full" : undefined}>
              <input type="time" value={e.start} onChange={(ev) => setE((p) => p.reminder ? { ...p, start: ev.target.value, end: ev.target.value } : { ...p, start: ev.target.value })} className="input" />
            </Field>
          )}
          {!e.allDay && !e.reminder && (
            <Field label={t("editor.end")}>
              <input type="time" value={e.end} onChange={(ev) => set("end", ev.target.value)} className="input" />
            </Field>
          )}
        </div>
        {e.allDay && e.endDate && e.endDate > e.date && (
          <div className="-mt-1.5 text-[11.5px] font-medium" style={{ color: "var(--text-dim)" }}>
            {t("editor.multiDayHint", { n: dayjs(e.endDate).diff(dayjs(e.date), "day") + 1 })}
          </div>
        )}
        {invalidTimedRange && (
          <div
            role="alert"
            className="-mt-1.5 rounded-xl px-3 py-2 text-[12px] font-medium"
            style={{ color: "#ffb454", background: "rgba(255,180,84,0.1)", border: "1px solid rgba(255,180,84,0.3)" }}
          >
            End time must be after start time. Split an overnight plan into two events.
          </div>
        )}

        {conflicts.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-2xl px-3.5 py-2.5 flex items-center gap-2.5"
            style={{ background: "rgba(255,180,84,0.12)", border: "1px solid rgba(255,180,84,0.32)" }}
          >
            <AlertTriangle size={15} color="#ffb454" className="shrink-0" />
            <span className="text-[12.5px] font-medium leading-snug" style={{ color: "var(--text)" }}>
              {conflicts.length === 1
                ? t("conflict.one", { title: conflicts[0].title, time: `${fmtTime(conflicts[0].start)} – ${fmtTime(conflicts[0].end)}` })
                : t("conflict.more", { title: conflicts[0].title, n: conflicts.length - 1 })}
            </span>
          </motion.div>
        )}

        <Field label={t("editor.room")}>
          <input value={e.room || ""} onChange={(ev) => set("room", ev.target.value)}
            maxLength={120} placeholder={t("editor.roomPh")} className="input min-w-0" />
        </Field>

        <Field label={t("editor.location")}>
          <input
            value={e.location || ""}
            onChange={(ev) => set("location", ev.target.value)}
            placeholder={t("editor.locationPh")}
            className="input min-w-0"
          />
        </Field>

        {e.location?.trim() && (
          <Field label={t("commute.method")}>
            <div className="space-y-2.5">
              <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] min-[430px]:grid-cols-[repeat(4,minmax(0,1fr))] gap-2">
                {STANDARD_COMMUTE_METHODS.map((mth) => {
                  const active = (e.commuteMethod || "transit") === mth;
                  return (
                    <Tap key={mth} haptic="selection" onClick={() => set("commuteMethod", mth)}
                      className="min-w-0 min-h-[62px] px-1.5 py-2.5 rounded-xl text-[11.5px] font-semibold flex flex-col items-center justify-center gap-1 text-center leading-tight"
                      style={{ background: active ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "var(--fill)", border: `1px solid ${active ? "color-mix(in srgb, var(--accent) 55%, transparent)" : "var(--card-border)"}` }}>
                      <CommuteMethodMark method={mth} active={active} />
                      {t(`commute.${mth}`)}
                    </Tap>
                  );
                })}
              </div>
              <div className="rounded-2xl p-2.5" style={{ background: "color-mix(in srgb, var(--fill) 82%, transparent)", border: "1px solid var(--card-border)" }}>
                <div className="text-[10px] uppercase font-bold mb-2 px-1" style={{ color: "var(--text-dim)", letterSpacing: 0 }}>{t("commute.rideshare")}</div>
                <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2">
                  {RIDESHARE_METHODS.map((mth) => {
                const active = (e.commuteMethod || "transit") === mth;
                return (
                  <Tap key={mth} haptic="selection" ariaLabel={t(`commute.${mth}`)} onClick={() => set("commuteMethod", mth)}
                    className="min-w-0 min-h-[54px] py-2.5 rounded-xl text-[12px] font-semibold flex items-center justify-center"
                    style={{ background: active ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "var(--fill)", border: `1px solid ${active ? "color-mix(in srgb, var(--accent) 55%, transparent)" : "var(--card-border)"}` }}>
                    <CommuteMethodMark method={mth} active={active} />
                  </Tap>
                );
                  })}
                </div>
              </div>
            </div>
          </Field>
        )}

        {countsAsPay && (
          <div className="space-y-2.5">
          {(investmentProfile.workProfiles || []).length > 0 && (
            <Field label="Job">
              <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))" }}>
                <Tap haptic="selection" onClick={() => set("workProfileId", undefined)} className="py-2.5 rounded-xl text-[12px] font-semibold"
                  style={{ background: !e.workProfileId ? "var(--grad)" : "var(--fill)", color: !e.workProfileId ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
                  Auto
                </Tap>
                {(investmentProfile.workProfiles || []).map((job) => {
                  const active = e.workProfileId === job.id;
                  return (
                    <Tap key={job.id} haptic="selection" onClick={() => set("workProfileId", job.id)}
                      className="py-2.5 px-2 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1.5"
                      style={{ background: active ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "var(--fill)", color: active ? "var(--accent-soft)" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
                      <BriefcaseBusiness size={13} color={job.color} /> <span className="truncate">{job.name}</span>
                    </Tap>
                  );
                })}
              </div>
            </Field>
          )}
          <div className="grid grid-cols-1 min-[430px]:grid-cols-[repeat(3,minmax(0,1fr))] gap-2.5">
            <Field label={t("editor.payRate")}>
              <MoneyInput
                value={e.payRate}
                placeholder={t("editor.defaultWage")}
                onChange={(v) => set("payRate", v)}
              />
            </Field>
            <Field label={t("editor.commission")}>
              <MoneyInput
                value={e.commission}
                placeholder="0"
                onChange={(v) => set("commission", v)}
              />
            </Field>
            <Field label={t("editor.actualPay")}>
              <MoneyInput
                value={e.actualPayReceived}
                placeholder={t("editor.afterCut")}
                onChange={(v) => set("actualPayReceived", v)}
              />
            </Field>
          </div>
          </div>
        )}

        <Tap
          haptic="selection"
          onClick={() => setAdvancedOpen((value) => !value)}
          aria-expanded={advancedOpen}
          className="w-full min-h-12 rounded-2xl px-4 py-3 flex items-center gap-3 text-left"
          style={{ background: advancedOpen ? "color-mix(in srgb, var(--accent) 10%, var(--fill))" : "var(--fill)", border: "1px solid var(--card-border)" }}
        >
          <Plus size={17} color="var(--accent-soft)" style={{ transform: advancedOpen ? "rotate(45deg)" : undefined, transition: "transform 160ms ease" }} />
          <span className="flex-1 min-w-0">
            <span className="block text-[13.5px] font-bold">More options</span>
            <span className="block text-[11px] truncate" style={{ color: "var(--text-dim)" }}>
              {advancedCount ? `${advancedCount} configured · appearance, reminders, repeat, notes, and more` : "Appearance, reminders, repeat, priority, notes, tasks, and more"}
            </span>
          </span>
          <ChevronDown size={16} color="var(--text-dim)" style={{ transform: advancedOpen ? "rotate(180deg)" : undefined, transition: "transform 160ms ease" }} />
        </Tap>

        <AnimatePresence initial={false}>
        {advancedOpen && (
        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="space-y-5 overflow-hidden">

        <Field label={t("editor.priority")}>
          <div className="grid grid-cols-3 gap-2">
            {PRIORITIES.map((p) => {
              const active = (e.priority || "normal") === p.value;
              return (
                <Tap key={p.value} haptic="selection" onClick={() => set("priority", p.value === "normal" ? undefined : p.value)}
                  className="min-w-0 px-1.5 py-2.5 rounded-xl text-[12.5px] font-semibold text-center leading-tight"
                  style={{ background: active ? `color-mix(in srgb, ${p.tone} 18%, transparent)` : "var(--fill)", border: `1px solid ${active ? `color-mix(in srgb, ${p.tone} 55%, transparent)` : "var(--card-border)"}`, color: active ? p.tone : "var(--text-dim)" }}>
                  {t(p.key)}
                </Tap>
              );
            })}
          </div>
        </Field>

        <Field label={t("editor.tags")}>
          <TagPicker tags={e.tags || []} onChange={(next) => set("tags", next.length ? next : undefined)} />
        </Field>

        <Field label={t("notif.eventReminder")}>
          <div className="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-2">
            {REMINDERS.map((m, i) => {
              const active = e.reminderLeadMinutes === m || (e.reminderLeadMinutes === undefined && m === undefined);
              const label = m === undefined ? t("notif.default") : m === null ? t("notif.off") : t("notif.minBefore", { m });
              return (
                <Tap key={i} haptic="selection" onClick={() => set("reminderLeadMinutes", m as SchedEvent["reminderLeadMinutes"])}
                  className="min-w-0 px-1.5 py-2 rounded-xl text-[11.5px] font-semibold text-center leading-tight"
                  style={{ background: active ? "var(--grad)" : "var(--fill)", color: active ? "#fff" : "var(--text-dim)", border: `1px solid ${active ? "transparent" : "var(--card-border)"}` }}>
                  {label}
                </Tap>
              );
            })}
          </div>
        </Field>

        <Field label={t("editor.repeats")}>
          {rotationCycles.length > 0 && (
            <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl mb-2.5" style={{ background: "var(--fill)" }}>
              <Tap haptic="selection" onClick={() => setE((draft) => ({ ...draft, rotationCycleId: undefined, rotationDayIndex: undefined }))} className="py-2 rounded-xl text-[12px] font-semibold" style={{ background: !e.rotationCycleId ? "var(--grad)" : "transparent", color: !e.rotationCycleId ? "#fff" : "var(--text-dim)" }}>{t("schedule.weekdayMode")}</Tap>
              <Tap haptic="selection" onClick={() => {
                if (!canRecur) { haptics.warning(); return; }
                const cycle = rotationCycles.find((item) => item.id === e.rotationCycleId) || rotationCycles[0];
                setE((draft) => ({ ...draft, recurrence: "none", recurrenceStepDays: undefined, rotationCycleId: cycle.id, rotationDayIndex: Math.min(draft.rotationDayIndex ?? 0, cycle.dayLabels.length - 1) }));
              }} className="py-2 rounded-xl text-[12px] font-semibold" style={{ background: e.rotationCycleId ? "var(--grad)" : "transparent", color: e.rotationCycleId ? "#fff" : "var(--text-dim)", opacity: canRecur ? 1 : 0.5 }}>{t("schedule.cycleMode")}</Tap>
            </div>
          )}
          {e.rotationCycleId ? (
            <div className="space-y-2.5">
              {rotationCycles.length > 1 && (
                <select value={e.rotationCycleId} onChange={(event) => {
                  const cycle = rotationCycles.find((item) => item.id === event.target.value);
                  if (cycle) setE((draft) => ({ ...draft, rotationCycleId: cycle.id, rotationDayIndex: Math.min(draft.rotationDayIndex ?? 0, cycle.dayLabels.length - 1) }));
                }} aria-label={t("schedule.cycles")} className="input">
                  {rotationCycles.map((cycle) => <option key={cycle.id} value={cycle.id}>{cycle.name}</option>)}
                </select>
              )}
              <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(88px, 1fr))" }}>
                {(rotationCycles.find((cycle) => cycle.id === e.rotationCycleId)?.dayLabels || []).map((label, index) => {
                  const active = e.rotationDayIndex === index;
                  return <Tap key={`${label}-${index}`} haptic="selection" onClick={() => set("rotationDayIndex", index)} className="min-w-0 px-2 py-2.5 rounded-xl text-[12.5px] font-semibold truncate" style={{ background: active ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "var(--fill)", border: `1px solid ${active ? "color-mix(in srgb, var(--accent) 55%, transparent)" : "var(--card-border)"}` }}>{label}</Tap>;
                })}
              </div>
            </div>
          ) : (
          <div className="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-2">
            {RECUR.map((r) => {
              const locked = r !== "none" && !canRecur;
              const active = e.recurrence === r;
              return (
                <Tap
                  key={r}
                  haptic="selection"
                  onClick={() => { if (locked) { haptics.warning(); return; } setE((draft) => ({ ...draft, recurrence: r, rotationCycleId: undefined, rotationDayIndex: undefined })); }}
                  className="min-w-0 px-1.5 py-2.5 rounded-xl text-[13px] font-medium flex items-center justify-center gap-1 text-center leading-tight"
                  style={{
                    background: active ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "var(--fill)",
                    border: `1px solid ${active ? "color-mix(in srgb, var(--accent) 55%, transparent)" : "var(--card-border)"}`,
                    opacity: locked ? 0.5 : 1,
                  }}
                >
                  {locked && <Lock size={11} />}
                  {t(`rec.${r}`)}
                </Tap>
              );
            })}
          </div>
          )}
        </Field>

        <Field label={t("editor.notes")}>
          <textarea
            value={e.notes || ""}
            onChange={(ev) => set("notes", ev.target.value)}
            placeholder={t("editor.notesPh")}
            rows={2}
            className="input resize-none"
          />
        </Field>

        <Field label={t("task.label")}>
          <div className="space-y-2">
            {(e.tasks || []).map((task) => {
              const percent = taskProgress(task);
              const complete = percent >= 100;
              const tracksProgress = taskTracksProgress(task);
              return (
              <div key={task.id} className="rounded-2xl p-2" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                <div className="flex items-center gap-2">
                  <Tap haptic="selection" onClick={() => toggleTaskDirect(task.id)} className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: complete ? "var(--grad)" : "var(--fill-2)", border: complete ? "1px solid transparent" : "1px solid var(--card-border)", color: complete ? "#fff" : "var(--accent-soft)" }}>
                    {complete && <Check size={16} strokeWidth={3} />}
                  </Tap>
                  <div className="flex-1 min-w-0">
                    <input value={task.text} onChange={(ev) => patchTask(task.id, { text: ev.target.value })} placeholder={t("task.placeholder")} className="w-full bg-transparent outline-none text-[14px]" style={{ color: "var(--text)", textDecoration: complete ? "line-through" : "none" }} />
                    {task.type && <span className="inline-block mt-1 px-1.5 py-0.5 rounded-md text-[9.5px] font-bold uppercase tracking-wide" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent-soft)" }}>{t(`task.type.${task.type}`)}</span>}
                  </div>
                  <Tap ariaLabel={t("task.options")} haptic="light" onClick={() => setOpenTaskId((id) => id === task.id ? null : task.id)} className="px-2 h-8 rounded-xl text-[11px] font-semibold shrink-0" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>{t("task.options")}</Tap>
                  <Tap ariaLabel={t("task.remove")} haptic="light" onClick={() => removeTask(task.id)} className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}><X size={14} color="var(--text-dim)" /></Tap>
                </div>
                {openTaskId === task.id && (
                  <div className="mt-2.5 pt-2.5 space-y-2.5" style={{ borderTop: "1px solid var(--card-border)" }}>
                    <select value={task.type || "todo"} onChange={(event) => patchTask(task.id, { type: event.target.value === "todo" ? undefined : event.target.value as TaskType })} aria-label={t("task.type")} className="input">
                      {TASK_TYPES.map((type) => <option key={type} value={type}>{t(`task.type.${type}`)}</option>)}
                    </select>
                    {tracksProgress ? (
                      <div className="flex items-center gap-2">
                        <div className="task-progress-shell flex-1 min-w-0">
                          <input
                            type="range"
                            min="0"
                            max="100"
                            step="5"
                            value={percent}
                            onChange={(event) => setTaskProgressDirect(task.id, Number(event.target.value))}
                            className="task-progress-range flex-1 min-w-0"
                            style={{ "--task-progress": `${percent}%` } as CSSProperties}
                            aria-label={`${t("task.progress")}: ${task.text || t("task.placeholder")}`}
                          />
                          <span className="task-progress-value">{percent}%</span>
                        </div>
                        <Tap haptic="light" onClick={() => setTaskProgressTrackingDirect(task.id, false)} className="px-2.5 py-2 rounded-xl text-[10.5px] font-semibold shrink-0" style={{ background: "var(--fill-2)" }}>{t("task.binary")}</Tap>
                      </div>
                    ) : (
                      <Tap haptic="light" onClick={() => setTaskProgressTrackingDirect(task.id, true)} className="w-full px-3 py-2.5 rounded-xl text-[11.5px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "color-mix(in srgb, var(--accent) 10%, var(--fill-2))", border: "1px solid color-mix(in srgb, var(--accent) 26%, var(--card-border))", color: "var(--accent-soft)" }}>
                        <ListChecks size={13} /> {t("task.addProgress")}
                      </Tap>
                    )}
                    {(task.subtasks || []).map((subtask) => {
                      const subPercent = taskProgress(subtask);
                      const subComplete = subPercent >= 100;
                      return (
                      <div key={subtask.id} className="ml-4 space-y-1.5">
                        <div className="flex items-center gap-2">
                          <Tap haptic="selection" onClick={() => toggleSubtaskDirect(task.id, subtask.id)} className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: subComplete ? "var(--grad)" : "var(--fill-2)", border: subComplete ? "1px solid transparent" : "1px solid var(--card-border)", color: subComplete ? "#fff" : "var(--accent-soft)" }}>{subComplete && <Check size={13} strokeWidth={3} />}</Tap>
                          <input value={subtask.text} onChange={(event) => patchSubtask(task.id, subtask.id, { text: event.target.value })} placeholder={t("task.subtaskPlaceholder")} className="flex-1 min-w-0 bg-transparent outline-none text-[12.5px]" style={{ textDecoration: subComplete ? "line-through" : "none" }} />
                          <Tap ariaLabel={t("task.removeSubtask")} haptic="light" onClick={() => removeSubtask(task.id, subtask.id)} className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: "var(--fill-2)" }}><X size={12} /></Tap>
                        </div>
                        {tracksProgress && <div className="flex items-center gap-2 pl-9">
                          <div className="task-progress-shell flex-1 min-w-0">
                            <input type="range" min="0" max="100" step="5" value={subPercent} onChange={(event) => setSubtaskProgressDirect(task.id, subtask.id, Number(event.target.value))} className="task-progress-range flex-1 min-w-0" style={{ "--task-progress": `${subPercent}%` } as CSSProperties} aria-label={`${t("task.progress")}: ${subtask.text || t("task.subtaskPlaceholder")}`} />
                            <span className="task-progress-value task-progress-value-compact">{subPercent}%</span>
                          </div>
                          <label className="flex items-center gap-1 text-[10px] shrink-0" style={{ color: "var(--text-dim)" }}>
                            {t("task.weight")}
                            <input
                              type="number"
                              min="1"
                              max="100"
                              step="1"
                              value={subtask.weight == null ? "" : String(subtask.weight)}
                              onChange={(event) => {
                                const raw = event.target.value;
                                if (raw === "") {
                                  patchSubtask(task.id, subtask.id, { weight: undefined });
                                  return;
                                }
                                const parsed = Number(raw);
                                if (Number.isFinite(parsed)) patchSubtask(task.id, subtask.id, { weight: Math.max(1, Math.min(100, Math.round(parsed))) });
                              }}
                              className="w-12 input px-1.5 py-1 text-center"
                              aria-label={t("task.weight")}
                            />
                          </label>
                        </div>}
                      </div>
                      );
                    })}
                    <Tap haptic="light" onClick={() => addSubtask(task.id)} className="ml-4 px-3 py-2 rounded-xl text-[11.5px] font-semibold" style={{ background: "var(--fill-2)", color: "var(--accent-soft)" }}><Plus size={12} className="inline mr-1" />{t("task.addSubtask")}</Tap>
                  </div>
                )}
              </div>
              );
            })}
            <Tap haptic="light" onClick={addTask} className="w-full py-2.5 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "var(--fill)", border: "1px dashed var(--card-border)", color: "var(--accent-soft)" }}>
              <ListChecks size={15} /> {t("task.add")}
            </Tap>
          </div>
        </Field>

        <Field label={t("editor.photo")}>
          {e.image ? (
            <div className="relative">
              <img src={e.image} alt="" className="w-full rounded-2xl object-cover max-h-48" style={{ border: "1px solid var(--card-border)" }} />
              <Tap haptic="light" onClick={() => set("image", undefined)} className="absolute top-2 right-2 w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "rgba(0,0,0,0.6)" }}>
                <X size={16} color="#fff" />
              </Tap>
            </div>
          ) : (
            <label className="input flex items-center justify-center gap-2 cursor-pointer" style={{ color: "var(--text-dim)" }}>
              <ImagePlus size={16} /> {t("editor.addPhoto")}
              <input type="file" accept="image/*" className="hidden"
                onChange={async (ev) => { const f = ev.target.files?.[0]; if (f) set("image", await downscaleImage(f)); ev.target.value = ""; }} />
            </label>
          )}
        </Field>

        {myId && (
          <Field label={t("link.linkedEvents")}>
            <div className="space-y-2">
              {myLinks.map((l) => {
                const other = allEvents.find((x) => x.id === otherId(myId, l));
                if (!other) return null;
                const m = CATEGORY_META[other.category] || CATEGORY_META.other;
                const iAmPrereq = l.prerequisiteId === myId && l.kind === "requires";
                const rel = l.kind === "related" ? t("link.related") : iAmPrereq ? t("link.requiredBy") : t("link.dependsOn");
                return (
                  <div key={l.id} className="flex items-center gap-2 rounded-xl p-2.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                    <Link2 size={14} color="var(--accent-soft)" className="shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="text-[10px] uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>
                        {rel} {l.by === "ai" && "· Planner"}
                      </div>
                      <div className="text-[13px] font-medium truncate">{m.emoji} {other.title}</div>
                    </div>
                    <Tap haptic="light" onClick={() => { removeLink(l.id); haptics.warning(); }} className="p-1 shrink-0">
                      <X size={15} color="var(--text-dim)" />
                    </Tap>
                  </div>
                );
              })}
              <Tap haptic="light" onClick={() => setLinkPicker(true)}
                className="w-full py-2.5 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5"
                style={{ background: "var(--fill)", border: "1px dashed var(--card-border)", color: "var(--accent-soft)" }}>
                <Plus size={15} /> {t("link.addLink")}
              </Tap>
            </div>
          </Field>
        )}

        </motion.div>
        )}
        </AnimatePresence>

        <div className="sticky bottom-0 z-10 flex gap-3 min-w-0 -mx-4 sm:-mx-6 px-4 sm:px-6 py-3" style={{ background: "color-mix(in srgb, var(--bg-soft) 94%, transparent)", borderTop: "1px solid var(--card-border)", backdropFilter: "blur(18px)" }}>
          {onDelete && initial?.id && (
            <Tap
              aria-label={t("editor.delete")}
              haptic="heavy"
              onClick={() => {
                haptics.warning();
                setDeleteScopePrompt(true);
              }}
              className="px-4 rounded-2xl flex items-center justify-center"
              style={{ background: "rgba(255,80,80,0.14)", border: "1px solid rgba(255,80,80,0.4)" }}
            >
              <Trash2 size={18} color="#ff6b6b" />
            </Tap>
          )}
          <div className="flex-1 min-w-0">
            <PrimaryButton disabled={!e.title.trim() || invalidTimedRange} onClick={() => handleSave()}>
              {initial?.id ? t("common.save") : t("editor.addEvent")}
            </PrimaryButton>
          </div>
        </div>
      </div>

      {/* Manual link picker */}
      {myId && (
        <LinkPicker
          open={linkPicker}
          onClose={() => setLinkPicker(false)}
          candidates={allEvents.filter((x) => x.id !== myId && !myLinks.some((l) => otherId(myId, l) === x.id))}
          onLink={(targetId, mode) => {
            if (mode === "thisNeeds") addLink(myId, targetId, "requires", "user");
            else if (mode === "itNeeds") addLink(targetId, myId, "requires", "user");
            else addLink(myId, targetId, "related", "user");
            haptics.success();
            setLinkPicker(false);
          }}
        />
      )}

      {/* Conflict prompt — saving over an overlap: push the rest or keep the clash */}
      <Sheet open={conflictPrompt} onClose={() => setConflictPrompt(false)} title={t("conflictPrompt.title")}>
        <p className="text-[13px] mb-4" style={{ color: "var(--text-dim)" }}>{t("conflictPrompt.sub", { title: conflicts[0]?.title || "" })}</p>
        <div className="space-y-2.5 pb-1">
          <ScopeOption icon={ArrowRight} title={t("conflictPrompt.push")} sub={t("conflictPrompt.pushSub")} grad onClick={() => { setConflictPrompt(false); handleSave(true, true); }} />
          <ScopeOption icon={Layers} title={t("conflictPrompt.keep")} sub={t("conflictPrompt.keepSub")} onClick={() => { setConflictPrompt(false); handleSave(true); }} />
          <Tap haptic="light" onClick={() => setConflictPrompt(false)} className="w-full py-3 rounded-2xl text-[13px] font-semibold text-center" style={{ color: "var(--text-dim)" }}>{t("common.cancel")}</Tap>
        </div>
      </Sheet>

      {/* Group / recurring scope prompt — "apply this time change to…" */}
      <Sheet open={scopePrompt} onClose={() => { setScopePrompt(false); setPendingPushFollowing(false); }} title={t("recur.title")}>
        <p className="text-[13px] mb-4" style={{ color: "var(--text-dim)" }}>{t("recur.sub")}</p>
        <div className="space-y-2.5 pb-1">
          {isRecurringEvent && (
            <ScopeOption icon={CalendarClock} title={t("recur.thisOnly")} sub={t("recur.thisSub")} onClick={() => applyScope("this")} />
          )}
          <ScopeOption
            icon={Repeat}
            title={isRecurringEvent ? (groupScopeAvailable ? t("recur.thisSeries", { label: groupLabel, day: dayjs(e.date).format("dddd") }) : t("recur.all")) : t("recur.onlyThisEvent")}
            sub={isRecurringEvent ? (groupScopeAvailable ? t("recur.thisSeriesSub", { day: dayjs(e.date).format("dddd") }) : t("recur.allSub")) : t("recur.onlyThisEventSub")}
            grad={!groupScopeAvailable}
            onClick={() => applyScope("series")}
          />
          {groupScopeAvailable && (
            <ScopeOption
              icon={Layers}
              title={t("recur.allGroup", { label: groupLabel })}
              sub={t("recur.allGroupSub", { n: groupSiblings.length + 1 })}
              grad
              onClick={() => applyScope("group")}
            />
          )}
          <Tap haptic="light" onClick={() => { setScopePrompt(false); setPendingPushFollowing(false); }} className="w-full py-3 rounded-2xl text-[13px] font-semibold text-center" style={{ color: "var(--text-dim)" }}>
            {t("common.cancel")}
          </Tap>
        </div>
      </Sheet>

      {/* Delete confirmation / recurring occurrence scope */}
      <Sheet open={deleteScopePrompt} onClose={() => setDeleteScopePrompt(false)} title={wasRecurringEvent ? t("recur.title") : "Delete event?"}>
        <p className="text-[13px] mb-4" style={{ color: "var(--text-dim)" }}>
          {wasRecurringEvent ? t("recur.sub") : `Delete “${e.title}”? This cannot be undone.`}
        </p>
        <div className="space-y-2.5 pb-1">
          {wasRecurringEvent ? (
            <>
              <ScopeOption icon={CalendarClock} title={t("recur.thisOnly")} sub={t("recur.thisSub")} onClick={deleteThisOccurrence} />
              <ScopeOption icon={Trash2} title={t("recur.all")} sub={t("recur.allSub")} onClick={deleteAllOccurrences} />
            </>
          ) : (
            <ScopeOption icon={Trash2} title={t("editor.delete")} sub={t("editor.removeFromCalendar")} onClick={deleteAllOccurrences} />
          )}
          <Tap haptic="light" onClick={() => setDeleteScopePrompt(false)} className="w-full py-3 rounded-2xl text-[13px] font-semibold text-center" style={{ color: "var(--text-dim)" }}>
            {t("common.cancel")}
          </Tap>
        </div>
      </Sheet>

      {/* Reschedule linked events prompt */}
      <Sheet open={!!reschedule} onClose={() => { setReschedule(null); onClose(); }} title={t("link.rescheduleTitle")}>
        <p className="text-[13px] mb-4" style={{ color: "var(--text-dim)" }}>{t("link.rescheduleSub")}</p>
        <div className="space-y-2 mb-4">
          {reschedule?.targets.map((ev) => {
            const m = CATEGORY_META[ev.category] || CATEGORY_META.other;
            const s = dayjs(`${ev.date}T${ev.start}`).add(reschedule.deltaMs, "ms");
            return (
              <div key={ev.id} className="flex items-center gap-2 rounded-xl p-3" style={{ background: "var(--fill)" }}>
                <span>{m.emoji}</span>
                <span className="text-[13px] font-medium flex-1 truncate">{ev.title}</span>
                <span className="text-[11px] line-through" style={{ color: "var(--text-dim)" }}>{ev.date} {ev.start}</span>
                <ArrowRight size={12} color="var(--accent-soft)" />
                <span className="text-[11px] font-semibold" style={{ color: "var(--accent-soft)" }}>{s.format("YYYY-MM-DD HH:mm")}</span>
              </div>
            );
          })}
        </div>
        <div className="flex flex-col min-[390px]:flex-row gap-3 pb-1">
          <Tap haptic="light" onClick={() => { setReschedule(null); onClose(); }} className="min-w-0 flex-1 py-3.5 rounded-2xl text-[14px] font-semibold text-center glass">
            {t("link.keep")}
          </Tap>
          <div className="flex-1 min-w-0">
            <PrimaryButton onClick={applyReschedule}>{t("link.moveAll", { d: reschedule ? humanizeDelta(reschedule.deltaMs) : "" })}</PrimaryButton>
          </div>
        </div>
      </Sheet>

      {/* Apply title to similar (same-named) events */}
      <Sheet open={titlePrompt} onClose={() => { setTitlePrompt(false); onClose(); }} title={t("title.applyTitle")}>
        <p className="text-[13px] mb-3" style={{ color: "var(--text-dim)" }}>
          {t("title.applySub", { n: titleSiblings.length, old: initial?.title || "", next: titleTrim })}
        </p>
        <div className="space-y-2 mb-4 max-h-[32vh] overflow-y-auto no-scrollbar">
          {titleSiblings.map((ev) => {
            const m = CATEGORY_META[ev.category] || CATEGORY_META.other;
            return (
              <div key={ev.id} className="flex items-center gap-2 rounded-xl p-2.5" style={{ background: "var(--fill)" }}>
                <span>{m.emoji}</span>
                <span className="text-[13px] font-medium flex-1 truncate">{ev.title}</span>
                <ArrowRight size={12} color="var(--accent-soft)" />
                <span className="text-[12px] font-semibold truncate max-w-[42%]" style={{ color: "var(--accent-soft)" }}>{titleTrim}</span>
              </div>
            );
          })}
        </div>
        <div className="flex flex-col min-[390px]:flex-row gap-3 pb-1">
          <Tap haptic="light" onClick={() => { setTitlePrompt(false); onClose(); }} className="min-w-0 flex-1 py-3.5 rounded-2xl text-[14px] font-semibold text-center glass">
            {t("title.justThis")}
          </Tap>
          <div className="flex-1 min-w-0">
            <PrimaryButton onClick={applyTitleToSiblings}>{t("title.applyAll")}</PrimaryButton>
          </div>
        </div>
      </Sheet>

      {/* Apply location to similar (same-named) events */}
      <Sheet open={locationPrompt} onClose={() => { setLocationPrompt(false); onClose(); }} title={t("loc.applyTitle")}>
        <p className="text-[13px] mb-3" style={{ color: "var(--text-dim)" }}>
          {t("loc.applySub", { n: locationSiblings.length, title: e.title.trim() })}
        </p>
        <div className="flex items-center gap-2 rounded-2xl p-3 mb-4" style={{ background: "color-mix(in srgb, var(--accent) 12%, var(--fill))", border: "1px solid color-mix(in srgb, var(--accent) 24%, transparent)" }}>
          <MapPin size={15} color="var(--accent-soft)" className="shrink-0" />
          <span className="text-[13px] font-medium truncate">{locTrim}</span>
        </div>
        <div className="space-y-2 mb-4 max-h-[32vh] overflow-y-auto no-scrollbar">
          {locationSiblings.map((ev) => {
            const m = CATEGORY_META[ev.category] || CATEGORY_META.other;
            return (
              <div key={ev.id} className="flex items-center gap-2 rounded-xl p-2.5" style={{ background: "var(--fill)" }}>
                <span>{m.emoji}</span>
                <span className="text-[13px] font-medium flex-1 truncate">{ev.title}</span>
                <span className="text-[11px] tabular-nums" style={{ color: "var(--text-dim)" }}>{ev.date}</span>
              </div>
            );
          })}
        </div>
        <div className="flex flex-col min-[390px]:flex-row gap-3 pb-1">
          <Tap haptic="light" onClick={() => { setLocationPrompt(false); onClose(); }} className="min-w-0 flex-1 py-3.5 rounded-2xl text-[14px] font-semibold text-center glass">
            {t("loc.justThis")}
          </Tap>
          <div className="flex-1 min-w-0">
            <PrimaryButton onClick={applyLocationToSiblings}>{t("loc.applyAll")}</PrimaryButton>
          </div>
        </div>
      </Sheet>

      {/* Apply color to similar events */}
      <Sheet open={colorPrompt} onClose={() => { setColorPrompt(false); onClose(); }} title={t("editor.applyAppearance")}>
        <p className="text-[13px] mb-3" style={{ color: "var(--text-dim)" }}>
          {colorSiblings.length} matching event{colorSiblings.length === 1 ? "" : "s"} share this schedule. Apply the color and pattern there too?
        </p>
        <div className="flex items-center gap-2 rounded-2xl p-3 mb-4" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <Palette size={15} color="var(--accent-soft)" />
          <span className="w-7 h-7 rounded-xl" style={eventAppearanceStyle(e, (CATEGORY_META[e.category] || CATEGORY_META.other).color)} />
          <span className="text-[13px] font-semibold">{e.appearance ? appearancePatternLabel(e.appearance.pattern) : e.color ? "Custom color" : "Category color"}</span>
        </div>
        <div className="flex flex-col min-[390px]:flex-row gap-3 pb-1">
          <Tap haptic="light" onClick={() => { setColorPrompt(false); onClose(); }} className="min-w-0 flex-1 py-3.5 rounded-2xl text-[14px] font-semibold text-center glass">
            This event only
          </Tap>
          <div className="flex-1 min-w-0">
            <PrimaryButton onClick={applyColorToSiblings}>{t("editor.allMatching")}</PrimaryButton>
          </div>
        </div>
      </Sheet>

      <style>{`
        .event-editor-form,
        .event-editor-form * {
          box-sizing: border-box;
          min-width: 0;
        }
        .input {
          width: 100%;
          max-width: 100%;
          min-width: 0;
          box-sizing: border-box;
          background: var(--fill);
          border: 1px solid var(--card-border);
          border-radius: 14px;
          padding: 12px 14px;
          color: var(--text);
          font-size: 15px;
          outline: none;
        }
        .input:focus { border-color: var(--accent); }
        .input::placeholder { color: var(--text-dim); opacity: 0.7; }
        .input[type="date"],
        .input[type="time"] {
          -webkit-appearance: none;
          appearance: none;
          line-height: 1.25;
        }
      `}</style>
    </Sheet>
  );
}

function ScopeOption({ icon: Icon, title, sub, onClick, grad }: { icon: typeof Repeat; title: string; sub: string; onClick: () => void; grad?: boolean }) {
  return (
    <Tap haptic="none" onClick={onClick} className="w-full flex items-center gap-3 rounded-2xl p-4"
      style={grad ? { background: "var(--grad)" } : { background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: grad ? "rgba(255,255,255,0.2)" : "var(--fill-2)" }}>
        <Icon size={16} color={grad ? "#fff" : "var(--accent-soft)"} />
      </div>
      <div className="text-left min-w-0">
        <div className="text-[15px] font-semibold truncate" style={grad ? { color: "#fff" } : undefined}>{title}</div>
        <div className="text-[12px] truncate" style={{ color: grad ? "rgba(255,255,255,0.8)" : "var(--text-dim)" }}>{sub}</div>
      </div>
    </Tap>
  );
}

/** Category picker as a compact dropdown (replaces the horizontal chip scroll). */
function EventCategoryDropdown({ value, onChange, autoGuess }: { value: Category; onChange: (c: Category) => void; autoGuess?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const m = CATEGORY_META[value];
  return (
    <div className="relative">
      <Tap haptic="selection" onClick={() => setOpen((o) => !o)} className="input flex items-center justify-between min-w-0">
        <span className="min-w-0 flex items-center gap-2 text-[15px]">
          <span>{m.emoji}</span>
          <span className="truncate" style={{ color: "var(--text)" }}>{t(`area.${value}`)}</span>
          {autoGuess && <Search size={13} color="var(--accent-soft)" />}
        </span>
        <ChevronDown size={18} color="var(--text-dim)" className="shrink-0" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
      </Tap>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div key="cat-panel" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
            <div className="mt-2 rounded-2xl p-1.5 max-h-[264px] overflow-y-auto no-scrollbar" style={{ background: "var(--fill-2)", border: "1px solid var(--card-border)" }}>
              {CATS.map((c) => {
                const cm = CATEGORY_META[c];
                const sel = value === c;
                return (
                  <Tap key={c} haptic="selection" onClick={() => { onChange(c); setOpen(false); }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[14.5px]"
                    style={{ background: sel ? `color-mix(in srgb, ${cm.color} 16%, transparent)` : "transparent", color: "var(--text)" }}>
                    <span>{cm.emoji}</span>
                    <span className="flex-1 min-w-0 text-left truncate">{t(`area.${c}`)}</span>
                    {sel && <Check size={16} color={cm.color} />}
                  </Tap>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Free-form tag editor: preset chips toggle, plus an input for custom tags. Tags are
 *  lower-cased, trimmed, de-duped, and capped so they stay tidy on the device calendar. */
function TagPicker({ tags, onChange }: { tags: string[]; onChange: (next: string[]) => void }) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const MAX_TAGS = 8;
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 24);
  const has = (tag: string) => tags.some((x) => x.toLowerCase() === tag.toLowerCase());
  const toggle = (tag: string) => {
    const v = norm(tag);
    if (!v) return;
    if (has(v)) onChange(tags.filter((x) => x.toLowerCase() !== v.toLowerCase()));
    else if (tags.length < MAX_TAGS) { onChange([...tags, v]); haptics.selection(); }
    else haptics.warning();
  };
  const addDraft = () => { if (draft.trim()) { toggle(draft); setDraft(""); } };
  const customTags = tags.filter((x) => !TAG_PRESETS.includes(x.toLowerCase() as (typeof TAG_PRESETS)[number]));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {TAG_PRESETS.map((preset) => {
          const active = has(preset);
          return (
            <Tap key={preset} haptic="none" onClick={() => toggle(preset)}
              className="px-2.5 py-1.5 rounded-full text-[12px] font-semibold"
              style={{ background: active ? "var(--grad)" : "var(--fill)", color: active ? "#fff" : "var(--text-dim)", border: `1px solid ${active ? "transparent" : "var(--card-border)"}` }}>
              {active ? "✓ " : "#"}{preset}
            </Tap>
          );
        })}
        {customTags.map((tag) => (
          <Tap key={tag} haptic="none" onClick={() => toggle(tag)}
            className="px-2.5 py-1.5 rounded-full text-[12px] font-semibold flex items-center gap-1"
            style={{ background: "var(--grad)", color: "#fff" }}>
            {tag} <X size={11} />
          </Tap>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          value={draft}
          onChange={(ev) => setDraft(ev.target.value)}
          onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); addDraft(); } }}
          placeholder={t("editor.tagsPh")}
          maxLength={24}
          className="input flex-1"
        />
        <Tap haptic="light" onClick={addDraft} className="px-3 rounded-xl flex items-center justify-center glass" ariaLabel={t("common.add")}>
          <Plus size={16} />
        </Tap>
      </div>
    </div>
  );
}

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>
        {label}
      </div>
      {children}
    </div>
  );
}

function MoneyInput({
  value,
  placeholder,
  onChange,
}: {
  value?: number;
  placeholder?: string;
  onChange: (value: number | undefined) => void;
}) {
  return (
    <div className="relative">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm pointer-events-none" style={{ color: "var(--text-dim)" }}>$</span>
      <input
        type="number"
        min="0"
        step="0.01"
        inputMode="decimal"
        value={value ?? ""}
        placeholder={placeholder}
        onChange={(ev) => {
          const raw = ev.target.value;
          onChange(raw === "" ? undefined : Math.max(0, Number(raw)));
        }}
        className="input"
        style={{ paddingLeft: 26 }}
      />
    </div>
  );
}

function blank(): Omit<SchedEvent, "id"> {
  return {
    title: "",
    category: "school",
    date: todayISO(),
    start: "09:00",
    end: "10:00",
    location: "",
    notes: "",
    recurrence: "none",
  };
}

function editorInitialKey(initial?: Partial<SchedEvent> | null): string {
  if (!initial) return "blank";
  return [
    initial.id || "new",
    initial.title || "",
    initial.category || "",
    initial.date || "",
    initial.start || "",
    initial.end || "",
    initial.endDate || "",
    initial.allDay ? "allDay" : "",
    initial.reminder ? "reminder" : "",
    initial.location || "",
    initial.room || "",
    initial.notes || "",
    initial.color || "",
    JSON.stringify(initial.appearance || {}),
    initial.recurrence || "",
    initial.recurrenceEnd || "",
    initial.recurrenceStepDays || "",
    initial.rotationCycleId || "",
    initial.rotationDayIndex ?? "",
    initial.seriesKey || "",
    initial.importLabel || "",
    initial.courseId || "",
  ].join("\u001f");
}

type LinkMode = "thisNeeds" | "itNeeds" | "justRelated";

function LinkPicker({
  open,
  onClose,
  candidates,
  onLink,
}: {
  open: boolean;
  onClose: () => void;
  candidates: SchedEvent[];
  onLink: (targetId: string, mode: LinkMode) => void;
}) {
  const t = useT();
  const [picked, setPicked] = useState<SchedEvent | null>(null);
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState<Category | null>(null);
  useEffect(() => { if (!open) { setPicked(null); setQuery(""); setCatFilter(null); } }, [open]);

  const q = query.trim().toLowerCase();
  const cats = Array.from(new Set(candidates.map((c) => c.category)));
  const filtered = candidates.filter((ev) => {
    if (catFilter && ev.category !== catFilter) return false;
    if (q && !ev.title.toLowerCase().includes(q) && !(ev.location || "").toLowerCase().includes(q) && !(ev.room || "").toLowerCase().includes(q)) return false;
    return true;
  });

  return (
    <Sheet open={open} onClose={onClose} title={picked ? t("link.howRelated") : t("link.addLink")}>
      {!picked ? (
        candidates.length === 0 ? (
          <div className="text-center text-[13px] py-6" style={{ color: "var(--text-dim)" }}>{t("link.noOther")}</div>
        ) : (
          <>
            <div className="relative mb-2.5">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" color="var(--text-dim)" />
              <input value={query} onChange={(ev) => setQuery(ev.target.value)} placeholder={t("link.searchPh")} className="input" style={{ paddingLeft: 38 }} />
            </div>
            {cats.length > 1 && (
              <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 pb-1 mb-2.5">
                <FilterChip active={catFilter === null} onClick={() => setCatFilter(null)} label={t("link.allCats")} />
                {cats.map((c) => (
                  <FilterChip key={c} active={catFilter === c} onClick={() => setCatFilter(catFilter === c ? null : c)} emoji={CATEGORY_META[c].emoji} label={t(`area.${c}`)} />
                ))}
              </div>
            )}
            {filtered.length === 0 ? (
              <div className="text-center text-[13px] py-6" style={{ color: "var(--text-dim)" }}>{t("link.noMatch")}</div>
            ) : (
              <div className="space-y-2 pb-2 max-h-[52vh] overflow-y-auto no-scrollbar">
                {filtered.map((ev) => {
                  const m = CATEGORY_META[ev.category] || CATEGORY_META.other;
                  return (
                    <Tap key={ev.id} haptic="selection" onClick={() => setPicked(ev)}
                      className="w-full flex items-center gap-3 rounded-2xl p-3 text-left" style={{ background: "var(--fill)" }}>
                      <span className="text-lg">{m.emoji}</span>
                      <div className="flex-1 min-w-0">
                        <div className="text-[14px] font-medium truncate">{ev.title}</div>
                        <div className="text-[11px] truncate" style={{ color: "var(--text-dim)" }}>
                          {ev.date} · {ev.start}{ev.location?.trim() ? ` · ${ev.location.trim()}` : ""}
                        </div>
                      </div>
                    </Tap>
                  );
                })}
              </div>
            )}
          </>
        )
      ) : (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-2.5 pb-2">
          <div className="rounded-2xl p-3 mb-1 text-[13px] font-medium" style={{ background: "var(--fill)" }}>
            {(CATEGORY_META[picked.category] || CATEGORY_META.other).emoji} {picked.title}
          </div>
          {(["thisNeeds", "itNeeds", "justRelated"] as LinkMode[]).map((mode) => (
            <Tap key={mode} haptic="none" onClick={() => onLink(picked.id, mode)}
              className="w-full py-3.5 rounded-2xl text-[14px] font-semibold text-center"
              style={{ background: mode === "justRelated" ? "var(--fill)" : "var(--grad)", color: mode === "justRelated" ? "var(--text)" : "#fff" }}>
              {t(`link.${mode}`)}
            </Tap>
          ))}
        </motion.div>
      )}
    </Sheet>
  );
}

function FilterChip({ active, onClick, label, emoji }: { active: boolean; onClick: () => void; label: string; emoji?: string }) {
  return (
    <Tap haptic="selection" onClick={onClick}
      className="px-3 py-1.5 rounded-xl text-[12.5px] font-semibold whitespace-nowrap flex items-center gap-1.5 shrink-0"
      style={{
        background: active ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "var(--fill)",
        border: `1px solid ${active ? "color-mix(in srgb, var(--accent) 55%, transparent)" : "var(--card-border)"}`,
        color: active ? "var(--accent-soft)" : "var(--text-dim)",
      }}>
      {emoji && <span>{emoji}</span>}
      {label}
    </Tap>
  );
}

/** Read + downscale a picked image to a compact JPEG data URL (kept small so it
 * fits in local storage / cloud sync). */
async function downscaleImage(file: File, max = 1000): Promise<string> {
  const dataUrl = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = dataUrl;
    });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return dataUrl;
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.72);
  } catch {
    return dataUrl;
  }
}

function humanizeDelta(ms: number): string {
  const abs = Math.abs(ms);
  const sign = ms < 0 ? "−" : "+";
  const d = Math.floor(abs / 86400000);
  const h = Math.floor((abs % 86400000) / 3600000);
  const min = Math.floor((abs % 3600000) / 60000);
  const parts: string[] = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (min) parts.push(`${min}m`);
  return sign + (parts.join(" ") || "0m");
}
