import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

/** Both demo businesses (barber shop and bistro) keep Eastern Time. */
const SHOP_TIMEZONE = "America/New_York";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Weekday numbers (0 = Sunday) on which the barber shop keeps its full Mon-Fri hours. */
export const WEEKDAYS = [1, 2, 3, 4, 5];
/** Weekday numbers on which either shop is open at all. */
export const OPEN_DAYS = [1, 2, 3, 4, 5, 6];
/** Weekday numbers on which all three barbers work (Marcus Mo-Fr, Darius Tu-Sa, Elena Mo/We/Fr/Sa). */
export const FULL_TEAM_DAYS = [3, 5];

/**
 * Get the next calendar date, in the shop's timezone, that falls on one of the given weekdays.
 *
 * Works on calendar dates rather than on `Date` instants: going through
 * `date.toISOString().split("T")[0]` returns the UTC date, which is already
 * tomorrow for a visitor in New York after 7 or 8 PM.
 *
 * @param weekdays - Acceptable weekdays (0 = Sunday)
 * @param daysAhead - Minimum number of days after today (in the shop's timezone)
 * @param now - Reference instant
 * @returns The date as "YYYY-MM-DD"
 */
export function nextDateOn(weekdays: number[], daysAhead = 1, now: Date = new Date()): string {
  const d = new Date(`${formatInTimeZone(now, SHOP_TIMEZONE, "yyyy-MM-dd")}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + daysAhead);
  while (!weekdays.includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Get several consecutive open dates, starting tomorrow.
 *
 * @param count - How many dates to return
 * @param weekdays - Acceptable weekdays (0 = Sunday)
 * @param now - Reference instant
 * @returns Distinct "YYYY-MM-DD" dates in ascending order
 */
export function nextDatesOn(count: number, weekdays: number[], now: Date = new Date()): string[] {
  const dates: string[] = [];
  for (let ahead = 1; dates.length < count; ahead++) {
    const date = nextDateOn(weekdays, ahead, now);
    if (!dates.includes(date)) dates.push(date);
  }
  return dates;
}

/**
 * Create a UTC Date from an Eastern Time wall-clock time.
 *
 * @param date - Calendar date as "YYYY-MM-DD"
 * @param hour - Hour in Eastern Time (0-23)
 * @param minute - Minute (0-59)
 * @returns A UTC Date equivalent to the given Eastern local time
 */
export function makeET(date: string, hour: number, minute: number): Date {
  const h = String(hour).padStart(2, "0");
  const min = String(minute).padStart(2, "0");
  return fromZonedTime(`${date}T${h}:${min}:00`, SHOP_TIMEZONE);
}

/**
 * Check that a value is a real "YYYY-MM-DD" calendar date.
 *
 * @param value - Untrusted input
 */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  // The round trip rejects dates that overflow, such as 2026-02-31
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Build a UTC day range from a calendar date.
 *
 * @param date - Calendar date as "YYYY-MM-DD"
 * @param padDays - Extra days to include on each side
 * @returns An object with `start` set to 00:00:00.000 UTC and `end` to 23:59:59.999 UTC
 */
export function buildDayRange(date: string, padDays = 0): { start: Date; end: Date } {
  const start = new Date(`${date}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - padDays);
  const end = new Date(`${date}T23:59:59.999Z`);
  end.setUTCDate(end.getUTCDate() + padDays);
  return { start, end };
}
