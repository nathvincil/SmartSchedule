import dayjs from "dayjs";
import type { SchedEvent } from "./types";

/**
 * Forgettability score — how much an event benefits from a night-before reminder.
 *
 * This is a deterministic, local heuristic on purpose: it runs in the background and on
 * every notification re-sync, so a per-event AI/network call would drain battery and burn
 * API quota (exactly what we're guarding against elsewhere). Instead it reads the same
 * context a human would — the event's importance, how routine it is, when it lands, and how
 * the rest of that day looks — to decide what's genuinely easy to forget.
 *
 * Returns 0–100; the night-before reminder fires above PREDAY_REMINDER_THRESHOLD.
 */
export const PREDAY_REMINDER_THRESHOLD = 45;

// Words that signal a high-stakes, easy-to-miss commitment.
const HIGH_STAKES = /\b(meeting|interview|exam|midterm|final|test|quiz|appointment|appt|deadline|due|submit|presentation|pitch|flight|train|doctor|dentist|clinic|hospital|surgery|court|visa|embassy|inspection|viewing|reservation|booking|call with|1:1|one[- ]on[- ]one|review|defense|oral|audition|ceremony|wedding|funeral|pickup|drop[- ]?off)\b/i;
// Routine words that are rarely forgotten (and recur), so they shouldn't nag the night before.
const ROUTINE = /\b(lunch|break|gym|workout|coffee|sleep|wake|commute|study block|free time)\b/i;

export interface ForgettabilityResult {
  score: number;
  reasons: string[];
}

/**
 * @param event       the (expanded) occurrence to score
 * @param dayEvents   all non-cancelled occurrences that share the event's date
 */
export function forgettability(event: SchedEvent, dayEvents: SchedEvent[]): ForgettabilityResult {
  if (event.cancelled) return { score: 0, reasons: [] };
  let score = 0;
  const reasons: string[] = [];
  const add = (n: number, why: string) => { score += n; if (n > 0) reasons.push(why); };

  // 1) User-set significance is the strongest signal.
  if (event.priority === "urgent") add(40, "marked urgent");
  else if (event.priority === "important") add(28, "marked important");

  // 2) High-stakes wording (interview, exam, appointment, flight…).
  if (HIGH_STAKES.test(event.title)) add(24, "high-stakes event");

  // 3) Routine, recurring blocks are muscle memory — don't nag about them.
  const recurs = (!!event.recurrence && event.recurrence !== "none") || (!!event.rotationCycleId && Number.isInteger(event.rotationDayIndex));
  if (recurs) add(-18, "");
  if (ROUTINE.test(event.title)) add(-14, "");

  // 4) One-off commitments are the classic "I totally forgot" case.
  if (!recurs) add(16, "one-off commitment");

  // 5) Early starts need preparation the night before (set an alarm, pack a bag).
  const startHour = Number((event.start || "12:00").slice(0, 2));
  if (!event.allDay) {
    if (startHour < 9) add(16, "early start");
    else if (startHour < 11) add(8, "");
  }

  // 6) Somewhere to be → leaving on time depends on remembering it exists.
  if (event.location && event.location.trim()) add(8, "");

  // 7) Reminders / to-dos with no fixed block slip easily.
  if (event.reminder) add(10, "");

  // 8) Tasks attached → there's prep to do beforehand.
  if (event.tasks && event.tasks.length > 0) add(6, "");

  // 9) Context of the day: a lone event on an otherwise empty day is easy to overlook;
  //    an important event buried in a packed day is easy to lose track of.
  const others = dayEvents.filter((e) => !e.cancelled && !sameOccurrence(e, event));
  if (others.length === 0) add(10, "the only thing scheduled");
  else if (others.length >= 4 && (event.priority === "urgent" || event.priority === "important" || HIGH_STAKES.test(event.title))) {
    add(10, "buried in a busy day");
  }

  return { score: Math.max(0, Math.min(100, score)), reasons: reasons.filter(Boolean) };
}

function sameOccurrence(a: SchedEvent, b: SchedEvent): boolean {
  return a.id === b.id && a.date === b.date && a.start === b.start;
}

/** Should this occurrence get a night-before reminder? */
export function deservesPredayReminder(event: SchedEvent, dayEvents: SchedEvent[]): boolean {
  return forgettability(event, dayEvents).score >= PREDAY_REMINDER_THRESHOLD;
}

/** Reference time-of-day for ranking events within a day (all-day sorts first). */
export function startOfDayMinutes(event: SchedEvent): number {
  if (event.allDay) return -1;
  const h = Number((event.start || "00:00").slice(0, 2));
  const m = Number((event.start || "00:00").slice(3, 5));
  return h * 60 + m;
}
