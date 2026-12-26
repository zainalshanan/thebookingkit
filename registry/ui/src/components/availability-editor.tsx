"use client";

import React, { useState, useCallback } from "react";
import type { TimeRange, WeeklySchedule } from "../utils/availability-rules.js";
import { cn } from "../utils/cn.js";

// Kept here for existing imports. Server code must import from utils/availability-rules:
// everything exported from a "use client" file is a client reference there.
export { scheduleToRRules } from "../utils/availability-rules.js";
export type { TimeRange, WeeklySchedule } from "../utils/availability-rules.js";

/** Props for the AvailabilityEditor component */
export interface AvailabilityEditorProps {
  /** Current weekly schedule */
  value: WeeklySchedule;
  /** Callback when schedule changes */
  onChange: (schedule: WeeklySchedule) => void;
  /** Callback when schedule is saved */
  onSave?: (schedule: WeeklySchedule) => void;
  /** Provider's timezone */
  timezone?: string;
  /** Callback when timezone is changed */
  onTimezoneChange?: (timezone: string) => void;
  /** Whether the editor is in a saving state */
  isSaving?: boolean;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

const DAYS_OF_WEEK = [
  { key: "monday", label: "Monday" },
  { key: "tuesday", label: "Tuesday" },
  { key: "wednesday", label: "Wednesday" },
  { key: "thursday", label: "Thursday" },
  { key: "friday", label: "Friday" },
  { key: "saturday", label: "Saturday" },
  { key: "sunday", label: "Sunday" },
];

/**
 * Visual editor for weekly recurring availability hours.
 *
 * Providers define their available hours for each day of the week.
 * Multiple time ranges per day are supported (e.g., 9-12 and 1-5).
 * Turn the schedule into RRULE rules for storage with `scheduleToRRules()` from
 * `utils/availability-rules`, which also works in server code.
 *
 * @example
 * ```tsx
 * <AvailabilityEditor
 *   value={schedule}
 *   onChange={setSchedule}
 *   onSave={handleSave}
 *   timezone="America/New_York"
 * />
 * ```
 */
export function AvailabilityEditor({
  value,
  onChange,
  onSave,
  timezone,
  onTimezoneChange,
  isSaving = false,
  className,
  style,
}: AvailabilityEditorProps) {
  const addTimeRange = useCallback(
    (day: string) => {
      const existing = value[day] ?? [];
      const lastEnd = existing.length > 0 ? existing[existing.length - 1].endTime : "09:00";
      onChange({ ...value, [day]: [...existing, nextRange(lastEnd)] });
    },
    [value, onChange],
  );

  const removeTimeRange = useCallback(
    (day: string, index: number) => {
      const existing = value[day] ?? [];
      onChange({
        ...value,
        [day]: existing.filter((_, i) => i !== index),
      });
    },
    [value, onChange],
  );

  const updateTimeRange = useCallback(
    (day: string, index: number, field: "startTime" | "endTime", val: string) => {
      const existing = value[day] ?? [];
      const updated = existing.map((range, i) =>
        i === index ? { ...range, [field]: val } : range,
      );
      onChange({ ...value, [day]: updated });
    },
    [value, onChange],
  );

  const copyToAllDays = useCallback(
    (sourceDay: string) => {
      const sourceRanges = value[sourceDay] ?? [];
      const newSchedule: WeeklySchedule = {};
      for (const day of DAYS_OF_WEEK) {
        newSchedule[day.key] = [...sourceRanges.map((r) => ({ ...r }))];
      }
      onChange(newSchedule);
    },
    [value, onChange],
  );

  const hasErrors = DAYS_OF_WEEK.some((day) =>
    (value[day.key] ?? []).some((range) => rangeError(range) !== null),
  );
  const timezoneOptions =
    !timezone || COMMON_TIMEZONES.includes(timezone)
      ? COMMON_TIMEZONES
      : [timezone, ...COMMON_TIMEZONES];

  return (
    <div className={cn("tbk-availability-editor", className)} style={style}>
      {timezone && (
        <div className="tbk-editor-timezone">
          <span>Timezone: {timezone}</span>
          {onTimezoneChange && (
            <select
              value={timezone}
              onChange={(e) => onTimezoneChange((e.target as HTMLSelectElement).value)}
              className="tbk-timezone-select"
              aria-label="Provider timezone"
            >
              {timezoneOptions.map((tz) => (
                <option key={tz} value={tz}>{tz.replace(/_/g, " ")}</option>
              ))}
            </select>
          )}
        </div>
      )}

      <div className="tbk-days-list">
        {DAYS_OF_WEEK.map((day) => {
          const ranges = value[day.key] ?? [];
          return (
            <div key={day.key} className="tbk-day-row">
              <div className="tbk-day-label">
                <span>{day.label}</span>
              </div>
              <div className="tbk-day-ranges">
                {ranges.length === 0 && (
                  <span className="tbk-unavailable-label">Unavailable</span>
                )}
                {ranges.map((range, idx) => (
                  <div key={idx} className="tbk-time-range">
                    <input
                      type="time"
                      value={range.startTime}
                      onChange={(e) =>
                        updateTimeRange(day.key, idx, "startTime", (e.target as HTMLInputElement).value)
                      }
                      className="tbk-time-input"
                      aria-label={`${day.label} start time ${idx + 1}`}
                    />
                    <span className="tbk-time-separator">to</span>
                    <input
                      type="time"
                      value={range.endTime}
                      onChange={(e) =>
                        updateTimeRange(day.key, idx, "endTime", (e.target as HTMLInputElement).value)
                      }
                      className="tbk-time-input"
                      aria-label={`${day.label} end time ${idx + 1}`}
                    />
                    <button
                      type="button"
                      className="tbk-remove-range"
                      onClick={() => removeTimeRange(day.key, idx)}
                      aria-label={`Remove time range ${idx + 1} for ${day.label}`}
                    >
                      &times;
                    </button>
                    {rangeError(range) && (
                      <p className="tbk-error" role="alert">{rangeError(range)}</p>
                    )}
                  </div>
                ))}
                <div className="tbk-day-actions">
                  <button
                    type="button"
                    className="tbk-add-range"
                    onClick={() => addTimeRange(day.key)}
                  >
                    + Add hours
                  </button>
                  {ranges.length > 0 && (
                    <button
                      type="button"
                      className="tbk-copy-all"
                      onClick={() => copyToAllDays(day.key)}
                    >
                      Copy to all days
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {onSave && (
        <button
          type="button"
          className="tbk-button-primary"
          onClick={() => onSave(value)}
          disabled={isSaving || hasErrors}
        >
          {isSaving ? "Saving..." : "Save Availability"}
        </button>
      )}
    </div>
  );
}

/**
 * What is wrong with a time range, or null. An end before the start is an
 * overnight shift and 00:00–00:00 a full day, but any other equal pair is a
 * mistake the slot engine would read as 24 hours of availability.
 */
function rangeError({ startTime, endTime }: TimeRange): string | null {
  if (!startTime || !endTime) return "Enter a start and an end time.";
  if (startTime === endTime && startTime !== "00:00") {
    return "The start and end time must differ.";
  }
  return null;
}

/** Default range that begins where the previous one ends and stays within the day */
function nextRange(lastEnd: string): TimeRange {
  if (!lastEnd || lastEnd >= "23:59") return { startTime: "09:00", endTime: "17:00" };
  if (lastEnd < "17:00") return { startTime: lastEnd, endTime: "17:00" };
  const [h, m] = lastEnd.split(":");
  return {
    startTime: lastEnd,
    endTime: h === "23" ? "23:59" : `${String(Number(h) + 1).padStart(2, "0")}:${m}`,
  };
}

const COMMON_TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Asia/Tokyo",
  "Asia/Shanghai",
  "Asia/Kolkata",
  "Australia/Sydney",
  "Pacific/Auckland",
  "UTC",
];
