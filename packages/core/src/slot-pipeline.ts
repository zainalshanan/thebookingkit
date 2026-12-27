/**
 * @internal
 * Shared pipeline utilities for slot computation.
 *
 * This module is NOT part of the public API and is not exported from index.ts.
 * It contains the three logical stages of the slot computation pipeline plus
 * the private date-formatting helpers that both slot-engine stages depend on.
 *
 * Pipeline stages
 * ---------------
 * 1. expandRules      — Base Layer:  expand availability_rules via RRULE into
 *                       raw UTC time windows.
 * 2. applyOverrides   — Mask Layer:  block or replace windows using
 *                       availability_overrides.
 * 3. generateCandidateSlots — chop windows into fixed-duration slot candidates.
 * 4. formatSlots      — sort the candidate array and project each slot into
 *                       the customer's local timezone.
 *
 * Both engines go through `computeCandidateSlots` (list the slots) and
 * `checkAvailabilityWindow` (check one slot), which run the same stages 1 and 2.
 * Keep it that way: a slot must be bookable exactly when it is offered.
 */

import { parseRecurrence } from "./rrule-parser.js";
import {
  isValidTimezone,
  InvalidTimezoneError,
  toWallClock,
  wallClockToInstant,
} from "./timezone.js";
import type {
  Slot,
  DateRange,
  AvailabilityRuleInput,
  AvailabilityOverrideInput,
  BookingInput,
} from "./types.js";

// ---------------------------------------------------------------------------
// Active-booking helpers (C1 + H1)
// ---------------------------------------------------------------------------

/**
 * Statuses that indicate an inactive/terminal booking — one that no longer
 * occupies its time slot.
 *
 * Every terminal state in the booking state machine is here, because each means
 * the appointment is not going to happen at that time:
 *
 * - `cancelled` / `rejected` — the booking was called off.
 * - `no_show` — the appointment did not happen, so the slot it occupied should
 *   be treated as free for scheduling purposes.
 * - `rescheduled` — the booking moved to a new time, which is written as a
 *   *separate* row. The original row keeps its original `startsAt`/`endsAt`, so
 *   if it kept blocking, rescheduling would permanently burn the slot it left.
 *
 * `completed` is deliberately absent: the appointment did happen, and the slot
 * was genuinely consumed.
 *
 * This list is the single source of truth for slot occupancy across all three
 * backends — the in-memory slot engine, the PostgreSQL `EXCLUDE USING gist`
 * constraints, and `D1_INACTIVE_STATUSES` in `@thebookingkit/d1`. Changing it
 * requires changing all three together, or a booking accepted by one will be
 * rejected by another.
 */
export const INACTIVE_STATUSES = [
  "cancelled",
  "rejected",
  "no_show",
  "rescheduled",
] as const;

/**
 * Filter a booking array down to only active (non-terminal) entries.
 *
 * A booking is considered inactive when its status is `"cancelled"`,
 * `"rejected"`, `"no_show"`, or `"rescheduled"`. The remaining statuses
 * (`"pending"`, `"confirmed"`, `"completed"`) are treated as active and block
 * their slot.
 *
 * @param bookings - The full list of bookings to filter
 * @returns Only the bookings that are still active
 */
export function getActiveBookings(bookings: BookingInput[]): BookingInput[] {
  return bookings.filter(
    (b) => !INACTIVE_STATUSES.includes(b.status as (typeof INACTIVE_STATUSES)[number]),
  );
}

// ---------------------------------------------------------------------------
// Provider timezone resolver (L2)
// ---------------------------------------------------------------------------

/**
 * Resolve the canonical provider timezone from a set of availability rules.
 *
 * Reads the first rule's `timezone` field, which the database schema enforces
 * to be consistent across all rules for a given provider. Without rules, uses
 * the first override that names a timezone, and falls back to `"UTC"` (e.g. a
 * provider with no availability configured yet).
 *
 * @param rules - Provider's availability rules from the database
 * @param overrides - Provider's overrides, consulted only when there are no rules
 * @returns IANA timezone string (never undefined)
 */
