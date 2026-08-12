import dayjs from "dayjs";
import type { UserProfile } from "./types";
import { translate, type Lang } from "./i18n";

function nthWeekday(year: number, month: number, weekday: number, nth: number): dayjs.Dayjs {
  let d = dayjs(`${year}-${String(month).padStart(2, "0")}-01`);
  while (d.day() !== weekday) d = d.add(1, "day");
  return d.add((nth - 1) * 7, "day");
}

/** Holidays are identified by a stable key, never by their English text — the
 *  greeting and the short label are then translated independently. */
export type HolidayKey =
  | "newYear" | "christmas" | "christmasEve" | "halloween"
  | "julyFourth" | "canadaDay" | "thanksgiving";

export function holidayKey(date = dayjs(), region?: string): HolidayKey | null {
  const mmdd = date.format("MM-DD");
  const reg = (region || "").toUpperCase();
  if (mmdd === "01-01") return "newYear";
  if (mmdd === "12-25") return "christmas";
  if (mmdd === "12-24") return "christmasEve";
  if (mmdd === "10-31") return "halloween";
  if ((reg === "US" || reg === "USA") && mmdd === "07-04") return "julyFourth";
  if ((reg === "CA" || reg === "CAN") && mmdd === "07-01") return "canadaDay";

  const usThanksgiving = nthWeekday(date.year(), 11, 4, 4);
  if ((reg === "US" || reg === "USA") && date.isSame(usThanksgiving, "day")) return "thanksgiving";
  const caThanksgiving = nthWeekday(date.year(), 10, 1, 2);
  if ((reg === "CA" || reg === "CAN") && date.isSame(caThanksgiving, "day")) return "thanksgiving";
  return null;
}

export function holidayGreeting(date = dayjs(), region?: string, lang: Lang = "en"): string | null {
  const key = holidayKey(date, region);
  return key ? translate(lang, `greet.${key}`) : null;
}

function birthday(date = dayjs(), profile?: UserProfile): boolean {
  if (!profile?.birthday) return false;
  return dayjs(profile.birthday).format("MM-DD") === date.format("MM-DD");
}

/** True when the day has a greeting worth a notification (birthday or holiday).
 *  Callers must use this instead of pattern-matching the greeting text, which
 *  only worked while the greeting was always English. */
export function isSpecialDay(profile?: UserProfile, date = dayjs()): boolean {
  return birthday(date, profile) || holidayKey(date, profile?.region) !== null;
}

export function specialDayLabel(profile?: UserProfile, date = dayjs(), lang: Lang = "en"): string | null {
  if (birthday(date, profile)) return translate(lang, "greet.label.birthday");
  const key = holidayKey(date, profile?.region);
  return key ? translate(lang, `greet.label.${key}`) : null;
}

export function launchGreeting(profile?: UserProfile, date = dayjs(), lang: Lang = "en"): string {
  if (birthday(date, profile)) return translate(lang, "greet.happyBirthday");
  const key = holidayKey(date, profile?.region);
  if (key) return translate(lang, `greet.${key}`);
  const hour = date.hour();
  if (hour < 12) return translate(lang, "home.greetMorning");
  if (hour < 18) return translate(lang, "home.greetAfternoon");
  return translate(lang, "home.greetEvening");
}

export function launchSubtext(profile?: UserProfile, date = dayjs(), lang: Lang = "en"): string {
  if (birthday(date, profile)) return translate(lang, "greet.sub.birthday");
  const key = holidayKey(date, profile?.region);
  if (key === "christmas" || key === "christmasEve") return translate(lang, "greet.sub.christmas");
  if (key) return translate(lang, "greet.sub.holiday");
  return translate(lang, "greet.sub.default");
}
