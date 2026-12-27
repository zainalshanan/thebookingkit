"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Calendar, dateFnsLocalizer, type View } from "react-big-calendar";
import "react-big-calendar/lib/css/react-big-calendar.css";
import {
  format,
  parse,
  startOfWeek,
  endOfWeek,
  getDay,
  addDays,
  addWeeks,
  addMonths,
  startOfToday,
} from "date-fns";
import { cn } from "../utils/cn.js";
import { BookingStatusBadge, type BookingStatus } from "./booking-status-badge.js";

const locales = { "en-US": {} };

const localizer = dateFnsLocalizer({
  format,
  parse,
  startOfWeek,
  getDay,
  locales,
});

/** A booking record for display in the schedule */
export interface ScheduleBooking {
  id: string;
  title: string;
  customerName: string;
  customerEmail: string;
  startsAt: Date;
  endsAt: Date;
  status: BookingStatus;
  eventTitle: string;
  location?: string;
  questionResponses?: Record<string, string | string[]>;
}

/** Props for the AdminScheduleView component */
export interface AdminScheduleViewProps {
  /** Bookings to display on the calendar */
  bookings: ScheduleBooking[];
  /** Default calendar view */
  defaultView?: View;
  /** Timezone label to display (for UI only; dates should be pre-converted) */
  timezone?: string;
  /** Callback when a booking event is clicked */
  onBookingClick?: (booking: ScheduleBooking) => void;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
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

interface CalendarEvent {
  id: string;
  title: string;
  start: Date;
  end: Date;
  resource: ScheduleBooking;
}

/** Heading for the period on screen, e.g. "Mar 8 – Mar 14, 2026" */
function formatPeriod(view: View, date: Date): string {
  if (view === "month") return format(date, "MMMM yyyy");
  if (view === "day") return format(date, "EEEE, MMM d, yyyy");
  // react-big-calendar's agenda lists the 30 days from the current date
  const [from, to] =
    view === "agenda" ? [date, addDays(date, 30)] : [startOfWeek(date), endOfWeek(date)];
  return `${format(from, "MMM d")} – ${format(to, "MMM d, yyyy")}`;
}

/**
 * Admin schedule view showing all bookings in a weekly/monthly calendar.
 *
 * Uses react-big-calendar with color-coded booking status blocks.
 * Clicking a booking block opens an inline detail popover.
 *
 * @example
 * ```tsx
 * <AdminScheduleView
 *   bookings={providerBookings}
 *   defaultView="week"
 *   onBookingClick={(b) => openDetailModal(b)}
 * />
 * ```
 */
export function AdminScheduleView({
  bookings,
  defaultView = "week",
  timezone,
  onBookingClick,
  className,
  style,
}: AdminScheduleViewProps) {
  const [view, setView] = useState<View>(defaultView);
  const [date, setDate] = useState<Date>(startOfToday());
  // Looked up by ID, so the popover shows live data and closes with its booking
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedBooking =
    selectedId === null ? undefined : bookings.find((b) => b.id === selectedId);

  useEffect(() => {
    if (selectedId === null) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectedId]);

  const events: CalendarEvent[] = useMemo(
    () =>
      bookings.map((b) => ({
        id: b.id,
        title: `${b.customerName} — ${b.eventTitle}`,
        start: b.startsAt,
        end: b.endsAt,
        resource: b,
      })),
    [bookings],
  );

  const handleNavigate = useCallback(
    (direction: "prev" | "next" | "today") => {
      if (direction === "today") {
        setDate(startOfToday());
        return;
      }
      const step = direction === "prev" ? -1 : 1;
      if (view === "day") {
        setDate((d) => addDays(d, step));
      } else if (view === "week" || view === "work_week") {
        setDate((d) => addWeeks(d, step));
      } else {
        setDate((d) => addMonths(d, step));
      }
    },
    [view],
  );

  const handleSelectEvent = useCallback(
    (event: CalendarEvent) => {
      setSelectedId(event.id);
      onBookingClick?.(event.resource);
    },
    [onBookingClick],
  );

  const eventStyleGetter = useCallback((event: CalendarEvent) => {
    const color = STATUS_COLORS[event.resource.status] ?? "#6b7280";
    return {
      style: {
        backgroundColor: color,
        border: "none",
        borderRadius: "4px",
        color: "white",
        fontSize: "12px",
        padding: "2px 6px",
      },
    };
  }, []);

  return (
    <div
      className={cn("tbk-admin-schedule", className)}
      style={style}
    >
      {/* Toolbar */}
      <div className="tbk-schedule-toolbar">
        <div className="tbk-schedule-nav">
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
        <h2 className="tbk-schedule-period">{formatPeriod(view, date)}</h2>
        <div className="tbk-schedule-view-switcher">
          {(["week", "month"] as View[]).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              className={cn(
                "tbk-button-secondary",
                view === v && "tbk-button-active",
              )}
              onClick={() => setView(v)}
            >
              {v.charAt(0).toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>
        {timezone && (
          <span className="tbk-schedule-timezone">{timezone}</span>
        )}
      </div>

      {/* Calendar */}
      <Calendar<CalendarEvent>
        localizer={localizer}
        events={events}
        view={view}
        date={date}
        onView={setView}
        onNavigate={setDate}
        onSelectEvent={handleSelectEvent}
        eventPropGetter={eventStyleGetter}
        toolbar={false}
        style={{ height: 600 }}
      />

      {/* Status legend */}
      <div className="tbk-schedule-legend">
        {(Object.entries(STATUS_COLORS) as [BookingStatus, string][]).map(
          ([status, color]) => (
            <span key={status} className="tbk-legend-item">
              <span
                className="tbk-legend-dot"
                style={{ backgroundColor: color }}
              />
              <span>{status.replace("_", " ")}</span>
            </span>
          ),
        )}
      </div>

      {/* Detail popover */}
      {selectedBooking && (
        <div
          className="tbk-booking-popover"
          role="dialog"
          aria-label="Booking details"
        >
          <button
            type="button"
            className="tbk-popover-close"
            onClick={() => setSelectedId(null)}
            aria-label="Close"
          >
            &times;
          </button>
          <BookingStatusBadge status={selectedBooking.status} />
          <h3>{selectedBooking.eventTitle}</h3>
          <dl className="tbk-detail-list">
            <dt>Customer</dt>
            <dd>{selectedBooking.customerName}</dd>
            <dt>Email</dt>
            <dd>{selectedBooking.customerEmail}</dd>
            <dt>Time</dt>
            <dd>
              {selectedBooking.startsAt.toLocaleTimeString("en-US", {
                hour: "numeric",
                minute: "2-digit",
              })}{" "}
              –{" "}
              {selectedBooking.endsAt.toLocaleTimeString("en-US", {
                hour: "numeric",
                minute: "2-digit",
              })}
            </dd>
            {selectedBooking.location && (
              <>
                <dt>Location</dt>
                <dd>{selectedBooking.location}</dd>
              </>
            )}
          </dl>
          {selectedBooking.questionResponses &&
            Object.keys(selectedBooking.questionResponses).length > 0 && (
              <>
                <h4>Responses</h4>
                <dl className="tbk-detail-list">
                  {Object.entries(selectedBooking.questionResponses).map(
                    ([key, value]) => (
                      <React.Fragment key={key}>
                        <dt>{key}</dt>
                        <dd>{Array.isArray(value) ? value.join(", ") : value}</dd>
                      </React.Fragment>
                    ),
                  )}
                </dl>
              </>
            )}
        </div>
      )}
    </div>
  );
}
