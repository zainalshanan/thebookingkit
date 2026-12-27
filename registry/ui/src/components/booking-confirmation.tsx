"use client";

import React, { useRef, useState } from "react";
import type { Slot } from "@thebookingkit/core";
import type { BookingFormData } from "./booking-questions.js";
import { cn } from "../utils/cn.js";

/** Props for the BookingConfirmation component */
export interface BookingConfirmationProps {
  /** Event type title */
  eventTitle: string;
  /** Event type duration in minutes */
  duration: number;
  /** Provider's display name */
  providerName: string;
  /** Location description */
  location?: string;
  /** The selected time slot */
  slot: Slot;
  /** Customer's timezone */
  timezone: string;
  /** Customer's form data (name, email, responses) */
  formData: BookingFormData;
  /** Callback to create the booking */
  onConfirm: () => Promise<{ bookingId: string } | void>;
  /** Callback to go back and change selection */
  onBack?: () => void;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

/** Booking result state */
type BookingState =
  | { status: "idle" }
  | { status: "submitting" }
  | { status: "success"; bookingId?: string }
  | { status: "conflict" }
  | { status: "error"; message: string };

/**
 * Booking confirmation summary view.
 *
 * Displays all booking details for review before the customer confirms.
 * Handles success, conflict, and error states.
 *
 * @example
 * ```tsx
 * <BookingConfirmation
 *   eventTitle="30-Minute Consultation"
 *   duration={30}
 *   providerName="Alice Johnson"
 *   slot={selectedSlot}
 *   timezone="America/New_York"
 *   formData={customerData}
 *   onConfirm={handleConfirm}
 * />
 * ```
 */
export function BookingConfirmation(props: BookingConfirmationProps) {
  // A conflict or error belongs to the slot it happened on: start over when the
  // customer comes back with another one.
  return <ConfirmationForSlot key={props.slot.startTime} {...props} />;
}

function ConfirmationForSlot({
  eventTitle,
  duration,
  providerName,
  location,
  slot,
  timezone,
  formData,
  onConfirm,
  onBack,
  className,
  style,
}: BookingConfirmationProps) {
  const [state, setState] = useState<BookingState>({ status: "idle" });
  const inFlight = useRef(false);

  const handleConfirm = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setState({ status: "submitting" });
    try {
      const result = await onConfirm();
      setState({
        status: "success",
        bookingId: result?.bookingId,
      });
    } catch (error) {
      if (isConflict(error)) {
        setState({ status: "conflict" });
      } else {
        setState({
          status: "error",
          message:
            error instanceof Error && error.message
              ? error.message
              : "An unexpected error occurred",
        });
      }
    } finally {
      inFlight.current = false;
    }
  };

  if (state.status === "success") {
    return (
      <div className={cn("tbk-booking-confirmation tbk-success", className)} style={style}>
        <div className="tbk-success-icon" aria-hidden="true">
          &#10003;
        </div>
        <h2>Booking Confirmed!</h2>
        <p role="status">Your booking has been confirmed.</p>
        <dl className="tbk-confirmation-details">
          {state.bookingId && (
            <>
              <dt>Booking ID</dt>
              <dd>{state.bookingId}</dd>
            </>
          )}
          <dt>Event</dt>
          <dd>{eventTitle}</dd>
          <dt>Date &amp; Time</dt>
          <dd>{formatSlotDisplay(slot, timezone)}</dd>
          <dt>Duration</dt>
          <dd>{duration} minutes</dd>
        </dl>
      </div>
    );
  }

  return (
    <div className={cn("tbk-booking-confirmation", className)} style={style}>
      <h2>Confirm Your Booking</h2>

      <dl className="tbk-confirmation-details">
        <dt>Service</dt>
        <dd>{eventTitle}</dd>
        <dt>Provider</dt>
        <dd>{providerName}</dd>
        <dt>Date &amp; Time</dt>
        <dd>{formatSlotDisplay(slot, timezone)}</dd>
        <dt>Duration</dt>
        <dd>{duration} minutes</dd>
        {location && (
          <>
            <dt>Location</dt>
            <dd>{location}</dd>
          </>
        )}
        <dt>Name</dt>
        <dd>{formData.name}</dd>
        <dt>Email</dt>
        <dd>{formData.email}</dd>
        {formData.phone && (
          <>
            <dt>Phone</dt>
            <dd>{formData.phone}</dd>
          </>
        )}
      </dl>

      {Object.keys(formData.responses).length > 0 && (
        <div className="tbk-responses-review">
          <h3>Your Responses</h3>
          <dl>
            {Object.entries(formData.responses).map(([key, value]) => (
              <React.Fragment key={key}>
                <dt>{key}</dt>
                <dd>{Array.isArray(value) ? value.join(", ") : value}</dd>
              </React.Fragment>
            ))}
          </dl>
        </div>
      )}

      {state.status === "conflict" && (
        <div className="tbk-alert tbk-alert-warning" role="alert">
          <p>This time slot is no longer available. Please select a different time.</p>
          {onBack && (
            <button
              type="button"
              className="tbk-button-secondary"
              onClick={onBack}
            >
              Choose Another Time
            </button>
          )}
        </div>
      )}

      {state.status === "error" && (
        <div className="tbk-alert tbk-alert-error" role="alert">
          <p>{state.message}</p>
          <button
            type="button"
            className="tbk-button-secondary"
            onClick={handleConfirm}
          >
            Try Again
          </button>
        </div>
      )}

      <div className="tbk-confirmation-actions">
        {onBack && state.status !== "conflict" && (
          <button
            type="button"
            className="tbk-button-secondary"
            onClick={onBack}
            disabled={state.status === "submitting"}
          >
            Back
          </button>
        )}
        {state.status !== "conflict" && (
          <button
            type="button"
            className="tbk-button-primary"
            onClick={handleConfirm}
            disabled={state.status === "submitting"}
          >
            {state.status === "submitting" ? "Confirming..." : "Confirm Booking"}
          </button>
        )}
      </div>
    </div>
  );
}

/** Whether an error means that someone else took the slot */
function isConflict(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ((error as { code?: unknown }).code === "BOOKING_CONFLICT") return true;
  return /conflict|no longer available/i.test(error.message);
}

function formatSlotDisplay(slot: Slot, timezone: string): string {
  const date = new Date(slot.startTime);
  const dateStr = date.toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: timezone,
  });

  // Same source and timezone as the date: `localStart` belongs to the timezone
  // the slots were requested in, which may not be the one shown here.
  const timeStr = date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  });

  return `${dateStr} at ${timeStr} (${timezone})`;
}
