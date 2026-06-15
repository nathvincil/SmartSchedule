// Derived stats for the Yearly Wrapped. All pure functions over the store's
// events + check-ins, plus one best-effort async distance estimator.

import dayjs from "dayjs";
import { expandEvents, durationH, toMin } from "./date";
import type { SchedEvent, CheckIn } from "./types";

const ISO = "YYYY-MM-DD";
const WAKING_HOURS = 16; // assumed waking hours per day for "free time" framing

// ── Yearly Wrapped ───────────────────────────────────────────────────────────
export interface WrappedStats {
  year: number;
  generatedFor: string; // ISO date when computed
  totalEvents: number;
  completedEvents: number;
  totalHours: number;
  freeHours: number;
  daysActive: number;
  busiestDay: { date: string; hours: number } | null;
  busiestWeekday: number | null; // 0=Sun … 6=Sat
  topCategory: { category: string; hours: number } | null;
  categoryHours: Record<string, number>;
  earliestStart: string | null;
  latestEnd: string | null;
  checkInCount: number;
  locationsVisited: number;
  earlyStarts: number; // events starting before 08:00
  lateNights: number; // events starting at/after 21:00
  moodGood: number;
  moodTight: number;
  moodRough: number;
}

function yearBounds(year: number, now = dayjs()) {
  const start = dayjs(`${year}-01-01T00:00:00`);
  const yearEnd = dayjs(`${year}-12-31T23:59:59`);
  const end = now.isBefore(yearEnd) ? now : yearEnd;
  return { start, end };
}

export function computeWrapped(events: SchedEvent[], checkIns: CheckIn[], year: number, now = dayjs()): WrappedStats {
  const { start, end } = yearBounds(year, now);
  const occ = expandEvents(events, start, end).filter((e) => !e.cancelled);

  let totalHours = 0;
  const categoryHours: Record<string, number> = {};
  const byDate: Record<string, number> = {};
  const weekday: number[] = [0, 0, 0, 0, 0, 0, 0];
  const locations = new Set<string>();
  let earliestStart: string | null = null;
  let latestEnd: string | null = null;
  let earlyStarts = 0;
  let lateNights = 0;

  for (const e of occ) {
    const h = durationH(e);
    totalHours += h;
    categoryHours[e.category] = (categoryHours[e.category] || 0) + h;
    byDate[e.date] = (byDate[e.date] || 0) + h;
    const wd = dayjs(e.date).day();
    weekday[wd] += 1;
    if (e.location?.trim()) locations.add(e.location.trim().toLowerCase());
    if (!earliestStart || toMin(e.start) < toMin(earliestStart)) earliestStart = e.start;
    if (!latestEnd || toMin(e.end) > toMin(latestEnd)) latestEnd = e.end;
    const sm = toMin(e.start);
    if (sm < 8 * 60) earlyStarts++;
    if (sm >= 21 * 60) lateNights++;
  }

  // busiest single day
  let busiestDay: WrappedStats["busiestDay"] = null;
  for (const [date, hours] of Object.entries(byDate)) {
    if (!busiestDay || hours > busiestDay.hours) busiestDay = { date, hours };
  }
  // busiest weekday
  let busiestWeekday: number | null = null;
  let bwMax = -1;
  weekday.forEach((c, i) => {
    if (c > bwMax) {
      bwMax = c;
      busiestWeekday = i;
    }
  });
  if (bwMax <= 0) busiestWeekday = null;
  // top category
  let topCategory: WrappedStats["topCategory"] = null;
  for (const [category, hours] of Object.entries(categoryHours)) {
    if (!topCategory || hours > topCategory.hours) topCategory = { category, hours };
  }

  // check-ins within the year
  const yearChecks = checkIns.filter((c) => {
    const d = dayjs(c.date);
    return !d.isBefore(start, "day") && !d.isAfter(end, "day");
  });
  const completedEvents = yearChecks.reduce((n, c) => n + (c.answers.doneIds?.length || 0), 0);
  const moodGood = yearChecks.filter((c) => c.answers.manageable === "good").length;
  const moodTight = yearChecks.filter((c) => c.answers.manageable === "tight").length;
  const moodRough = yearChecks.filter((c) => c.answers.manageable === "rough").length;

  // active days = distinct days with an event or a check-in
  const activeDays = new Set<string>();
  for (const d of Object.keys(byDate)) activeDays.add(d);
  for (const c of yearChecks) activeDays.add(c.date);

  // free time: waking hours across the elapsed span minus scheduled hours
  const elapsedDays = Math.max(1, end.diff(start, "day") + 1);
  const freeHours = Math.max(0, elapsedDays * WAKING_HOURS - totalHours);

  return {
    year,
    generatedFor: now.format(ISO),
    totalEvents: occ.length,
    completedEvents,
    totalHours: Math.round(totalHours),
    freeHours: Math.round(freeHours),
    daysActive: activeDays.size,
    busiestDay,
    busiestWeekday,
    topCategory,
    categoryHours,
    earliestStart,
    latestEnd,
    checkInCount: yearChecks.length,
    locationsVisited: locations.size,
    earlyStarts,
    lateNights,
    moodGood,
    moodTight,
    moodRough,
  };
}

