"use client";

import React, { useEffect, useRef, useState, useMemo } from "react";
import { cn } from "../utils/cn.js";

/** A generated occurrence for display */
export interface OccurrenceDisplay {
  index: number;
  startsAt: Date;
  endsAt: Date;
  isConflict?: boolean;
}

/** Props for the RecurringBookingPicker component */
export interface RecurringBookingPickerProps {
  /** Available frequencies */
  frequencies?: { value: string; label: string }[];
  /** Maximum number of occurrences allowed */
  maxOccurrences?: number;
  /** Generated occurrences to display (after computing) */
  occurrences?: OccurrenceDisplay[];
  /** IANA timezone to show the sessions in (default: the browser's) */
  timezone?: string;
  /**
   * Called when frequency/count changes to generate occurrences. Also called on
   * mount with the initial choice while `occurrences` is undefined.
   */
  onConfigChange: (frequency: string, count: number) => void;
  /**
   * Called when the user confirms the recurring series. If it returns a promise,
   * the button stays locked until it settles and a rejection is shown.
   */
  onConfirm: (frequency: string, count: number) => void | Promise<void>;
  /** Called when cancelled */
  onCancel?: () => void;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

const DEFAULT_FREQUENCIES = [
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Every 2 weeks" },
  { value: "monthly", label: "Monthly" },
];

/**
 * Recurring booking picker shown after initial slot selection.
 *
 * Allows the customer to choose frequency and number of occurrences,
 * see all generated dates, and identify any conflicts.
 *
 * @example
 * ```tsx
 * <RecurringBookingPicker
 *   occurrences={occurrences}
 *   onConfigChange={(freq, count) => generateOccurrences(freq, count)}
 *   onConfirm={(freq, count) => bookSeries(freq, count)}
 * />
 * ```
 */
export function RecurringBookingPicker({
  frequencies = DEFAULT_FREQUENCIES,
  maxOccurrences = 12,
  occurrences,
  timezone,
  onConfigChange,
  onConfirm,
  onCancel,
  className,
  style,
}: RecurringBookingPickerProps) {
  const [frequency, setFrequency] = useState(frequencies[0]?.value ?? "weekly");
  const [count, setCount] = useState(() => Math.max(1, Math.min(4, maxOccurrences)));
  /** What is in the number field, which may be empty while it is being retyped */
  const [countText, setCountText] = useState(String(count));
  const [isConfirming, setIsConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  // Without this, conflicts of the preselected series stay invisible until the
  // customer happens to change something.
  useEffect(() => {
    if (occurrences === undefined) onConfigChange(frequency, count);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const conflicts = useMemo(
    () => occurrences?.filter((o) => o.isConflict) ?? [],
    [occurrences],
  );

  const handleFrequencyChange = (newFreq: string) => {
    setFrequency(newFreq);
    onConfigChange(newFreq, count);
  };

  const handleCountChange = (text: string) => {
    const newCount = parseInt(text, 10);
    if (Number.isNaN(newCount)) {
      setCountText(text);
      return;
    }
    const clamped = Math.max(1, Math.min(maxOccurrences, newCount));
    setCountText(String(clamped));
    setCount(clamped);
    onConfigChange(frequency, clamped);
  };

  const handleConfirm = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setIsConfirming(true);
    setError(null);
    try {
      await onConfirm(frequency, count);
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : "The sessions could not be booked.",
      );
    } finally {
      inFlight.current = false;
      setIsConfirming(false);
    }
  };

  return (
    <div
      className={cn("tbk-recurring-picker", className)}
      style={style}
    >
      <h3 className="tbk-recurring-title">Recurring Booking</h3>

      <div className="tbk-recurring-config">
        <div className="tbk-field">
          <label htmlFor="recurring-freq" className="tbk-label">
            Frequency
          </label>
          <select
            id="recurring-freq"
            className="tbk-select"
            value={frequency}
            onChange={(e) => handleFrequencyChange(e.target.value)}
            disabled={isConfirming}
          >
            {frequencies.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        <div className="tbk-field">
          <label htmlFor="recurring-count" className="tbk-label">
            Number of sessions
          </label>
          <input
            id="recurring-count"
            type="number"
            className="tbk-input"
            min={1}
            max={maxOccurrences}
            value={countText}
            onChange={(e) => handleCountChange(e.target.value)}
            onBlur={() => setCountText(String(count))}
            disabled={isConfirming}
          />
        </div>
      </div>

      {/* Occurrence list */}
      {occurrences && occurrences.length > 0 && (
        <div className="tbk-occurrences-list">
          <h4>Sessions</h4>
          <ul>
            {occurrences.map((occ) => (
              <li
                key={occ.index}
                className={cn(
                  "tbk-occurrence-item",
                  occ.isConflict && "tbk-occurrence-conflict",
                )}
              >
                <span className="tbk-occurrence-date">
                  {occ.startsAt.toLocaleDateString("en-US", {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    timeZone: timezone,
                  })}
                </span>
                <span className="tbk-occurrence-time">
                  {occ.startsAt.toLocaleTimeString("en-US", {
                    hour: "numeric",
                    minute: "2-digit",
                    timeZone: timezone,
                  })}
                  {" – "}
                  {occ.endsAt.toLocaleTimeString("en-US", {
                    hour: "numeric",
                    minute: "2-digit",
                    timeZone: timezone,
                  })}
                </span>
                {occ.isConflict && (
                  <span className="tbk-badge tbk-badge-warning">
                    Unavailable
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Conflict warning */}
      {conflicts.length > 0 && (
        <p className="tbk-recurring-warning" role="alert">
          {conflicts.length} session(s) have scheduling conflicts. Please adjust
          the frequency or number of sessions.
        </p>
      )}

      {error && (
        <div className="tbk-alert tbk-alert-error" role="alert">
          {error}
        </div>
      )}

      <div className="tbk-form-actions">
        <button
          type="button"
          className="tbk-button-primary"
          onClick={handleConfirm}
          disabled={conflicts.length > 0 || isConfirming}
        >
          {isConfirming
            ? "Booking..."
            : `Confirm ${count} ${count === 1 ? "Session" : "Sessions"}`}
        </button>
        {onCancel && (
          <button
            type="button"
            className="tbk-button-secondary"
            onClick={onCancel}
            disabled={isConfirming}
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
