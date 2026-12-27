"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Calendar, dateFnsLocalizer, type View } from "react-big-calendar";
import withDragAndDrop from "react-big-calendar/lib/addons/dragAndDrop";
// The grid behind the built-in day and week views; not in the published types.
// @ts-ignore
import TimeGrid from "react-big-calendar/lib/TimeGrid";
import "react-big-calendar/lib/css/react-big-calendar.css";
import "react-big-calendar/lib/addons/dragAndDrop/styles.css";
import "./kiosk-calendar.css";
import {
  format,
  parse,
  startOfWeek,
  endOfWeek,
  getDay,
  addDays,
  subDays,
  startOfDay,
  startOfToday,
  addMilliseconds,
} from "date-fns";
import { cn } from "../utils/cn.js";
import { formatAmount } from "../utils/currency.js";
import { BookingStatusBadge, type BookingStatus } from "./booking-status-badge.js";

const locales = { "en-US": {} };

const DnDCalendar = withDragAndDrop(Calendar);

/** Statuses that cannot be rescheduled or dragged */
const NON_DRAGGABLE_STATUSES = [
  "completed",
  "cancelled",
  "no_show",
  "rejected",
  "rescheduled",
];

/** Calendar view: one day, three days from the shown date, or a week */
export type KioskCalendarView = "day" | "3day" | "week";

const VIEWS: Array<{ value: KioskCalendarView; label: string; days: number }> = [
  { value: "day", label: "Day", days: 1 },
  { value: "3day", label: "3-Day", days: 3 },
  { value: "week", label: "Week", days: 7 },
];

const threeDays = (date: Date) => [0, 1, 2].map((n) => addDays(startOfDay(date), n));

/** Three-day view, built the way react-big-calendar builds its week view */
function ThreeDayView(props: { date: Date; [prop: string]: unknown }) {
  return (
    <TimeGrid
      {...props}
      range={threeDays(props.date)}
      eventOffset={15}
      scrollToTime={startOfDay(props.date)}
      enableAutoScroll
    />
  );
}
ThreeDayView.range = threeDays;
ThreeDayView.navigate = (date: Date, action: string) =>
  action === "PREV" ? subDays(date, 3) : action === "NEXT" ? addDays(date, 3) : date;
ThreeDayView.title = (date: Date) => dateRangeHeading(date, addDays(date, 2));

const CALENDAR_VIEWS = { day: true, week: true, "3day": ThreeDayView };

/** Fields on event blocks unless `showFields` says otherwise */
const DEFAULT_SHOW_FIELDS = { customerName: true, serviceName: true };

/** A resource (provider/room/equipment) shown as a column in day view */
export interface KioskResource {
  /** Unique identifier */
  id: string | number;
  /** Display label shown in the column header */
  title: string;
  /** Whether this resource is off for the day. Grays the column header and prevents drops. */
  isOff?: boolean;
}

/** A booking/event for the kiosk calendar */
export interface KioskEvent {
  id: string;
  title: string;
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  startsAt: Date;
  endsAt: Date;
  status: BookingStatus;
  serviceName: string;
  source: "online" | "walk_in" | "phone" | "admin";
  notes?: string;
  /** Price in the currency's smallest unit (cents for USD, whole yen for JPY) */
  priceCents?: number;
  /** ISO 4217 currency of `priceCents`. @default "USD" */
  currency?: string;
  location?: string;
  /** Resource ID — determines column placement in day view and filtering in week view */
  resourceId?: string | number;
  /** Whether this is a break/block (not a booking) */
  isBlock?: boolean;
  blockType?: "break" | "personal" | "meeting" | "closed";
}

/** Minimal conflict detail for the onConflictDetected callback */
export interface KioskConflictDetail {
  bookingId: string;
  startsAt: Date;
  endsAt: Date;
  customerName?: string;
  type?: string;
  /** Resource ID for multi-resource conflict filtering */
  resourceId?: string | number;
}

/** Staged reschedule state exposed to parent via callback */
export interface StagedReschedule {
  eventId: string;
  originalStart: Date;
  originalEnd: Date;
  newStart: Date;
  newEnd: Date;
  resourceId?: string | number;
}

/** Color coding mode */
export type KioskColorMode = "status" | "event_type" | "source";

/** Per-resource working-hours entry for slot styling */
export interface KioskScheduleEntry {
  /** Whether the resource is completely off for the day */
  isOff: boolean;
  /** Working hours start in "HH:MM" format */
  startTime: string;
  /** Working hours end in "HH:MM" format */
  endTime: string;
}

