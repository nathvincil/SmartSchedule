import { Capacitor } from "@capacitor/core";
import dayjs from "dayjs";
import type { SchedEvent, Goals, NotifPrefs, CommuteMethod, UserProfile, SocialChatMessage, SocialChatThread, SocialProfile, RotationCycle, Break } from "./types";
import { expandEvents, fmtTime, fmtMins } from "./date";
import { COMMUTE_METHODS, METHOD_ORDER, estimateCommute, type CommuteEstimate } from "./commute";
import type { FirstWeekAction } from "./retention";
import { streakInfo } from "./retention";
import { getWeatherDay, weatherAdvice, weatherHour } from "./weather";
import { isSpecialDay, launchGreeting, launchSubtext } from "./launchGreeting";
import type { Lang } from "./i18n";
import { forgettability, PREDAY_REMINDER_THRESHOLD, startOfDayMinutes } from "./reminderScore";
import { storeSettingsLabel } from "./platformStore";
import { requestNotifications } from "./permissions";
import { isDeviceCalendarReminderGroup } from "./reminderGroups";
import { isExplicitMultiDaySpan } from "./multiDay";
import { normalizeContactNickname, safePersonNameForDisplay, sanitizePlannerChatDisplayText, socialProfileHandleForDisplay } from "./userFacingText";

const native = Capacitor?.isNativePlatform?.() ?? false;
const SYNC_NOTIFICATION_IDS_KEY = "fasti:syncNotificationIds:v1";

let _mod: typeof import("@capacitor/local-notifications") | null = null;
async function mod() {
  if (!native) return null;
  if (!_mod) _mod = await import("@capacitor/local-notifications");
  return _mod;
}

export async function notifPermission(): Promise<boolean> {
  return (await requestNotifications()) === "granted";
}

export interface PlannedNotification {
  id: number;
  title: string;
  body: string;
  largeBody?: string;
  at: Date;
  actionTypeId?: string;
  extra?: Record<string, unknown>;
}

export interface NotificationSyncOptions {
  enableCommuteAlerts?: boolean;
  enableWeatherAlerts?: boolean;
  currentOrigin?: string | null;
  extraPlan?: PlannedNotification[];
  userProfile?: UserProfile;
  // Growth/retention context (all optional; builders no-op when absent).
  streakDates?: string[];               // active-day set → streak-save nudge
  trial?: { endsAt: number } | null;    // Intro-offer end → "subscription renews soon" nudge
  lastOpenedAt?: number | null;         // → lapsed win-back nudge
  weeklyRitual?: boolean;               // Sunday "plan your week" push
  rotationCycles?: RotationCycle[];
  breaks?: Break[];
}

type NotificationT = (key: string, vars?: Record<string, string | number>) => string;
type ChatIdentityProfile = Pick<SocialProfile, "uid"> & Partial<Pick<SocialProfile, "displayName" | "handle">>;
type ChatNotificationMessage = Pick<SocialChatMessage, "senderUid" | "type" | "text" | "deletedAt">;

/** Human-facing social identity. Deliberately never falls back to profile.uid. */
export function notificationPersonLabel(
  profile: ChatIdentityProfile | null | undefined,
  fallback: string,
  nicknames?: Readonly<Record<string, string>>,
): string {
  const uid = String(profile?.uid || "").trim();
  const nickname = uid ? normalizeContactNickname(nicknames?.[uid]) : "";
  if (nickname) return nickname;
  const displayName = safePersonNameForDisplay(profile?.displayName, "").replace(/\s+/g, " ").trim();
  if (displayName && displayName !== uid) return displayName;
  // Unlike a profile row, a compact notification benefits from making a
  // handle unambiguously a handle. It is also the last safe identity fallback
  // before the generic label; a routing UID is never displayed.
  return socialProfileHandleForDisplay(profile) || fallback;
}

/** Group messages need attribution; a DM already identifies the other person in its header. */
export function chatMessageSenderLabel(
  kind: SocialChatThread["kind"],
  senderUid: string,
  profiles: readonly ChatIdentityProfile[],
  fallback: string,
  nicknames?: Readonly<Record<string, string>>,
): string | undefined {
  if (kind !== "group") return undefined;
  return notificationPersonLabel(profiles.find((profile) => profile.uid === senderUid), fallback, nicknames);
}

