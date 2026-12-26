/**
 * Kiosk Mode & Interactive Schedule Management (E-20)
 *
 * Configuration, validation, and utilities for the kiosk calendar view.
 * Handles display settings, reschedule validation, break management,
 * and multi-provider resource views.
 *
 * @module kiosk
 */

import { addMinutes } from "date-fns";
import { isSlotAvailable } from "./slot-engine.js";
import { formatInTimezone, INACTIVE_STATUSES, requiredGapMinutes } from "./slot-pipeline.js";
import type {
  AvailabilityRuleInput,
  AvailabilityOverrideInput,
  BookingInput,
  BookingStatus,
  ConflictCheckBooking,
  ConflictDetail,
} from "./types.js";

// ---------------------------------------------------------------------------
// Kiosk Settings (E20-S02)
// ---------------------------------------------------------------------------

/** Block density mode for calendar event display */
export type BlockDensityMode = "compact" | "standard" | "detailed";

/** Color coding mode for calendar blocks */
export type ColorCodingMode = "status" | "event_type" | "source";

/** Kiosk calendar view type */
export type KioskViewType = "day" | "3day" | "week";

/** Fields that can be shown on calendar blocks */
export interface KioskFieldVisibility {
  /** Show customer name (default: true) */
  customerName: boolean;
  /** Show customer email (default: false) */
  customerEmail: boolean;
  /** Show customer phone (default: false) */
  customerPhone: boolean;
  /** Show service/event type name (default: true) */
  serviceName: boolean;
  /** Show booking status (default: true) */
  bookingStatus: boolean;
  /** Show price (default: false) */
  price: boolean;
  /** Show location (default: true) */
  location: boolean;
  /** Show booking notes (default: false) */
  notes: boolean;
  /** Show custom question responses (default: false) */
  customResponses: boolean;
}

/** Full kiosk display settings */
export interface KioskSettings {
  /** Default calendar view */
  defaultView: KioskViewType;
  /** Block density */
  blockDensity: BlockDensityMode;
  /** Color coding mode */
  colorCoding: ColorCodingMode;
  /** Fields shown on compact block view */
  compactFields: Partial<KioskFieldVisibility>;
  /** Fields shown on expanded detail popover */
  detailFields: Partial<KioskFieldVisibility>;
  /** Auto-lock timeout in minutes (0 = disabled) */
  autoLockMinutes: number;
  /** PIN hash for kiosk lock (empty = no PIN required) */
  pinHash: string;
  /** Show walk-in queue sidebar */
  showWalkInSidebar: boolean;
  /** Time slot height in pixels (for zoom) */
  slotHeightPx: number;
  /** Start hour for day view (0-23) */
  dayStartHour: number;
  /** End hour for day view (1-24) */
  dayEndHour: number;
}

/** Default field visibility */
const DEFAULT_COMPACT_FIELDS: KioskFieldVisibility = {
  customerName: true,
  customerEmail: false,
  customerPhone: false,
  serviceName: true,
  bookingStatus: false,
  price: false,
  location: false,
  notes: false,
  customResponses: false,
};

/** Default detail popover fields */
const DEFAULT_DETAIL_FIELDS: KioskFieldVisibility = {
  customerName: true,
  customerEmail: true,
  customerPhone: true,
  serviceName: true,
  bookingStatus: true,
  price: true,
  location: true,
  notes: true,
  customResponses: true,
};

/** Default kiosk settings */
export const DEFAULT_KIOSK_SETTINGS: KioskSettings = {
  defaultView: "day",
  blockDensity: "standard",
  colorCoding: "status",
  compactFields: DEFAULT_COMPACT_FIELDS,
  detailFields: DEFAULT_DETAIL_FIELDS,
  autoLockMinutes: 5,
  pinHash: "",
  showWalkInSidebar: true,
  slotHeightPx: 48,
  dayStartHour: 6,
  dayEndHour: 22,
};

/**
 * Validate kiosk settings structure.
 *
 * @param settings - Settings to validate
 * @returns Validation result with errors
 */
