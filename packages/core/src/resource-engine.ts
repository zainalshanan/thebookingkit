/**
 * Resource slot engine: capacity-aware availability, auto-assignment, and pool
 * summary computation for physical or virtual bookable resources (tables, rooms,
 * courts, desks, yoga mats, etc.).
 *
 * Architecture mirrors `team-scheduling.ts`: compute availability per resource
 * using the shared slot pipeline, then merge results into a pool-level view.
 *
 * Four public functions:
 * - `getResourceAvailableSlots`  — capacity-filtered slot list for a resource pool
 * - `assignResource`             — auto-select best resource for a booking
 * - `isResourceSlotAvailable`    — quick single-slot check (specific or pool)
 * - `getResourcePoolSummary`     — admin dashboard utilization snapshot
 */

import {
  checkAvailabilityWindow,
  computeCandidateSlots,
  formatInTimezone,
  getActiveBookings,
  requiredGapMinutes,
  resolveProviderTimezone,
} from "./slot-pipeline.js";
import { applySlotRelease, type SlotFillSample } from "./slot-release.js";
import { ResourceUnavailableError } from "./errors.js";
import type {
  DateRange,
  ResourceInput,
  ResourceSlot,
  AvailableResource,
  ResourceAssignmentResult,
  ResourceSlotAvailabilityResult,
  ResourcePoolSummary,
  ResourceSlotOptions,
  BookingInput,
} from "./types.js";

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Pre-processed booking boundary used in the hot capacity-check loop.
 *
 * Storing pre-buffered epoch millisecond boundaries avoids allocating Dates and
 * interval objects on every candidate slot.
 */
interface BufferedBooking {
  /** Booking start in epoch ms, minus the required gap */
  bufferedStartMs: number;
  /** Booking end in epoch ms, plus the required gap */
  bufferedEndMs: number;
  /** Raw booking start in epoch ms (used for direct-overlap detection) */
  startsAtMs: number;
  /** Raw booking end in epoch ms (used for direct-overlap detection) */
  endsAtMs: number;
  /** Party size this booking consumes */
  guestCount: number;
}

/**
 * Pre-process a resource's active bookings into epoch-millisecond boundaries.
 *
 * @param bookings - All bookings for the resource
 * @param bufferBefore - Minutes to keep free before each booking
 * @param bufferAfter - Minutes to keep free after each booking
 * @returns Pre-computed boundary objects for every active booking
 */
function precomputeActiveBookings(
  bookings: BookingInput[],
  bufferBefore: number,
  bufferAfter: number,
): BufferedBooking[] {
  const gapMs = requiredGapMinutes(bufferBefore, bufferAfter) * 60_000;
  return getActiveBookings(bookings).map((b) => {
    const startsAtMs = b.startsAt.getTime();
    const endsAtMs = b.endsAt.getTime();
    return {
      bufferedStartMs: startsAtMs - gapMs,
      bufferedEndMs: endsAtMs + gapMs,
      startsAtMs,
      endsAtMs,
      guestCount: b.guestCount ?? 1,
    };
  });
}

/** What the active bookings leave of a resource during one slot */
interface SlotOccupancy {
  /** Capacity left after the guests of every overlapping booking (≥ 0) */
  remaining: number;
  /** How the slot is touched: by a booking itself, only by its buffer, or not */
  conflict: "resource_booked" | "buffer_conflict" | null;
}

/**
 * Measure how much of a resource is taken during a slot.
 *
 * All comparisons are integer arithmetic — no Date allocations or object
 * literal arguments in the hot path.
 *
 * @param capacity - Maximum capacity of the resource
 * @param bufferedBookings - Pre-computed from `precomputeActiveBookings`
 * @param slotStartMs - Candidate slot start in epoch ms
 * @param slotEndMs - Candidate slot end in epoch ms
 */
function measureOccupancy(
  capacity: number,
  bufferedBookings: BufferedBooking[],
  slotStartMs: number,
  slotEndMs: number,
): SlotOccupancy {
  let occupied = 0;
  let conflict: SlotOccupancy["conflict"] = null;
  for (const booking of bufferedBookings) {
    if (slotStartMs < booking.bufferedEndMs && slotEndMs > booking.bufferedStartMs) {
      occupied += booking.guestCount;
      if (slotStartMs < booking.endsAtMs && slotEndMs > booking.startsAtMs) {
        conflict = "resource_booked";
      } else {
        conflict ??= "buffer_conflict";
      }
    }
  }
  return { remaining: Math.max(0, capacity - occupied), conflict };
}