export function resolveProviderTimezone(
  rules: AvailabilityRuleInput[],
  overrides: AvailabilityOverrideInput[] = [],
): string {
  return rules[0]?.timezone ?? overrides.find((o) => o.timezone)?.timezone ?? "UTC";
}

// ---------------------------------------------------------------------------
// Date-formatting helpers
// ---------------------------------------------------------------------------

/**
 * Format a Date as YYYY-MM-DD in UTC.
 *
 * Override dates are stored as UTC midnight values that represent a local
 * calendar date, so reading their UTC components directly is correct.
 *
 * @param date - A Date whose UTC components represent the target calendar date
 * @returns The date formatted as "YYYY-MM-DD"
 */
export function formatDateOnly(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Project a UTC Date into `timezone` and return the calendar date portion.
 *
 * Used to match a UTC window boundary against a provider-local override date.
 *
 * @param date - A UTC Date
 * @param timezone - IANA timezone string (e.g. "America/New_York")
 * @returns The calendar date in that timezone, formatted as "YYYY-MM-DD"
 */
export function formatDateInTimezone(date: Date, timezone: string): string {
  return toWallClock(date, timezone).slice(0, 10);
}

/**
 * Project a UTC Date into `timezone` and return a local datetime string.
 *
 * The returned string is intentionally without a timezone suffix so that
 * the caller controls how the value is interpreted (typically for display).
 *
 * @param date - A UTC Date
 * @param timezone - IANA timezone string (e.g. "America/New_York")
 * @returns The datetime formatted as "YYYY-MM-DD'T'HH:mm:ss" in that timezone
 */
export function formatInTimezone(date: Date, timezone: string): string {
  return toWallClock(date, timezone);
}

// ---------------------------------------------------------------------------
// Local calendar helpers
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** A UTC interval */
interface TimeWindow {
  start: Date;
  end: Date;
}

/** Inclusive range of calendar dates, each encoded as its UTC midnight */
interface CalendarDateRange {
  first: number;
  last: number;
}

/** UTC midnight of a "YYYY-MM-DD" calendar date, in epoch ms */
function dateToMs(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

/**
 * Whether a range bound names a calendar date rather than an instant.
 *
 * Callers write "March 9" as UTC midnight, or as the last minute of the UTC day
 * for an end bound. Anything else (`new Date()`, a customer's local midnight) is
 * a point in time.
 */
export function isCalendarDate(bound: Date, edge: "start" | "end"): boolean {
  const timeOfDay = bound.getTime() - Math.floor(bound.getTime() / DAY_MS) * DAY_MS;
  return timeOfDay === 0 || (edge === "end" && timeOfDay >= DAY_MS - MINUTE_MS);
}

/** Whether a range is one instant (`{ start: day, end: day }`), which means its whole day */
function isSingleInstant({ start, end }: DateRange): boolean {
  return start.getTime() === end.getTime();
}

/** The calendar date a range bound stands for, as "YYYY-MM-DD" */
function boundToDate(bound: Date, edge: "start" | "end", timezone: string): string {
  return isCalendarDate(bound, edge)
    ? formatDateOnly(bound)
    : formatDateInTimezone(bound, timezone);
}

/**
 * Calendar dates, in the provider's timezone, whose windows can contribute
 * slots to `dateRange`. An instant start also looks at the day before, whose
 * windows may run past midnight.
 */
function resolveCalendarDates(dateRange: DateRange, timezone: string): CalendarDateRange {
  const { start, end } = dateRange;
  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    throw new RangeError("dateRange.start and dateRange.end must be valid dates");
  }
  const first = dateToMs(boundToDate(start, "start", timezone));
  if (isSingleInstant(dateRange)) return { first, last: first };
  return {
    first: isCalendarDate(start, "start") ? first : first - DAY_MS,
    last: dateToMs(boundToDate(end, "end", timezone)),
  };
}

/** Parse an "HH:mm" (or "HH:mm:ss") time into ms after midnight; "24:00" is allowed */
function parseTimeOfDay(time: string): number {
  const match = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d)(?:\.\d+)?)?$/.exec(time);
  const ms = match
    ? (Number(match[1]) * 60 + Number(match[2])) * MINUTE_MS + Number(match[3] ?? 0) * 1000
    : NaN;
  if (!(ms <= DAY_MS)) {
    throw new RangeError(`Invalid time of day: "${time}". Expected "HH:mm".`);
  }
  return ms;
}