export function validateKioskSettings(settings: Partial<KioskSettings>): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  if (
    settings.defaultView &&
    !["day", "3day", "week"].includes(settings.defaultView)
  ) {
    errors.push(
      `Invalid defaultView: "${settings.defaultView}". Must be "day", "3day", or "week".`,
    );
  }

  if (
    settings.blockDensity &&
    !["compact", "standard", "detailed"].includes(settings.blockDensity)
  ) {
    errors.push(
      `Invalid blockDensity: "${settings.blockDensity}". Must be "compact", "standard", or "detailed".`,
    );
  }

  if (
    settings.colorCoding &&
    !["status", "event_type", "source"].includes(settings.colorCoding)
  ) {
    errors.push(
      `Invalid colorCoding: "${settings.colorCoding}". Must be "status", "event_type", or "source".`,
    );
  }

  if (settings.autoLockMinutes !== undefined) {
    if (!(settings.autoLockMinutes >= 0)) {
      errors.push("autoLockMinutes must be >= 0.");
    }
  }

  if (settings.slotHeightPx !== undefined) {
    if (!(settings.slotHeightPx >= 20 && settings.slotHeightPx <= 200)) {
      errors.push("slotHeightPx must be between 20 and 200.");
    }
  }

  if (settings.dayStartHour !== undefined) {
    if (!(settings.dayStartHour >= 0 && settings.dayStartHour <= 23)) {
      errors.push("dayStartHour must be between 0 and 23.");
    }
  }

  if (settings.dayEndHour !== undefined) {
    if (!(settings.dayEndHour >= 1 && settings.dayEndHour <= 24)) {
      errors.push("dayEndHour must be between 1 and 24.");
    }
    if (
      settings.dayStartHour !== undefined &&
      settings.dayEndHour <= settings.dayStartHour
    ) {
      errors.push("dayEndHour must be greater than dayStartHour.");
    }
  }

  return { valid: errors.length === 0, errors };
}

/** Drop undefined values so that spreading a partial cannot erase a default. */
function definedOnly<T extends object>(partial: T | undefined): Partial<T> {
  return Object.fromEntries(
    Object.entries(partial ?? {}).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}

/**
 * Merge provider kiosk settings with organizational defaults.
 *
 * Provider settings take precedence over org defaults. Settings that are
 * `undefined` count as unset.
 *
 * @param providerSettings - Provider-level settings (partial)
 * @param orgDefaults - Organization-level defaults (partial)
 * @returns Fully resolved kiosk settings
 */
export function resolveKioskSettings(
  providerSettings?: Partial<KioskSettings>,
  orgDefaults?: Partial<KioskSettings>,
): KioskSettings {
  return {
    ...DEFAULT_KIOSK_SETTINGS,
    ...definedOnly(orgDefaults),
    ...definedOnly(providerSettings),
    compactFields: {
      ...DEFAULT_COMPACT_FIELDS,
      ...definedOnly(orgDefaults?.compactFields),
      ...definedOnly(providerSettings?.compactFields),
    },
    detailFields: {
      ...DEFAULT_DETAIL_FIELDS,
      ...definedOnly(orgDefaults?.detailFields),
      ...definedOnly(providerSettings?.detailFields),
    },
  };
}

// ---------------------------------------------------------------------------
// Conflict Detection Primitives (backported from forza-barber-v2)
// ---------------------------------------------------------------------------

/** Booking status values that cannot be rescheduled */
const NON_RESCHEDULABLE_STATUSES = [
  "completed",
  "cancelled",
  "no_show",
  "rejected",
  "rescheduled",
] as const;

/**
 * Find bookings that overlap with a proposed time range.
 *
 * Overlap rule: two half-open intervals `[aStart, aEnd)` and `[bStart, bEnd)`
 * overlap when `aStart < bEnd AND aEnd > bStart`.
 *
 * Bookings with status `"cancelled"`, `"no_show"`, `"rejected"`, or
 * `"rescheduled"` are excluded automatically. An optional `excludeId` lets the caller skip the
 * booking being rescheduled so it does not conflict with itself.
 *
 * @param existing - Bookings to check against
 * @param newStart - Proposed start time
 * @param newEnd - Proposed end time
 * @param excludeId - Booking ID to exclude (the one being rescheduled)
 * @returns Array of detected conflicts
 */
export function findConflicts(
  existing: ConflictCheckBooking[],
  newStart: Date,
  newEnd: Date,
  excludeId?: string,
): ConflictDetail[] {
  const ns = newStart.getTime();
  const ne = newEnd.getTime();

  return existing
    .filter((b) => {
      if (excludeId && b.id === excludeId) return false;
      if (INACTIVE_STATUSES.includes(b.status as (typeof INACTIVE_STATUSES)[number])) return false;

      const bs = b.startsAt.getTime();
      const be = b.endsAt.getTime();
      return ns < be && ne > bs;
    })
    .map((b) => ({
      bookingId: b.id ?? "unknown",
      startsAt: b.startsAt,
      endsAt: b.endsAt,
      customerName: b.customerName,
      type: b.type,
    }));
}

/**
 * Check whether a booking with the given status can be rescheduled.
 *
 * Only `"confirmed"` and `"pending"` bookings are reschedulable. A
 * `"rescheduled"` booking is terminal: its replacement is a separate row, so
 * moving the old one would create a second replacement.
 *
 * @param status - Current booking status
 * @returns `true` if the booking can be rescheduled
 */
export function canReschedule(status: BookingStatus): boolean {
  return !NON_RESCHEDULABLE_STATUSES.includes(
    status as (typeof NON_RESCHEDULABLE_STATUSES)[number],
  );
}

/**
 * Produce a human-readable description of detected conflicts.
 *
 * @param conflicts - Conflicts from `findConflicts()`
 * @param formatTime - Optional time formatter (defaults to e.g. "2:00 PM" in the
 *   runtime's own timezone; pass one on servers to use the provider's)
 * @returns Readable string, e.g. "1 conflict: Jane Smith (2:00 PM – 3:00 PM)"
 */
export function describeConflicts(
  conflicts: ConflictDetail[],
  formatTime?: (d: Date) => string,
): string {
  if (conflicts.length === 0) return "No conflicts";

  const fmt =
    formatTime ??
    ((d: Date) =>
      d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }));

  const parts = conflicts.map((c) => {
    const name = c.customerName || c.type || "Booking";
    return `${name} (${fmt(c.startsAt)} – ${fmt(c.endsAt)})`;
  });

  const label = conflicts.length === 1 ? "1 conflict" : `${conflicts.length} conflicts`;
  return `${label}: ${parts.join(", ")}`;
}