/**
 * Whether a resource has no schedule at all, as opposed to a closed one.
 * `assignResource` treats such resources as always open.
 */
function hasNoSchedule(resource: ResourceInput): boolean {
  return resource.rules.length === 0 && resource.overrides.length === 0;
}

/** One resource's offer for one slot time */
interface ResourceCandidate {
  resource: ResourceInput;
  start: Date;
  end: Date;
  remaining: number;
  /** Whether the slot can still be booked on this resource */
  available: boolean;
  /** Booked share of the resource during the slot, from 0 to 1 */
  filled: number;
}

/**
 * Run the slot pipeline for every resource and measure each slot's occupancy.
 *
 * Shared by `getResourceAvailableSlots` and `getResourcePoolSummary`. Slots that
 * are already over are left out.
 */
function computeResourceCandidates(
  pool: ResourceInput[],
  dateRange: DateRange,
  minRemaining: number,
  options: ResourceSlotOptions | undefined,
): ResourceCandidate[] {
  const duration = options?.duration ?? 30;
  const slotInterval = options?.slotInterval ?? duration;
  const nowMs = (options?.now ?? new Date()).getTime();
  const sharing = options?.sharedCapacity;

  const candidates: ResourceCandidate[] = [];

  for (const resource of pool) {
    const slots = computeCandidateSlots(
      resource.rules,
      resource.overrides,
      dateRange,
      duration,
      slotInterval,
    );
    // Pre-computed once per resource, not per candidate
    const bufferedBookings = precomputeActiveBookings(
      resource.bookings,
      options?.bufferBefore ?? 0,
      options?.bufferAfter ?? 0,
    );

    for (const { start, end } of slots) {
      if (end.getTime() <= nowMs) continue;

      const { remaining, conflict } = measureOccupancy(
        resource.capacity,
        bufferedBookings,
        start.getTime(),
        end.getTime(),
      );
      const available =
        remaining >= minRemaining && !(sharing === false && conflict !== null);

      candidates.push({
        resource,
        start,
        end,
        remaining,
        available,
        filled:
          remaining === 0 || (!sharing && conflict !== null)
            ? 1
            : 1 - (sharing ? remaining / resource.capacity : 1),
      });
    }
  }

  return candidates;
}

// ---------------------------------------------------------------------------
// 1. getResourceAvailableSlots
// ---------------------------------------------------------------------------

/**
 * Compute capacity-aware available slots for a pool of bookable resources.
 *
 * The function runs the three-step pipeline independently for each active
 * resource, then merges results by time slot (keyed on `startTime|endTime`).
 * A slot is included in the result only if at least one resource has a
 * remaining capacity of ≥ 1 at that time.
 *
 * Filtering:
 * - Inactive resources (`isActive !== true`) are excluded.
 * - `options.resourceType` limits computation to a specific type.
 * - `options.minCapacity` filters out resources too small for the party, and
 *   slots at which other bookings leave less than that.
 * - `options.sharedCapacity` decides whether a partly occupied resource is still
 *   offered (it is, unless set to `false`).
 * - `options.bufferBefore`/`bufferAfter` apply per resource.
 * - Slots whose `end` is before `options.now` (default `new Date()`) are
 *   discarded so callers never see bookable times in the past.
 *
 * Merge semantics:
 * - Each `ResourceSlot` carries `availableResources` — the list of resources
 *   still available at that time with per-resource `remainingCapacity`.
 * - Slots are sorted chronologically; ties are broken by total remaining
 *   capacity (highest first).
 *
 * @param resources - The pool of bookable resources with their scheduling data
 * @param dateRange - UTC date range to compute slots within
 * @param customerTimezone - IANA timezone for `localStart`/`localEnd` formatting
 * @param options - Duration, buffer, interval, type filter, and capacity filter
 * @returns Sorted array of `ResourceSlot` objects ready for API consumption
 */
