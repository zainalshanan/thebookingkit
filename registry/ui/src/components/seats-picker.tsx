"use client";

import React, { useRef, useState } from "react";
import { cn } from "../utils/cn.js";

/** Props for the SeatsPicker component */
export interface SeatsPickerProps {
  /** Total seat capacity */
  maxSeats: number;
  /** Number of currently booked seats */
  bookedSeats: number;
  /**
   * Called when the user reserves a seat. If it returns a promise, the button
   * stays locked until it settles and a rejection is shown.
   */
  onReserve: () => void | Promise<void>;
  /** Whether the seat is being reserved */
  isReserving?: boolean;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

/**
 * Seats picker for group events showing available capacity
 * and allowing seat reservation.
 *
 * @example
 * ```tsx
 * <SeatsPicker
 *   maxSeats={10}
 *   bookedSeats={4}
 *   onReserve={() => reserveSeat()}
 * />
 * ```
 */
export function SeatsPicker({
  maxSeats,
  bookedSeats,
  onReserve,
  isReserving: externalReserving,
  className,
  style,
}: SeatsPickerProps) {
  const availableSeats = Math.max(0, maxSeats - bookedSeats);
  const isFull = availableSeats === 0;
  const fillPercentage = isFull ? 100 : (bookedSeats / maxSeats) * 100;
  const [internalReserving, setInternalReserving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const isReserving = externalReserving || internalReserving;

  const handleReserve = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setInternalReserving(true);
    setError(null);
    try {
      await onReserve();
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : "The seat could not be reserved.",
      );
    } finally {
      inFlight.current = false;
      setInternalReserving(false);
    }
  };

  return (
    <div className={cn("tbk-seats-picker", className)} style={style}>
      <div className="tbk-seats-info">
        <span className="tbk-seats-count">
          {availableSeats} of {maxSeats} seats available
        </span>

        <div className="tbk-seats-bar">
          <div
            className={cn(
              "tbk-seats-fill",
              isFull && "tbk-seats-full",
            )}
            style={{ width: `${fillPercentage}%` }}
          />
        </div>
      </div>

      {error && (
        <div className="tbk-alert tbk-alert-error" role="alert">
          {error}
        </div>
      )}

      <button
        type="button"
        className="tbk-button-primary"
        onClick={handleReserve}
        disabled={isFull || isReserving}
      >
        {isReserving
          ? "Reserving..."
          : isFull
            ? "Fully Booked"
            : "Reserve a Seat"}
      </button>
    </div>
  );
}