/** Privacy-safe chat copy for notification delivery paths. */
export function buildChatActivityNotification(
  thread: Pick<SocialChatThread, "kind" | "groupName" | "profiles">,
  message: ChatNotificationMessage | null | undefined,
  viewerUid: string,
  t: NotificationT,
  nicknames?: Readonly<Record<string, string>>,
): { title: string; body: string } | null {
  if (message?.senderUid && message.senderUid === viewerUid) return null;

  const fallbackPerson = t("people.notify.someone");
  const senderProfile = message?.senderUid
    ? thread.profiles.find((profile) => profile.uid === message.senderUid)
    : undefined;
  const preview = notificationMessagePreview(message);

  if (thread.kind === "group") {
    const senderName = notificationPersonLabel(senderProfile, fallbackPerson, nicknames);
    const title = safeNotificationLabel(thread.groupName) || t("people.notify.groupTitle");
    const body = preview
      ? (preview.toLocaleLowerCase().startsWith(senderName.toLocaleLowerCase()) ? preview : `${senderName}: ${preview}`)
      : t("people.notify.groupFrom", { name: senderName });
    return { title, body };
  }

  const senderName = notificationPersonLabel(senderProfile || thread.profiles[0], fallbackPerson, nicknames);
  return {
    title: t("people.notify.messageTitle", { name: senderName }),
    body: preview || t("people.notify.newActivity"),
  };
}

function safeNotificationLabel(value: unknown): string {
  return safePersonNameForDisplay(value, "").replace(/\s+/g, " ").trim();
}

function notificationMessagePreview(message: ChatNotificationMessage | null | undefined): string {
  if (!message || message.deletedAt || message.type === "planner" || message.type === "proposal") return "";
  return sanitizePlannerChatDisplayText(message.text).replace(/\s+/g, " ").trim().slice(0, 160);
}

/** Build the notification schedule for the next 7 days from events + prefs. */
export function buildPlan(events: SchedEvent[], goals: Goals, prefs: NotifPrefs, lang = "en", options: NotificationSyncOptions = {}): PlannedNotification[] {
  const out: PlannedNotification[] = [];
  if (!prefs.enabled) return out;
  const now = dayjs();
  const to = now.add(7, "day");

  if (prefs.eventReminders) {
    const upcoming = expandEvents(events, now, to, options).filter((e) => !e.cancelled && !e.deviceDeletePending);
    for (const e of upcoming) {
      const lead = reminderLead(e, prefs);
      if (lead == null) continue;
      const start = dayjs(`${e.date}T${e.start}`);
      const at = start.subtract(lead, "minute");
      if (at.isBefore(now)) continue;
      // An all-day item's start is a normalized 00:00, not a real clock time — showing
      // it ("12:00 AM") would misrepresent both a single all-day item and a multi-day
      // span. Name the span length instead when there is one; otherwise just drop the
      // fake time rather than show it.
      const parts: string[] = [];
      if (e.allDay) {
        if (isExplicitMultiDaySpan(e)) {
          const days = dayjs(e.endDate).diff(dayjs(e.date), "day") + 1;
          parts.push(strings(lang).multiDaySpan?.(days) || strings("en").multiDaySpan(days));
        }
      } else {
        parts.push(fmtTime(e.start));
      }
      if (e.location) parts.push(`📍 ${e.location}`);
      if (e.commuteMethod) {
        const cm = COMMUTE_METHODS[e.commuteMethod];
        parts.push(`${cm.emoji} ${cm.label}`);
      }
      out.push({
        id: hashId(`ev:${e.id}:${e.date}`),
        title: e.title,
        body: parts.length ? `${strings(lang).in(lead)} · ${parts.join(" · ")}` : strings(lang).in(lead),
        at: at.toDate(),
      });
    }
  }

  // daily end-of-day check-in
  if (prefs.dailyCheckin) {
    for (let d = 0; d < 7; d++) {
      const at = now.add(d, "day").hour(prefs.checkinHour).minute(0).second(0);
      if (at.isBefore(now)) continue;
      out.push({
        id: hashId(`checkin:${at.format("YYYY-MM-DD")}`),
        title: strings(lang).checkinTitle,
        body: strings(lang).checkinBody,
        at: at.toDate(),
        extra: { kind: "checkin", date: at.format("YYYY-MM-DD") },
      });
    }
  }

  // morning summary
  if (prefs.morningSummary) {
    for (let d = 0; d < 7; d++) {
      const day = now.add(d, "day");
      const at = day.hour(prefs.summaryHour).minute(0).second(0);
      if (at.isBefore(now)) continue;
      const dayEvents = expandEvents(events, day.startOf("day"), day.endOf("day"), options).filter((e) => !e.cancelled && !e.deviceDeletePending && e.date === day.format("YYYY-MM-DD"));
      if (dayEvents.length === 0) continue;
      out.push({ id: hashId(`summary:${day.format("YYYY-MM-DD")}`), title: strings(lang).summaryTitle, body: strings(lang).summaryBody(dayEvents.length), at: at.toDate() });
    }
  }

  return out;
}

/**
 * Night-before nudges for events the app judges easy to forget (see lib/reminderScore).
 * One notification per day (lists the top forgettable items) so it's a useful heads-up, not
 * spam, and stays well under the platform notification cap.
 */
