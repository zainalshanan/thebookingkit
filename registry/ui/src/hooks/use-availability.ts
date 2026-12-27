"use client";

import { useState, useEffect, useCallback } from "react";
import { normalizeToUTC, type Slot } from "@thebookingkit/core";
import { apiErrorMessage } from "../utils/api-error.js";

/** Parameters for the useAvailability hook */
export interface UseAvailabilityParams {
  /** Provider ID to fetch availability for */
  providerId: string;
  /**
   * Selected calendar day to get slots for. Either local midnight (what
   * BookingCalendar passes to `onSelect`) or a date-only value such as
   * `new Date("2026-03-10")`; both request 2026-03-10 in every browser timezone.
   */
  date: Date | null;
  /** Slot duration in minutes */
  duration?: number;
  /** Customer's IANA timezone */
  timezone: string;
  /** Buffer time in minutes before bookings */
  bufferBefore?: number;
  /** Buffer time in minutes after bookings */
  bufferAfter?: number;
  /** Event type ID for event-specific availability */
  eventTypeId?: string;
  /** API endpoint base URL (default: "/api") */
  apiBase?: string;
}

/** Return value from the useAvailability hook */
export interface UseAvailabilityReturn {
  /** Available time slots */
  slots: Slot[];
  /** Whether slots are being loaded */
  isLoading: boolean;
  /** Error if the request failed */
  error: Error | null;
  /** Manually refetch availability */
  refetch: () => void;
}

/** Stable empty list so consumers can use `slots` in dependency arrays */
const NO_SLOTS: Slot[] = [];

/**
 * Format the calendar day a Date stands for as YYYY-MM-DD.
 *
 * Exact UTC midnight is what `new Date("YYYY-MM-DD")` produces, so it is read in
 * UTC; anything else (e.g. local midnight from a date picker) is read in local time.
 */
function toDateKey(date: Date | null): string | null {
  if (!date || Number.isNaN(date.getTime())) return null;
  const isDateOnly = date.getTime() % 86_400_000 === 0;
  const [y, m, d] = isDateOnly
    ? [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()]
    : [date.getFullYear(), date.getMonth(), date.getDate()];
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * First and last instant of a calendar day in a timezone, as ISO strings. Null
 * when the timezone is invalid; the server reports that to the user.
 */
function dayBounds(dateKey: string, timezone: string): { start: string; end: string } | null {
  const [y, m, d] = dateKey.split("-").map(Number);
  const nextDay = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  try {
    const next = Date.parse(normalizeToUTC(`${nextDay}T00:00:00`, timezone));
    return {
      start: normalizeToUTC(`${dateKey}T00:00:00`, timezone),
      end: new Date(next - 1).toISOString(),
    };
  } catch {
    return null;
  }
}

/** The slots in a response body: `{ slots }`, or the same inside a `data` envelope */
function readSlots(body: unknown): Slot[] {
  const { slots, data } = (body ?? {}) as { slots?: Slot[]; data?: Slot[] | { slots?: Slot[] } };
  return slots ?? (Array.isArray(data) ? data : data?.slots) ?? [];
}

/**
 * React hook for fetching available time slots.
 *
 * This is the primary integration point for customer-facing booking UIs.
 * It fetches available slots from the API and returns reactive state.
 *
 * Requests `GET {apiBase}/slots` with:
 * - `providerId`, `timezone`, and `eventTypeId`, `duration`, `bufferBefore`,
 *   `bufferAfter` when set
 * - `start`, `end`: first and last instant of the day in `timezone` (ISO, UTC).
 *   They pass `validateSlotQueryParams()` from `@thebookingkit/server` and are
 *   the date range for `getAvailableSlots()`.
 * - `date`: the same day as YYYY-MM-DD
 *
 * The endpoint answers `{ slots }` or `createSuccessResponse(slots)`, and errors
 * as `{ error: "..." }` or `createErrorResponse(...)`.
 *
 * @example
 * ```tsx
 * const { slots, isLoading, error } = useAvailability({
 *   providerId: "provider-uuid",
 *   date: selectedDate,
 *   duration: 30,
 *   timezone: "America/New_York",
 * });
 * ```
 */
export function useAvailability(
  params: UseAvailabilityParams,
): UseAvailabilityReturn {
  // The query string a result belongs to is stored with it, so a render with new
  // params never shows the previous day's slots while the next request starts.
  const [result, setResult] = useState<{
    query: string;
    slots: Slot[];
    error: Error | null;
  } | null>(null);
  const [fetchKey, setFetchKey] = useState(0);

  const { providerId, date, duration, timezone, bufferBefore, bufferAfter, eventTypeId, apiBase = "/api" } = params;

  const refetch = useCallback(() => {
    setFetchKey((k) => k + 1);
  }, []);

  const dateStr = toDateKey(date);
  let query: string | null = null;
  if (dateStr && providerId) {
    const searchParams = new URLSearchParams({
      providerId,
      date: dateStr,
      timezone,
      ...dayBounds(dateStr, timezone),
    });
    if (duration) searchParams.set("duration", String(duration));
    if (bufferBefore) searchParams.set("bufferBefore", String(bufferBefore));
    if (bufferAfter) searchParams.set("bufferAfter", String(bufferAfter));
    if (eventTypeId) searchParams.set("eventTypeId", eventTypeId);
    query = `${apiBase}/slots?${searchParams.toString()}`;
  }

  useEffect(() => {
    if (!query) {
      setResult(null);
      return;
    }

    const controller = new AbortController();
    setResult(null);

    fetch(query, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body: unknown = await res.json().catch(() => null);
          throw new Error(apiErrorMessage(body) || `Failed to fetch slots (${res.status})`);
        }
        return readSlots(await res.json());
      })
      .then((slots) => {
        if (!controller.signal.aborted) {
          setResult({ query, slots, error: null });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setResult({
            query,
            slots: [],
            error: err instanceof Error ? err : new Error(String(err)),
          });
        }
      });

    return () => {
      controller.abort();
    };
  }, [query, fetchKey]);

  const current = query !== null && result?.query === query ? result : null;

  return {
    slots: current?.slots ?? NO_SLOTS,
    isLoading: query !== null && !current,
    error: current?.error ?? null,
    refetch,
  };
}
