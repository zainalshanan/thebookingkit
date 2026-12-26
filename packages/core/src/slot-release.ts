/**
 * Slot Release Strategy — Step 4B of the three-step slot computation pipeline.
 *
 * This module provides the `applySlotRelease()` dispatcher and three concrete
 * strategy implementations. It follows the `booking-limits.ts` composable-filter
 * pattern: pure functions that accept raw `{ start, end }` slot arrays and return
 * a `SlotReleaseResult` containing the surviving slots and an optional discount map.
 *
 * Integration points:
 * - `slot-engine.ts`    — called after the availableSlots conflict filter, before `formatSlots`.
 * - `resource-engine.ts`— called after the pool-level slot map is assembled, before result assembly.
 *
 * Strategies:
 * - `"rolling_window"`      — filter slots whose start exceeds `now + windowSize`.
 * - `"fill_earlier_first"`  — hide later time windows until earlier ones hit a fill threshold.
 * - `"discount_incentive"`  — annotate slow-filling windows with a discount percentage.
 *
 * @module slot-release
 */

import { formatDateInTimezone, formatInTimezone, getActiveBookings } from "./slot-pipeline.js";
import type {
  SlotReleaseConfig,
  FillEarlierFirstConfig,
  RollingWindowConfig,
  DiscountIncentiveConfig,
  BookingInput,
} from "./types.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/**
 * The return type of `applySlotRelease()`.
 *
 * - `slots` — the surviving slot array after applying the release strategy.
 *   For `discount_incentive` this equals the original input (no filtering).
 * - `discountMap` — maps each slot's start time in epoch milliseconds to its
 *   discount percentage. Only populated by `discount_incentive`; empty Map for
 *   the other two strategies.
 */
export interface SlotReleaseResult {
  /** Surviving slots after applying the release strategy */
  slots: Array<{ start: Date; end: Date }>;
  /**
   * Map of slot start-time (epoch ms) → discount percentage.
   * Non-empty only when the `discount_incentive` strategy is active.
   */
  discountMap: Map<number, number>;
}

/** How booked one slot is. The unit from which window fill rates are averaged. */
export interface SlotFillSample {
  /** Slot start (UTC) */
  start: Date;
  /** Booked share of the slot, from 0 (free) to 1 (fully booked) */
  filled: number;
}

// ---------------------------------------------------------------------------
// Public dispatcher
// ---------------------------------------------------------------------------

/**
 * Apply the configured slot release strategy to a set of candidate slots.
 *
 * Acts as the Step-4B gate in the slot pipeline: called after booking-conflict
 * filtering and before `formatSlots`. When `config.strategy` is
 * `"discount_incentive"`, all slots pass through; the returned `discountMap`
 * carries per-slot discount percentages that the caller applies to the formatted
 * output. For the other two strategies, `discountMap` is an empty `Map`.
 *
 * This function is pure and deterministic when `now` is provided explicitly.
 *
 * @param slots - Available UTC slot candidates that have already passed the
 *   conflict filter in the calling engine.
 * @param config - Discriminated union specifying which strategy to apply and its
 *   configuration parameters.
 * @param existingBookings - All bookings for the provider or resource pool. Active
 *   bookings (see `INACTIVE_STATUSES`) are used to compute window fill
 *   rates for `fill_earlier_first` and `discount_incentive`. Ignored by
 *   `rolling_window`.
 * @param providerTimezone - IANA timezone string of the provider. Used to convert
 *   UTC slot times into local time for window boundary matching.
 * @param now - Reference point for rolling window horizon calculation. Inject a
 *   stable value in tests or SSR contexts for deterministic output.
 * @param fillSamples - Every slot of the schedule, booked ones included, from
 *   which window fill rates are averaged. `slots` contains only what is still
 *   available, so without this argument a partly booked window reads as 0% full;
 *   the slot engines always pass it.
 * @returns `SlotReleaseResult` containing the surviving slots and an optional
 *   discount map keyed by slot start time in epoch milliseconds.
 */