export function buildPredayPlan(events: SchedEvent[], prefs: NotifPrefs, lang = "en", options: NotificationSyncOptions = {}): PlannedNotification[] {
  if (!prefs.enabled || !prefs.eventReminders || prefs.predayReminders === false) return [];
  const hour = Math.max(0, Math.min(23, prefs.predayHour ?? 20));
  const now = dayjs();
  const to = now.add(7, "day");
  const expanded = expandEvents(events, now.startOf("day"), to, options).filter((e) => !e.cancelled && !e.deviceDeletePending);

  const byDate = new Map<string, SchedEvent[]>();
  for (const e of expanded) {
    const list = byDate.get(e.date);
    if (list) list.push(e); else byDate.set(e.date, [e]);
  }

  const s = strings(lang);
  const fallback = strings("en");
  const out: PlannedNotification[] = [];
  for (const [date, dayEvents] of byDate) {
    // Fire the evening before, at the user's chosen hour. Skip if that slot already passed.
    const at = dayjs(date).subtract(1, "day").hour(hour).minute(0).second(0).millisecond(0);
    if (at.isBefore(now.add(5, "minute"))) continue;

    const scored = dayEvents
      .map((e) => ({ e, score: forgettability(e, dayEvents).score }))
      .filter((x) => x.score >= PREDAY_REMINDER_THRESHOLD)
      .sort((a, b) => b.score - a.score || startOfDayMinutes(a.e) - startOfDayMinutes(b.e));
    if (!scored.length) continue;

    const labels = scored.slice(0, 3).map(({ e }) => (e.allDay ? e.title : `${fmtTime(e.start)} ${e.title}`).trim());
    const more = scored.length - labels.length;
    const prefix = s.predayPrefix || fallback.predayPrefix;
    const body = `${prefix} ${labels.join(" · ")}${more > 0 ? ` +${more}` : ""}`;
    out.push({
      id: hashId(`preday:${date}`),
      title: s.predayTitle || fallback.predayTitle,
      body,
      largeBody: scored.slice(0, 6).map(({ e }) => (e.allDay ? e.title : `${fmtTime(e.start)} · ${e.title}`)).join("\n"),
      at: at.toDate(),
      extra: { kind: "preday", date, eventId: scored[0].e.id, occurrenceDate: date },
    });
  }
  return out;
}

/** "Keep your N-day streak" — scheduled for tomorrow evening when the streak is alive but the
 *  user hasn't acted today. Rebuilt on every app open, so it only actually fires on a day the
 *  user stays away (loss-aversion habit loop). No-op below a 2-day streak (nothing to protect). */
export function buildStreakPlan(prefs: NotifPrefs, lang = "en", streakDates?: string[]): PlannedNotification[] {
  if (!prefs.enabled || !streakDates?.length) return [];
  const now = dayjs();
  const info = streakInfo(streakDates, now);
  if (!info.alive || info.count < 2) return [];
  const hour = Math.max(0, Math.min(23, prefs.predayHour ?? 20));
  // If they haven't acted today, nudge tonight; otherwise protect tomorrow.
  const base = info.includesToday ? now.add(1, "day") : now;
  const at = base.hour(hour).minute(0).second(0).millisecond(0);
  const fireAt = at.isAfter(now.add(2, "minute")) ? at : now.add(1, "day").hour(hour).minute(0).second(0).millisecond(0);
  const s = strings(lang); const fb = strings("en");
  return [{
    id: hashId(`streak:${fireAt.format("YYYY-MM-DD")}`),
    title: (s.streakTitle || fb.streakTitle)(info.count),
    body: s.streakBody || fb.streakBody,
    at: fireAt.toDate(),
    extra: { kind: "streak", count: info.count },
  }];
}

/** Intro-offer ending nudge. Only pass `trial` when the App Store / Play product
 *  actually has a matching introductory offer configured. */
export function buildTrialPlan(prefs: NotifPrefs, lang = "en", trial?: { endsAt: number } | null): PlannedNotification[] {
  if (!prefs.enabled || !trial?.endsAt) return [];
  const now = dayjs();
  const end = dayjs(trial.endsAt);
  if (!end.isAfter(now)) return [];
  // 2 days before end, at 10:00; clamp into [now+2min, end-1h] so it always lands before renewal.
  let at = end.subtract(2, "day").hour(10).minute(0).second(0).millisecond(0);
  if (at.isBefore(now.add(2, "minute"))) at = now.add(2, "minute");
  if (at.isAfter(end.subtract(1, "hour"))) at = end.subtract(1, "hour");
  if (!at.isAfter(now)) return [];
  const s = strings(lang); const fb = strings("en");
  return [{
    id: hashId(`trial:${end.format("YYYY-MM-DD")}`),
    title: s.trialTitle || fb.trialTitle,
    body: s.trialBody || fb.trialBody,
    at: at.toDate(),
    extra: { kind: "trialEnding" },
  }];
}

/** Lapsed win-back: a single notification scheduled a few days out. Because the whole plan is
 *  rebuilt every time the app opens, this is continually pushed forward — so it only ever fires
 *  once the user has actually been away for the window. */
