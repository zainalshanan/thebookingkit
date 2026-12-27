import * as rruleModule from "rrule";
import type { RRule as RRuleInstance } from "rrule";
import type { DateOccurrence, DateRange } from "./types.js";

// rrule ships an ESM build with named exports only (what bundlers resolve) and
// a UMD main whose exports Node's ESM loader can't detect, so a plain
// `import { RRule } from "rrule"` throws under bare Node. Take the named
// exports when present and fall back to the CommonJS default otherwise.
// (Reflect.get keeps bundlers from warning that ESM rrule has no default.)
const rrule: typeof rruleModule =
  "RRule" in rruleModule ? rruleModule : (Reflect.get(rruleModule, "default") as typeof rruleModule);
const { RRule } = rrule;

/**
 * Thrown when an RRULE string is malformed or cannot be parsed.
 */
export class InvalidRRuleError extends Error {
  public readonly code = "INVALID_RRULE";

  constructor(rruleString: string, cause?: unknown) {
    super(`Invalid RRULE string: "${rruleString}". Please provide a valid RFC 5545 RRULE.`);
    this.name = "InvalidRRuleError";
    this.cause = cause;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The Gregorian calendar, weekdays included, repeats exactly every 400 years */
const CALENDAR_CYCLE_MS = 146_097 * DAY_MS;

/**
 * Anchor for rules that carry no DTSTART: a Monday that is also the first of a
 * month and of a year, so an INTERVAL has one fixed phase no matter which date
 * range is being queried.
 */
const DEFAULT_ANCHOR = Date.UTC(2024, 0, 1);

/** Drop the time of day, keeping the UTC calendar date */
function toUtcMidnight(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

/**
 * Move an anchor to shortly before `target` by whole recurrence periods. The
 * phase is unchanged, and rrule does not have to step through the years between.
 *
 * The anchor stops at least one full period short of `target`, because rrule
 * applies BYSETPOS to the partial first period.
 */
function moveAnchorNear(
  anchor: number,
  target: number,
  freq: number,
  interval: number,
): number {
  const { DAILY, WEEKLY, MONTHLY, YEARLY } = rrule.Frequency;
  if (freq === DAILY || freq === WEEKLY) {
    const period = interval * (freq === WEEKLY ? 7 : 1) * DAY_MS;
    return anchor + (Math.floor((target - anchor) / period) - 1) * period;
  }
  if (freq === MONTHLY || freq === YEARLY) {
    const from = new Date(anchor);
    const period = interval * (freq === YEARLY ? 12 : 1);
    const months =
      (new Date(target).getUTCFullYear() - from.getUTCFullYear()) * 12 +
      new Date(target).getUTCMonth() - from.getUTCMonth();
    const shift = (Math.floor(months / period) - 1) * period;
    return Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + shift, from.getUTCDate());
  }
  return anchor;
}

/**
 * Parse an RRULE string and expand it into concrete date occurrences
 * within the given date range.
 *
 * Occurrences are calendar dates: every UTC calendar date touched by
 * `dateRange` is considered, and the rule supplies no time of day (BYHOUR and
 * friends are ignored; `startTime`/`endTime` are the only source of times).
 *
 * The phase of a rule with `INTERVAL` > 1 comes from, in order: its `DTSTART`,
 * the `anchor` argument, or a fixed Monday (2024-01-01). It never depends on
 * `dateRange`.
 *
 * @param rruleString - An RFC 5545 RRULE string (e.g., "FREQ=WEEKLY;BYDAY=MO,WE,FR"),
 *   optionally with `DTSTART` and `EXDATE` lines. `FREQ` must be DAILY or longer.
 * @param dateRange - The range to expand occurrences within. Must use UTC Date
 *   objects; only their UTC calendar dates matter
 * @param startTime - The start time for each occurrence (HH:mm)
 * @param endTime - The end time for each occurrence (HH:mm)
 * @param anchor - Date the recurrence starts counting from when the rule has no
 *   `DTSTART`: the first period of an `INTERVAL` over `BYDAY`, or the first
 *   occurrence of a `COUNT`. No effect on other rules.
 * @returns Array of date occurrences
 * @throws {InvalidRRuleError} If the rule is malformed or cannot recur by date
 */
export function parseRecurrence(
  rruleString: string,
  dateRange: DateRange,
  startTime: string,
  endTime: string,
  anchor?: Date,
): DateOccurrence[] {
  // Guard against excessively long RRULE strings (DoS prevention)
  if (rruleString.length > 10_000) {
    throw new InvalidRRuleError(rruleString.slice(0, 100) + "...");
  }

  const rangeStart = toUtcMidnight(dateRange.start.getTime());
  const rangeEnd = toUtcMidnight(dateRange.end.getTime());
  if (isNaN(rangeStart) || isNaN(rangeEnd)) {
    throw new RangeError("dateRange.start and dateRange.end must be valid dates");
  }

  let recurrence: RRuleInstance;
  let shift = 0;
  const excludedDates = new Set<string>();

  try {
    // Separate EXDATE and DTSTART lines from the rule itself
    const lines = rruleString.split("\n").map((l) => l.trim()).filter(Boolean);
    let mainRuleLine = "";
    let dtstartLine = "";

    for (const line of lines) {
      if (line.startsWith("EXDATE")) {
        // Parse EXDATE values
        const value = line.split(":")[1];
        for (const exdate of value ? value.split(",") : []) {
          excludedDates.add(formatDateStr(parseICalDate(exdate.trim())));
        }
      } else if (line.startsWith("DTSTART")) {
        dtstartLine = line;
      } else {
        // This is the RRULE line (may or may not have the "RRULE:" prefix)
        mainRuleLine = line.startsWith("RRULE:") ? line.slice(6) : line;
      }
    }

    if (!mainRuleLine) throw new Error("No recurrence rule found");

    const { byhour, byminute, bysecond, tzid, dtstart, until, ...options } =
      RRule.fromString(mainRuleLine).origOptions;
    const freq = options.freq ?? rrule.Frequency.YEARLY;
    const interval = options.interval ?? 1;

    // Sub-daily rules would repeat the same daily window many times over, and
    // walking them second by second hangs the server.
    if (freq > rrule.Frequency.DAILY) {
      throw new Error("FREQ must be DAILY, WEEKLY, MONTHLY or YEARLY");
    }
    if (!Number.isInteger(interval) || interval < 1) {
      throw new Error("INTERVAL must be a positive integer");
    }

    const ruleStart = dtstartLine
      ? parseICalDate(dtstartLine.slice(dtstartLine.lastIndexOf(":") + 1))
      : dtstart;
    const hasCount = options.count != null;
    // Without BYDAY, the day itself is inherited from the start date (C3: a bare
    // FREQ=WEEKLY recurs on Mondays), so `anchor` only applies there to COUNT.
    const hasExplicitByDay = options.byweekday != null;

    let start: number;
    if (ruleStart) {
      start = toUtcMidnight(ruleStart.getTime());
      if (!hasCount && start < rangeStart && freq >= rrule.Frequency.WEEKLY) {
        start = Math.max(start, moveAnchorNear(start, rangeStart, freq, interval));
      }
    } else if (anchor && (hasCount || (hasExplicitByDay && interval > 1))) {
      start = toUtcMidnight(anchor.getTime());
    } else if (hasCount) {
      // A COUNT with nothing to count from: count from the range being queried
      start = hasExplicitByDay ? rangeStart : DEFAULT_ANCHOR;
    } else {
      start = moveAnchorNear(DEFAULT_ANCHOR, rangeStart, freq, interval);
    }

    // rrule only checks its stopping conditions when it finds an occurrence, so
    // a rule that can never match (BYMONTH=2;BYMONTHDAY=30) steps day by day up
    // to the year 9999. Expanding close to that limit keeps the walk short.
    // (Easter does not follow the 400-year cycle.)
    if (options.byeaster == null) {
      const cycles = Math.floor((9990 - new Date(rangeEnd).getUTCFullYear()) / 400);
      shift = Math.max(0, cycles) * CALENDAR_CYCLE_MS;
    }

    recurrence = new RRule({
      ...options,
      dtstart: new Date(start + shift),
      until: until ? new Date(until.getTime() + shift) : null,
    });
  } catch (error) {
    throw new InvalidRRuleError(rruleString, error);
  }

  return recurrence
    .between(new Date(rangeStart + shift), new Date(rangeEnd + shift), true)
    .map((date) => formatDateStr(new Date(date.getTime() - shift)))
    .filter((date) => !excludedDates.has(date))
    .map((date) => ({ date, startTime, endTime }));
}

/** Format a Date to YYYY-MM-DD using UTC components (identical to formatDateOnly in slot-pipeline) */
function formatDateStr(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Parse iCalendar date format (e.g., "20260304T000000Z" or "20260304") to a Date */
function parseICalDate(dateStr: string): Date {
  // Handle iCalendar basic format: YYYYMMDD[THHmmss[Z]]
  const match = dateStr.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/);
  if (match) {
    const [, y, mo, d, h = 0, mi = 0, s = 0] = match;
    return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s));
  }
  // Fallback to native Date parsing
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) {
    throw new Error(`Cannot parse date value: "${dateStr}"`);
  }
  return date;
}