export function applySlotRelease(
  slots: Array<{ start: Date; end: Date }>,
  config: SlotReleaseConfig,
  existingBookings: BookingInput[],
  providerTimezone: string,
  now: Date,
  fillSamples: SlotFillSample[] = sampleFill(slots, existingBookings),
): SlotReleaseResult {
  switch (config.strategy) {
    case "rolling_window":
      return {
        slots: applyRollingWindow(slots, config, now),
        discountMap: new Map(),
      };

    case "fill_earlier_first":
      return {
        slots: applyFillEarlierFirst(slots, config, fillSamples, providerTimezone),
        discountMap: new Map(),
      };

    case "discount_incentive":
      return applyDiscountIncentive(slots, config, fillSamples, providerTimezone);
  }
}

// ---------------------------------------------------------------------------
// Strategy: rolling_window
// ---------------------------------------------------------------------------

/**
 * Return only slots whose start time falls at or before `now + windowSize`.
 *
 * Slots starting strictly after the horizon are excluded. The boundary is
 * inclusive: a slot whose start equals `now + windowSize` exactly is kept.
 * Input ordering is preserved (no re-sorting).
 *
 * @param slots - UTC candidate slots
 * @param config - Rolling window configuration
 * @param now - Current reference time
 * @returns Filtered slots within the rolling horizon
 */
function applyRollingWindow(
  slots: Array<{ start: Date; end: Date }>,
  config: RollingWindowConfig,
  now: Date,
): Array<{ start: Date; end: Date }> {
  // A day is 24 hours, so the horizon does not depend on the server's timezone
  const hours = config.windowSize * (config.unit === "days" ? 24 : 1);
  const horizon = now.getTime() + hours * 60 * 60 * 1000;

  return slots.filter((slot) => slot.start.getTime() <= horizon);
}

// ---------------------------------------------------------------------------
// Strategy: fill_earlier_first
// ---------------------------------------------------------------------------

/**
 * Filter slots so that each day's windows are released progressively.
 *
 * Each calendar day (in provider local time) is partitioned into time windows
 * using `config.windowBoundaries`. Window 0 is always visible. Window N+1
 * becomes visible only when window N's fill rate reaches or exceeds
 * `config.threshold / 100`. An empty window (0 candidate slots) has a fill
 * rate of 1.0 (vacuously full) and immediately releases the next window.
 *
 * DST handling: boundaries are applied in provider local time
 * so that e.g. "12:00" always means local noon even on
 * clock-change days.
 *
 * @param slots - Available UTC candidate slots
 * @param config - Fill-earlier-first configuration
 * @param fillSamples - Slots from which window fill rates are averaged
 * @param providerTimezone - IANA timezone for local-time window partitioning
 * @returns Slots from windows that have been released by prior-window fill rates
 */
