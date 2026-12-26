"use client";

import React, { useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import { cn } from "../utils/cn.js";

/** An event type option for the selector */
export interface EventTypeOption {
  id: string;
  title: string;
  durationMinutes: number;
}

/** Values submitted by the manual booking form */
export interface ManualBookingFormValues {
  eventTypeId: string;
  /** ISO date string YYYY-MM-DD */
  date: string;
  /** Time in HH:MM (24h) */
  startTime: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  notes?: string;
}

/** Props for the ManualBookingForm component */
export interface ManualBookingFormProps {
  /** Available event types to book */
  eventTypes: EventTypeOption[];
  /** Called when form is submitted and validation passes */
  onSubmit: (values: ManualBookingFormValues) => Promise<void>;
  /** Called when form is cancelled */
  onCancel?: () => void;
  /** Prepopulated values */
  defaultValues?: Partial<ManualBookingFormValues>;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

/**
 * Manual booking creation form for providers to book walk-in or phone appointments.
 *
 * Creates bookings with `confirmed` status directly, bypassing the customer-facing
 * booking flow. Validates against the selected event type's duration.
 *
 * @example
 * ```tsx
 * <ManualBookingForm
 *   eventTypes={myEventTypes}
 *   onSubmit={async (values) => {
 *     await api.createManualBooking(values);
 *     toast.success("Booking created!");
 *   }}
 * />
 * ```
 */
export function ManualBookingForm({
  eventTypes,
  onSubmit,
  onCancel,
  defaultValues,
  className,
  style,
}: ManualBookingFormProps) {
  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    formState: { errors, isSubmitting },
    setError,
  } = useForm<ManualBookingFormValues>({
    defaultValues: {
      eventTypeId: eventTypes[0]?.id ?? "",
      ...defaultValues,
    },
  });

  // Follow changed prefilled values (e.g. another slot was clicked while the
  // form is open) without touching the fields that did not change.
  const appliedDefaults = useRef(defaultValues);
  useEffect(() => {
    const previous = appliedDefaults.current;
    appliedDefaults.current = defaultValues;
    for (const key of Object.keys(defaultValues ?? {}) as (keyof ManualBookingFormValues)[]) {
      const value = defaultValues?.[key];
      if (value !== undefined && value !== previous?.[key]) setValue(key, value);
    }
  }, [defaultValues, setValue]);

  // The form's own defaults are read once, which is too early when the services
  // are still loading on the first render.
  useEffect(() => {
    if (eventTypes.length > 0 && !getValues("eventTypeId")) {
      setValue("eventTypeId", eventTypes[0].id);
    }
  }, [eventTypes, getValues, setValue]);

  const handleFormSubmit = async (values: ManualBookingFormValues) => {
    try {
      await onSubmit(values);
    } catch (err) {
      setError("root", {
        message: err instanceof Error ? err.message : "Failed to create booking.",
      });
    }
  };

  return (
    <form
      className={cn("tbk-manual-booking-form", className)}
      style={style}
      onSubmit={handleSubmit(handleFormSubmit)}
      noValidate
    >
      <h2 className="tbk-form-title">New Booking</h2>

      {/* Event Type */}
      <div className="tbk-field">
        <label htmlFor="mb-event-type" className="tbk-label">
          Service <span aria-hidden="true">*</span>
        </label>
        <select
          id="mb-event-type"
          className="tbk-select"
          {...register("eventTypeId", { required: "Please select a service" })}
        >
          {eventTypes.length === 0 && <option value="">No services available</option>}
          {eventTypes.map((et) => (
            <option key={et.id} value={et.id}>
              {et.title} ({et.durationMinutes} min)
            </option>
          ))}
        </select>
        {errors.eventTypeId ? (
          <p className="tbk-error" role="alert">{errors.eventTypeId.message}</p>
        ) : null}
      </div>

      {/* Date */}
      <div className="tbk-field">
        <label htmlFor="mb-date" className="tbk-label">
          Date <span aria-hidden="true">*</span>
        </label>
        <input
          id="mb-date"
          type="date"
          className="tbk-input"
          {...register("date", { required: "Please select a date" })}
        />
        {errors.date ? (
          <p className="tbk-error" role="alert">{errors.date.message}</p>
        ) : null}
      </div>

      {/* Start Time */}
      <div className="tbk-field">
        <label htmlFor="mb-time" className="tbk-label">
          Start Time <span aria-hidden="true">*</span>
        </label>
        <input
          id="mb-time"
          type="time"
          className="tbk-input"
          {...register("startTime", { required: "Please select a start time" })}
        />
        {errors.startTime ? (
          <p className="tbk-error" role="alert">{errors.startTime.message}</p>
        ) : null}
      </div>

      <hr className="tbk-divider" />
      <h3 className="tbk-section-title">Customer Details</h3>

      {/* Customer Name */}
      <div className="tbk-field">
        <label htmlFor="mb-name" className="tbk-label">
          Full Name <span aria-hidden="true">*</span>
        </label>
        <input
          id="mb-name"
          type="text"
          className="tbk-input"
          placeholder="Jane Smith"
          {...register("customerName", { required: "Customer name is required" })}
        />
        {errors.customerName ? (
          <p className="tbk-error" role="alert">{errors.customerName.message}</p>
        ) : null}
      </div>

      {/* Customer Email */}
      <div className="tbk-field">
        <label htmlFor="mb-email" className="tbk-label">
          Email <span aria-hidden="true">*</span>
        </label>
        <input
          id="mb-email"
          type="email"
          className="tbk-input"
          placeholder="jane@example.com"
          {...register("customerEmail", {
            required: "Email is required",
            pattern: {
              value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
              message: "Please enter a valid email address",
            },
          })}
        />
        {errors.customerEmail ? (
          <p className="tbk-error" role="alert">{errors.customerEmail.message}</p>
        ) : null}
      </div>

      {/* Customer Phone (optional) */}
      <div className="tbk-field">
        <label htmlFor="mb-phone" className="tbk-label">
          Phone (optional)
        </label>
        <input
          id="mb-phone"
          type="tel"
          className="tbk-input"
          placeholder="+1 555 000 0000"
          {...register("customerPhone")}
        />
      </div>

      {/* Notes (optional) */}
      <div className="tbk-field">
        <label htmlFor="mb-notes" className="tbk-label">
          Notes (optional)
        </label>
        <textarea
          id="mb-notes"
          className="tbk-textarea"
          rows={3}
          placeholder="Any additional information..."
          {...register("notes")}
        />
      </div>

      {errors.root ? (
        <div className="tbk-alert tbk-alert-error" role="alert">
          {errors.root.message}
        </div>
      ) : null}

      <div className="tbk-form-actions">
        <button
          type="submit"
          className="tbk-button-primary"
          disabled={isSubmitting}
        >
          {isSubmitting ? "Creating..." : "Create Booking"}
        </button>
        {onCancel && (
          <button
            type="button"
            className="tbk-button-secondary"
            onClick={onCancel}
            disabled={isSubmitting}
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
