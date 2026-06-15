import dayjs from "dayjs";
import type { SchedEvent, Category } from "./types";
import { minutes } from "./date";

export interface StopSuggestion {
  id: string; // stable per destination+type
  emoji: string;
  label: string; // "Coffee"
  place?: string; // location for the stop (from a learned habit)
  destId: string;
  destTitle: string;
  gapMin: number;
  date: string;
  start: string;
  end: string;
  category: Category;
}

interface StopType {
  key: string;
  kw: string[];
  emoji: string;
  label: string;
  cat: Category;
  when: "morning" | "midday" | "evening" | "any";
}

const STOP_TYPES: StopType[] = [
  { key: "coffee", kw: ["coffee", "café", "cafe", "starbucks", "tim", "dunkin", "espresso", "latte"], emoji: "☕", label: "Coffee", cat: "personal", when: "morning" },
  { key: "lunch", kw: ["lunch", "déjeuner", "almuerzo", "almoço"], emoji: "🥪", label: "Lunch", cat: "personal", when: "midday" },
  { key: "groceries", kw: ["grocery", "groceries", "supermarket", "market", "épicerie", "walmart", "costco", "iga", "metro"], emoji: "🛒", label: "Groceries", cat: "personal", when: "evening" },
  { key: "gas", kw: ["gas", "fuel", "petrol", "essence", "gasolina"], emoji: "⛽", label: "Gas", cat: "personal", when: "any" },
  { key: "pharmacy", kw: ["pharmacy", "pharmacie", "drugstore", "farmacia"], emoji: "💊", label: "Pharmacy", cat: "health", when: "any" },
  { key: "bank", kw: ["bank", "atm", "banque", "banco"], emoji: "🏦", label: "Bank", cat: "personal", when: "any" },
];

const has = (s: string, words: string[]) => words.some((w) => (s || "").toLowerCase().includes(w));

/** Learn the user's "usual" stops from past/other events (title or location match). */
function learnedPlaces(events: SchedEvent[]): Record<string, { place?: string }> {
  const out: Record<string, { place?: string }> = {};
  for (const e of events) {
    for (const ty of STOP_TYPES) {
      if (has(e.title, ty.kw) || has(e.location || "", ty.kw)) {
        if (!out[ty.key]) out[ty.key] = { place: e.location || e.title };
      }
    }
  }
  return out;
}

function pickType(hour: number, learned: Record<string, { place?: string }>): StopType {
  // prefer a learned habit that fits the time of day
  const fits = STOP_TYPES.filter((ty) => learned[ty.key] && timeFits(ty.when, hour));
  if (fits.length) return fits[0];
  const anyLearned = STOP_TYPES.filter((ty) => learned[ty.key]);
  if (anyLearned.length) return anyLearned[0];
  // otherwise default by time of day
  if (hour < 11) return STOP_TYPES[0]; // coffee
  if (hour < 14) return STOP_TYPES[1]; // lunch
  if (hour >= 17) return STOP_TYPES[2]; // groceries
  return STOP_TYPES[0];
}

function timeFits(when: StopType["when"], hour: number): boolean {
  if (when === "any") return true;
  if (when === "morning") return hour < 11;
  if (when === "midday") return hour >= 11 && hour < 15;
  return hour >= 16; // evening
}

/**
 * Suggest a quick stop before an upcoming destination when there's enough
 * buffer (e.g. "grab your usual coffee before your 9am class").
 */
export function suggestStops(events: SchedEvent[], maxN = 2): StopSuggestion[] {
  const now = dayjs();
  const learned = learnedPlaces(events);

  // upcoming destination events (have a location), next 5 days
  const upcoming = events
    .filter((e) => e.location && dayjs(`${e.date}T${e.start}`).isAfter(now) && dayjs(`${e.date}T${e.start}`).isBefore(now.add(5, "day")))
    .sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`));

  const out: StopSuggestion[] = [];
  for (const dest of upcoming) {
    if (out.length >= maxN) break;
    // skip if it already looks like a stop or the user has a stop right before it
    const sameDay = events.filter((e) => e.date === dest.date && e.id !== dest.id);
    const prev = sameDay
      .filter((e) => e.end <= dest.start)
      .sort((a, b) => b.end.localeCompare(a.end))[0];

    // does a stop already exist right before?
    if (prev && STOP_TYPES.some((ty) => has(prev.title, ty.kw))) continue;

    const gapMin = prev ? minutes(prev.end, dest.start) : 60; // assume morning slack if no prior event
    if (gapMin < 25 || gapMin > 240) continue;

    const destHour = Number(dest.start.split(":")[0]);
    const ty = pickType(destHour, learned);

    // place the stop ending ~12 min before the destination, 15 min long
    const destStart = dayjs(`${dest.date}T${dest.start}`);
    const stopEnd = destStart.subtract(12, "minute");
    const stopStart = stopEnd.subtract(15, "minute");
    if (prev && stopStart.isBefore(dayjs(`${dest.date}T${prev.end}`))) continue;

    out.push({
      id: `${dest.id}:${ty.key}`,
      emoji: ty.emoji,
      label: ty.label,
      place: learned[ty.key]?.place,
      destId: dest.id,
      destTitle: dest.title,
      gapMin,
      date: dest.date,
      start: stopStart.format("HH:mm"),
      end: stopEnd.format("HH:mm"),
      category: ty.cat,
    });
  }
  return out;
}