export function buildLapsePlan(prefs: NotifPrefs, lang = "en", lastOpenedAt?: number | null): PlannedNotification[] {
  if (!prefs.enabled || !lastOpenedAt) return [];
  const now = dayjs();
  const at = dayjs(lastOpenedAt).add(3, "day").hour(18).minute(0).second(0).millisecond(0);
  if (!at.isAfter(now.add(2, "minute"))) return []; // already lapsed past the window; don't backfill
  const s = strings(lang); const fb = strings("en");
  return [{
    id: hashId("lapse"),
    title: s.lapseTitle || fb.lapseTitle,
    body: s.lapseBody || fb.lapseBody,
    at: at.toDate(),
    extra: { kind: "lapse" },
  }];
}

/** Sunday-evening "plan your week" ritual nudge that deep-links to the weekly review. */
export function buildWeeklyRitualPlan(prefs: NotifPrefs, lang = "en", enabled?: boolean): PlannedNotification[] {
  if (!prefs.enabled || !enabled) return [];
  const now = dayjs();
  // next Sunday at 18:00 (today if it's Sunday and still before the hour)
  let at = now.day(0).hour(18).minute(0).second(0).millisecond(0);
  if (!at.isAfter(now.add(2, "minute"))) at = at.add(7, "day");
  const s = strings(lang); const fb = strings("en");
  return [{
    id: hashId(`ritual:${at.format("YYYY-MM-DD")}`),
    title: s.ritualTitle || fb.ritualTitle,
    body: s.ritualBody || fb.ritualBody,
    at: at.toDate(),
    extra: { kind: "weeklyRitual" },
  }];
}

function reminderLead(e: SchedEvent, prefs: NotifPrefs): number | null {
  if (e.reminderLeadMinutes !== undefined) return e.reminderLeadMinutes;
  const label = isDeviceCalendarReminderGroup(e) ? "" : e.importLabel?.trim();
  if (label && prefs.importReminderOverrides && Object.prototype.hasOwnProperty.call(prefs.importReminderOverrides, label)) {
    return prefs.importReminderOverrides[label];
  }
  return prefs.leadMinutes;
}

/** Sync the device's scheduled notifications to match the current plan. */
export async function buildCommutePlan(
  events: SchedEvent[],
  goals: Goals,
  prefs: NotifPrefs,
  lang = "en",
  options: NotificationSyncOptions = {}
): Promise<PlannedNotification[]> {
  if (!prefs.enabled || !prefs.eventReminders || !options.enableCommuteAlerts) return [];
  const now = dayjs();
  const to = now.add(7, "day");
  const expanded = expandEvents(events, now.subtract(8, "hour"), to, options).filter((e) => !e.cancelled && !e.deviceDeletePending);
  const upcoming = expanded
    .filter((e) => !!e.location?.trim() && dayjs(`${e.date}T${e.start}`).isAfter(now.add(5, "minute")))
    .slice(0, 18);
  const out: PlannedNotification[] = [];

  for (const e of upcoming) {
    const destination = e.location!.trim();
    const origin = originFor(e, expanded, now, options.currentOrigin);
    if (!origin || samePlace(origin, destination)) continue;
    const est = await estimateCommute(origin, destination);
    if (!est) continue;

    const pref = e.commuteMethod || goals.commuteMethod || "transit";
    const start = dayjs(`${e.date}T${e.start}`);
    const arrivalBuffer = Math.max(4, Math.min(10, Math.round((goals.commuteBuffer || 30) / 6)));
    const minutesByMethod = adjustedByMethod(est, start);
    const prefMin = minutesByMethod[pref];
    const actionAt = start.subtract(prefMin + arrivalBuffer, "minute");
    if (actionAt.isBefore(now.add(1, "minute"))) continue;

    const faster = fasterAlternative(minutesByMethod, pref);
    const fasterAt = faster ? start.subtract(minutesByMethod[faster] + arrivalBuffer, "minute") : null;
    const copy = commuteNotificationCopy(lang, {
      eventTitle: e.title,
      preferred: pref,
      faster,
      fasterAt: fasterAt?.format("HH:mm") || null,
      preferredMin: prefMin,
    });

    out.push({
      id: hashId(`commute:${e.id}:${e.date}:${e.start}:${pref}`),
      title: copy.title,
      body: copy.body,
      largeBody: copy.largeBody,
      at: actionAt.toDate(),
      extra: {
        kind: "commute",
        eventId: e.id,
        occurrenceDate: e.date,
        eventStart: e.start,
        eventTitle: e.title,
        destination,
        origin,
        method: pref,
        fasterMethod: faster || undefined,
        estimateMin: prefMin,
      },
    });
  }

  return out;
}