/**
 * Build the UTC window for local hours on a calendar date.
 *
 * Hours that end at or before they start run into the next day (22:00 → 02:00).
 * The end is resolved on that next local day, not 24 hours later, so windows
 * keep their wall-clock hours across a DST change.
 *
 * @returns The window, or `null` when a DST change skips all of it
 */
function buildWindow(
  dateMs: number,
  startTime: string,
  endTime: string,
  timezone: string,
): TimeWindow | null {
  const startOfDay = parseTimeOfDay(startTime);
  const endOfDay = parseTimeOfDay(endTime);
  const crossesMidnight = endOfDay <= startOfDay;

  const start = wallClockToInstant(dateMs + startOfDay, timezone);
  const end = wallClockToInstant(
    dateMs + endOfDay + (crossesMidnight ? DAY_MS : 0),
    timezone,
  );
  return end > start ? { start, end } : null;
}

// ---------------------------------------------------------------------------
// Pipeline stage 1 — Base Layer
// ---------------------------------------------------------------------------

/**
 * Expand a set of availability rules into raw UTC time windows for the given
 * date range (Step 1 of the three-step slot computation pipeline).
 *
 * Each rule's RRULE string is expanded via `parseRecurrence`. The resulting
 * occurrence dates and times are converted from the rule's local timezone to
 * UTC. Midnight-crossing windows (e.g. 22:00 → 02:00) belong to the date they
 * start on. Occurrences outside the rule's `validFrom`/`validUntil` dates (both
 * inclusive) are dropped.
 *
 * @param rules - Provider's availability rules from the database
 * @param dateRange - UTC date range to expand rules within
 * @returns Array of UTC `{ start, end }` windows, one per RRULE occurrence
 */
export function expandRules(
  rules: AvailabilityRuleInput[],
  dateRange: DateRange,
): TimeWindow[] {
  return expandRulesOn(rules, (timezone) => resolveCalendarDates(dateRange, timezone));
}

/** `expandRules` for calendar dates that depend on each rule's timezone */
function expandRulesOn(
  rules: AvailabilityRuleInput[],
  datesFor: (timezone: string) => CalendarDateRange,
): TimeWindow[] {
  const rawWindows: TimeWindow[] = [];

  for (const rule of rules) {
    // M3: Validate timezone before attempting any date conversion
    if (!isValidTimezone(rule.timezone)) {
      throw new InvalidTimezoneError(rule.timezone);
    }

    let { first, last } = datesFor(rule.timezone);
    let anchor: Date | undefined;
    if (rule.validFrom) {
      const validFrom = dateToMs(boundToDate(rule.validFrom, "start", rule.timezone));
      anchor = new Date(validFrom);
      first = Math.max(first, validFrom);
    }
    if (rule.validUntil) {
      last = Math.min(last, dateToMs(boundToDate(rule.validUntil, "end", rule.timezone)));
    }
    if (first > last) continue;

    const occurrences = parseRecurrence(
      rule.rrule,
      { start: new Date(first), end: new Date(last) },
      rule.startTime,
      rule.endTime,
      anchor,
    );

    for (const occ of occurrences) {
      const window = buildWindow(
        dateToMs(occ.date),
        occ.startTime,
        occ.endTime,
        rule.timezone,
      );
      if (window) rawWindows.push(window);
    }
  }

  return rawWindows;
}

