import { fromZonedTime } from "date-fns-tz";

/**
 * Thrown when an invalid IANA timezone identifier is provided.
 */
export class InvalidTimezoneError extends Error {
  public readonly code = "INVALID_TIMEZONE";

  constructor(timezone: string) {
    super(`Invalid timezone: "${timezone}". Please provide a valid IANA timezone identifier (e.g., "America/New_York").`);
    this.name = "InvalidTimezoneError";
  }
}

/**
 * Validate that a string is a valid IANA timezone identifier.
 */
export function isValidTimezone(timezone: string): boolean {
  // `Intl` reads undefined as "use the server's own timezone"
  if (typeof timezone !== "string") return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Internal conversion primitives (not exported from index.ts)
//
// These go through `Intl` rather than date-fns-tz's zoned Dates. A zoned Date
// carries another timezone's wall clock in the *server's* local fields, so any
// wall time that falls in the server's own DST gap cannot be represented and
// comes back an hour off.
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CACHED_FORMATTERS = 500;
const formatters = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timezone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    if (!isValidTimezone(timezone)) throw new InvalidTimezoneError(timezone);
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    if (formatters.size >= MAX_CACHED_FORMATTERS) formatters.clear();
    formatters.set(timezone, formatter);
  }
  return formatter;
}

/** UTC offset of `timezone` at an instant, in milliseconds (positive = east). */
function offsetMsAt(instantMs: number, timezone: string): number {
  const fields: Record<string, number> = {};
  for (const { type, value } of getFormatter(timezone).formatToParts(instantMs)) {
    fields[type] = Number(value);
  }
  const wallMs = Date.UTC(
    fields.year,
    fields.month - 1,
    fields.day,
    fields.hour,
    fields.minute,
    fields.second,
  );
  return wallMs - Math.floor(instantMs / 1000) * 1000;
}

/**
 * @internal
 * Wall-clock time of an instant in `timezone`, as "YYYY-MM-DDTHH:mm:ss".
 */
export function toWallClock(instant: Date, timezone: string): string {
  const ms = instant.getTime();
  return new Date(ms + offsetMsAt(ms, timezone)).toISOString().slice(0, 19);
}

/**
 * @internal
 * Convert a wall-clock time in `timezone` to the instant it occurs.
 *
 * - Skipped by a DST change: the first instant after the gap.
 * - Repeated by a DST change: the first of the two occurrences.
 *
 * @param wallMs - The wall-clock fields, encoded as if they were UTC
 * @param timezone - IANA timezone identifier
 */
export function wallClockToInstant(wallMs: number, timezone: string): Date {
  const before = offsetMsAt(wallMs - DAY_MS, timezone);
  const after = offsetMsAt(wallMs + DAY_MS, timezone);
  if (before === after) return new Date(wallMs - before);

  const matches = [wallMs - before, wallMs - after].filter(
    (ms) => ms + offsetMsAt(ms, timezone) === wallMs,
  );
  if (matches.length > 0) return new Date(Math.min(...matches));

  // In the gap: find the transition, the first instant on the new offset
  let low = wallMs - after;
  let high = wallMs - before;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (offsetMsAt(mid, timezone) === before) low = mid;
    else high = mid;
  }
  return new Date(high);
}

const LOCAL_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/;

/**
 * Convert a local datetime to UTC, handling DST transitions.
 *
 * - Spring-forward gap: adjusts to the next valid time.
 * - Fall-back ambiguity: defaults to the first occurrence (daylight time).
 *
 * @param localTime - A datetime string in ISO format (e.g., "2026-03-08T10:00:00")
 * @param timezone - IANA timezone identifier (e.g., "America/New_York")
 * @returns UTC ISO-8601 datetime string
 */
export function normalizeToUTC(localTime: string, timezone: string): string {
  if (!isValidTimezone(timezone)) {
    throw new InvalidTimezoneError(timezone);
  }

  const match = LOCAL_DATETIME.exec(localTime);
  if (match) {
    const [, y, mo, d, h = "00", mi = "00", s = "00", ms = ""] = match;
    const wall = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}.${ms.padEnd(3, "0")}Z`);
    // Dates that do not exist (Feb 30) and invalid times fall through and throw
    if (!isNaN(wall.getTime()) && new Date(`${y}-${mo}-${d}T00:00:00Z`).getUTCDate() === Number(d)) {
      return wallClockToInstant(wall.getTime(), timezone).toISOString();
    }
  }

  // Strings carrying their own offset, and malformed input (which throws)
  return fromZonedTime(localTime, timezone).toISOString();
}

/**
 * Convert a UTC datetime to a local datetime string in the given timezone.
 *
 * @param utcTime - A Date object or ISO string in UTC
 * @param timezone - IANA timezone identifier
 * @returns Formatted local datetime string (e.g., "2026-03-08T10:00:00")
 */
export function utcToLocal(utcTime: Date | string, timezone: string): string {
  if (!isValidTimezone(timezone)) {
    throw new InvalidTimezoneError(timezone);
  }

  const date = typeof utcTime === "string" ? new Date(utcTime) : utcTime;
  return toWallClock(date, timezone);
}

/**
 * Get the UTC offset string for a timezone at a specific time
 * (e.g., "-05:00" for EST, "-04:00" for EDT).
 */
export function getTimezoneOffset(timezone: string, date: Date): string {
  if (!isValidTimezone(timezone)) {
    throw new InvalidTimezoneError(timezone);
  }
  const minutes = Math.round(offsetMsAt(date.getTime(), timezone) / 60_000);
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${minutes < 0 ? "-" : "+"}${hh}:${mm}`;
}
