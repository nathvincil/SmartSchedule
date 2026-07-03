type CalendarChange = Record<string, any>;

export interface PlannerDateIntent {
  date: string;
  source: "today" | "tomorrow" | "weekday" | "explicit";
  phrase: string;
  weekday?: number;
}

const DAY_MS = 86_400_000;

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, dimanche: 0, domingo: 0, sonntag: 0,
  mon: 1, monday: 1, lundi: 1, lunes: 1, segunda: 1, montag: 1,
  tue: 2, tues: 2, tuesday: 2, mardi: 2, martes: 2, terca: 2, dienstag: 2,
  wed: 3, wednesday: 3, mercredi: 3, miercoles: 3, quarta: 3, mittwoch: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, jeudi: 4, jueves: 4, quinta: 4, donnerstag: 4,
  fri: 5, friday: 5, vendredi: 5, viernes: 5, sexta: 5, freitag: 5,
  sat: 6, saturday: 6, samedi: 6, sabado: 6, samstag: 6,
};

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, janvier: 0, enero: 0, janeiro: 0, januar: 0,
  feb: 1, february: 1, fevrier: 1, febrero: 1, fevereiro: 1, februar: 1,
  mar: 2, march: 2, mars: 2, marzo: 2, marco: 2, marz: 2, maerz: 2,
  apr: 3, april: 3, avril: 3, abril: 3,
  may: 4, mai: 4, mayo: 4, maio: 4,
  jun: 5, june: 5, juin: 5, junio: 5, junho: 5, juni: 5,
  jul: 6, july: 6, juillet: 6, julio: 6, julho: 6, juli: 6,
  aug: 7, august: 7, aout: 7, agosto: 7,
  sep: 8, sept: 8, september: 8, septembre: 8, septiembre: 8, setembro: 8,
  oct: 9, october: 9, octobre: 9, octubre: 9, outubro: 9, oktober: 9,
  nov: 10, november: 10, novembre: 10, noviembre: 10, novembro: 10,
  dec: 11, december: 11, decembre: 11, diciembre: 11, dezembro: 11, dezember: 11,
};

const FILLER_TOKENS = new Set([
  "a", "am", "au", "el", "en", "la", "le", "les", "the", "on",
  "de", "del", "des", "do", "du", "den", "der",
]);

const NEXT_TOKENS = new Set(["next", "prochain", "prochaine", "proximo", "proxima", "siguiente", "nachste", "nachsten", "naechste", "naechsten"]);
const CALENDAR_CATEGORIES = new Set(["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"]);
const RECURRENCE_VALUES = new Set(["none", "daily", "weekly", "biweekly", "monthly"]);

function cleanText(value: unknown): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/\b(\d{1,2})(st|nd|rd|th)\b/g, "$1")
    .replace(/[^a-z0-9/.-]+/g, " ")
    .trim();
}

function cleanToken(token: string | undefined): string {
  return String(token || "").replace(/^[./-]+|[./-]+$/g, "");
}

function tokenNumber(token: string | undefined): number | null {
  const match = cleanToken(token).match(/^\d{1,2}$/);
  return match ? Number(match[0]) : null;
}

function tokenYear(token: string | undefined): number | undefined {
  const match = cleanToken(token).match(/^20[0-9]{2}$/);
  return match ? Number(match[0]) : undefined;
}

function tokenMonth(token: string | undefined): number | null {
  const month = MONTHS[cleanToken(token)];
  return month == null ? null : month;
}

function skipFillers(tokens: string[], index: number): number {
  let i = index;
  while (i < tokens.length && FILLER_TOKENS.has(cleanToken(tokens[i]))) i++;
  return i;
}

function normalizeIsoDate(raw: unknown): string | null {
  const match = String(raw || "").trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function datetimeParts(raw: unknown): { date?: string; time?: string } | null {
  if (raw && typeof raw === "object") {
    const bag = raw as Record<string, unknown>;
    return datetimeParts(bag.dateTime ?? bag.datetime ?? bag.startDateTime ?? bag.endDateTime ?? bag.date);
  }
  const text = String(raw || "").trim();
  if (!text) return null;
  const iso = text.match(/^(\d{4}-\d{1,2}-\d{1,2})(?:[T\s](\d{1,2}):(\d{2}))?/);
  if (iso) {
    return {
      date: normalizeIsoDate(iso[1]) || undefined,
      time: iso[2] ? `${String(Number(iso[2])).padStart(2, "0")}:${iso[3]}` : undefined,
    };
  }
  const clock = text.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!clock) return null;
  let hour = Number(clock[1]);
  const minute = clock[2] || "00";
  const meridian = clock[3]?.toLowerCase();
  if (meridian === "pm" && hour < 12) hour += 12;
  if (meridian === "am" && hour === 12) hour = 0;
  if (hour < 0 || hour > 23 || Number(minute) > 59) return null;
  return { time: `${String(hour).padStart(2, "0")}:${minute}` };
}