/** Props for the KioskCalendar component */
export interface KioskCalendarProps {
  /** Events to display */
  events: KioskEvent[];
  /**
   * Resources (providers, rooms, equipment, etc.) shown as columns.
   *
   * - **Day view**: all resources render as side-by-side columns for one day.
   *   Drag-and-drop between columns reassigns the resource.
   * - **3-day and week view**: a resource picker appears in the toolbar so the
   *   user can view one resource's schedule across those days.
   * - **Solo mode**: omit this prop (or pass a single resource) and the
   *   calendar renders a standard single-column timeline — no picker,
   *   no resource headers.
   */
  resources?: KioskResource[];
  /** Default view: `defaultView` of the kiosk settings */
  defaultView?: KioskCalendarView;
  /** Color coding mode */
  colorMode?: KioskColorMode;
  /**
   * Fields to show on compact event blocks. Customer and service name are shown
   * unless set to `false`, the others only when set to `true`. Takes `fields`
   * from KioskSettingsPanel and `compactFields` from the kiosk settings in core.
   */
  showFields?: {
    customerName?: boolean;
    customerEmail?: boolean;
    customerPhone?: boolean;
    serviceName?: boolean;
    status?: boolean;
    /** Same as `status`, as the kiosk settings call it */
    bookingStatus?: boolean;
    price?: boolean;
    location?: boolean;
    notes?: boolean;
  };
  /**
   * How much of `showFields` fits on a block: `"compact"` at most customer and
   * service name, `"standard"` also the status, `"detailed"` everything.
   * @default "detailed"
   */
  blockDensity?: "compact" | "standard" | "detailed";
  /** Start hour for the time grid (0–23). @default 6 */
  dayStartHour?: number;
  /** End hour for the time grid (1–24, 24 = midnight). @default 22 */
  dayEndHour?: number;
  /** Height of one hour in pixels (controls vertical zoom). @default 48 */
  slotHeight?: number;
  /**
   * First day of the week for the week view grid.
   * 0 = Sunday, 1 = Monday. @default 1
   */
  weekStartsOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  /** Called when a booking is clicked */
  onEventClick?: (event: KioskEvent) => void;
  /** Called when an empty time slot is selected. resourceId is the column's resource in day view. */
  onSlotDoubleClick?: (start: Date, end: Date, resourceId?: string | number) => void;
  /**
   * Called when a booking is dragged to a new time (or a new resource column).
   * `resourceId` is the target resource when dragging between columns in day view.
   * Only used when `rescheduleMode` is `false` (default).
   */
  onEventDrop?: (eventId: string, newStart: Date, newEnd: Date, resourceId?: string | number) => Promise<void>;
  /** Called when a booking is resized */
  onEventResize?: (eventId: string, newStart: Date, newEnd: Date) => Promise<void>;
  /**
   * Custom event style getter. Return a `{ style }` object to override the
   * default status/source color coding for a specific event.
   */
  eventStyleGetter?: (event: KioskEvent) => { style: React.CSSProperties } | undefined;
  /** Allow events to be resized by dragging their bottom edge. @default false */
  resizable?: boolean;
  /** Per-resource schedule map for dimming off-hours slots. Keyed by resource ID. */
  scheduleMap?: Map<string | number, KioskScheduleEntry>;
  /**
   * Controlled date value. When provided the calendar displays this date
   * instead of its own internal state (controlled/uncontrolled pattern).
   */
  date?: Date;
  /**
   * Called whenever the calendar navigates to a new date (prev/next/today
   * buttons or keyboard arrows). When a controlled `date` prop is supplied
   * the parent is responsible for updating the value via this callback.
   */
  onDateChange?: (date: Date) => void;

  // ── Two-Phase Reschedule (WP3) ──

  /**
   * When `true`, drag-and-drop enters a staged confirmation flow instead of
   * calling `onEventDrop` directly. The event visually moves to the new
   * position and a confirmation banner appears. @default false
   */
  rescheduleMode?: boolean;
  /**
   * Called when user drops an event in reschedule mode. The parent may
   * store the staged intent but should NOT commit the change yet.
   */
  onRescheduleStage?: (staged: StagedReschedule) => void;
  /**
   * Called when user confirms the staged reschedule from the banner.
   * Throw to snap the booking back; the error's message is shown.
   */
  onRescheduleConfirm?: (staged: StagedReschedule, force?: boolean) => Promise<void>;
  /** Called when user cancels the staged reschedule */
  onRescheduleCancel?: () => void;

  // ── Conflict Detection (WP4) ──

  /**
   * Called instead of `onRescheduleConfirm` when conflicts are detected.
   * The parent renders a toast/dialog and calls `onForceOverride` or `onCancel`.
   */
  onConflictDetected?: (
    conflicts: KioskConflictDetail[],
    onForceOverride: () => void,
    onCancel: () => void,
  ) => void;
  /**
   * Bookings used for client-side conflict detection before confirming a
   * reschedule. When omitted, conflict checking is skipped (server handles it).
   */
  existingBookings?: KioskConflictDetail[];

  // ── Auto-Refresh (WP5) ──

  /** Auto-refresh interval in milliseconds. 0 = disabled. @default 0 */
  refreshInterval?: number;
  /** Called by the auto-refresh interval. Parent fetches fresh data. */
  onRefresh?: () => Promise<void>;
  /** Called when the calendar's idle state changes. `true` = safe to refresh. */
  onIdleChange?: (isIdle: boolean) => void;