// ---------------------------------------------------------------------------
// Pipeline stage 2 — Mask Layer
// ---------------------------------------------------------------------------

/** Overrides split into what they block and what they open */
interface ResolvedOverrides {
  /** Local dates ("YYYY-MM-DD") on which no window may start */
  blockedDates: Set<string>;
  /** UTC intervals in which nothing can be booked (whole days and partial blocks) */
  blockedIntervals: TimeWindow[];
  /** Replacement windows by local date. Several on one date add up. */
  replacements: Map<string, TimeWindow[]>;
}

/**
 * Resolve overrides into local dates and UTC intervals.
 *
 * `isUnavailable` with both times set blocks just those hours (this is what
 * `breakBlockToOverride` produces); without them it blocks the whole date.
 */
function resolveOverrides(
  overrides: AvailabilityOverrideInput[],
  providerTz: string,
): ResolvedOverrides {
  const blockedDates = new Set<string>();
  const blockedIntervals: TimeWindow[] = [];
  const replacements = new Map<string, TimeWindow[]>();

  for (const override of overrides) {
    const date = formatDateOnly(override.date);
    const hasHours = Boolean(override.startTime && override.endTime);

    if (override.isUnavailable && !hasHours) blockedDates.add(date);
    if (!override.isUnavailable && !hasHours) continue;

    const window = buildWindow(
      dateToMs(date),
      hasHours ? override.startTime! : "00:00",
      hasHours ? override.endTime! : "24:00",
      providerTz,
    );

    if (override.isUnavailable) {
      if (window) blockedIntervals.push(window);
    } else {
      const windows = replacements.get(date) ?? [];
      if (window) windows.push(window);
      replacements.set(date, windows);
    }
  }

  return { blockedDates, blockedIntervals, replacements };
}

/**
 * Apply availability overrides to a set of raw time windows (Step 2 of the
 * three-step slot computation pipeline).
 *
 * - A blocked date removes every window that starts on it, replacement hours
 *   included.
 * - Replacement hours take the place of the rule windows that start on their
 *   date. Several replacements on the same date all apply.
 *
 * The blocked intervals still have to be subtracted from the slots: they cover
 * partial-day blocks, and a window from the previous evening that runs into a
 * blocked date.
 *
 * @param windows - Raw UTC time windows produced by `expandRules`
 * @param overrides - Resolved overrides
 * @param dates - Calendar dates being computed; replacement hours for other
 *   dates are ignored
 * @param providerTz - Provider's IANA timezone (used for local date comparison)
 * @returns Updated array of UTC `{ start, end }` windows after masking
 */
function applyOverrides(
  windows: TimeWindow[],
  overrides: ResolvedOverrides,
  dates: CalendarDateRange,
  providerTz: string,
): TimeWindow[] {
  const { blockedDates, replacements } = overrides;
  if (blockedDates.size === 0 && replacements.size === 0) return windows;

  const masked = windows.filter((w) => {
    const date = formatDateInTimezone(w.start, providerTz);
    return !blockedDates.has(date) && !replacements.has(date);
  });

  for (const [date, replacementWindows] of replacements) {
    const dateMs = dateToMs(date);
    if (blockedDates.has(date) || dateMs < dates.first || dateMs > dates.last) continue;
    masked.push(...replacementWindows);
  }

  return masked;
}

// ---------------------------------------------------------------------------
// Pipeline stage 3 — Candidate slot generation
// ---------------------------------------------------------------------------

/**
 * Chop a set of UTC time windows into fixed-duration slot candidates.
 *
 * Each window is subdivided starting from `window.start`. A new slot is
 * emitted at every `slotInterval` minutes as long as the slot's end time does
 * not exceed `window.end`. A time offered by several overlapping windows is
 * emitted once.
 *
 * @param windows - Masked UTC time windows from `applyOverrides`
 * @param duration - Slot duration in minutes
 * @param slotInterval - Step between slot start times in minutes (≤ duration
 *   for overlapping slots, equal for back-to-back, greater for gaps)
 * @returns Array of candidate `{ start, end }` UTC slots, sorted by start
 */