function normalizedCalendarBag(bag: Record<string, any>): Record<string, any> {
  const start = datetimeParts(bag.start ?? bag.startTime ?? bag.startsAt ?? bag.startDateTime);
  const end = datetimeParts(bag.end ?? bag.endTime ?? bag.endsAt ?? bag.endDateTime);
  const title = bag.title ?? bag.subject ?? bag.summary ?? bag.name ?? bag.description;
  const date = normalizeIsoDate(bag.date) || start?.date || end?.date;
  const category = typeof bag.category === "string" ? bag.category.trim().toLowerCase() : "";
  const recurrence = typeof bag.recurrence === "string" ? bag.recurrence.trim().toLowerCase() : "";
  return {
    ...(title && !bag.title ? { title: String(title) } : {}),
    ...(date && !bag.date ? { date } : {}),
    ...(start?.time && (typeof bag.start !== "string" || /\d{4}-\d{1,2}-\d{1,2}/.test(bag.start)) ? { start: start.time } : {}),
    ...(end?.time && (typeof bag.end !== "string" || /\d{4}-\d{1,2}-\d{1,2}/.test(bag.end)) ? { end: end.time } : {}),
    ...(CALENDAR_CATEGORIES.has(category) && bag.category !== category ? { category } : {}),
    ...(RECURRENCE_VALUES.has(recurrence) && bag.recurrence !== recurrence ? { recurrence } : {}),
    ...(bag.recurrence == null && date ? { recurrence: "none" } : {}),
  };
}

export function normalizePlannerCalendarChanges<T extends CalendarChange>(changes: T[]): T[] {
  if (!Array.isArray(changes)) return changes;
  return changes.map((change) => {
    if ((change?.op === "add" || change?.type === "add") && change.event && typeof change.event === "object") {
      return { ...change, event: { ...change.event, ...normalizedCalendarBag(change.event) } };
    }
    if ((change?.op === "edit" || change?.type === "edit") && change.patch && typeof change.patch === "object") {
      return { ...change, patch: { ...change.patch, ...normalizedCalendarBag(change.patch) } };
    }
    return change;
  });
}

function todayFallback(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDaysIso(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return dateIso;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function weekdayForIso(dateIso: string): number | null {
  const date = new Date(`${dateIso}T12:00:00Z`);
  return Number.isFinite(date.getTime()) ? date.getUTCDay() : null;
}

function dateFromParts(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month, day, 12));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function dateFromMonthDay(today: string, month: number, day: number, year?: number): string | null {
  const baseYear = Number(today.slice(0, 4)) || new Date().getUTCFullYear();
  let date = dateFromParts(year || baseYear, month, day);
  if (!date) return null;
  if (!year && date < today) date = dateFromParts(baseYear + 1, month, day);
  return date;
}

function upcomingWeekday(today: string, target: number): string {
  const current = weekdayForIso(today);
  if (current == null) return today;
  const delta = (target - current + 7) % 7;
  return addDaysIso(today, delta);
}

function weekdayDateFromPhrase(tokens: string[], index: number, today: string, target: number): string {
  const base = upcomingWeekday(today, target);
  const current = weekdayForIso(today);
  const isSameDay = current === target;
  const nearbyTokens = [
    cleanToken(tokens[index - 3]),
    cleanToken(tokens[index - 2]),
    cleanToken(tokens[index - 1]),
    cleanToken(tokens[index + 1]),
  ].filter(Boolean);
  if (isSameDay && nearbyTokens.some((token) => NEXT_TOKENS.has(token))) return addDaysIso(base, 7);
  return base;
}

function pushCandidate(candidates: PlannerDateIntent[], candidate: PlannerDateIntent | null) {
  if (!candidate) return;
  if (!normalizeIsoDate(candidate.date)) return;
  candidates.push(candidate);
}

function explicitDateCandidates(text: string, today: string): PlannerDateIntent[] {
  const candidates: PlannerDateIntent[] = [];
  for (const match of text.matchAll(/\b(20[0-9]{2})-(0?[1-9]|1[0-2])-(0?[1-9]|[12][0-9]|3[01])\b/g)) {
    const date = normalizeIsoDate(`${match[1]}-${match[2]}-${match[3]}`);
    pushCandidate(candidates, date ? { date, source: "explicit", phrase: match[0] } : null);
  }
  for (const match of text.matchAll(/\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12][0-9]|3[01])(?:\/(20[0-9]{2}))?\b/g)) {
    const date = dateFromMonthDay(today, Number(match[1]) - 1, Number(match[2]), match[3] ? Number(match[3]) : undefined);
    pushCandidate(candidates, date ? { date, source: "explicit", phrase: match[0] } : null);
  }
  const tokens = text.split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length - 1; i++) {
    const month = tokenMonth(tokens[i]);
    const dayIndex = skipFillers(tokens, i + 1);
    const day = tokenNumber(tokens[dayIndex]);
    if (month == null || day == null) continue;
    const year = tokenYear(tokens[skipFillers(tokens, dayIndex + 1)]);
    const date = dateFromMonthDay(today, month, day, year);
    pushCandidate(candidates, date ? { date, source: "explicit", phrase: tokens.slice(i, year ? skipFillers(tokens, dayIndex + 1) + 1 : dayIndex + 1).join(" ") } : null);
  }
  for (let i = 0; i < tokens.length - 1; i++) {
    const day = tokenNumber(tokens[i]);
    if (day == null) continue;
    const monthIndex = skipFillers(tokens, i + 1);
    const month = tokenMonth(tokens[monthIndex]);
    if (month == null) continue;
    const yearIndex = skipFillers(tokens, monthIndex + 1);
    const year = tokenYear(tokens[yearIndex]);
    const date = dateFromMonthDay(today, month, day, year);
    pushCandidate(candidates, date ? { date, source: "explicit", phrase: tokens.slice(i, year ? yearIndex + 1 : monthIndex + 1).join(" ") } : null);
  }
  return candidates;
}