export function getResourceAvailableSlots(
  resources: ResourceInput[],
  dateRange: DateRange,
  customerTimezone: string,
  options?: ResourceSlotOptions,
): ResourceSlot[] {
  const now = options?.now ?? new Date();

  // --- Filter the pool ---
  let pool = resources.filter((r) => r.isActive === true);

  if (options?.resourceType !== undefined) {
    pool = pool.filter((r) => r.type === options.resourceType);
  }

  if (options?.minCapacity !== undefined) {
    const min = options.minCapacity;
    pool = pool.filter((r) => r.capacity >= min);
  }

  if (pool.length === 0) return [];

  // --- Per-resource pipeline ---
  const candidates = computeResourceCandidates(
    pool,
    dateRange,
    Math.max(1, options?.minCapacity ?? 1),
    options,
  );

  // Key: epoch-ms tuple "startMs|endMs" → map of resourceId → AvailableResource
  // ISO strings are derived once during result assembly.
  const slotMap = new Map<string, Map<string, AvailableResource>>();

  for (const { resource, start, end, remaining, available } of candidates) {
    if (!available) continue;

    const key = `${start.getTime()}|${end.getTime()}`;
    let resourcesAtSlot = slotMap.get(key);
    if (!resourcesAtSlot) {
      resourcesAtSlot = new Map<string, AvailableResource>();
      slotMap.set(key, resourcesAtSlot);
    }

    resourcesAtSlot.set(resource.id, {
      resourceId: resource.id,
      resourceName: resource.name,
      resourceType: resource.type,
      remainingCapacity: remaining,
    });
  }

  if (slotMap.size === 0) return [];

  // --- Build ResourceSlot[] from the merged map ---
  // ISO strings and timezone formatting happen once per unique slot, not per resource.
  const result: ResourceSlot[] = [];

  for (const [key, resourcesAtSlot] of slotMap.entries()) {
    const pipeIdx = key.indexOf("|");
    const startMs = Number(key.slice(0, pipeIdx));
    const endMs = Number(key.slice(pipeIdx + 1));
    const start = new Date(startMs);
    const end = new Date(endMs);
    const startISO = start.toISOString();
    const endISO = end.toISOString();
    const availableResources = Array.from(resourcesAtSlot.values());

    result.push({
      startTime: startISO,
      endTime: endISO,
      localStart: formatInTimezone(start, customerTimezone),
      localEnd: formatInTimezone(end, customerTimezone),
      availableResources,
    });
  }

  // Sort chronologically by epoch ms; break ties by total remaining capacity (descending)
  result.sort((a, b) => {
    const timeDiff =
      new Date(a.startTime).getTime() - new Date(b.startTime).getTime();
    if (timeDiff !== 0) return timeDiff;

    const totalA = a.availableResources.reduce(
      (sum, r) => sum + r.remainingCapacity,
      0,
    );
    const totalB = b.availableResources.reduce(
      (sum, r) => sum + r.remainingCapacity,
      0,
    );
    return totalB - totalA;
  });

  // --- Step 4B: Slot Release Strategy for resource pool (opt-in, E-23) ---
  // Applied after pool merge and sort, before returning to caller. When
  // slotRelease is undefined this block is skipped — zero overhead.
  if (options?.slotRelease) {
    // Extract raw { start, end } pairs from the assembled result.
    const poolSlots = result.map((rs) => ({
      start: new Date(rs.startTime),
      end: new Date(rs.endTime),
    }));

    // Fill rates cover the whole pool: one sample per resource and slot, so one
    // booking on one of ten tables counts as 10% full.
    const fillSamples: SlotFillSample[] = candidates.map(({ start, filled }) => ({
      start,
      filled,
    }));

    const releaseResult = applySlotRelease(
      poolSlots,
      options.slotRelease,
      pool.flatMap((r) => r.bookings),
      // The first pool resource's timezone delimits the release windows
      resolveProviderTimezone(pool[0].rules, pool[0].overrides),
      now,
      fillSamples,
    );

    // Filter result to only surviving slots.
    const survivingMs = new Set(
      releaseResult.slots.map((s) => s.start.getTime()),
    );
    const filtered = result.filter((rs) =>
      survivingMs.has(new Date(rs.startTime).getTime()),
    );

    // Apply discount metadata from discount_incentive strategy (no-op for others).
    if (releaseResult.discountMap.size > 0) {
      for (const rs of filtered) {
        const discount = releaseResult.discountMap.get(
          new Date(rs.startTime).getTime(),
        );
        if (discount !== undefined) {
          rs.releaseMetadata = { discountPercent: discount };
        }
      }
    }

    return filtered;
  }

  return result;
}

// ---------------------------------------------------------------------------
// 2. assignResource
// ---------------------------------------------------------------------------