function applyFillEarlierFirst(
  slots: Array<{ start: Date; end: Date }>,
  config: FillEarlierFirstConfig,
  fillSamples: SlotFillSample[],
  providerTimezone: string,
): Array<{ start: Date; end: Date }> {
  const thresholdRate = config.threshold / 100;

  // Group slots by local calendar day
  const slotsByDay = groupSlotsByDay(slots, providerTimezone);
  const fillRates = averageFillByWindow(
    fillSamples,
    config.windowBoundaries,
    providerTimezone,
  );

  const result: Array<{ start: Date; end: Date }> = [];

  for (const [day, daySlots] of slotsByDay.entries()) {
    for (const slot of daySlots) {
      const windowIdx = getWindowIndex(slot.start, config.windowBoundaries, providerTimezone);

      // Window 0 is always visible; for N > 0, every prior window must have
      // reached the threshold before this slot is released.
      let released = true;
      for (let prior = 0; prior < windowIdx; prior++) {
        const key = makeWindowKey(day, prior);
        const rate = fillRates.get(key) ?? 1;
        if (rate < thresholdRate) {
          released = false;
          break;
        }
      }

      if (released) {
        result.push(slot);
      }
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Strategy: discount_incentive
// ---------------------------------------------------------------------------

/**
 * Return all input slots unchanged, populating `discountMap` for slots in
 * windows whose fill rate qualifies for a discount tier.
 *
 * Windows are partitioned in the same way as `fill_earlier_first`. For each
 * window the first tier (in config order) whose `fillRateBelowPercent` exceeds
 * the window's actual fill rate is selected (first-match-wins). Slots in
 * windows with no matching tier receive no entry in `discountMap`.
 *
 * When `config.windowBoundaries` is omitted or empty, each calendar day is
 * treated as a single window (window index 0).
 *
 * @param slots - Available UTC candidate slots (returned unchanged)
 * @param config - Discount incentive configuration with tiers
 * @param fillSamples - Slots from which window fill rates are averaged
 * @param providerTimezone - IANA timezone for local-time window partitioning
 * @returns All slots plus a `discountMap` keyed by slot start epoch ms
 */
function applyDiscountIncentive(
  slots: Array<{ start: Date; end: Date }>,
  config: DiscountIncentiveConfig,
  fillSamples: SlotFillSample[],
  providerTimezone: string,
): SlotReleaseResult {
  const boundaries = config.windowBoundaries ?? [];

  const fillRates = averageFillByWindow(fillSamples, boundaries, providerTimezone);

  const discountMap = new Map<number, number>();

  for (const slot of slots) {
    const day = formatDateInTimezone(slot.start, providerTimezone);
    const windowIdx = getWindowIndex(slot.start, boundaries, providerTimezone);
    const key = makeWindowKey(day, windowIdx);
    const fillRate = fillRates.get(key) ?? 0;

    // First-match-wins: iterate tiers in config order
    for (const tier of config.tiers) {
      if (fillRate < tier.fillRateBelowPercent / 100) {
        discountMap.set(slot.start.getTime(), tier.discountPercent);
        break;
      }
    }
  }

  return { slots, discountMap };
}

// ---------------------------------------------------------------------------
// Shared helper: computeWindowFillRates
// ---------------------------------------------------------------------------

/**
 * Compute fill rates for each day × window combination across a set of slots.
 *
 * Algorithm:
 * 1. Group candidate slots by local calendar day (in provider timezone).
 * 2. Within each day, partition slots into windows using `windowBoundaries`.
 * 3. Count the slots per window that at least one *active* booking overlaps.
 * 4. `fillRate = bookedSlotCount / totalSlots`. An empty window (0 slots)
 *    has a fill rate of `1.0` (vacuously full) so the next window releases
 *    immediately.
 *
 * Active bookings are those whose status is not in `INACTIVE_STATUSES`
 * (`cancelled`, `rejected`, `no_show`, `rescheduled`) — the slot-engine
 * convention, applied here via `getActiveBookings()`.
 *
 * Cross-window bookings (spanning a boundary) are counted in both windows
 * (conservative behaviour that prevents premature release on boundaries).
 *
 * @param slots - All candidate UTC slots for the date range
 * @param existingBookings - All bookings for the provider or pool
 * @param windowBoundaries - Ascending HH:mm boundary strings in provider tz
 * @param providerTimezone - IANA timezone for local time extraction
 * @returns Map keyed by `"YYYY-MM-DD-window-N"` → fill rate in [0.0, 1.0]
 */
export function computeWindowFillRates(
  slots: Array<{ start: Date; end: Date }>,
  existingBookings: BookingInput[],
  windowBoundaries: string[],
  providerTimezone: string,
): Map<string, number> {
  return averageFillByWindow(
    sampleFill(slots, existingBookings),
    windowBoundaries,
    providerTimezone,
  );
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/** Mark each slot as booked when at least one active booking overlaps it. */
function sampleFill(
  slots: Array<{ start: Date; end: Date }>,
  existingBookings: BookingInput[],
): SlotFillSample[] {
  const activeBookings = getActiveBookings(existingBookings);
  return slots.map((slot) => ({
    start: slot.start,
    filled: activeBookings.some((b) => slot.start < b.endsAt && slot.end > b.startsAt) ? 1 : 0,
  }));
}

/**
 * Average the samples of each day × window combination. A window without
 * samples, on a day that has some, counts as full.
 */
function averageFillByWindow(
  samples: SlotFillSample[],
  windowBoundaries: string[],
  providerTimezone: string,
): Map<string, number> {
  const totals = new Map<string, { count: number; filled: number }>();
  const days = new Set<string>();

  for (const sample of samples) {
    const day = formatDateInTimezone(sample.start, providerTimezone);
    const windowIdx = getWindowIndex(sample.start, windowBoundaries, providerTimezone);
    const key = makeWindowKey(day, windowIdx);
    const entry = totals.get(key) ?? { count: 0, filled: 0 };
    entry.count += 1;
    entry.filled += sample.filled;
    totals.set(key, entry);
    days.add(day);
  }

  const fillRates = new Map<string, number>();
  for (const day of days) {
    for (let w = 0; w <= windowBoundaries.length; w++) {
      const key = makeWindowKey(day, w);
      const entry = totals.get(key);
      fillRates.set(key, entry ? entry.filled / entry.count : 1.0);
    }
  }
  return fillRates;
}

/**
 * Group an array of UTC slots by their local calendar date in the provider
 * timezone.
 *
 * @param slots - UTC candidate slots
 * @param providerTimezone - IANA timezone for local date projection
 * @returns Map keyed by "YYYY-MM-DD" → slots on that local date
 */
function groupSlotsByDay(
  slots: Array<{ start: Date; end: Date }>,
  providerTimezone: string,
): Map<string, Array<{ start: Date; end: Date }>> {
  const byDay = new Map<string, Array<{ start: Date; end: Date }>>();

  for (const slot of slots) {
    const day = formatDateInTimezone(slot.start, providerTimezone);
    let daySlots = byDay.get(day);
    if (!daySlots) {
      daySlots = [];
      byDay.set(day, daySlots);
    }
    daySlots.push(slot);
  }

  return byDay;
}

/**
 * Determine which window index a slot belongs to based on its local start time
 * and the sorted window boundary strings.
 *
 * Window index 0 covers times before the first boundary.
 * Window index N covers times at or after boundary[N-1] and before boundary[N].
 * Window index `boundaries.length` covers times at or after the last boundary.
 *
 * Example with boundaries ["09:00", "17:00"]:
 * - "08:30" → window 0
 * - "09:00" → window 1
 * - "17:00" → window 2
 *
 * @param slotStart - UTC slot start time
 * @param windowBoundaries - Ascending HH:mm boundary strings in provider tz
 * @param providerTimezone - IANA timezone for local time extraction
 * @returns Zero-based window index
 */
function getWindowIndex(
  slotStart: Date,
  windowBoundaries: string[],
  providerTimezone: string,
): number {
  if (windowBoundaries.length === 0) return 0;

  const localTime = formatInTimezone(slotStart, providerTimezone).slice(11, 16);

  let windowIdx = 0;
  for (const boundary of windowBoundaries) {
    if (localTime >= boundary) {
      windowIdx++;
    } else {
      break;
    }
  }

  return windowIdx;
}

/**
 * Build the composite string key used to index fill rate entries.
 *
 * @param day - Local calendar date string "YYYY-MM-DD"
 * @param windowIndex - Zero-based window index within that day
 * @returns Composite key in the form "YYYY-MM-DD-window-N"
 */
function makeWindowKey(day: string, windowIndex: number): string {
  return `${day}-window-${windowIndex}`;
}
