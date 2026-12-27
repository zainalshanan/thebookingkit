import { addMinutes } from "date-fns";
import {
  formatDateInTimezone,
  formatDateOnly,
  getActiveBookings,
  isCalendarDate,
} from "./slot-pipeline.js";
import type { BookingInput } from "./types.js";

/** Booking limits configuration (stored as JSON on event_types) */
export interface BookingLimitsConfig {
  /** Maximum bookings per day for this event type */
  maxBookingsPerDay?: number | null;
  /** Maximum bookings per week for this event type */
  maxBookingsPerWeek?: number | null;
  /** Minimum lead time in minutes before a booking can be made */
  minNoticeMinutes?: number | null;
  /** Maximum days in the future a booking can be made */
  maxFutureDays?: number | null;
}

/** Result of checking booking limits */
export interface LimitStatus {
  /** Whether more bookings are allowed */
  canBook: boolean;
  /** Bookings today for this event type */
  dailyCount: number;
  /** Daily limit (null = unlimited) */
  dailyLimit: number | null;
  /** Bookings this week for this event type */
  weeklyCount: number;
  /** Weekly limit (null = unlimited) */
  weeklyLimit: number | null;
  /** Remaining daily capacity (null = unlimited) */
  dailyRemaining: number | null;
  /** Remaining weekly capacity (null = unlimited) */
  weeklyRemaining: number | null;
}

/**
 * Compute booking limit status for a provider's event type on a given date.
 *
 * @param existingBookings - All non-cancelled bookings for this provider + event type
 * @param limits - Booking limits config from the event type
 * @param date - The date to check limits for: UTC midnight of a calendar date, or
 *   any instant within the day
 * @param timezone - Provider's IANA timezone, which decides when a day and a week
 *   (Monday to Sunday) begin. Defaults to `"UTC"` for backward compatibility;
 *   callers **should always pass it**, or an evening booking in the Americas
 *   counts toward the next day
 */
export function computeBookingLimits(
  existingBookings: BookingInput[],
  limits: BookingLimitsConfig,
  date: Date,
  timezone: string = "UTC",
): LimitStatus {
  const activeBookings = getActiveBookings(existingBookings);

  const dateStr = isCalendarDate(date, "start")
    ? formatDateOnly(date)
    : formatDateInTimezone(date, timezone);
  const bookingDates = activeBookings.map((b) => formatDateInTimezone(b.startsAt, timezone));

  const dailyCount = bookingDates.filter((d) => d === dateStr).length;

  const weekStr = weekKey(dateStr);
  const weeklyCount = bookingDates.filter((d) => weekKey(d) === weekStr).length;

  const dailyLimit = limits.maxBookingsPerDay ?? null;
  const weeklyLimit = limits.maxBookingsPerWeek ?? null;

  const dailyRemaining = dailyLimit !== null ? Math.max(0, dailyLimit - dailyCount) : null;
  const weeklyRemaining = weeklyLimit !== null ? Math.max(0, weeklyLimit - weeklyCount) : null;

  const canBook =
    (dailyLimit === null || dailyCount < dailyLimit) &&
    (weeklyLimit === null || weeklyCount < weeklyLimit);

  return {
    canBook,
    dailyCount,
    dailyLimit,
    weeklyCount,
    weeklyLimit,
    dailyRemaining,
    weeklyRemaining,
  };
}

/** Options for {@link filterSlotsByLimits} */
export interface FilterSlotsByLimitsOptions {
  /**
   * Provider's IANA timezone, which decides when a day and a week (Monday to
   * Sunday) begin. Defaults to `"UTC"` for backward compatibility; callers
   * **should always pass it**.
   */
  timezone?: string;
  /**
   * What the slots are for.
   *
   * - `"book_all"` (default) — every returned slot will be booked, so each one
   *   uses up the daily and weekly caps. A cap of 3 returns the first 3 slots.
   * - `"choose_one"` — the customer picks one of the returned slots. All slots
   *   on days that still have room are returned. Use this for a booking page;
   *   the default would hide the afternoon as soon as a cap is configured.
   */
  mode?: "book_all" | "choose_one";
}

/**
 * Filter slots based on booking limits (minimum notice, max future days, daily/weekly caps).
 *
 * @param slots - Candidate slot start times (UTC)
 * @param existingBookings - Active bookings for limit counting
 * @param limits - Booking limits configuration
 * @param now - Current time (for min notice calculation)
 * @param options - Provider timezone, and whether slots are offered or batch-booked
 */
export function filterSlotsByLimits(
  slots: Array<{ start: Date; end: Date }>,
  existingBookings: BookingInput[],
  limits: BookingLimitsConfig,
  now: Date = new Date(),
  options: FilterSlotsByLimitsOptions = {},
): Array<{ start: Date; end: Date }> {
  const { timezone = "UTC", mode = "book_all" } = options;
  const minNotice = limits.minNoticeMinutes ?? 0;
  const maxFutureDays = limits.maxFutureDays ?? null;

  const earliest = addMinutes(now, minNotice);
  // A day is 24 hours, so the horizon does not depend on the server's timezone
  const latest = maxFutureDays !== null ? addMinutes(now, maxFutureDays * 24 * 60) : null;

  // Track daily counts as we filter
  const dailyCounts = new Map<string, number>();
  const weeklyCounts = new Map<string, number>();

  // Pre-count existing bookings
  const activeBookings = getActiveBookings(existingBookings);

  const increment = (counts: Map<string, number>, key: string) =>
    counts.set(key, (counts.get(key) ?? 0) + 1);

  for (const booking of activeBookings) {
    const dayK = formatDateInTimezone(booking.startsAt, timezone);
    increment(dailyCounts, dayK);
    increment(weeklyCounts, weekKey(dayK));
  }

  const hasCaps = limits.maxBookingsPerDay != null || limits.maxBookingsPerWeek != null;

  return slots.filter((slot) => {
    // Min notice check
    if (slot.start < earliest) return false;

    // Max future days check
    if (latest && slot.start > latest) return false;

    if (!hasCaps) return true;

    const dayK = formatDateInTimezone(slot.start, timezone);
    const weekK = weekKey(dayK);

    // Daily limit check
    if (
      limits.maxBookingsPerDay != null &&
      (dailyCounts.get(dayK) ?? 0) >= limits.maxBookingsPerDay
    ) {
      return false;
    }

    // Weekly limit check
    if (
      limits.maxBookingsPerWeek != null &&
      (weeklyCounts.get(weekK) ?? 0) >= limits.maxBookingsPerWeek
    ) {
      return false;
    }

    // After all checks pass, count this slot so subsequent slots see it
    if (mode === "book_all") {
      increment(dailyCounts, dayK);
      increment(weeklyCounts, weekK);
    }

    return true;
  });
}

/** Week key (ISO week starting Monday) of a "YYYY-MM-DD" date: that Monday's date */
function weekKey(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const daysSinceMonday = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - daysSinceMonday);
  return formatDateOnly(d);
}