export async function syncNotifications(
  events: SchedEvent[],
  goals: Goals,
  prefs: NotifPrefs,
  lang = "en",
  options: NotificationSyncOptions = {}
): Promise<PlannedNotification[]> {
  const plan = [
    ...buildPlan(events, goals, prefs, lang, options),
    ...buildPredayPlan(events, prefs, lang, options),
    ...buildSpecialDayPlan(prefs, options.userProfile, lang as Lang),
    ...buildStreakPlan(prefs, lang, options.streakDates),
    ...buildTrialPlan(prefs, lang, options.trial),
    ...buildLapsePlan(prefs, lang, options.lastOpenedAt),
    ...buildWeeklyRitualPlan(prefs, lang, options.weeklyRitual),
    ...(await buildCommutePlan(events, goals, prefs, lang, options)),
    ...(await buildWeatherPlan(events, prefs, lang, options)),
    ...(prefs.enabled ? options.extraPlan || [] : []),
  ]
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, 60); // platform cap safety
  const m = await mod();
  if (!m) return plan; // web: nothing to schedule, but plan is computed
  const { LocalNotifications } = m;
  try {
    const pending = await LocalNotifications.getPending();
    const planIds = new Set(plan.map((p) => p.id));
    const registryIds = readSyncNotificationIds();
    const syncOwned = pending.notifications.filter((n) => isOwnedSyncNotification(n, planIds, registryIds));
    if (syncOwned.length) {
      await LocalNotifications.cancel({ notifications: syncOwned.map((n) => ({ id: n.id })) });
    }
    if (plan.length) {
      if (plan.some((p) => p.actionTypeId?.startsWith("fasti-retention"))) {
        const types = [];
        if (plan.some((p) => p.actionTypeId === "fasti-retention")) {
          types.push({
            id: "fasti-retention",
            actions: [
              { id: "open", title: "Open", foreground: true },
              { id: "snooze", title: "Later" },
              { id: "done", title: "Done" },
            ],
          });
        }
        if (plan.some((p) => p.actionTypeId === "fasti-retention-apply")) {
          types.push({
            id: "fasti-retention-apply",
            actions: [
              { id: "open", title: "Open", foreground: true },
              { id: "snooze", title: "Later" },
              { id: "apply", title: "Add" },
            ],
          });
        }
        await LocalNotifications.registerActionTypes({
          types,
        }).catch(() => {});
      }
      await LocalNotifications.schedule({
        notifications: plan.map((p) => ({
          id: p.id,
          title: p.title,
          body: p.body,
          largeBody: p.largeBody,
          actionTypeId: p.actionTypeId,
          schedule: { at: p.at },
          extra: { ...(p.extra || {}), fastiSync: true },
        })),
      });
      writeSyncNotificationIds(plan.map((p) => p.id));
    } else {
      writeSyncNotificationIds([]);
    }
  } catch (err) {
    console.warn("[notify] schedule failed", err);
  }
  return plan;
}

export function buildSpecialDayPlan(prefs: NotifPrefs, profile?: UserProfile, lang: Lang = "en"): PlannedNotification[] {
  if (!prefs.enabled) return [];
  const out: PlannedNotification[] = [];
  const now = dayjs();
  const hour = prefs.morningSummary ? prefs.summaryHour : 9;
  for (let d = 0; d < 7; d++) {
    const day = now.add(d, "day");
    // Detect a special day structurally — the old check pattern-matched the
    // English greeting and silently broke once greetings were translated.
    if (!isSpecialDay(profile, day)) continue;
    const title = launchGreeting(profile, day, lang);
    const at = day.hour(hour).minute(0).second(0).millisecond(0);
    if (at.isBefore(now.add(10, "minute"))) continue;
    out.push({
      id: hashId(`special:${day.format("YYYY-MM-DD")}:${title}`),
      title,
      body: launchSubtext(profile, day, lang),
      at: at.toDate(),
      extra: { kind: "specialDay", date: day.format("YYYY-MM-DD") },
    });
  }
  return out;
}

export async function buildWeatherPlan(
  events: SchedEvent[],
  prefs: NotifPrefs,
  lang = "en",
  options: NotificationSyncOptions = {}
): Promise<PlannedNotification[]> {
  if (!prefs.enabled || !prefs.eventReminders || !options.enableWeatherAlerts) return [];
  const now = dayjs();
  const to = now.add(3, "day");
  const upcoming = expandEvents(events, now, to, options)
    .filter((e) => !e.cancelled && !e.deviceDeletePending && dayjs(`${e.date}T${e.start}`).isAfter(now.add(45, "minute")))
    .slice(0, 12);
  const out: PlannedNotification[] = [];

  for (const e of upcoming) {
    if (!e.location?.trim()) continue;
    const day = await getWeatherDay(e.date, { location: e.location });
    if (!day) continue;
    const hour = weatherHour(day, e.start);
    const prob = hour?.precipProb ?? day.precipProb;
    const rain = (hour?.precipMm ?? day.precipMm) > 0.2 || prob >= 50 || day.icon === "rain" || day.icon === "storm";
    const temp = hour?.tempC ?? (day.tempMaxC + day.tempMinC) / 2;
    const notable = rain || temp <= -8 || temp >= 31;
    if (!notable) continue;

    const start = dayjs(`${e.date}T${e.start}`);
    let at = start.subtract(2, "hour");
    const morning = dayjs(e.date).hour(8).minute(0).second(0);
    if (start.diff(morning, "hour") >= 4) at = morning;
    if (at.isBefore(now.add(10, "minute"))) at = now.add(10, "minute");
    if (at.isAfter(start.subtract(20, "minute"))) at = start.subtract(20, "minute");
    if (at.isBefore(now)) continue;

    out.push({
      id: hashId(`weather:${e.id}:${e.date}:${e.start}`),
      title: strings(lang).weatherTitle?.(e.title) || strings("en").weatherTitle(e.title),
      body: weatherAdvice(day, e.title, e.start),
      at: at.toDate(),
      extra: { kind: "weather", eventId: e.id, occurrenceDate: e.date, eventStart: e.start },
    });
  }
  return out;
}

