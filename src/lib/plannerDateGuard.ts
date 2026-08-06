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
const WORKDAY_WEEKDAYS = [1, 2, 3, 4, 5];
const RECURRENCE_END_WORDS = /\b(until|through|thru|till|ending|ends|end\s+on|ends\s+on|up\s+to)\b/g;

export interface PlannerCalendarRepairResult<T extends CalendarChange> {
  changes: T[];
  repaired: boolean;
  intent: PlannerDateIntent | null;
  workdayExpanded?: boolean;
  blockedUnsafeDelete?: boolean;
}

export interface DeterministicPlannerCalendarResult {
  reply: string;
  changes: CalendarChange[];
  reason: "recurring_schedule";
}

export interface DeterministicPlannerFollowupResult {
  reply: string;
  changes: CalendarChange[];
  reason: "event_followup_edit";
}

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

function addMonthsIso(dateIso: string, months: number): string {
  const date = new Date(`${dateIso}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return dateIso;
  const anchorDay = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 12)).getUTCDate();
  date.setUTCDate(Math.min(anchorDay, lastDay));
  return date.toISOString().slice(0, 10);
}

function endOfMonthIso(today: string, month: number, year?: number): string | null {
  const baseYear = Number(today.slice(0, 4)) || new Date().getUTCFullYear();
  const targetYear = year || baseYear;
  const last = new Date(Date.UTC(targetYear, month + 1, 0, 12));
  if (last.getUTCFullYear() !== targetYear || last.getUTCMonth() !== month) return null;
  let date = last.toISOString().slice(0, 10);
  if (!year && date < today) {
    const next = new Date(Date.UTC(targetYear + 1, month + 1, 0, 12));
    if (next.getUTCFullYear() !== targetYear + 1 || next.getUTCMonth() !== month) return null;
    date = next.toISOString().slice(0, 10);
  }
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

function candidatePhraseIndex(text: string, candidate: PlannerDateIntent): number {
  const phrase = cleanText(candidate.phrase);
  return phrase ? text.indexOf(phrase) : -1;
}

function firstExplicitDateCandidate(text: string, today: string, minDate?: string): PlannerDateIntent | null {
  const clean = cleanText(text);
  if (!clean) return null;
  return explicitDateCandidates(clean, today)
    .map((candidate, order) => ({
      candidate,
      order,
      index: candidatePhraseIndex(clean, candidate),
    }))
    .filter((item) => item.index >= 0 && (!minDate || item.candidate.date >= minDate))
    .sort((a, b) => a.index - b.index || a.order - b.order)[0]?.candidate || null;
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

function recurrenceEndMonthPhrase(text: string, today: string, minDate: string): string | undefined {
  const clean = cleanText(text);
  if (!clean) return undefined;
  const endThisMonth = clean.match(/\bend\s+of\s+(?:the\s+)?(?:month|mo)\b/);
  if (endThisMonth) {
    const todayDate = new Date(`${today}T12:00:00Z`);
    const date = endOfMonthIso(today, todayDate.getUTCMonth(), todayDate.getUTCFullYear());
    return date && date >= minDate ? date : undefined;
  }
  const tokens = clean.split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    if (cleanToken(tokens[i]) !== "end") continue;
    const ofIndex = skipFillers(tokens, i + 1);
    const monthIndex = cleanToken(tokens[ofIndex]) === "of" ? skipFillers(tokens, ofIndex + 1) : ofIndex;
    const month = tokenMonth(tokens[monthIndex]);
    if (month == null) continue;
    const year = tokenYear(tokens[skipFillers(tokens, monthIndex + 1)]);
    const date = endOfMonthIso(today, month, year);
    if (date && date >= minDate) return date;
  }
  return undefined;
}

function stripRecurrenceEndDateClauses(message: unknown, today: string): string {
  let text = cleanText(message);
  if (!text) return text;
  let changed = true;
  while (changed) {
    changed = false;
    RECURRENCE_END_WORDS.lastIndex = 0;
    for (const match of text.matchAll(RECURRENCE_END_WORDS)) {
      const start = match.index ?? -1;
      if (start < 0) continue;
      const afterStart = start + match[0].length;
      const tail = text.slice(afterStart);
      const explicit = firstExplicitDateCandidate(tail, today);
      const endOfMonth = recurrenceEndMonthPhrase(tail, today, today);
      if (!explicit && !endOfMonth) continue;
      const endToken = explicit ? cleanText(explicit.phrase) : "";
      const tokenIndex = endToken ? tail.indexOf(endToken) : -1;
      const removeEnd = explicit && tokenIndex >= 0
        ? afterStart + tokenIndex + endToken.length
        : afterStart + Math.min(tail.length, 24);
      text = `${text.slice(0, start)} ${text.slice(removeEnd)}`.replace(/\s+/g, " ").trim();
      changed = true;
      break;
    }
  }
  return text;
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

function addBag(change: CalendarChange): Record<string, any> | null {
  if (change?.op === "add" && change.event && typeof change.event === "object") return change.event;
  if (change?.type === "add" && change.event && typeof change.event === "object") return change.event;
  return null;
}

function isDeleteChange(change: CalendarChange): boolean {
  return (change?.op === "delete" || change?.type === "delete") && typeof change?.id === "string";
}

function withAddBag<T extends CalendarChange>(change: T, event: Record<string, any>): T {
  if (change?.op === "add") return { ...change, event } as T;
  if (change?.type === "add") return { ...change, event } as T;
  return change;
}

function calendarChangeSignature(event: Record<string, any>): string {
  return [
    String(event.title || "").trim().toLowerCase(),
    String(event.category || "").trim().toLowerCase(),
    String(event.start || ""),
    String(event.end || ""),
    event.allDay ? "allDay" : "",
    event.reminder ? "reminder" : "",
    String(event.location || "").trim().toLowerCase(),
    String(event.notes || "").trim().toLowerCase(),
  ].join("\u001f");
}

function mondayOfWeek(dateIso: string): string {
  const date = new Date(`${dateIso}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return dateIso;
  const day = date.getUTCDay();
  const delta = (day + 6) % 7;
  date.setUTCDate(date.getUTCDate() - delta);
  return date.toISOString().slice(0, 10);
}

function workdayDates(anchorIso: string, todayIso: string): string[] {
  const threshold = normalizeIsoDate(anchorIso) || normalizeIsoDate(todayIso) || todayFallback();
  const monday = mondayOfWeek(threshold);
  return WORKDAY_WEEKDAYS
    .map((weekday) => {
      let date = addDaysIso(monday, weekday - 1);
      while (date < threshold) date = addDaysIso(date, 7);
      return date;
    })
    .sort();
}

function hasWorkdayRecurrenceIntent(message: unknown): boolean {
  const text = cleanText(message);
  if (!text) return false;
  return (
    /\b(every|each|all|daily|repeat(?:ing)?|recurr(?:ing|ent)?|schedule(?:d)?)\s+(?:single\s+)?(?:work\s*days?|workdays?|week\s*days?|weekdays?|business\s*days?|businessdays?)\b/.test(text) ||
    /\b(?:work\s*days?|workdays?|week\s*days?|weekdays?|business\s*days?|businessdays?)\s+(?:every|each|all|daily|repeat(?:ing)?|recurr(?:ing|ent)?)\b/.test(text) ||
    /\b(?:mon|monday)\s*(?:-|to|through|thru)\s*(?:fri|friday)\b/.test(text) ||
    /\b(?:monday)\s*(?:to|through|thru)\s*(?:friday)\b/.test(text)
  );
}

function explicitDeleteIntent(message: unknown): boolean {
  const text = cleanText(message);
  return /\b(delete|remove|cancel|clear|erase|drop|unschedule|take\s+off|get\s+rid\s+of)\b/.test(text);
}

function createCalendarIntent(message: unknown): boolean {
  const text = cleanText(message);
  return (
    /\b(add|schedule|create|put|block|set\s+up|make)\b/.test(text) ||
    /^add[a-z]/.test(text)
  );
}

function recurringCalendarIntent(message: unknown): boolean {
  const text = cleanText(message);
  return (
    hasWorkdayRecurrenceIntent(message) ||
    /\b(every|each|daily|weekly|biweekly|every\s+other\s+week|repeat(?:ing)?|recurr(?:ing|ent)?)\b/.test(text) ||
    /\b(sundays|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays)\b/.test(text)
  );
}

function titleCase(value: string): string {
  const cleaned = value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(my|the|a|an)\s+/i, "");
  if (!cleaned) return "Event";
  if (cleaned.length <= 4 && cleaned === cleaned.toUpperCase()) return cleaned;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function inferCategory(title: string): string {
  const lower = title.toLowerCase();
  if (/\b(work|shift|job|office|client)\b/.test(lower)) return "work";
  if (/\b(class|lecture|lab|tutorial|study|homework|exam|quiz|school|course)\b/.test(lower)) return "school";
  if (/\b(gym|workout|run|yoga|fitness|training)\b/.test(lower)) return "fitness";
  if (/\b(doctor|dentist|therapy|health|appointment|pharmacy)\b/.test(lower)) return "health";
  if (/\b(family|mom|dad|parent|sibling)\b/.test(lower)) return "family";
  if (/\b(date|party|dinner|lunch|hangout|friends?)\b/.test(lower)) return "social";
  return "personal";
}

function normalizeClockHour(hour: number, meridian?: string): number {
  let h = hour;
  const m = (meridian || "").toLowerCase().replace(/\./g, "");
  if (m === "pm" && h < 12) h += 12;
  if (m === "am" && h === 12) h = 0;
  return h;
}

function clockString(hour: number, minute: string): string {
  return `${String(hour).padStart(2, "0")}:${minute || "00"}`;
}

function parseTimeRange(message: unknown): { start: string; end: string; label: string; raw: string } | null {
  const raw = String(message || "");
  const match = raw.match(/\b(?:from\s*)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?\s*(?:-|to|until|till|through)\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i);
  if (!match) return null;
  const startHourRaw = Number(match[1]);
  const endHourRaw = Number(match[4]);
  if (startHourRaw < 1 || startHourRaw > 23 || endHourRaw < 1 || endHourRaw > 23) return null;
  const startMin = match[2] || "00";
  const endMin = match[5] || "00";
  if (Number(startMin) > 59 || Number(endMin) > 59) return null;
  let startMeridian = match[3]?.toLowerCase().replace(/\./g, "");
  const endMeridian = match[6]?.toLowerCase().replace(/\./g, "");
  if (!startMeridian && endMeridian) {
    if (endMeridian === "pm") startMeridian = startHourRaw > endHourRaw ? "am" : "pm";
    else if (endMeridian === "am") startMeridian = startHourRaw > endHourRaw ? "pm" : "am";
  }
  const startHour = normalizeClockHour(startHourRaw, startMeridian);
  const endHour = normalizeClockHour(endHourRaw, endMeridian);
  const start = clockString(startHour, startMin);
  const end = clockString(endHour, endMin);
  if (start === end) return null;
  return { start, end, label: `${formatClock(start)} to ${formatClock(end)}`, raw: match[0] };
}

function explicitlyRequestsReminderKind(message: unknown): boolean {
  const text = cleanText(message);
  return /\b(remind\s+me|add\s+(?:a\s+)?reminder|create\s+(?:a\s+)?reminder|make\s+(?:it|this|the\s+event)\s+(?:a\s+)?reminder|convert\s+(?:it|this|the\s+event)\s+(?:to|into)\s+(?:a\s+)?reminder|to\s*do|todo)\b/.test(text);
}

function explicitlyRequestsAllDay(message: unknown): boolean {
  return /\b(all[ -]?day|entire\s+day|whole\s+day)\b/.test(cleanText(message));
}

function withTargetBag<T extends CalendarChange>(change: T, bag: Record<string, any>): T {
  if (change?.op === "add") return { ...change, event: bag } as T;
  if (change?.op === "edit") return { ...change, patch: bag } as T;
  if (change?.type === "add") return { ...change, event: bag } as T;
  if (change?.type === "edit") return { ...change, patch: bag } as T;
  return change;
}

function repairExplicitTimedRange<T extends CalendarChange>(
  changes: T[],
  message: unknown,
): { changes: T[]; repaired: boolean } {
  const range = parseTimeRange(message);
  if (!range || explicitlyRequestsReminderKind(message) || explicitlyRequestsAllDay(message)) {
    return { changes, repaired: false };
  }
  let repaired = false;
  const next = changes.map((change) => {
    const bag = targetBag(change);
    if (!bag) return change;
    const desired = { ...bag, start: range.start, end: range.end, allDay: false, reminder: false };
    if (bag.start === range.start && bag.end === range.end && bag.allDay === false && bag.reminder === false) return change;
    repaired = true;
    return withTargetBag(change, desired);
  });
  return { changes: next, repaired };
}

function formatClock(value: string): string {
  const [hRaw, m = "00"] = value.split(":");
  const hour = Number(hRaw);
  if (!Number.isFinite(hour)) return value;
  const meridian = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 || 12;
  return `${displayHour}:${m.padStart(2, "0")} ${meridian}`;
}

function extractScheduleTitle(message: unknown, timeRaw: string): string {
  let text = String(message || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, " ")
    .replace(new RegExp(timeRaw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), " ")
    .replace(/\b(?:please|pls|can\s+you|could\s+you)\b/gi, " ")
    .replace(/\b(?:with\s+)?(?:tasks?|checklist|to-?dos?)\s*:?.*$/i, " ")
    .replace(/\b(from|at)\b\s*$/i, " ")
    .replace(/\b(every|each|all)\s+(single\s+)?(work\s*days?|workdays?|week\s*days?|weekdays?|business\s*days?|businessdays?|day|days|week|weeks|other\s+week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)\b/gi, " ")
    .replace(/\b(work\s*days?|workdays?|week\s*days?|weekdays?|business\s*days?|businessdays?)\s+(every|each|all|daily|repeat(?:ing)?|recurr(?:ing|ent)?)\b/gi, " ")
    .replace(/\b(daily|weekly|biweekly|bi-weekly|recurring|repeating)\b/gi, " ")
    .replace(/\b(mon|monday)\s*(?:-|to|through|thru)\s*(fri|friday)\b/gi, " ")
    .replace(/\b(mon|monday|mondays|tue|tues|tuesday|tuesdays|wed|wednesday|wednesdays|thu|thur|thurs|thursday|thursdays|fri|friday|fridays|sat|saturday|saturdays|sun|sunday|sundays|and)\b/gi, " ")
    .replace(/\b(?:on|for|until|through|thru|till|up\s+to|ending|ends|end\s+on|starting|starts|start|beginning|begins|as\s+of|effective|after)\b.*$/i, " ")
    .replace(/\b(add|schedule|create|put|block|make|set\s+up)\b/gi, " ")
    .trim();
  text = text.replace(/^add(?=[a-z])/i, "").trim();
  return titleCase(text || "Event");
}

function mentionedWeekdays(message: unknown): number[] {
  const text = cleanText(message);
  const found = new Set<number>();
  for (const [word, day] of Object.entries(WEEKDAYS)) {
    const plural = `${word}s`;
    if (new RegExp(`\\b(${word}|${plural})\\b`).test(text)) found.add(day);
  }
  return [...found].sort((a, b) => a - b);
}

function requestedRecurringWeekdays(message: unknown): number[] | null {
  const text = cleanText(message);
  if (hasWorkdayRecurrenceIntent(message)) return WORKDAY_WEEKDAYS;
  if (/\b(every|each|all)\s+(weekends?|weekend\s+days?)\b/.test(text)) return [6, 0];
  const weekdays = mentionedWeekdays(message);
  if (!weekdays.length) return null;
  if (/\b(every|each|weekly|repeat(?:ing)?|recurr(?:ing|ent)?)\b/.test(text) || /\b(sundays|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays)\b/.test(text)) {
    return weekdays;
  }
  return null;
}

function requestedSimpleRecurrence(message: unknown): "daily" | "biweekly" | "weekly" | null {
  const text = cleanText(message);
  if (/\b(every\s+other\s+week|biweekly|bi-weekly)\b/.test(text)) return "biweekly";
  if (/\b(every|each)\s+(day|single\s+day)\b|\bdaily\b/.test(text)) return "daily";
  if (/\b(every|each)\s+week\b|\bweekly\b/.test(text)) return "weekly";
  return null;
}

function deterministicStartDate(message: unknown, today: string): string {
  const stripped = stripRecurrenceEndDateClauses(message, today);
  const startMatch = stripped.match(/\b(?:starting|starts|start|beginning|begins|begin|as\s+of|effective|from|after)\b(.{1,80})/i);
  if (startMatch) {
    const startDate = firstExplicitDateCandidate(startMatch[1], today);
    if (startDate) return startDate.date;
  }
  return resolvePlannerDateIntent(stripped, today)?.date || today;
}

function extractPlannerTasks(message: unknown): Array<{ id: string; text: string; done: boolean }> | undefined {
  const raw = String(message || "");
  const match = raw.match(/\b(?:with\s+)?(?:tasks?|checklist|to-?dos?)\s*:?\s*(.+)$/i);
  if (!match) return undefined;
  const tail = match[1]
    .replace(/\b(?:from\s*)?\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\s*(?:-|to|until|till|through)\s*\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/ig, " ")
    .trim();
  const parts = tail
    .split(/[,;]|\s+\+\s+|\s+and\s+/i)
    .map((part) => part.replace(/^(?:to\s+)?(?:do|complete|finish|task)\s+/i, "").trim())
    .filter((part) => part.length >= 2 && part.length <= 180)
    .slice(0, 12);
  if (!parts.length) return undefined;
  const seen = new Set<string>();
  const tasks: Array<{ id: string; text: string; done: boolean }> = [];
  for (const text of parts) {
    const key = cleanText(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const id = `planner-task-${tasks.length}-${key.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "item"}`;
    tasks.push({ id, text, done: false });
  }
  return tasks.length ? tasks : undefined;
}

function deterministicRecurrenceEnd(message: unknown, today: string, anchor: string): string | undefined {
  const raw = String(message || "");
  const finiteDuration = raw.match(/\bfor\s+(\d{1,2})\s+(days?|weeks?|months?)\b/i);
  if (finiteDuration) {
    const count = Math.max(1, Math.min(60, Number(finiteDuration[1]) || 1));
    const unit = finiteDuration[2].toLowerCase();
    if (unit.startsWith("day")) return addDaysIso(anchor, count - 1);
    if (unit.startsWith("week")) return addDaysIso(anchor, count * 7 - 1);
    if (unit.startsWith("month")) return addDaysIso(addMonthsIso(anchor, count), -1);
  }
  const clean = cleanText(raw);
  RECURRENCE_END_WORDS.lastIndex = 0;
  for (const match of clean.matchAll(RECURRENCE_END_WORDS)) {
    const afterStart = (match.index ?? 0) + match[0].length;
    const tail = clean.slice(afterStart);
    const explicit = firstExplicitDateCandidate(tail, today, anchor);
    if (explicit) return explicit.date;
    const endOfMonth = recurrenceEndMonthPhrase(tail, today, anchor);
    if (endOfMonth) return endOfMonth;
  }
  return undefined;
}

export function deterministicCalendarChangesFromText(
  message: unknown,
  todayIso?: string,
): DeterministicPlannerCalendarResult | null {
  if (!createCalendarIntent(message) || !recurringCalendarIntent(message) || explicitDeleteIntent(message)) return null;
  const time = parseTimeRange(message);
  if (!time) return null;
  const today = normalizeIsoDate(todayIso) || todayFallback();
  const title = extractScheduleTitle(message, time.raw);
  const category = inferCategory(title);
  const anchor = deterministicStartDate(message, today);
  const tasks = extractPlannerTasks(message);
  const weekdays = requestedRecurringWeekdays(message);
  if (weekdays?.length) {
    const candidateDates = weekdays
      .map((weekday) => {
        let date = addDaysIso(mondayOfWeek(anchor), weekday === 0 ? 6 : weekday - 1);
        while (date < anchor) date = addDaysIso(date, 7);
        return { weekday, date };
      })
      .sort((a, b) => a.date.localeCompare(b.date));
    const recurrenceEnd = deterministicRecurrenceEnd(message, today, candidateDates[0]?.date || anchor);
    const dates = candidateDates.filter(({ date }) => !recurrenceEnd || date <= recurrenceEnd);
    if (!dates.length) {
      return {
        reply: "I couldn't add that recurring schedule because the end date is before the first matching day. Try a later end date or a specific start date.",
        changes: [],
        reason: "recurring_schedule",
      };
    }
    const changes = dates.map(({ date }) => ({
      op: "add",
      event: { title, category, date, start: time.start, end: time.end, recurrence: "weekly", ...(recurrenceEnd ? { recurrenceEnd } : {}), ...(tasks ? { tasks } : {}) },
    }));
    const weekdayLabel = weekdays.length === 5 && weekdays.every((day, i) => day === WORKDAY_WEEKDAYS[i])
      ? "every weekday"
      : weekdays.length === 2 && weekdays.includes(0) && weekdays.includes(6)
        ? "every weekend day"
        : `every ${dates.map(({ date }) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })).join(", ")}`;
    return { reply: `I've added ${title} ${weekdayLabel} from ${time.label}.`, changes, reason: "recurring_schedule" };
  }
  const recurrence = requestedSimpleRecurrence(message);
  if (!recurrence) return null;
  const recurrenceEnd = deterministicRecurrenceEnd(message, today, anchor);
  return {
    reply: `I've added ${title} ${recurrence === "daily" ? "every day" : recurrence === "biweekly" ? "every other week" : "weekly"} from ${time.label}.`,
    changes: [{
      op: "add",
      event: { title, category, date: anchor, start: time.start, end: time.end, recurrence, ...(recurrenceEnd ? { recurrenceEnd } : {}), ...(tasks ? { tasks } : {}) },
    }],
    reason: "recurring_schedule",
  };
}

function plannerContextEvents(context: any): Array<Record<string, any>> {
  return Array.isArray(context?.events)
    ? context.events.filter((event: any) => event && typeof event.id === "string" && event.id)
    : [];
}

function eventTitleMentioned(message: string, event: Record<string, any>): boolean {
  const title = cleanText(event.title);
  if (title.length < 3) return false;
  return ` ${cleanText(message)} `.includes(` ${title} `);
}

function resolveDeterministicFollowupTarget(message: string, context: any): Record<string, any> | null {
  const events = plannerContextEvents(context);
  if (!events.length) return null;

  const explicit = events.filter((event) => eventTitleMentioned(message, event));
  const explicitIds = new Set(explicit.map((event) => event.id));
  if (explicitIds.size === 1) return explicit[0];
  if (explicitIds.size > 1) return null;

  const calendarResult = context?.plannerState?.lastApplyResult?.calendar;
  const lastIds = [...new Set([
    ...(Array.isArray(calendarResult?.appliedIds) ? calendarResult.appliedIds : []),
    ...(Array.isArray(calendarResult?.editedIds) ? calendarResult.editedIds : []),
  ].filter((id) => typeof id === "string" && id))];
  const lastEvents = events.filter((event) => lastIds.includes(event.id));
  if (new Set(lastEvents.map((event) => event.id)).size === 1) return lastEvents[0];
  if (lastIds.length > 1) return null;

  const actions = Array.isArray(context?.plannerState?.recentPlannerActions)
    ? context.plannerState.recentPlannerActions
    : [];
  for (let i = actions.length - 1; i >= 0; i--) {
    const calendar = actions[i]?.calendar;
    if (!calendar || calendar.undone || !Array.isArray(calendar.added)) continue;
    const ids = [...new Set(calendar.added.map((event: any) => event?.id).filter(Boolean))];
    if (ids.length !== 1) continue;
    const target = events.find((event) => event.id === ids[0]);
    if (target) return target;
  }
  return null;
}

function cleanFollowupValue(value: unknown): string {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/^[\s:,-]+|[\s,;.-]+$/g, "")
    .trim();
}

function normalizedLocationValue(value: string): string {
  const location = cleanFollowupValue(value);
  const guyConcordia = location.match(/^guy[\s-]+concordia(?:\s+(station|metro(?:\s+station)?))?$/i);
  if (!guyConcordia) return location;
  return `Guy-Concordia${guyConcordia[1] ? ` ${guyConcordia[1].toLowerCase()}` : ""}`;
}

function extractFollowupLocation(message: string): string | null {
  const direct = message.match(
    /\b(?:modify|change|update|set|move)\s+(?:the\s+)?(?:address|location)\s*(?:to|as|for)?\s+(.+?)(?=\s+(?:and|then)\s+(?:add|append|put|set|change|update)\b|[;\n]|$)/i,
  );
  const namedEvent = direct ? null : message.match(
    /\b(?:modify|change|update|set|move)\s+.+?\s+(?:address|location)\s*(?:to|as|for)?\s+(.+?)(?=\s+(?:and|then)\s+(?:add|append|put|set|change|update)\b|[;\n]|$)/i,
  );
  const value = normalizedLocationValue(direct?.[1] || namedEvent?.[1] || "");
  return value || null;
}

function extractFollowupNotes(message: string): { value: string; append: boolean } | null {
  const valueFirst = message.match(
    /\b(add|append|put|set|change|update)\s+(.+?)\s+(?:in|into|to|as)\s+(?:the\s+)?notes?\b/i,
  );
  if (valueFirst) {
    const value = cleanFollowupValue(valueFirst[2]);
    if (value) return { value, append: /^(add|append|put)$/i.test(valueFirst[1]) };
  }
  const notesFirst = message.match(
    /\b(add|append|put|set|change|update)\s+(?:to\s+)?(?:the\s+)?notes?\s*(?:to|as|:|-)?\s+(.+?)(?=[;\n]|$)/i,
  );
  if (!notesFirst) return null;
  const value = cleanFollowupValue(notesFirst[2]);
  return value ? { value, append: /^(add|append|put)$/i.test(notesFirst[1]) } : null;
}

function appendUniqueNote(existing: unknown, addition: string): string {
  const current = String(existing || "").trim();
  if (!current) return addition;
  const additionKey = cleanText(addition);
  if (current.split(/[\n;]/).some((line) => cleanText(line) === additionKey)) return current;
  return `${current}\n${addition}`;
}

/**
 * Executes narrow, reversible follow-up edits without depending on model
 * availability. It only acts when exactly one target can be resolved.
 */
export function deterministicCalendarFollowupEdit(
  message: unknown,
  context: any,
): DeterministicPlannerFollowupResult | null {
  const raw = String(message || "").trim();
  if (!raw) return null;
  if (/\b(image|photo|picture|screenshot|attachment|attached file|file|pdf|document|upload|scan)\b/i.test(raw)) {
    return null;
  }
  const location = extractFollowupLocation(raw);
  const notes = extractFollowupNotes(raw);
  if (!location && !notes) return null;
  const target = resolveDeterministicFollowupTarget(raw, context);
  if (!target) return null;

  const patch: Record<string, any> = {};
  const updates: string[] = [];
  if (location && cleanText(location) !== cleanText(target.location)) {
    patch.location = location;
    updates.push(`location set to ${location}`);
  }
  if (notes) {
    const nextNotes = notes.append ? appendUniqueNote(target.notes, notes.value) : notes.value;
    if (cleanText(nextNotes) !== cleanText(target.notes)) {
      patch.notes = nextNotes;
      updates.push(notes.append ? `notes updated with ${notes.value}` : "notes updated");
    }
  }
  if (!Object.keys(patch).length) {
    return {
      reply: `${String(target.title || "That event")} already has those details.`,
      changes: [],
      reason: "event_followup_edit",
    };
  }
  return {
    reply: `I've updated ${String(target.title || "that event")}: ${updates.join(" and ")}.`,
    changes: [{ op: "edit", id: target.id, patch }],
    reason: "event_followup_edit",
  };
}

function normalizeWorkdayAdds<T extends CalendarChange>(
  changes: T[],
  message: unknown,
  todayIso?: string,
): { changes: T[]; repaired: boolean; workdayExpanded: boolean; blockedUnsafeDelete: boolean } {
  if (!Array.isArray(changes) || !changes.length || !hasWorkdayRecurrenceIntent(message)) {
    return { changes, repaired: false, workdayExpanded: false, blockedUnsafeDelete: false };
  }

  const today = normalizeIsoDate(todayIso) || todayFallback();
  const allowDeletes = explicitDeleteIntent(message);
  const addGroups = new Map<string, T[]>();
  const passthrough: T[] = [];
  let blockedUnsafeDelete = false;

  for (const change of changes) {
    const event = addBag(change);
    if (event) {
      const signature = calendarChangeSignature(event);
      const group = addGroups.get(signature) || [];
      group.push(change);
      addGroups.set(signature, group);
      continue;
    }
    if (isDeleteChange(change) && !allowDeletes) {
      blockedUnsafeDelete = true;
      continue;
    }
    passthrough.push(change);
  }

  if (!addGroups.size) {
    return {
      changes: blockedUnsafeDelete ? passthrough : changes,
      repaired: blockedUnsafeDelete,
      workdayExpanded: false,
      blockedUnsafeDelete,
    };
  }

  const expandedAdds: T[] = [];
  for (const group of addGroups.values()) {
    const first = group[0];
    const event = addBag(first);
    if (!event) continue;
    const anchor = deterministicStartDate(message, today);
    const dates = workdayDates(anchor, today);
    const recurrenceEnd = normalizeIsoDate(event.recurrenceEnd) || deterministicRecurrenceEnd(message, today, dates[0] || anchor);
    for (const date of dates) {
      if (recurrenceEnd && date > recurrenceEnd) continue;
      expandedAdds.push(withAddBag(first, { ...event, date, recurrence: "weekly", ...(recurrenceEnd ? { recurrenceEnd } : {}) }));
    }
  }

  return {
    changes: [...expandedAdds, ...passthrough],
    repaired: true,
    workdayExpanded: true,
    blockedUnsafeDelete,
  };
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
): PlannerCalendarRepairResult<T> {
  if (!Array.isArray(changes) || !changes.length) return { changes, repaired: false, intent: null };
  const timedRange = repairExplicitTimedRange(changes, message);
  changes = timedRange.changes;
  const workday = normalizeWorkdayAdds(changes, message, todayIso);
  changes = workday.changes;
  const today = normalizeIsoDate(todayIso) || todayFallback();
  const intentMessage = recurringCalendarIntent(message)
    ? stripRecurrenceEndDateClauses(message, today)
    : String(message || "");
  if (requestedRecurringWeekdays(message)?.length) {
    return {
      changes,
      repaired: timedRange.repaired || workday.repaired,
      intent: null,
      workdayExpanded: workday.workdayExpanded,
      blockedUnsafeDelete: workday.blockedUnsafeDelete,
    };
  }
  const intent = resolvePlannerDateIntent(intentMessage, today);
  if (!intent) {
    return {
      changes,
      repaired: timedRange.repaired || workday.repaired,
      intent: null,
      workdayExpanded: workday.workdayExpanded,
      blockedUnsafeDelete: workday.blockedUnsafeDelete,
    };
  }
  let repaired = false;
  const next = changes.map((change) => {
    const bag = targetBag(change);
    const current = normalizeIsoDate(bag?.date);
    if (!bag || !current || current === intent.date) return change;
    repaired = true;
    return withRepairedDate(change, intent.date);
  });
  return {
    changes: next,
    repaired: repaired || timedRange.repaired || workday.repaired,
    intent,
    workdayExpanded: workday.workdayExpanded,
    blockedUnsafeDelete: workday.blockedUnsafeDelete,
  };
}

export function formatPlannerDate(dateIso: string): string {
  const date = new Date(`${dateIso}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return dateIso;
  return date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
}
