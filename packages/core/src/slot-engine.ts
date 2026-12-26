import { addMinutes, areIntervalsOverlapping } from "date-fns";
import {
  checkAvailabilityWindow,
  computeCandidateSlots,
  excludeOverlapping,
  formatSlots,
  getActiveBookings,
  getBusyIntervals,
  requiredGapMinutes,
  resolveProviderTimezone,
} from "./slot-pipeline.js";
import { applySlotRelease } from "./slot-release.js";
import type {
  Slot,
  DateRange,
  AvailabilityRuleInput,
  AvailabilityOverrideInput,
  BookingInput,
  SlotComputeOptions,
  SlotAvailabilityResult,
} from "./types.js";

/**
 * Core slot computation pipeline (three-step model).
 *
 * 1. **Base Layer:** Expand availability_rules via RRULE into time windows.
 * 2. **Mask Layer:** Apply availability_overrides (blocked days, extra hours).
 * 3. **Filter Layer:** Subtract existing bookings, apply buffer time. The gap
 *    kept on either side of a booking is the larger of the two buffers.
 *
 * @param rules - Provider's availability rules from the database
 * @param overrides - Provider's availability overrides from the database
 * @param existingBookings - Non-cancelled bookings for the provider in the date range
 * @param dateRange - The date range to compute slots for. Both `start` and `end`
 *   **must be UTC** Date objects (use `new Date("...Z")` or `Date.UTC()`). See
 *   {@link DateRange} for how the bounds are read.
 * @param customerTimezone - Customer's IANA timezone for localStart/localEnd formatting
 * @param options - Slot duration, buffer, and interval configuration
 * @returns Sorted array of available slots
 */
export function getAvailableSlots(
  rules: AvailabilityRuleInput[],
  overrides: AvailabilityOverrideInput[],
  existingBookings: BookingInput[],
  dateRange: DateRange,
  customerTimezone: string,
  options?: SlotComputeOptions,
): Slot[] {
  const duration = options?.duration ?? 30;
  const bufferBefore = options?.bufferBefore ?? 0;
  const bufferAfter = options?.bufferAfter ?? 0;
  const slotInterval = options?.slotInterval ?? duration;
  // C2 fix: capture "now" once so the filter is deterministic within a single
  // call. Callers can inject a stable value via options.now for testing or SSR.
  const now = options?.now ?? new Date();

  // --- Steps 1 and 2: Base and Mask Layers — rules and overrides into slots ---
  // Slots whose end time is already in the past are dropped. Using
  // slot.end < now (strict less-than) rather than slot.start <= now so that a
  // slot still in progress (started but not yet ended) remains bookable.
  const candidateSlots = computeCandidateSlots(
    rules,
    overrides,
    dateRange,
    duration,
    slotInterval,
  ).filter((slot) => !(slot.end < now));

  // --- Step 3: Filter Layer — Subtract bookings + buffer ---
  const availableSlots = excludeOverlapping(
    candidateSlots,
    getBusyIntervals(existingBookings, requiredGapMinutes(bufferBefore, bufferAfter)),
  );

  // --- Step 4B: Slot Release Strategy (opt-in, E-23) ---
  // Applied after conflict filtering, before formatting. When slotRelease is
  // undefined this block is skipped entirely — zero overhead for existing callers.
  let slotsForFormatting = availableSlots;
  let discountMap = new Map<number, number>();

  if (options?.slotRelease) {
    // Fill rates are measured over every slot, booked ones included: the
    // available slots alone would always look 0% booked.
    const freeSlots = new Set(availableSlots);
    const releaseResult = applySlotRelease(
      availableSlots,
      options.slotRelease,
      existingBookings,
      resolveProviderTimezone(rules, overrides),
      now,
      candidateSlots.map((slot) => ({ start: slot.start, filled: freeSlots.has(slot) ? 0 : 1 })),
    );
    slotsForFormatting = releaseResult.slots;
    discountMap = releaseResult.discountMap;
  }

  // --- Format and sort ---
  const formatted = formatSlots(slotsForFormatting, customerTimezone);

  // Apply discount metadata from discount_incentive strategy (no-op for others)
  if (discountMap.size > 0) {
    for (const slot of formatted) {
      const discount = discountMap.get(new Date(slot.startTime).getTime());
      if (discount !== undefined) {
        slot.releaseMetadata = { discountPercent: discount };
      }
    }
  }

  return formatted;
}

/**
 * Quick check for a single slot's availability.
 *
 * @param rules - Provider's availability rules
 * @param overrides - Provider's availability overrides
 * @param existingBookings - Non-cancelled bookings for the provider
 * @param startTime - Slot start time (UTC Date)
 * @param endTime - Slot end time (UTC Date)
 * @param bufferBefore - Minutes to keep free before each appointment
 * @param bufferAfter - Minutes to keep free after each appointment. The larger
 *   of the two buffers is the gap required on either side of a booking
 */
export function isSlotAvailable(
  rules: AvailabilityRuleInput[],
  overrides: AvailabilityOverrideInput[],
  existingBookings: BookingInput[],
  startTime: Date,
  endTime: Date,
  bufferBefore = 0,
  bufferAfter = 0,
): SlotAvailabilityResult {
  // Same rules-and-overrides logic that getAvailableSlots lists slots with
  const closedReason = checkAvailabilityWindow(rules, overrides, startTime, endTime);
  if (closedReason) {
    return { available: false, reason: closedReason };
  }

  // Check booking conflicts
  const activeBookings = getActiveBookings(existingBookings);
  const gap = requiredGapMinutes(bufferBefore, bufferAfter);

  for (const booking of activeBookings) {
    const bookingStartWithBuffer = addMinutes(booking.startsAt, -gap);
    const bookingEndWithBuffer = addMinutes(booking.endsAt, gap);

    if (
      areIntervalsOverlapping(
        { start: startTime, end: endTime },
        { start: bookingStartWithBuffer, end: bookingEndWithBuffer },
      )
    ) {
      // Determine if it's directly booked or a buffer conflict
      if (
        areIntervalsOverlapping(
          { start: startTime, end: endTime },
          { start: booking.startsAt, end: booking.endsAt },
        )
      ) {
        return { available: false, reason: "already_booked" };
      }
      return { available: false, reason: "buffer_conflict" };
    }
  }

  return { available: true };
}