  // ── Mobile (WP3) ──

  /**
   * Force all time slots to be selectable (clickable) regardless of event
   * status. Used for mobile tap-to-slot reschedule. @default false
   */
  forceSelectable?: boolean;

  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

/** Internal event shape used by react-big-calendar */
interface CalendarEvent {
  id: string;
  title: string;
  start: Date;
  end: Date;
  resource: KioskEvent;
  resourceId?: string | number;
}

const STATUS_COLORS: Record<BookingStatus, string> = {
  confirmed: "#15803d",
  pending: "#a16207",
  cancelled: "#6b7280",
  no_show: "#dc2626",
  completed: "#2563eb",
  rejected: "#78716c",
  rescheduled: "#7c3aed",
};

const SOURCE_COLORS: Record<string, string> = {
  online: "#2563eb",
  walk_in: "#b45309",
  phone: "#7c3aed",
  admin: "#64748b",
};

/** Colors for `colorMode="event_type"`, picked per service name */
const SERVICE_COLORS = ["#2563eb", "#15803d", "#b45309", "#7c3aed", "#be185d", "#0f766e", "#4d7c0f"];

/**
 * Full-screen interactive calendar for admin/reception use.
 *
 * Implements the industry-standard two-mode layout used by booking
 * platforms (Vagaro, Fresha, Square Appointments, Boulevard):
 *
 * - **Day view** — all resources as side-by-side columns for one day.
 *   Staff see every provider/room at once and can drag bookings
 *   between columns to reassign resources.
 *
 * - **Week view** — one resource's schedule across 7 days (configurable
 *   start day). A resource picker appears in the toolbar so staff can
 *   switch between providers. This answers "is Dr. Chen free Thursday
 *   afternoon?" without the unreadable N×7 column grid.
 *
 * - **3-day view** — the week view for three days from the shown date.
 *
 * - **Solo mode** — omit the `resources` prop and the calendar renders
 *   a clean single-column timeline for both views. Ideal for solo
 *   practitioners, single-room studios, or equipment scheduling.
 *
 * The view state drives which resources are passed to the underlying
 * react-big-calendar instance: resources are injected only in day view
 * (when more than one exists) and stripped entirely in week view.
 *
 * @example
 * ```tsx
 * // Multi-provider with two-phase reschedule
 * <KioskCalendar
 *   events={bookings}
 *   resources={[
 *     { id: "dr-1", title: "Dr. Chen" },
 *     { id: "dr-2", title: "Dr. Patel", isOff: true },
 *   ]}
 *   defaultView="day"
 *   colorMode="status"
 *   rescheduleMode
 *   onRescheduleConfirm={async (staged) => {
 *     await rescheduleBooking(staged.eventId, staged.newStart, staged.newEnd);
 *   }}
 *   refreshInterval={30000}
 *   onRefresh={async () => { refetchBookings(); }}
 * />
 * ```
 */
export function KioskCalendar({
  events,
  resources,
  defaultView = "day",
  colorMode = "status",
  showFields = DEFAULT_SHOW_FIELDS,
  blockDensity = "detailed",
  dayStartHour = 6,
  dayEndHour = 22,
  slotHeight = 48,
  weekStartsOn = 1,
  onEventClick,
  onSlotDoubleClick,
  onEventDrop,
  onEventResize,
  eventStyleGetter: customStyleGetter,
  resizable = false,
  scheduleMap,
  date: controlledDate,
  onDateChange,
  rescheduleMode = false,
  onRescheduleStage,
  onRescheduleConfirm,
  onRescheduleCancel,
  onConflictDetected,
  existingBookings,
  refreshInterval = 0,
  onRefresh,
  onIdleChange,
  forceSelectable = false,
  className,
  style,
}: KioskCalendarProps) {
  const [view, setView] = useState<KioskCalendarView>(defaultView);
  const viewDays = VIEWS.find((v) => v.value === view)?.days ?? 1;
  const [internalDate, setInternalDate] = useState<Date>(startOfToday());

  // When a controlled date is provided use it; otherwise fall back to internal state.
  const date = controlledDate ?? internalDate;

  // Stable ref for onDateChange to avoid stale closures in effects.
  const onDateChangeRef = useRef(onDateChange);
  useEffect(() => { onDateChangeRef.current = onDateChange; }, [onDateChange]);

  // Helper: update date via internal state and notify parent if a callback was given.
  // Reads the current date from a ref to avoid depending on `date` (prevents stale
  // closures). The parent is not notified from inside a state updater: React may
  // run those twice, and during rendering.
  const dateRef = useRef(date);
  useEffect(() => { dateRef.current = date; }, [date]);
  const isControlled = controlledDate !== undefined;
  const setDate = useCallback((updater: Date | ((prev: Date) => Date)) => {
    const next = typeof updater === "function" ? updater(dateRef.current) : updater;
    if (!isControlled) {
      dateRef.current = next;
      setInternalDate(next);
    }
    onDateChangeRef.current?.(next);
  }, [isControlled]);

  // Looked up by ID, so the popover shows live data and closes with its event
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const selectedEvent =
    selectedEventId === null ? undefined : events.find((e) => e.id === selectedEventId);

  // ── Two-Phase Reschedule State (WP3) ──
  const [stagedReschedule, setStagedReschedule] = useState<StagedReschedule | null>(null);
  const [isConfirming, setIsConfirming] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // Refs besides the state, because a conflict dialog may hold on to its
  // callbacks long after the move was cancelled or replaced.
  const stagedRef = useRef<StagedReschedule | null>(null);
  const confirmingRef = useRef(false);
  const stage = useCallback((staged: StagedReschedule | null) => {
    stagedRef.current = staged;
    setStagedReschedule(staged);
  }, []);

  // ── Stale-Response Guard (WP5) ──
  const refreshSeqRef = useRef(0);

  // Whether there are multiple resources (enables column layout in day view
  // and the resource picker in week view).
  const hasMultipleResources = resources && resources.length > 1;

  // Build a set of off-resource IDs for drag prevention (WP8)
  const offResourceIds = useMemo(() => {
    const ids = new Set<string | number>();
    if (resources) {
      for (const r of resources) {
        if (r.isOff) ids.add(r.id);
      }
    }
    if (scheduleMap) {
      for (const [id, entry] of scheduleMap) {
        if (entry.isOff) ids.add(id);
      }
    }
    return ids;
  }, [resources, scheduleMap]);

  // Week-view resource selection: the first resource until one is picked, and
  // again when the picked one disappears.
  const [pickedResourceId, setSelectedResourceId] = useState<string | number>();
  const selectedResourceId = resources?.some((r) => r.id === pickedResourceId)
    ? pickedResourceId
    : resources?.[0]?.id;
  const calendarRef = useRef<HTMLDivElement>(null);

  const localizer = useMemo(
    () =>
      dateFnsLocalizer({
        format,
        parse,
        startOfWeek: (d: Date) => startOfWeek(d, { weekStartsOn }),
        getDay,
        locales,
      }),
    [weekStartsOn],
  );

  // Unusable hours (NaN from an empty setting, end before start) would crash the
  // grid, and an end at midnight would count as 00:00 of the same day.
  const startHour = dayStartHour >= 0 && dayStartHour <= 23 ? Math.floor(dayStartHour) : 6;
  const endHour =
    Math.floor(dayEndHour) > startHour ? Math.min(24, Math.floor(dayEndHour)) : 24;

  // Auto-scroll to current time indicator on mount.
  useEffect(() => {
    const scrollTarget = calendarRef.current?.querySelector(
      ".rbc-current-time-indicator",
    );
    scrollTarget?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  // ── Idle State (WP5) ──
  const isIdle = !selectedEvent && !stagedReschedule && !isConfirming;
  const prevIdleRef = useRef(isIdle);
  useEffect(() => {
    if (prevIdleRef.current !== isIdle) {
      prevIdleRef.current = isIdle;
      onIdleChange?.(isIdle);
    }
  }, [isIdle, onIdleChange]);

  // ── Auto-Refresh (WP5) ──
  // Store onRefresh in a ref to avoid resetting the interval when
  // the parent passes an un-memoized inline callback.
  const onRefreshRef = useRef(onRefresh);
  useEffect(() => { onRefreshRef.current = onRefresh; }, [onRefresh]);

  useEffect(() => {
    if (!refreshInterval || refreshInterval <= 0) return;

    const id = setInterval(async () => {
      // Skip if admin is mid-action or no handler
      if (!prevIdleRef.current || !onRefreshRef.current) return;

      const seq = ++refreshSeqRef.current;
      try {
        await onRefreshRef.current();
        // Discard if a newer refresh has started
        if (seq !== refreshSeqRef.current) return;
      } catch {
        // Swallow refresh errors silently
      }
    }, refreshInterval);

    return () => clearInterval(id);
  }, [refreshInterval]);

  // ── Reschedule Cancel Handler (defined early for keyboard/event click refs) ──
  const handleRescheduleCancel = useCallback(() => {
    // Too late once the move is on its way to the server
    if (confirmingRef.current) return;
    stage(null);
    onRescheduleCancel?.();
  }, [onRescheduleCancel, stage]);

  // Clear staged reschedule if the source event disappears (e.g., from auto-refresh).
  useEffect(() => {
    if (stagedReschedule && !events.find((e) => e.id === stagedReschedule.eventId)) {
      stage(null);
    }
  }, [events, stagedReschedule, stage]);

  // Keyboard navigation.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (stagedReschedule) {
          handleRescheduleCancel();
          return;
        }
        setSelectedEventId(null);
        return;
      }
      // Arrow keys belong to the field being edited, or to the browser (Alt+Left)
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || isEditable(e.target)) return;
      if (e.key === "ArrowLeft") {
        setDate((d) => subDays(d, viewDays));
        return;
      }
      if (e.key === "ArrowRight") {
        setDate((d) => addDays(d, viewDays));
        return;
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [viewDays, stagedReschedule, handleRescheduleCancel, setDate]);