export function generateCandidateSlots(
  windows: TimeWindow[],
  duration: number,
  slotInterval: number,
): TimeWindow[] {
  const durationMs = Math.round(duration * MINUTE_MS);
  const intervalMs = Math.round(slotInterval * MINUTE_MS);

  // H4: Guard against infinite loop caused by non-positive step values. Written
  // so that NaN fails too.
  if (!(durationMs > 0)) throw new Error("duration must be positive");
  if (!(intervalMs > 0)) throw new Error("slotInterval must be positive");

  const starts = new Set<number>();
  for (const window of windows) {
    const lastStart = window.end.getTime() - durationMs;
    for (let start = window.start.getTime(); start <= lastStart; start += intervalMs) {
      starts.add(start);
    }
  }

  return [...starts]
    .sort((a, b) => a - b)
    .map((start) => ({ start: new Date(start), end: new Date(start + durationMs) }));
}

// ---------------------------------------------------------------------------
// Stages 1–3 combined
// ---------------------------------------------------------------------------

/**
 * List every slot a schedule offers in a date range, before any booking is
 * considered.
 *
 * @param rules - Availability rules
 * @param overrides - Availability overrides
 * @param dateRange - Range to compute. See {@link DateRange} for how bounds are read
 * @param duration - Slot duration in minutes
 * @param slotInterval - Step between slot start times in minutes
 * @returns Unique candidate slots, sorted by start
 */
export function computeCandidateSlots(
  rules: AvailabilityRuleInput[],
  overrides: AvailabilityOverrideInput[],
  dateRange: DateRange,
  duration: number,
  slotInterval: number,
): TimeWindow[] {
  const providerTz = resolveProviderTimezone(rules, overrides);
  const resolved = resolveOverrides(overrides, providerTz);
  const windows = applyOverrides(
    expandRules(rules, dateRange),
    resolved,
    resolveCalendarDates(dateRange, providerTz),
    providerTz,
  );

  let candidates = generateCandidateSlots(windows, duration, slotInterval);

  // Bounds that are instants rather than dates cut through the day
  const wholeDay = isSingleInstant(dateRange);
  if (!wholeDay && !isCalendarDate(dateRange.start, "start")) {
    candidates = candidates.filter((slot) => slot.end > dateRange.start);
  }
  if (!wholeDay && !isCalendarDate(dateRange.end, "end")) {
    candidates = candidates.filter((slot) => slot.start <= dateRange.end);
  }

  return excludeOverlapping(candidates, resolved.blockedIntervals);
}

/**
 * Check one slot against a schedule, before any booking is considered.
 *
 * Accepts exactly the times that `computeCandidateSlots` can offer: the slot
 * must fit inside a single availability window.
 *
 * @param rules - Availability rules
 * @param overrides - Availability overrides
 * @param startTime - Slot start (UTC)
 * @param endTime - Slot end (UTC)
 * @returns `null` when the schedule is open, otherwise why it is not
 */
export function checkAvailabilityWindow(
  rules: AvailabilityRuleInput[],
  overrides: AvailabilityOverrideInput[],
  startTime: Date,
  endTime: Date,
): "blocked_date" | "outside_availability" | null {
  if (!(endTime > startTime)) return "outside_availability";

  const providerTz = resolveProviderTimezone(rules, overrides);
  const resolved = resolveOverrides(overrides, providerTz);
  if (resolved.blockedIntervals.some((b) => startTime < b.end && endTime > b.start)) {
    return "blocked_date";
  }

  // The window may have opened the evening before
  const datesFor = (timezone: string): CalendarDateRange => {
    const last = dateToMs(formatDateInTimezone(startTime, timezone));
    return { first: last - DAY_MS, last };
  };
  const windows = applyOverrides(
    expandRulesOn(rules, datesFor),
    resolved,
    datesFor(providerTz),
    providerTz,
  );

  return windows.some((w) => startTime >= w.start && endTime <= w.end)
    ? null
    : "outside_availability";
}