/**
 * Automatically select the best resource from a pool for a given time window.
 *
 * The function applies the requested allocation `strategy` after narrowing the
 * pool to resources that are active, match the optional `resourceType`, have
 * sufficient capacity for the party (`requestedCapacity`), and are free at the
 * requested time: open according to their rules and overrides, with no
 * overlapping active bookings within buffer boundaries. A resource with neither
 * rules nor overrides counts as always open. With `sharedCapacity: true`,
 * overlapping bookings are allowed as long as the party still fits.
 *
 * Strategies:
 * - `"best_fit"` (default) — smallest resource whose `capacity >= requestedCapacity`
 * - `"first_available"` — first free resource in array order
 * - `"round_robin"` — resource with the lowest `bookingCount` in `options.pastCounts`
 * - `"largest_first"` — resource with the highest `capacity`
 *
 * Error escalation:
 * 1. No resource matches the requested `resourceType` → `"no_matching_type"`
 * 2. No matching resource has sufficient `capacity` → `"no_capacity"`
 * 3. All capacity-sufficient resources are booked or closed → `"all_booked"`
 *
 * @param resources - The pool of bookable resources
 * @param startTime - Requested booking start time (UTC)
 * @param endTime - Requested booking end time (UTC)
 * @param options - Strategy, capacity, buffer, and round-robin counts
 * @returns The selected resource's id, name, and a reason string
 * @throws {ResourceUnavailableError} When no resource can be assigned
 */
export function assignResource(
  resources: ResourceInput[],
  startTime: Date,
  endTime: Date,
  options?: ResourceSlotOptions,
): ResourceAssignmentResult {
  const bufferBefore = options?.bufferBefore ?? 0;
  const bufferAfter = options?.bufferAfter ?? 0;
  const strategy = options?.strategy ?? "best_fit";
  const requestedCapacity =
    options?.requestedCapacity ?? options?.minCapacity ?? 1;

  // --- Step 1: active resources ---
  let pool = resources.filter((r) => r.isActive === true);

  // --- Step 2: type filter ---
  if (options?.resourceType !== undefined) {
    pool = pool.filter((r) => r.type === options.resourceType);
  }

  if (pool.length === 0) {
    throw new ResourceUnavailableError("no_matching_type");
  }

  // --- Step 3: capacity filter ---
  const capacityFiltered = pool.filter(
    (r) => r.capacity >= requestedCapacity,
  );

  if (capacityFiltered.length === 0) {
    throw new ResourceUnavailableError("no_capacity");
  }

  // --- Step 4: availability filter (open, and no overlapping active bookings) ---
  const freeResources = capacityFiltered.filter((resource) => {
    const { remaining, conflict } = measureOccupancy(
      resource.capacity,
      precomputeActiveBookings(resource.bookings, bufferBefore, bufferAfter),
      startTime.getTime(),
      endTime.getTime(),
    );
    const free = options?.sharedCapacity ? remaining >= requestedCapacity : conflict === null;
    return (
      free &&
      (hasNoSchedule(resource) ||
        checkAvailabilityWindow(resource.rules, resource.overrides, startTime, endTime) === null)
    );
  });

  if (freeResources.length === 0) {
    throw new ResourceUnavailableError("all_booked");
  }

  // --- Step 5: apply strategy ---
  let chosen: ResourceInput;
  let reason: ResourceAssignmentResult["reason"];

  switch (strategy) {
    case "first_available": {
      // Keep original array order — freeResources preserves insertion order
      chosen = freeResources[0];
      reason = "first_available";
      break;
    }

    case "largest_first": {
      const sorted = [...freeResources].sort((a, b) => b.capacity - a.capacity);
      chosen = sorted[0];
      reason = "largest_first";
      break;
    }

    case "round_robin": {
      const pastCounts = options?.pastCounts ?? [];
      const countMap = new Map<string, number>(
        pastCounts.map((pc) => [pc.resourceId, pc.bookingCount]),
      );

      // Pick resource with the lowest booking count; break ties by array order
      const sorted = [...freeResources].sort((a, b) => {
        const countA = countMap.get(a.id) ?? 0;
        const countB = countMap.get(b.id) ?? 0;
        if (countA !== countB) return countA - countB;
        // Preserve original array order for ties
        return freeResources.indexOf(a) - freeResources.indexOf(b);
      });
      chosen = sorted[0];
      reason = "round_robin";
      break;
    }

    case "best_fit":
    default: {
      // Sort by capacity ascending — pick the smallest that fits
      const sorted = [...freeResources].sort((a, b) => a.capacity - b.capacity);
      chosen = sorted[0];
      reason = "best_fit";
      break;
    }
  }

  return {
    resourceId: chosen.id,
    resourceName: chosen.name,
    reason,
  };
}