  // In 3-day and week view with multiple resources, filter to the selected resource.
  // In day view, show all events (resource columns handle placement).
  // In solo mode (0–1 resources), show all events unfiltered.
  const calendarEvents: CalendarEvent[] = useMemo(() => {
    const sourceEvents =
      view !== "day" && hasMultipleResources
        ? events.filter((evt) => evt.resourceId === selectedResourceId)
        : events;

    return sourceEvents.map((evt) => {
      // If this event has a staged reschedule, show it at the new position
      const isStaged = stagedReschedule?.eventId === evt.id;
      return {
        id: evt.id,
        title: buildTitle(evt, showFields, blockDensity),
        start: isStaged ? stagedReschedule!.newStart : evt.startsAt,
        end: isStaged ? stagedReschedule!.newEnd : evt.endsAt,
        resource: evt,
        resourceId: isStaged ? (stagedReschedule!.resourceId ?? evt.resourceId) : evt.resourceId,
      };
    });
  }, [events, showFields, blockDensity, view, selectedResourceId, hasMultipleResources, stagedReschedule]);

  // Resources are only passed to react-big-calendar in day view when there
  // are multiple. In week view (or solo mode) we pass nothing, so RBC
  // renders a clean day/7-day grid without resource sub-columns.
  const activeResources = useMemo(
    () => (view === "day" && hasMultipleResources ? resources : undefined),
    [view, resources, hasMultipleResources],
  );