// ---------------------------------------------------------------------------
// Reschedule Validation (E20-S04)
// ---------------------------------------------------------------------------

/** Result of a reschedule validation */
export interface RescheduleValidation {
  /** Whether the reschedule is allowed */
  valid: boolean;
  /** Reason if not valid */
  reason?:
    | "conflict"
    | "outside_availability"
    | "buffer_conflict"
    | "blocked_date"
    | "invalid_status"
    /** The new end is not after the new start, or either date is invalid */
    | "invalid_range";
  /** Conflicting booking details if reason is 'conflict' */
  conflictDetails?: {
    bookingId: string;
    startsAt: Date;
    endsAt: Date;
  };
}

/**
 * Validate whether a booking can be rescheduled to a new time.
 *
 * Checks conflicts, availability, and buffer time without actually
 * performing the reschedule.
 *
 * @param bookingStatus - Current booking status
 * @param rules - Provider's availability rules
 * @param overrides - Provider's availability overrides
 * @param existingBookings - Other bookings for the provider (excluding the one being rescheduled)
 * @param newStart - Proposed new start time
 * @param newEnd - Proposed new end time
 * @param bufferBefore - Buffer before in minutes
 * @param bufferAfter - Buffer after in minutes
 * @returns Validation result
 */
export function validateReschedule(
  bookingStatus: BookingStatus,
  rules: AvailabilityRuleInput[],
  overrides: AvailabilityOverrideInput[],
  existingBookings: BookingInput[],
  newStart: Date,
  newEnd: Date,
  bufferBefore: number = 0,
  bufferAfter: number = 0,
): RescheduleValidation {
  // Check if the booking can be rescheduled based on status
  if (
    NON_RESCHEDULABLE_STATUSES.includes(
      bookingStatus as (typeof NON_RESCHEDULABLE_STATUSES)[number],
    )
  ) {
    return { valid: false, reason: "invalid_status" };
  }

  if (!(newEnd > newStart)) {
    return { valid: false, reason: "invalid_range" };
  }

  // Check availability at the new time
  const availability = isSlotAvailable(
    rules,
    overrides,
    existingBookings,
    newStart,
    newEnd,
    bufferBefore,
    bufferAfter,
  );

  if (!availability.available) {
    const reason = availability.reason;

    if (reason === "already_booked" || reason === "buffer_conflict") {
      // isSlotAvailable stops at the first booking it hits, which may only
      // touch the buffer. A direct overlap anywhere in the list outranks it.
      const direct = existingBookings.find(
        (b) => findConflicts([b], newStart, newEnd).length > 0,
      );
      // Same gap on both sides as isSlotAvailable, or the booking it rejected
      // the time for would not be found here
      const gap = requiredGapMinutes(bufferBefore, bufferAfter);
      const conflicting =
        direct ??
        existingBookings.find(
          (b) =>
            findConflicts(
              [
                {
                  ...b,
                  startsAt: addMinutes(b.startsAt, -gap),
                  endsAt: addMinutes(b.endsAt, gap),
                },
              ],
              newStart,
              newEnd,
            ).length > 0,
        );
      if (conflicting) {
        return {
          valid: false,
          reason: direct ? "conflict" : "buffer_conflict",
          conflictDetails: {
            bookingId: conflicting.id ?? "unknown",
            startsAt: conflicting.startsAt,
            endsAt: conflicting.endsAt,
          },
        };
      }
    }

    // Map isSlotAvailable reasons to RescheduleValidation reasons
    const mappedReason: RescheduleValidation["reason"] =
      reason === "already_booked" ? "conflict"
      : reason === "buffer_conflict" ? "buffer_conflict"
      : reason === "outside_availability" ? "outside_availability"
      : reason === "blocked_date" ? "blocked_date"
      : "outside_availability"; // safe fallback

    return {
      valid: false,
      reason: mappedReason,
    };
  }

  return { valid: true };
}

