/**
 * RRULE building and preview for RRuleGenerator, kept free of React so the
 * results can be tested against @thebookingkit/core.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Weekdays in RRULE order, Monday first */
export const DAYS_OF_WEEK = [
  { value: "MO", label: "Mon" },
  { value: "TU", label: "Tue" },
  { value: "WE", label: "Wed" },
  { value: "TH", label: "Thu" },
  { value: "FR", label: "Fri" },
  { value: "SA", label: "Sat" },
  { value: "SU", label: "Sun" },
] as const;

/** An RRULE weekday code */
export type DayValue = (typeof DAYS_OF_WEEK)[number]["value"];

/** Frequencies the generator offers */
export const FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;
/** An RRULE frequency */
export type Frequency = (typeof FREQUENCIES)[number];

/** Months for BYMONTH */
export const MONTHS = [
  { value: 1, label: "January" },
  { value: 2, label: "February" },
  { value: 3, label: "March" },
  { value: 4, label: "April" },
  { value: 5, label: "May" },
  { value: 6, label: "June" },
  { value: 7, label: "July" },
  { value: 8, label: "August" },
  { value: 9, label: "September" },
  { value: 10, label: "October" },
  { value: 11, label: "November" },
  { value: 12, label: "December" },
] as const;

/** Timezones the generator offers */
export const TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Asia/Tokyo",
  "Asia/Shanghai",
  "Australia/Sydney",
  "Pacific/Auckland",
  "UTC",
] as const;

/** One of {@link TIMEZONES} */
export type Timezone = (typeof TIMEZONES)[number];

// ---------------------------------------------------------------------------
// State shape
// ---------------------------------------------------------------------------

/** Everything the form controls hold. Text fields are "" when unset. */
export interface GeneratorState {
  preset: string;
  frequency: Frequency;
  days: DayValue[];
  interval: number;
  /** Date INTERVAL and COUNT count from (YYYY-MM-DD), or "" for today */
  startDate: string;
  startTime: string;
  endTime: string;
  timezone: Timezone;
  count: string;
  until: string;
  byMonthDay: string;
  byMonth: string;
  exdate: string;
  showAdvanced: boolean;
}

/** The form as it first appears */
export const DEFAULT_STATE: GeneratorState = {
  preset: "business-hours",
  frequency: "WEEKLY",
  days: ["MO", "TU", "WE", "TH", "FR"],
  interval: 1,
  startDate: "",
  startTime: "09:00",
  endTime: "17:00",
  timezone: "America/New_York",
  count: "",
  until: "",
  byMonthDay: "",
  byMonth: "",
  exdate: "",
  showAdvanced: false,
};

// ---------------------------------------------------------------------------
// Calendar dates
//
// Recurrence works on calendar dates, so dates are plain YYYY-MM-DD strings and
// day numbers. Timestamps would shift by a day depending on the browser's zone.
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

function toDayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS;
}

