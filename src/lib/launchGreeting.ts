import dayjs from "dayjs";
import type { UserProfile } from "./types";

function nthWeekday(year: number, month: number, weekday: number, nth: number): dayjs.Dayjs {
  let d = dayjs(`${year}-${String(month).padStart(2, "0")}-01`);
  while (d.day() !== weekday) d = d.add(1, "day");
  return d.add((nth - 1) * 7, "day");
}

export function holidayGreeting(date = dayjs(), region?: string): string | null {
  const mmdd = date.format("MM-DD");
  const reg = (region || "").toUpperCase();
  if (mmdd === "01-01") return "Happy New Year";
  if (mmdd === "12-25") return "Merry Christmas";
  if (mmdd === "12-24") return "Christmas Eve planning";
  if (mmdd === "10-31") return "Happy Halloween";
  if ((reg === "US" || reg === "USA") && mmdd === "07-04") return "Happy Fourth of July";
  if ((reg === "CA" || reg === "CAN") && mmdd === "07-01") return "Happy Canada Day";

  const usThanksgiving = nthWeekday(date.year(), 11, 4, 4);
  if ((reg === "US" || reg === "USA") && date.isSame(usThanksgiving, "day")) return "Happy Thanksgiving";
  const caThanksgiving = nthWeekday(date.year(), 10, 1, 2);
  if ((reg === "CA" || reg === "CAN") && date.isSame(caThanksgiving, "day")) return "Happy Thanksgiving";
  return null;
}

function birthday(date = dayjs(), profile?: UserProfile): boolean {
  if (!profile?.birthday) return false;
  return dayjs(profile.birthday).format("MM-DD") === date.format("MM-DD");
}

export function specialDayLabel(profile?: UserProfile, date = dayjs()): string | null {
  if (birthday(date, profile)) return "Birthday";
  const h = holidayGreeting(date, profile?.region);
  if (!h) return null;
  return h.replace(/^Happy\s+/i, "").replace(/\s+planning$/i, "");
}

export function launchGreeting(profile?: UserProfile, date = dayjs()): string {
  if (birthday(date, profile)) return "Happy birthday";
  const h = holidayGreeting(date, profile?.region);
  if (h) return h;
  const hour = date.hour();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function launchSubtext(profile?: UserProfile, date = dayjs()): string {
  const h = holidayGreeting(date, profile?.region);
  if (birthday(date, profile)) return "Your day is ready when you are.";
  if (h?.includes("Christmas")) return "See what your holiday planning looks like.";
  if (h) return "Your plan is ready for the day.";
  return "Welcome back";
}