  // ── Custom ResourceHeader (WP8) ──
  const ResourceHeader = useCallback(
    ({ label, resource }: { label: string; resource: KioskResource }) => {
      const isResourceOff = resource?.isOff || offResourceIds.has(resource?.id);
      return (
        <span className={isResourceOff ? "tbk-resource-header-off" : undefined}>
          {label}
          {isResourceOff && <span className="tbk-day-off-badge">Day Off</span>}
        </span>
      );
    },
    [offResourceIds],
  );

  const handleSelectEvent = useCallback(
    (event: CalendarEvent) => {
      // Clicking an event while in reschedule mode cancels the reschedule
      if (stagedReschedule) {
        handleRescheduleCancel();
        return;
      }
      setSelectedEventId(event.id);
      onEventClick?.(event.resource);
    },
    [onEventClick, stagedReschedule, handleRescheduleCancel],
  );

  const handleSelectSlot = useCallback(
    ({ start, end, resourceId }: { start: Date; end: Date; resourceId?: string | number }) => {
      // In day view, resourceId comes from the clicked column.
      // In week view, resources aren't passed to RBC so resourceId is undefined —
      // fall back to the currently selected resource from the picker.
      const resolvedResourceId = resourceId ?? (view !== "day" ? selectedResourceId : undefined);
      onSlotDoubleClick?.(start, end, resolvedResourceId);
    },
    [onSlotDoubleClick, view, selectedResourceId],
  );

  // ── Reschedule Confirm Handler (WP3 + WP4) ──
  const handleRescheduleConfirm = useCallback(
    async (force = false, staged = stagedReschedule) => {
      if (!staged || staged !== stagedRef.current) return;
      if (!onRescheduleConfirm || confirmingRef.current) return;

      // WP4: Client-side conflict detection before confirming
      if (!force && existingBookings && existingBookings.length > 0 && onConflictDetected) {
        const ns = staged.newStart.getTime();
        const ne = staged.newEnd.getTime();
        const targetResource = staged.resourceId;
        const conflicts = existingBookings.filter((b) => {
          if (b.bookingId === staged.eventId) return false;
          // In multi-resource mode, only check bookings on the same resource
          if (
            targetResource !== undefined &&
            b.resourceId !== undefined &&
            b.resourceId !== targetResource
          ) {
            return false;
          }
          const bs = b.startsAt.getTime();
          const be = b.endsAt.getTime();
          return ns < be && ne > bs;
        });
        if (conflicts.length > 0) {
          onConflictDetected(
            conflicts,
            () => handleRescheduleConfirm(true, staged),
            () => {
              if (stagedRef.current === staged) handleRescheduleCancel();
            },
          );
          return;
        }
      }

      confirmingRef.current = true;
      setIsConfirming(true);
      try {
        await onRescheduleConfirm(staged, force);
      } catch (err) {
        setActionError(errorMessage(err));
      } finally {
        // On error this snaps the booking back to its original position
        stage(null);
        confirmingRef.current = false;
        setIsConfirming(false);
      }
    },
    [stagedReschedule, onRescheduleConfirm, existingBookings, onConflictDetected, handleRescheduleCancel, stage],
  );