function toDateString(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Weeks run Monday to Sunday, the RFC 5545 default. Day 0 was a Thursday. */
function weekNumber(day: number): number {
  return Math.floor((day + 3) / 7);
}

function weekday(day: number): DayValue {
  return DAYS_OF_WEEK[(((day + 3) % 7) + 7) % 7].value;
}

/** Today's date in the visitor's timezone, as YYYY-MM-DD */
export function localToday(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${String(now.getDate()).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Reading the form
// ---------------------------------------------------------------------------

function positiveInt(text: string): number | null {
  const n = parseInt(text, 10);
  return n > 0 ? n : null;
}

function sortedDays(state: GeneratorState): DayValue[] {
  return DAYS_OF_WEEK.map((d) => d.value).filter((d) => state.days.includes(d));
}

/** Day of the month a MONTHLY or YEARLY rule falls on, or null if it uses weekdays */
function dayOfMonth(state: GeneratorState): number | null {
  const chosen = positiveInt(state.byMonthDay);
  if (chosen) return chosen;
  return state.frequency === "MONTHLY" && state.days.length > 0 ? null : 1;
}

/** Whether the rule counts from a start date, so it needs a DTSTART */
export function needsStartDate(state: GeneratorState): boolean {
  return state.interval > 1 || positiveInt(state.count) !== null;
}

const EXDATE_PATTERN = /^\d{8}(T\d{6}Z?)?$/;

function excludedDates(state: GeneratorState): string[] {
  return state.exdate.split(",").map((d) => d.trim()).filter(Boolean);
}

/** Excluded dates that aren't in iCalendar format, which the engine rejects */
export function invalidExcludedDates(state: GeneratorState): string[] {
  return excludedDates(state).filter((d) => !EXDATE_PATTERN.test(d));
}

// ---------------------------------------------------------------------------
// RRULE builder
// ---------------------------------------------------------------------------

/**
 * Build the RRULE string for the form.
 *
 * @param state - Form values
 * @param today - Start date to use when the form has none (YYYY-MM-DD)
 * @returns The rule, with DTSTART and EXDATE on their own lines when needed
 */
export function buildRRule(state: GeneratorState, today: string): string {
  // Build parts in iCalendar recommended order: FREQ first, then modifiers
  const parts: string[] = [`FREQ=${state.frequency}`];
  const days = sortedDays(state);

  if (state.interval > 1) {
    parts.push(`INTERVAL=${state.interval}`);
  }

  if (state.frequency === "WEEKLY" && days.length > 0) {
    parts.push(`BYDAY=${days.join(",")}`);
  }

  if (state.frequency === "MONTHLY" || state.frequency === "YEARLY") {
    if (state.frequency === "YEARLY") parts.push(`BYMONTH=${positiveInt(state.byMonth) ?? 1}`);
    const day = dayOfMonth(state);
    // e.g. "1MO" = first Monday of the month
    parts.push(day ? `BYMONTHDAY=${day}` : `BYDAY=${days.map((d) => `1${d}`).join(",")}`);
  }

  // COUNT and UNTIL are mutually exclusive; COUNT wins if both are set
  const count = positiveInt(state.count);
  if (count) {
    parts.push(`COUNT=${count}`);
  } else if (state.until) {
    parts.push(`UNTIL=${state.until.replace(/-/g, "")}T000000Z`);
  }

  const lines = [parts.join(";")];
  // DTSTART and EXDATE are separate iCalendar lines, not RRULE parameters
  if (needsStartDate(state)) {
    lines.unshift(`DTSTART:${(state.startDate || today).replace(/-/g, "")}T000000Z`);
  }
  const excluded = excludedDates(state);
  if (excluded.length > 0) lines.push(`EXDATE:${excluded.join(",")}`);

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Human-readable description
// ---------------------------------------------------------------------------

/** Format "HH:mm" as a 12-hour time, e.g. "9:00 AM" */
export function formatTime(time: string): string {
  if (!time) return "--:--";
  const [hour, minute] = time.split(":");
  const h = Number(hour);
  return `${h % 12 || 12}:${minute} ${h >= 12 ? "PM" : "AM"}`;
}

/**
 * Describe the rule in a sentence.
 *
 * @param state - Form values
 * @param today - Start date to use when the form has none (YYYY-MM-DD)
 */
export function buildDescription(state: GeneratorState, today: string): string {
  const dayNames: Record<DayValue, string> = {
    MO: "Monday",
    TU: "Tuesday",
    WE: "Wednesday",
    TH: "Thursday",
    FR: "Friday",
    SA: "Saturday",
    SU: "Sunday",
  };

  function joinDays(days: string[]): string {
    if (days.length === 0) return "no days";
    if (days.length === 1) return days[0];
    if (days.length === 2) return `${days[0]} and ${days[1]}`;
    const last = days[days.length - 1];
    return `${days.slice(0, -1).join(", ")}, and ${last}`;
  }

  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[state.frequency];
  let text = state.interval > 1 ? `Every ${state.interval} ${unit}s` : `Every ${unit}`;

  const names = sortedDays(state).map((d) => dayNames[d]);
  if (state.frequency === "WEEKLY") {
    text += ` on ${joinDays(names)}`;
  } else if (state.frequency === "YEARLY") {
    const month = positiveInt(state.byMonth) ?? 1;
    text += ` on ${MONTHS.find((m) => m.value === month)?.label} ${dayOfMonth(state)}`;
  } else if (state.frequency === "MONTHLY") {
    const day = dayOfMonth(state);
    text += day ? ` on day ${day}` : ` on the first ${joinDays(names)}`;
  }

  text += `, from ${formatTime(state.startTime)} to ${formatTime(state.endTime)}`;

  if (needsStartDate(state)) text += `, starting ${state.startDate || today}`;
  const count = positiveInt(state.count);
  if (count) {
    text += `, ending after ${count} occurrence${count !== 1 ? "s" : ""}`;
  } else if (state.until) {
    text += `, until ${state.until}`;
  }

  return `${text}.`;
}

// ---------------------------------------------------------------------------
// Occurrence preview
// ---------------------------------------------------------------------------

/** Days to search. Covers every 99th February 29, about 400 years apart. */
const MAX_DAYS = 150_000;

/**
 * List the next dates the rule falls on, without requiring the `rrule` npm
 * package. Gives the same dates as `parseRecurrence()` in @thebookingkit/core.
 *
 * @param state - Form values
 * @param today - First date to list (YYYY-MM-DD)
 * @param limit - How many dates to return at most
 * @returns Dates as YYYY-MM-DD
 */
export function getNextOccurrences(state: GeneratorState, today: string, limit = 5): string[] {
  const first = toDayNumber(today);
  const start = needsStartDate(state) ? toDayNumber(state.startDate || today) : first;
  const startDate = new Date(start * DAY_MS);
  const count = positiveInt(state.count) ?? Infinity;
  const until = count === Infinity && state.until ? toDayNumber(state.until) : Infinity;
  const excluded = new Set(excludedDates(state).map((d) => d.slice(0, 8)));
  const monthDay = dayOfMonth(state);
  const yearMonth = positiveInt(state.byMonth) ?? 1;

  function matches(day: number): boolean {
    if (state.frequency === "DAILY") return (day - start) % state.interval === 0;
    if (state.frequency === "WEEKLY") {
      return (
        state.days.includes(weekday(day)) &&
        (weekNumber(day) - weekNumber(start)) % state.interval === 0
      );
    }

    const date = new Date(day * DAY_MS);
    const years = date.getUTCFullYear() - startDate.getUTCFullYear();
    if (state.frequency === "YEARLY") {
      return (
        years % state.interval === 0 &&
        date.getUTCMonth() + 1 === yearMonth &&
        date.getUTCDate() === monthDay
      );
    }
    const months = years * 12 + date.getUTCMonth() - startDate.getUTCMonth();
    if (months % state.interval !== 0) return false;
    return monthDay
      ? date.getUTCDate() === monthDay
      : date.getUTCDate() <= 7 && state.days.includes(weekday(day));
  }

  const results: string[] = [];
  let seen = 0;
  for (let day = start; day <= Math.min(until, first + MAX_DAYS); day++) {
    if (!matches(day)) continue;
    // An excluded date still uses up one of COUNT's occurrences
    if (++seen > count) break;
    const date = toDateString(day);
    if (day < first || excluded.has(date.replace(/-/g, ""))) continue;
    results.push(date);
    if (results.length >= limit) break;
  }
  return results;
}