/** Enough real activity to make a Wrapped worth showing. */
export function wrappedIsMeaningful(w: WrappedStats): boolean {
  return w.totalEvents >= 12 || w.checkInCount >= 5;
}

/**
 * The Wrapped only unlocks at the end of the year — same window Spotify Wrapped
 * and Apple Music Replay use. It's available through all of December (this
 * year's recap), plus a short grace into mid-January so people who open the app
 * over the new year still catch last year's. Returns the year to recap, or null
 * when we're out of season.
 */
export function wrappedSeasonYear(now = dayjs()): number | null {
  const month = now.month(); // 0 = Jan … 11 = Dec
  if (month === 11) return now.year(); // December → this year
  if (month === 0 && now.date() <= 15) return now.year() - 1; // early January → last year
  return null;
}

// ── Best-effort distance estimate (async; needs geocoding) ───────────────────
function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371,
    toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat),
    dLon = toRad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

type GeoFn = (q: string) => Promise<{ lat: number; lon: number } | null>;

/** Sum of movement between distinct located places, day by day, across the year.
 *  Honest lower bound (no home anchor / round-trips). Returns null if nothing to
 *  measure. Caps geocoding to keep it cheap. */
export async function estimateYearDistanceKm(
  events: SchedEvent[],
  year: number,
  geocodeFn: GeoFn,
  now = dayjs(),
): Promise<number | null> {
  try {
    const { start, end } = yearBounds(year, now);
    const occ = expandEvents(events, start, end).filter((e) => !e.cancelled && e.location?.trim());
    if (occ.length < 2) return null;

    const distinct = [...new Set(occ.map((e) => e.location!.trim().toLowerCase()))].slice(0, 40);
    const coords = new Map<string, { lat: number; lon: number }>();
    for (const loc of distinct) {
      const g = await geocodeFn(loc);
      if (g) coords.set(loc, { lat: g.lat, lon: g.lon });
    }
    if (coords.size < 2) return null;

    const byDate: Record<string, SchedEvent[]> = {};
    for (const e of occ) (byDate[e.date] ||= []).push(e);

    let km = 0;
    for (const day of Object.values(byDate)) {
      day.sort((a, b) => a.start.localeCompare(b.start));
      for (let i = 1; i < day.length; i++) {
        const a = coords.get(day[i - 1].location!.trim().toLowerCase());
        const b = coords.get(day[i].location!.trim().toLowerCase());
        if (a && b) km += haversineKm(a, b);
      }
    }
    return km > 0.5 ? Math.round(km) : null;
  } catch {
    return null;
  }
}