  const handleEventDrop = useCallback(
    async ({
      event,
      start,
      end,
      resourceId,
    }: {
      event: any;
      start: Date | string;
      end: Date | string;
      resourceId?: string | number;
      isAllDay?: boolean;
    }) => {
      if (confirmingRef.current) return;
      const s = typeof start === "string" ? new Date(start) : start;
      const originalEvent: KioskEvent = event.resource;
      setActionError(null);

      // WP8: Prevent drops on off-resource columns
      if (resourceId !== undefined && offResourceIds.has(resourceId)) return;

      // WP3: Duration-preserving logic — preserve original booking duration
      const originalDuration = originalEvent.endsAt.getTime() - originalEvent.startsAt.getTime();
      const newEnd = addMilliseconds(s, originalDuration);

      if (rescheduleMode) {
        // Two-phase: stage for confirmation instead of immediate commit.
        // Week view has no columns, so the booking stays with its resource.
        const targetResourceId = resourceId ?? originalEvent.resourceId;
        const staged: StagedReschedule = {
          eventId: event.id,
          originalStart: originalEvent.startsAt,
          originalEnd: originalEvent.endsAt,
          newStart: s,
          newEnd,
          resourceId: targetResourceId,
        };

        // No-op check: skip if same time and same resource
        if (
          s.getTime() === originalEvent.startsAt.getTime() &&
          targetResourceId === originalEvent.resourceId
        ) {
          return;
        }

        stage(staged);
        setSelectedEventId(null);
        onRescheduleStage?.(staged);
        return;
      }

      // Legacy mode: immediate commit via onEventDrop
      if (!onEventDrop) return;
      const e = typeof end === "string" ? new Date(end) : end;
      try {
        await onEventDrop(event.id, s, e, resourceId);
      } catch (err) {
        setActionError(errorMessage(err));
      }
    },
    [onEventDrop, rescheduleMode, onRescheduleStage, offResourceIds, stage],
  );

  const handleEventResize = useCallback(
    async ({
      event,
      start,
      end,
    }: {
      event: any;
      start: Date | string;
      end: Date | string;
    }) => {
      if (!onEventResize) return;
      const s = typeof start === "string" ? new Date(start) : start;
      const e = typeof end === "string" ? new Date(end) : end;
      setActionError(null);
      try {
        await onEventResize(event.id, s, e);
      } catch (err) {
        setActionError(errorMessage(err));
      }
    },
    [onEventResize],
  );

  const slotPropGetter = useCallback(
    (slotDate: Date, resourceId?: string | number) => {
      const baseClass = "tbk-kiosk-slot";
      const timeStr = format(slotDate, "h:mm a");

      const props: Record<string, any> = {
        className: baseClass,
        "data-time": timeStr,
      };

      if (!scheduleMap || resourceId === undefined) return props;

      const schedule = scheduleMap.get(resourceId);
      if (!schedule) return props;

      if (schedule.isOff) {
        props.className = cn(baseClass, "tbk-slot-off");
        return props;
      }

      const toHours = (t: string) => {
        const [h, m] = t.split(":").map(Number);
        return h + m / 60;
      };

      const slotHour = slotDate.getHours() + slotDate.getMinutes() / 60;
      const start = toHours(schedule.startTime);
      const end = toHours(schedule.endTime);

      if (slotHour < start || slotHour >= end) {
        props.className = cn(baseClass, "tbk-slot-off");
      }

      return props;
    },
    [scheduleMap],
  );

  const defaultEventStyleGetter = useCallback(
    (event: CalendarEvent) => {
      const evt = event.resource;

      // Let the consumer override if they provided a custom getter.
      if (customStyleGetter) {
        const custom = customStyleGetter(evt);
        if (custom) return custom;
      }

      // Block/break styling
      if (evt.isBlock) {
        return {
          style: {
            backgroundColor: "var(--tbk-block-bg, #f1f5f9)",
            border: "2px dashed var(--tbk-block-border, #94a3b8)",
            color: "var(--tbk-block-text, #475569)",
            fontSize: "12px",
            padding: "2px 6px",
            opacity: 0.85,
          },
          className: "tbk-block-event",
        };
      }

      // Walk-in styling (dashed border to distinguish from scheduled)
      if (evt.source === "walk_in") {
        const color =
          colorMode === "source"
            ? SOURCE_COLORS.walk_in
            : getEventColor(evt, colorMode);
        return {
          style: {
            backgroundColor: color,
            border: "2px dashed rgba(255,255,255,0.4)",
            borderRadius: "4px",
            color: "white",
            fontSize: "12px",
            padding: "2px 6px",
          },
        };
      }

      // Regular booking
      const color = getEventColor(evt, colorMode);
      const isDraggable = !NON_DRAGGABLE_STATUSES.includes(evt.status);

      return {
        style: {
          backgroundColor: color,
          border: "none",
          borderRadius: "4px",
          color: "white",
          fontSize: "12px",
          padding: "2px 6px",
          cursor: isDraggable ? "grab" : "default",
          opacity: NON_DRAGGABLE_STATUSES.includes(evt.status) ? 0.45 : 1,
        },
      };
    },
    [colorMode, customStyleGetter],
  );