export function buildRetentionNotificationPlan(actions: FirstWeekAction[]): PlannedNotification[] {
  const now = dayjs();
  return actions
    .filter((a) => a.priority !== "low" || a.intent === "confirmToday")
    .slice(0, 3)
    .map((a, i) => {
      let at = now.hour(a.notifyHour).minute(i * 5).second(0).millisecond(0);
      if (at.isBefore(now.add(10, "minute"))) at = at.add(1, "day");
      return {
        id: hashId(`retention:${a.id}:${at.format("YYYY-MM-DD")}`),
        title: a.title,
        body: `${a.body} ${a.cta}.`,
        at: at.toDate(),
        actionTypeId: a.intent === "studyBlock" || a.intent === "commuteBuffer" ? "fasti-retention-apply" : "fasti-retention",
        extra: {
          kind: "retention",
          actionId: a.id,
          intent: a.intent,
          target: a.target,
        },
      };
    });
}

export async function sendTestNotification(lang = "en"): Promise<boolean> {
  if (!(await notifPermission())) return false;
  const m = await mod();
  if (!m) {
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        new Notification("Fasti", { body: strings(lang).test });
        return true;
      }
    } catch {
      /* noop */
    }
    return false;
  }
  try {
    await m.LocalNotifications.schedule({
      notifications: [{ id: 999999, title: "Fasti", body: strings(lang).test, schedule: { at: new Date(Date.now() + 4000) }, extra: { kind: "test" } }],
    });
    return true;
  } catch {
    return false;
  }
}

const POMODORO_NOTIFICATION_ID = 730_100;

/** Schedule one focus-phase completion through the app's established local-notification path. */
export async function schedulePomodoroCompletionNotification(at: number, title: string, body: string): Promise<boolean> {
  const m = await mod();
  if (!m || !Number.isFinite(at) || at <= Date.now()) return false;
  try {
    await m.LocalNotifications.cancel({ notifications: [{ id: POMODORO_NOTIFICATION_ID }] }).catch(() => {});
    await m.LocalNotifications.schedule({
      notifications: [{
        id: POMODORO_NOTIFICATION_ID,
        title,
        body,
        schedule: { at: new Date(at) },
        extra: { kind: "pomodoro" },
      }],
    });
    return true;
  } catch {
    return false;
  }
}

export async function cancelPomodoroCompletionNotification(): Promise<void> {
  const m = await mod();
  if (!m) return;
  await m.LocalNotifications.cancel({ notifications: [{ id: POMODORO_NOTIFICATION_ID }] }).catch(() => {});
}

const POMODORO_CHECKPOINT_NOTIFICATION_ID = 730_101;

/** Halfway-point ping, alongside the completion one, so a locked/backgrounded phone
 *  still shows the session is progressing rather than only firing once at the end. */
export async function schedulePomodoroCheckpointNotification(at: number, title: string, body: string): Promise<boolean> {
  const m = await mod();
  if (!m || !Number.isFinite(at) || at <= Date.now()) return false;
  try {
    await m.LocalNotifications.cancel({ notifications: [{ id: POMODORO_CHECKPOINT_NOTIFICATION_ID }] }).catch(() => {});
    await m.LocalNotifications.schedule({
      notifications: [{
        id: POMODORO_CHECKPOINT_NOTIFICATION_ID,
        title,
        body,
        schedule: { at: new Date(at) },
        extra: { kind: "pomodoro-checkpoint" },
      }],
    });
    return true;
  } catch {
    return false;
  }
}

export async function cancelPomodoroCheckpointNotification(): Promise<void> {
  const m = await mod();
  if (!m) return;
  await m.LocalNotifications.cancel({ notifications: [{ id: POMODORO_CHECKPOINT_NOTIFICATION_ID }] }).catch(() => {});
}

/** Immediate local notification for a sharing/social event (new message, proposal,
 *  share). Same delivery path as import-done: a native local notification when the
 *  app is running/resuming, or the web Notification API in the browser. This is NOT
 *  remote push — it fires when the app detects the activity, not while it's killed. */
export async function sendSharingNotification(kind: string, title: string, body: string, dedupeKey: string, chatId?: string): Promise<boolean> {
  const m = await mod();
  if (!m) {
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        new Notification(title, { body });
        return true;
      }
    } catch {
      /* noop */
    }
    return false;
  }
  try {
    await m.LocalNotifications.schedule({
      notifications: [{
        id: hashId(`share:${dedupeKey}`),
        title,
        body,
        schedule: { at: new Date(Date.now() + 500) },
        extra: { kind: `sharing:${kind}`, ...(chatId ? { chatId } : {}) },
      }],
    });
    return true;
  } catch {
    return false;
  }
}