// ---------------------------------------------------------------------------
// Break / Block Types (E20-S03)
// ---------------------------------------------------------------------------

/** Types of time blocks a provider can create */
export type BlockType = "break" | "personal" | "meeting" | "closed";

/** Input for creating a break/block on the calendar */
export interface BreakBlockInput {
  /** Title (e.g., "Lunch Break") */
  title: string;
  /** Start time */
  startTime: Date;
  /** End time */
  endTime: Date;
  /** Type of block */
  blockType: BlockType;
  /** Whether this recurs daily for the rest of the week */
  recurring: boolean;
}

/**
 * Validate a break/block against existing bookings.
 *
 * @param block - The proposed break/block
 * @param existingBookings - Active bookings for the provider
 * @returns Validation result
 */
export function validateBreakBlock(
  block: BreakBlockInput,
  existingBookings: BookingInput[],
): { valid: boolean; conflictingBookings: BookingInput[] } {
  if (!(block.endTime > block.startTime)) {
    return { valid: false, conflictingBookings: [] };
  }

  // Delegate to findConflicts for consistent overlap logic
  const conflictingBookings = existingBookings.filter(
    (b) => findConflicts([b], block.startTime, block.endTime).length > 0,
  );

  return {
    valid: conflictingBookings.length === 0,
    conflictingBookings,
  };
}

/**
 * Convert a break/block to an availability override for storage.
 *
 * @param block - The break/block to convert
 * @param providerTimezone - Provider's IANA timezone for correct local-time
 *   extraction. Defaults to `"UTC"` for backward compatibility, but callers
 *   **should always pass the provider's actual timezone** to avoid producing
 *   wrong HH:mm values on servers whose local time differs from UTC.
 * @returns An AvailabilityOverrideInput for the DB. `date` is UTC midnight of
 *   the block's calendar date in the provider's timezone, which is how the slot
 *   engine reads override dates. `recurring` is not expanded: only the first day
 *   is returned, with a console warning. Call this once per day instead.
 * @throws {RangeError} If the block does not end after it starts, or is longer
 *   than a day. One override cannot hold that, and dropping the remaining days
 *   would leave them bookable: split the block and call this once per day.
 */
export function breakBlockToOverride(
  block: BreakBlockInput,
  providerTimezone: string = "UTC",
): AvailabilityOverrideInput {
  // H5: never read the server's local clock (Date#getHours, or date-fns-tz's
  // zoned Dates, which are an hour off inside the server's own DST gap).
  const [startDate, startClock] = formatInTimezone(block.startTime, providerTimezone).split("T");
  const [endDate, endClock] = formatInTimezone(block.endTime, providerTimezone).split("T");
  const date = new Date(`${startDate}T00:00:00Z`);
  const startTime = startClock.slice(0, 5);
  const endTime = endClock.slice(0, 5);

  // The engine reads an end at or before the start as the next day's
  const daysSpanned = (Date.parse(`${endDate}T00:00:00Z`) - date.getTime()) / 86_400_000;
  if (daysSpanned !== (endTime > startTime ? 0 : 1)) {
    throw new RangeError(
      `Block "${block.title}" (${startDate} ${startTime} to ${endDate} ${endTime}) cannot be ` +
        "stored as one override: it must end after it starts and last at most a day.",
    );
  }
  if (block.recurring) {
    console.warn(
      `breakBlockToOverride: block "${block.title}" is recurring, but only ${startDate} is ` +
        "blocked. Create one override per day.",
    );
  }

  return { date, isUnavailable: true, startTime, endTime };
}

// ---------------------------------------------------------------------------
// Multi-Provider Kiosk (E20-S06)
// ---------------------------------------------------------------------------

/** Provider info for kiosk resource view */
export interface KioskProvider {
  /** Provider ID */
  id: string;
  /** Display name */
  displayName: string;
  /** Whether currently accepting walk-ins */
  acceptingWalkIns: boolean;
  /** Walk-in queue count */
  queueCount: number;
  /** Whether this column is visible */
  visible: boolean;
}

/**
 * Filter providers for the kiosk resource view.
 *
 * @param providers - All available providers
 * @param visibleIds - IDs of providers to show (empty = show all)
 * @returns Filtered and annotated provider list
 */
export function resolveKioskProviders(
  providers: Omit<KioskProvider, "visible">[],
  visibleIds?: string[],
): KioskProvider[] {
  return providers.map((p) => ({
    ...p,
    visible: visibleIds?.length ? visibleIds.includes(p.id) : true,
  }));
}