export function resolvePlannerDateIntent(message: unknown, todayIso?: string): PlannerDateIntent | null {
  const today = normalizeIsoDate(todayIso) || todayFallback();
  const text = cleanText(message);
  if (!text) return null;
  const candidates: PlannerDateIntent[] = [];

  if (/\b(day after tomorrow|apres[ -]demain|pasado[ -]manana|depois de amanha|ubermorgen)\b/.test(text)) {
    pushCandidate(candidates, { date: addDaysIso(today, 2), source: "tomorrow", phrase: "day after tomorrow" });
  } else if (/\b(tomorrow|demain|manana|amanha|morgen)\b/.test(text)) {
    pushCandidate(candidates, { date: addDaysIso(today, 1), source: "tomorrow", phrase: "tomorrow" });
  } else if (/\b(today|aujourd hui|hoy|hoje|heute)\b/.test(text)) {
    pushCandidate(candidates, { date: today, source: "today", phrase: "today" });
  }

  for (const candidate of explicitDateCandidates(text, today)) pushCandidate(candidates, candidate);

  const tokens = text.split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const word = cleanToken(tokens[i]);
    const target = WEEKDAYS[word];
    if (target == null) continue;
    const phrase = [tokens[i - 2], tokens[i - 1], tokens[i]].filter(Boolean).join(" ");
    pushCandidate(candidates, {
      date: weekdayDateFromPhrase(tokens, i, today, target),
      source: "weekday",
      phrase,
      weekday: target,
    });
  }

  const uniqueDates = [...new Set(candidates.map((candidate) => candidate.date))];
  if (uniqueDates.length !== 1) return null;
  const explicit = candidates.find((candidate) => candidate.source === "explicit");
  const weekday = candidates.find((candidate) => candidate.source === "weekday");
  if (explicit && weekday && weekdayForIso(explicit.date) !== weekday.weekday) return null;
  return explicit || weekday || candidates[0] || null;
}

function targetBag(change: CalendarChange): Record<string, any> | null {
  if (change?.op === "add" && change.event && typeof change.event === "object") return change.event;
  if (change?.op === "edit" && change.patch && typeof change.patch === "object") return change.patch;
  if (change?.type === "add" && change.event && typeof change.event === "object") return change.event;
  if (change?.type === "edit" && change.patch && typeof change.patch === "object") return change.patch;
  return null;
}

function withRepairedDate<T extends CalendarChange>(change: T, date: string): T {
  if (change?.op === "add") return { ...change, event: { ...(change.event || {}), date } };
  if (change?.op === "edit") return { ...change, patch: { ...(change.patch || {}), date } };
  if (change?.type === "add") return { ...change, event: { ...(change.event || {}), date } };
  if (change?.type === "edit") return { ...change, patch: { ...(change.patch || {}), date } };
  return change;
}

export function repairCalendarChangesFromMessage<T extends CalendarChange>(
  changes: T[],
  message: unknown,
  todayIso?: string,
): { changes: T[]; repaired: boolean; intent: PlannerDateIntent | null } {
  if (!Array.isArray(changes) || !changes.length) return { changes, repaired: false, intent: null };
  const intent = resolvePlannerDateIntent(message, todayIso);
  if (!intent) return { changes, repaired: false, intent: null };
  let repaired = false;
  const next = changes.map((change) => {
    const bag = targetBag(change);
    const current = normalizeIsoDate(bag?.date);
    if (!bag || !current || current === intent.date) return change;
    repaired = true;
    return withRepairedDate(change, intent.date);
  });
  return { changes: next, repaired, intent };
}

export function formatPlannerDate(dateIso: string): string {
  const date = new Date(`${dateIso}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return dateIso;
  return date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
}