/**
 * Remove the slots that overlap any of the given intervals.
 *
 * Merges the intervals and sweeps both lists once, so the cost stays close to
 * linear for long ranges with many bookings.
 *
 * @param slots - Slots of equal duration, sorted by start
 * @param intervals - Busy or blocked intervals, in any order
 * @returns The slots that overlap none of the intervals
 */
export function excludeOverlapping(
  slots: TimeWindow[],
  intervals: TimeWindow[],
): TimeWindow[] {
  const merged: Array<{ start: number; end: number }> = [];
  const sorted = intervals
    .map((i) => ({ start: i.start.getTime(), end: i.end.getTime() }))
    .sort((a, b) => a.start - b.start);
  for (const interval of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && interval.start <= previous.end) {
      previous.end = Math.max(previous.end, interval.end);
    } else {
      merged.push(interval);
    }
  }
  if (merged.length === 0) return slots;

  let next = 0;
  return slots.filter((slot) => {
    const start = slot.start.getTime();
    while (next < merged.length && merged[next].end <= start) next++;
    return next === merged.length || merged[next].start >= slot.end.getTime();
  });
}

// ---------------------------------------------------------------------------
// Buffers
// ---------------------------------------------------------------------------

/**
 * Minutes that must stay free between two appointments, whichever comes first.
 *
 * `bufferAfter` follows the earlier appointment and `bufferBefore` precedes the
 * later one; they may overlap, so the larger of the two decides. Using the same
 * gap on both sides of an existing booking makes the outcome independent of the
 * order in which the two were booked.
 *
 * @param bufferBefore - Buffer before each appointment in minutes
 * @param bufferAfter - Buffer after each appointment in minutes
 */
export function requiredGapMinutes(bufferBefore: number, bufferAfter: number): number {
  return Math.max(bufferBefore, bufferAfter);
}

/**
 * Intervals taken by active bookings, widened on both sides.
 *
 * Bookings with an invalid date are skipped, and reversed ones are put in order.
 *
 * @param bookings - Bookings in any status
 * @param gapMinutes - Minutes to add on each side (see `requiredGapMinutes`)
 */
export function getBusyIntervals(bookings: BookingInput[], gapMinutes: number): TimeWindow[] {
  const gapMs = gapMinutes * MINUTE_MS;
  return getActiveBookings(bookings)
    // Untyped callers pass ISO strings, which date-fns used to accept here
    .map((b) => [new Date(b.startsAt).getTime(), new Date(b.endsAt).getTime()])
    .filter(([start, end]) => !isNaN(start) && !isNaN(end))
    .map(([start, end]) => ({
      start: new Date(Math.min(start, end) - gapMs),
      end: new Date(Math.max(start, end) + gapMs),
    }));
}

// ---------------------------------------------------------------------------
// Pipeline stage 4 — Format and sort
// ---------------------------------------------------------------------------

/**
 * Sort candidate slots by start time and project each one into the customer's
 * local timezone to produce the final `Slot[]` output.
 *
 * @param slots - Array of UTC `{ start, end }` candidate slots that have
 *   already passed the Filter Layer (Step 3) in slot-engine.ts
 * @param customerTimezone - Customer's IANA timezone for `localStart`/`localEnd`
 * @returns Sorted array of {@link Slot} objects ready for API consumption
 */
export function formatSlots(
  slots: Array<{ start: Date; end: Date }>,
  customerTimezone: string,
): Slot[] {
  return slots
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .map((slot) => ({
      startTime: slot.start.toISOString(),
      endTime: slot.end.toISOString(),
      localStart: formatInTimezone(slot.start, customerTimezone),
      localEnd: formatInTimezone(slot.end, customerTimezone),
    }));
}