/** Schedules a feature-discovery nudge for LATER (not immediately — the user is
 *  actively in the app right when this gets called, so an instant notification would
 *  just be noise on top of the in-app card). Fires only if they haven't come back and
 *  used the app again by then; harmless if they've since tried the feature anyway. */
export async function scheduleFeatureNudgeNotification(feature: string, title: string, body: string, delayMs: number): Promise<boolean> {
  const m = await mod();
  if (!m) return false;
  try {
    await m.LocalNotifications.schedule({
      notifications: [{
        id: hashId(`feature_nudge:${feature}`),
        title,
        body,
        schedule: { at: new Date(Date.now() + delayMs) },
        extra: { kind: `feature_nudge:${feature}` },
      }],
    });
    return true;
  } catch {
    return false;
  }
}

export async function sendImportDoneNotification(label: string, ok: boolean): Promise<boolean> {
  const title = ok ? "Import ready" : "Import needs attention";
  const body = ok ? `${label} is ready to review in Fasti.` : `${label} could not be imported.`;
  const m = await mod();
  if (!m) {
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        new Notification(title, { body });
        return true;
      }
    } catch {
      /* noop */
    }
    return false;
  }
  try {
    await m.LocalNotifications.schedule({
      notifications: [{
        id: hashId(`import:${label}:${ok}:${Date.now()}`),
        title,
        body,
        schedule: { at: new Date(Date.now() + 1000) },
        extra: { kind: "import", ok },
      }],
    });
    return true;
  } catch {
    return false;
  }
}

function readSyncNotificationIds(): Set<number> {
  try {
    if (typeof localStorage === "undefined") return new Set();
    const raw = localStorage.getItem(SYNC_NOTIFICATION_IDS_KEY);
    const ids = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(ids) ? ids.filter((id) => Number.isInteger(id)) : []);
  } catch {
    return new Set();
  }
}

function writeSyncNotificationIds(ids: number[]) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(SYNC_NOTIFICATION_IDS_KEY, JSON.stringify([...new Set(ids)]));
  } catch {
    /* storage unavailable */
  }
}

function isOwnedSyncNotification(n: { id: number; extra?: any; data?: any }, planIds: Set<number>, registryIds: Set<number>): boolean {
  if (planIds.has(n.id) || registryIds.has(n.id)) return true;
  const extra = notificationExtra(n);
  return extra?.fastiSync === true;
}

function notificationExtra(n: { extra?: any; data?: any }): any {
  const data = n.data || {};
  return n.extra || data.extra || data.cap_extra || {};
}

function hashId(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return Math.abs(h) % 2_000_000_000;
}

function originFor(e: SchedEvent, expanded: SchedEvent[], now: dayjs.Dayjs, currentOrigin?: string | null): string | null {
  const targetStart = dayjs(`${e.date}T${e.start}`);
  const previous = expanded
    .filter((x) => {
      if (!x.location?.trim()) return false;
      if (x.id === e.id && x.date === e.date && x.start === e.start) return false;
      if (x.location.trim().toLowerCase() === e.location!.trim().toLowerCase()) return false;
      const end = dayjs(`${x.date}T${x.end}`);
      return x.date === e.date && end.isBefore(targetStart) && end.isAfter(now.subtract(8, "hour"));
    })
    .sort((a, b) => dayjs(`${b.date}T${b.end}`).valueOf() - dayjs(`${a.date}T${a.end}`).valueOf())[0];

  if (previous) {
    const previousEnd = dayjs(`${previous.date}T${previous.end}`);
    if (previousEnd.isAfter(now) || !currentOrigin) return previous.location!.trim();
  }
  return currentOrigin || previous?.location?.trim() || null;
}

function adjustedByMethod(est: CommuteEstimate, eventStart: dayjs.Dayjs): Record<CommuteMethod, number> {
  const out = {} as Record<CommuteMethod, number>;
  for (const method of METHOD_ORDER) {
    const base = est.byMethod[method];
    out[method] = base + trafficCushion(base, method, eventStart);
  }
  return out;
}

function trafficCushion(base: number, method: CommuteMethod, eventStart: dayjs.Dayjs): number {
  if (method === "walk" || method === "bike") return 0;
  const hour = eventStart.hour() + eventStart.minute() / 60;
  const peak = (hour >= 7 && hour <= 9.5) || (hour >= 16 && hour <= 18.75);
  if (!peak) return 0;
  if (method === "transit") return Math.max(2, Math.round(base * 0.08));
  return Math.max(3, Math.round(base * 0.15));
}