// ---------------------------------------------------------------------------
// 3. isResourceSlotAvailable
// ---------------------------------------------------------------------------

/**
 * Quick availability check for a single time window, either for a specific
 * resource or for any resource in the pool.
 *
 * When `resourceId` is provided the check is scoped to that one resource:
 * 1. Not found or inactive → `{ available: false, reason: "resource_inactive" }`
 * 2. Override blocks the date → `{ available: false, reason: "blocked_date" }`
 * 3. Start/end falls outside all availability windows → `"outside_availability"`
 * 4. Overlapping booking (exact overlap) → `"resource_booked"`
 * 5. Overlapping booking (buffer-only) → `"buffer_conflict"`
 * 6. Otherwise → `{ available: true, remainingCapacity }`
 *
 * When `resourceId` is `undefined` the check is a pool-level query: any
 * active resource that passes all checks is sufficient; the best (highest)
 * `remainingCapacity` across passing resources is returned.
 *
 * @param resources - The resource pool to search
 * @param resourceId - Resource to check, or `undefined` for a pool-level check
 * @param startTime - Proposed slot start time (UTC)
 * @param endTime - Proposed slot end time (UTC)
 * @param bufferBefore - Buffer minutes before the slot (default 0)
 * @param bufferAfter - Buffer minutes after the slot (default 0)
 * @param options - Optional. `sharedCapacity: true` accepts overlapping bookings
 *   while capacity remains; `now` rejects slots that are already over; the
 *   pool-level check also applies `resourceType` and `minCapacity`
 * @returns Availability result with remaining capacity or failure reason
 */
export function isResourceSlotAvailable(
  resources: ResourceInput[],
  resourceId: string | undefined,
  startTime: Date,
  endTime: Date,
  bufferBefore = 0,
  bufferAfter = 0,
  options?: ResourceSlotOptions,
): ResourceSlotAvailabilityResult {
  const check = (resource: ResourceInput) =>
    checkSingleResource(resource, startTime, endTime, bufferBefore, bufferAfter, options);

  if (resourceId !== undefined) {
    const resource = resources.find((r) => r.id === resourceId);
    if (!resource || resource.isActive !== true) {
      return { available: false, reason: "resource_inactive" };
    }
    return check(resource);
  }

  // Pool-level check — available if ANY matching active resource passes
  let bestCapacity = -1;
  const failures = new Set<ResourceSlotFailureReason>();

  for (const resource of resources) {
    if (resource.isActive !== true) continue;
    if (options?.resourceType !== undefined && resource.type !== options.resourceType) continue;
    if (resource.capacity < (options?.minCapacity ?? 0)) continue;

    const result = check(resource);
    if (!result.available) {
      failures.add(result.reason);
    } else if (result.remainingCapacity > bestCapacity) {
      bestCapacity = result.remainingCapacity;
    }
  }

  if (bestCapacity >= 0) {
    return { available: true, remainingCapacity: bestCapacity };
  }

  // Report the failure of the resource that came closest to being available
  const reason = (["resource_booked", "buffer_conflict", "blocked_date"] as const).find((r) =>
    failures.has(r),
  );
  return { available: false, reason: reason ?? "outside_availability" };
}

type ResourceSlotFailureReason = Extract<
  ResourceSlotAvailabilityResult,
  { available: false }
>["reason"];

/**
 * Internal: run the availability check for one active resource.
 *
 * @param resource - The resource to check
 * @param startTime - Proposed slot start (UTC)
 * @param endTime - Proposed slot end (UTC)
 * @param bufferBefore - Buffer minutes before the slot
 * @param bufferAfter - Buffer minutes after the slot
 * @param options - `now`, `sharedCapacity` and `minCapacity` are read
 * @returns Availability result
 */