  const handleNavigate = (direction: "prev" | "next" | "today") => {
    if (direction === "today") {
      setDate(startOfToday());
    } else if (direction === "prev") {
      setDate((d) => subDays(d, viewDays));
    } else {
      setDate((d) => addDays(d, viewDays));
    }
  };

  // Heading text: single date for day view, the range for the others.
  const dateHeading =
    view === "week"
      ? dateRangeHeading(startOfWeek(date, { weekStartsOn }), endOfWeek(date, { weekStartsOn }))
      : view === "3day"
        ? dateRangeHeading(date, addDays(date, 2))
        : format(date, "EEEE, MMM d, yyyy");

  // Staged reschedule banner text
  const bannerEvent = stagedReschedule
    ? events.find((e) => e.id === stagedReschedule.eventId)
    : null;

  return (
    <div
      ref={calendarRef}
      className={cn("tbk-kiosk-calendar", `tbk-view-${view}`, className)}
      style={{ "--tbk-slot-height": `${slotHeight}px`, ...style } as React.CSSProperties}
    >
      {actionError && (
        <div className="tbk-alert tbk-alert-error" role="alert">
          <span>{actionError}</span>{" "}
          <button
            type="button"
            className="tbk-button-secondary"
            onClick={() => setActionError(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ── Reschedule Confirmation Banner (WP3) ── */}
      {stagedReschedule && bannerEvent && (
        <div className="tbk-reschedule-banner" role="alert">
          <span>
            Move <strong>{bannerEvent.customerName}</strong> from{" "}
            {formatTime(stagedReschedule.originalStart)} to{" "}
            {formatTime(stagedReschedule.newStart)}
            {stagedReschedule.resourceId !== undefined &&
              stagedReschedule.resourceId !== bannerEvent.resourceId &&
              ` (${resources?.find((r) => r.id === stagedReschedule.resourceId)?.title ?? "new resource"})`}
            ?
          </span>
          <div className="tbk-reschedule-banner-actions">
            <button
              type="button"
              className="tbk-reschedule-confirm"
              onClick={() => handleRescheduleConfirm()}
              disabled={isConfirming}
            >
              {isConfirming ? "Moving..." : "Confirm"}
            </button>
            <button
              type="button"
              className="tbk-reschedule-cancel"
              onClick={handleRescheduleCancel}
              disabled={isConfirming}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* ── Toolbar ── */}
      <div className="tbk-kiosk-toolbar">
        {/* Left: navigation */}
        <div className="tbk-kiosk-nav">
          <button
            type="button"
            className="tbk-button-secondary"
            onClick={() => handleNavigate("prev")}
            aria-label="Previous"
          >
            &lsaquo;
          </button>
          <button
            type="button"
            className="tbk-button-secondary"
            onClick={() => handleNavigate("today")}
          >
            Today
          </button>
          <button
            type="button"
            className="tbk-button-secondary"
            onClick={() => handleNavigate("next")}
            aria-label="Next"
          >
            &rsaquo;
          </button>
        </div>

        {/* Centre: date heading + week-view resource picker */}
        <div className="tbk-kiosk-centre">
          <h2 className="tbk-kiosk-date">{dateHeading}</h2>

          {/*
           * Resource picker: only rendered outside day view when multiple
           * resources exist. In day view the resource columns are already
           * visible, so a picker would be redundant. In solo mode there
           * is nothing to pick.
           */}
          {view !== "day" && hasMultipleResources && (
            <div className="tbk-resource-picker" role="tablist">
              {resources!.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  role="tab"
                  aria-selected={selectedResourceId === r.id}
                  className={cn(
                    "tbk-resource-pill",
                    selectedResourceId === r.id && "tbk-resource-pill-active",
                  )}
                  onClick={() => setSelectedResourceId(r.id)}
                >
                  {r.title}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: view switcher */}
        <div className="tbk-kiosk-view-switcher">
          {VIEWS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              className={cn(
                "tbk-button-secondary",
                view === value && "tbk-button-active",
              )}
              onClick={() => setView(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* ── Calendar ── */}
      <DnDCalendar
        localizer={localizer}
        events={calendarEvents}
        views={CALENDAR_VIEWS as any}
        view={view as View}
        date={date}
        onView={setView as any}
        onNavigate={setDate}
        onSelectEvent={handleSelectEvent as any}
        onSelectSlot={handleSelectSlot as any}
        eventPropGetter={defaultEventStyleGetter as any}
        slotPropGetter={slotPropGetter as any}
        toolbar={false}
        selectable
        step={15}
        timeslots={4}
        min={new Date(1970, 0, 1, startHour, 0, 0)}
        max={
          endHour === 24
            ? new Date(1970, 0, 1, 23, 59, 59)
            : new Date(1970, 0, 1, endHour, 0, 0)
        }
        style={{ height: "calc(100vh - 156px)" }}
        onEventDrop={handleEventDrop as any}
        onEventResize={handleEventResize as any}
        resizable={resizable}
        draggableAccessor={(event: any) => {
          const evt: KioskEvent = event.resource;
          // Non-draggable statuses
          if (NON_DRAGGABLE_STATUSES.includes(evt.status)) return false;
          // WP8: Prevent dragging events on off-resource columns
          if (evt.resourceId !== undefined && offResourceIds.has(evt.resourceId)) return false;
          return true;
        }}
        // Resources are injected only in day view with multiple resources.
        // In week view this is undefined → clean 7-day grid.
        {...(activeResources
          ? {
              resources: activeResources,
              resourceIdAccessor: "id" as any,
              resourceTitleAccessor: "title" as any,
            }
          : {})}
        components={{
          ...(activeResources
            ? { resourceHeader: ResourceHeader as any }
            : {}),
        }}
      />

      {/* ── Event Detail Popover ── */}
      {selectedEvent && (
        <div
          className="tbk-kiosk-popover"
          role="dialog"
          aria-label="Event details"
        >
          <button
            type="button"
            className="tbk-popover-close"
            onClick={() => setSelectedEventId(null)}
            aria-label="Close"
          >
            &times;
          </button>

          {selectedEvent.isBlock ? (
            <>
              <h3>{selectedEvent.title}</h3>
              <p className="tbk-kiosk-popover-type">
                {selectedEvent.blockType ?? "Block"}
              </p>
              <dl className="tbk-detail-list">
                <dt>Time</dt>
                <dd>
                  {formatTime(selectedEvent.startsAt)} &ndash;{" "}
                  {formatTime(selectedEvent.endsAt)}
                </dd>
              </dl>
            </>
          ) : (
            <>
              <BookingStatusBadge status={selectedEvent.status} />
              <h3 style={{ marginTop: "8px", marginBottom: "4px" }}>
                {selectedEvent.serviceName}
              </h3>
              <dl className="tbk-detail-list">
                <dt>Customer</dt>
                <dd>{selectedEvent.customerName}</dd>
                {selectedEvent.customerEmail && (
                  <>
                    <dt>Email</dt>
                    <dd>{selectedEvent.customerEmail}</dd>
                  </>
                )}
                {selectedEvent.customerPhone && (
                  <>
                    <dt>Phone</dt>
                    <dd>{selectedEvent.customerPhone}</dd>
                  </>
                )}
                <dt>Time</dt>
                <dd>
                  {formatTime(selectedEvent.startsAt)} &ndash;{" "}
                  {formatTime(selectedEvent.endsAt)}
                </dd>
                <dt>Source</dt>
                <dd>{selectedEvent.source.replace("_", " ")}</dd>
                {selectedEvent.priceCents != null &&
                  selectedEvent.priceCents > 0 && (
                    <>
                      <dt>Price</dt>
                      <dd>{formatAmount(selectedEvent.priceCents, selectedEvent.currency ?? "USD")}</dd>
                    </>
                  )}
                {selectedEvent.location && (
                  <>
                    <dt>Location</dt>
                    <dd>{selectedEvent.location}</dd>
                  </>
                )}
                {selectedEvent.notes && (
                  <>
                    <dt>Notes</dt>
                    <dd>{selectedEvent.notes}</dd>
                  </>
                )}
              </dl>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildTitle(
  event: KioskEvent,
  fields: KioskCalendarProps["showFields"],
  density: KioskCalendarProps["blockDensity"],
): string {
  if (event.isBlock) return event.title;
  const parts: string[] = [];
  if (fields?.customerName !== false) parts.push(event.customerName);
  if (fields?.serviceName !== false) parts.push(event.serviceName);
  if (density !== "compact" && (fields?.status ?? fields?.bookingStatus)) {
    parts.push(statusLabel(event.status));
  }
  if (density === "detailed") {
    if (fields?.customerEmail && event.customerEmail) parts.push(event.customerEmail);
    if (fields?.customerPhone && event.customerPhone) parts.push(event.customerPhone);
    if (fields?.price && event.priceCents) {
      parts.push(formatAmount(event.priceCents, event.currency ?? "USD"));
    }
    if (fields?.location && event.location) parts.push(event.location);
    if (fields?.notes && event.notes) parts.push(event.notes);
  }
  return parts.join(" — ") || event.title;
}

function getEventColor(event: KioskEvent, mode: KioskColorMode): string {
  if (mode === "source") return SOURCE_COLORS[event.source] ?? "#6b7280";
  if (mode === "event_type") {
    let hash = 0;
    for (const char of event.serviceName) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return SERVICE_COLORS[hash % SERVICE_COLORS.length];
  }
  return STATUS_COLORS[event.status] ?? "#6b7280";
}

/** "Mar 9 – Mar 11, 2026" */
function dateRangeHeading(first: Date, last: Date): string {
  return `${format(first, "MMM d")} – ${format(last, "MMM d, yyyy")}`;
}

/** "no_show" -> "No Show" */
function statusLabel(status: string): string {
  return status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Whether a key press on this element edits it instead of navigating the calendar */
function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("input, textarea, select, [contenteditable]") !== null
  );
}

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "The booking could not be moved.";
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}