function fasterAlternative(minutesByMethod: Record<CommuteMethod, number>, pref: CommuteMethod): CommuteMethod | null {
  const prefMin = minutesByMethod[pref];
  const faster = METHOD_ORDER
    .filter((m) => m !== pref && minutesByMethod[m] <= prefMin - 4)
    .sort((a, b) => minutesByMethod[a] - minutesByMethod[b])[0];
  return faster || null;
}

function samePlace(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function commuteNotificationCopy(
  lang: string,
  args: { eventTitle: string; preferred: CommuteMethod; faster: CommuteMethod | null; fasterAt: string | null; preferredMin: number }
) {
  const s = strings(lang);
  const fallback = strings("en");
  const preferredName = COMMUTE_METHODS[args.preferred].label;
  const fasterName = args.faster ? COMMUTE_METHODS[args.faster].label : null;
  const isRide = COMMUTE_METHODS[args.preferred].rideShare;
  const titleFn = (isRide ? s.bookTitle : s.leaveTitle) || (isRide ? fallback.bookTitle : fallback.leaveTitle);
  const bodyFn = (isRide ? s.bookBody : s.leaveBody) || (isRide ? fallback.bookBody : fallback.leaveBody);
  const altFn = s.fasterBody || fallback.fasterBody;
  const title = titleFn(args.eventTitle, preferredName);
  const base = bodyFn(args.eventTitle, preferredName, args.preferredMin);
  const alt = args.faster && args.fasterAt ? altFn(fasterName!, fmtTime(args.fasterAt)) : "";
  return { title, body: alt ? `${base} ${alt}` : base, largeBody: alt ? `${base}\n${alt}` : base };
}

// tiny localized notification copy (kept here so it works in background/native)
function strings(lang: string) {
  const storeSettings = storeSettingsLabel();
  const dict: Record<string, any> = {
    en: { in: (m: number) => `in ${fmtMins(m)}`, checkinTitle: "How did today go?", checkinBody: "Take 20 seconds to tune tomorrow.", summaryTitle: "Today's plan", summaryBody: (n: number) => `${n} event${n !== 1 ? "s" : ""} today. Here's your day.`, test: "Notifications are on", predayTitle: "Don't forget tomorrow", predayPrefix: "Easy to miss:", streakTitle: (n: number) => `🔥 Keep your ${n}-day streak`, streakBody: "Open Fasti today so you don't lose it.", trialTitle: "Subscription renews soon", trialBody: `Keep AI edits, calendar sync, and your weekly review. Manage your plan in ${storeSettings}.`, lapseTitle: "Your week is waiting", lapseBody: "A lot can shift in a few days. Open Fasti to see what's next.", ritualTitle: "Plan your week", ritualBody: "2 minutes now saves a scramble later — review the week ahead.", leaveTitle: (event: string) => `Leave now for ${event}`, bookTitle: (_event: string, method: string) => `Book ${method} now`, leaveBody: (_event: string, method: string, min: number) => `Go via ${method} to arrive on time. Estimated ${fmtMins(min)} with traffic buffer.`, bookBody: (_event: string, method: string, min: number) => `${method} pickup time is included. Estimated ${fmtMins(min)} to arrive on time.`, fasterBody: (method: string, time: string) => `Or take ${method} and leave at ${time}.`, weatherTitle: (event: string) => `Weather for ${event}`, multiDaySpan: (n: number) => `${n}-day trip` },
    es: { in: (m: number) => `en ${fmtMins(m)}`, checkinTitle: "¿Cómo fue tu día?", checkinBody: "20 segundos para afinar mañana.", summaryTitle: "Plan de hoy", summaryBody: (n: number) => `${n} evento(s) hoy.`, test: "Notificaciones activadas", predayTitle: "No olvides mañana", predayPrefix: "Fácil de olvidar:" },
    fr: { in: (m: number) => `dans ${fmtMins(m)}`, checkinTitle: "Comment s'est passée ta journée ?", checkinBody: "20 secondes pour ajuster demain.", summaryTitle: "Programme du jour", summaryBody: (n: number) => `${n} évènement(s) aujourd'hui.`, test: "Notifications activées", predayTitle: "N'oublie pas demain", predayPrefix: "Facile à oublier :" },
    de: { in: (m: number) => `in ${fmtMins(m)}`, checkinTitle: "Wie war dein Tag?", checkinBody: "20 Sekunden für ein besseres Morgen.", summaryTitle: "Heutiger Plan", summaryBody: (n: number) => `${n} Termin(e) heute.`, test: "Benachrichtigungen aktiv", predayTitle: "Nicht vergessen: morgen", predayPrefix: "Leicht zu vergessen:" },
    pt: { in: (m: number) => `em ${fmtMins(m)}`, checkinTitle: "Como correu o teu dia?", checkinBody: "20 segundos para afinar amanhã.", summaryTitle: "Plano de hoje", summaryBody: (n: number) => `${n} evento(s) hoje.`, test: "Notificações ativadas", predayTitle: "Não te esqueças de amanhã", predayPrefix: "Fácil de esquecer:" },
  };
  return dict[lang] || dict.en;
}