function checkSingleResource(
  resource: ResourceInput,
  startTime: Date,
  endTime: Date,
  bufferBefore: number,
  bufferAfter: number,
  options: ResourceSlotOptions | undefined,
): ResourceSlotAvailabilityResult {
  // Same rules-and-overrides logic that getResourceAvailableSlots lists slots with
  const closedReason = checkAvailabilityWindow(
    resource.rules,
    resource.overrides,
    startTime,
    endTime,
  );
  if (closedReason) {
    return { available: false, reason: closedReason };
  }
  if (options?.now && endTime <= options.now) {
    return { available: false, reason: "outside_availability" };
  }

  // --- Check booking conflicts ---
  const { remaining, conflict } = measureOccupancy(
    resource.capacity,
    precomputeActiveBookings(resource.bookings, bufferBefore, bufferAfter),
    startTime.getTime(),
    endTime.getTime(),
  );
  const blocked = options?.sharedCapacity
    ? remaining < Math.max(1, options.minCapacity ?? 1)
    : conflict !== null;
  if (blocked) {
    return { available: false, reason: conflict ?? "resource_booked" };
  }

  return { available: true, remainingCapacity: remaining };
}

// ---------------------------------------------------------------------------
// 4. getResourcePoolSummary
// ---------------------------------------------------------------------------

/**
 * Produce a utilization summary for each available time slot across the
 * resource pool.
 *
 * The function runs the same per-resource pipeline as `getResourceAvailableSlots`
 * but instead of returning slots with resource lists it returns aggregated
 * metrics for each unique slot time: total resource count, available count,
 * `utilizationPercent`, and a per-type breakdown.
 *
 * Designed for admin dashboards that need a live capacity overview (e.g. a
 * restaurant host screen or gym manager board). The function is pure and
 * deterministic when `options.now` is provided, making it safe for polling.
 *
 * @param resources - The pool of bookable resources with their scheduling data
 * @param dateRange - UTC date range for the summary
 * @param customerTimezone - IANA timezone for `localStart`/`localEnd` formatting
 * @param options - Duration, buffer, interval, type filter, and `options.now`
 * @returns Array of `ResourcePoolSummary` objects sorted chronologically
 */
export function getResourcePoolSummary(
  resources: ResourceInput[],
  dateRange: DateRange,
  customerTimezone: string,
  options?: ResourceSlotOptions,
): ResourcePoolSummary[] {
  // --- Active resources (optionally type-filtered) ---
  let pool = resources.filter((r) => r.isActive === true);

  if (options?.resourceType !== undefined) {
    pool = pool.filter((r) => r.type === options.resourceType);
  }

  if (pool.length === 0) return [];

  const totalActiveResources = pool.length;

  // Key: epoch-ms tuple "startMs|endMs"
  // Value: set of resource IDs that are available at that slot (empty when the
  // slot exists but is fully booked)
  const availableAtSlot = new Map<string, Set<string>>();

  for (const candidate of computeResourceCandidates(pool, dateRange, 1, options)) {
    const key = `${candidate.start.getTime()}|${candidate.end.getTime()}`;
    let available = availableAtSlot.get(key);
    if (!available) {
      available = new Set<string>();
      availableAtSlot.set(key, available);
    }
    if (candidate.available) available.add(candidate.resource.id);
  }

  // --- Build summaries ---
  // ISO strings and timezone formatting happen once per unique slot
  const summaries: ResourcePoolSummary[] = [];

  for (const [key, availableSet] of availableAtSlot) {
    const pipeIdx = key.indexOf("|");
    const startMs = Number(key.slice(0, pipeIdx));
    const endMs = Number(key.slice(pipeIdx + 1));
    const start = new Date(startMs);
    const end = new Date(endMs);
    const startISO = start.toISOString();
    const endISO = end.toISOString();

    const availableCount = availableSet.size;

    const utilizationPercent =
      totalActiveResources === 0
        ? 0
        : Math.round(
            ((totalActiveResources - availableCount) / totalActiveResources) *
              100,
          );

    // --- byType breakdown ---
    const byType: Record<string, { total: number; available: number }> = {};

    for (const resource of pool) {
      if (!byType[resource.type]) {
        byType[resource.type] = { total: 0, available: 0 };
      }
      byType[resource.type].total += 1;
      if (availableSet.has(resource.id)) {
        byType[resource.type].available += 1;
      }
    }

    summaries.push({
      startTime: startISO,
      endTime: endISO,
      localStart: formatInTimezone(start, customerTimezone),
      localEnd: formatInTimezone(end, customerTimezone),
      totalResources: totalActiveResources,
      availableResources: availableCount,
      utilizationPercent,
      byType,
    });
  }

  // Sort chronologically by epoch ms
  summaries.sort(
    (a, b) =>
      new Date(a.startTime).getTime() - new Date(b.startTime).getTime(),
  );

  return summaries;
}
