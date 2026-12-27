/**
 * RRuleGenerator — Interactive RRULE builder for The Booking Kit documentation.
 *
 * Self-contained React component with no external dependencies beyond React itself.
 * Uses Starlight CSS variables for light/dark mode support.
 *
 * Embed in MDX with: <RRuleGenerator client:load />
 */

import { useState, useCallback, useMemo, useEffect } from "react";
import {
  buildDescription,
  buildRRule,
  DAYS_OF_WEEK,
  DEFAULT_STATE,
  formatTime,
  FREQUENCIES,
  getNextOccurrences,
  invalidExcludedDates,
  localToday,
  MONTHS,
  needsStartDate,
  TIMEZONES,
  type DayValue,
  type Frequency,
  type GeneratorState,
  type Timezone,
} from "./rrule-builder";

// ---------------------------------------------------------------------------
// Preset templates
// ---------------------------------------------------------------------------

interface Preset {
  label: string;
  frequency: Frequency;
  days: DayValue[];
  interval: number;
  startTime: string;
  endTime: string;
  byMonthDay?: string;
  byMonth?: number;
  count?: string;
  until?: string;
  exdate?: string;
}

const PRESETS: Record<string, Preset> = {
  "business-hours": {
    label: "Standard Business Hours (Mon-Fri 9am-5pm)",
    frequency: "WEEKLY",
    days: ["MO", "TU", "WE", "TH", "FR"],
    interval: 1,
    startTime: "09:00",
    endTime: "17:00",
  },
  "extended-hours": {
    label: "Extended Hours (Mon-Fri 8am-8pm)",
    frequency: "WEEKLY",
    days: ["MO", "TU", "WE", "TH", "FR"],
    interval: 1,
    startTime: "08:00",
    endTime: "20:00",
  },
  "weekends-only": {
    label: "Weekends Only (Sat-Sun 10am-6pm)",
    frequency: "WEEKLY",
    days: ["SA", "SU"],
    interval: 1,
    startTime: "10:00",
    endTime: "18:00",
  },
  "every-day": {
    label: "Every Day (7am-10pm)",
    frequency: "DAILY",
    days: [],
    interval: 1,
    startTime: "07:00",
    endTime: "22:00",
  },
  "mwf": {
    label: "Monday / Wednesday / Friday",
    frequency: "WEEKLY",
    days: ["MO", "WE", "FR"],
    interval: 1,
    startTime: "09:00",
    endTime: "17:00",
  },
  "tuth": {
    label: "Tuesday / Thursday",
    frequency: "WEEKLY",
    days: ["TU", "TH"],
    interval: 1,
    startTime: "09:00",
    endTime: "17:00",
  },
  "first-monday": {
    label: "First Monday of Month",
    frequency: "MONTHLY",
    days: ["MO"],
    interval: 1,
    startTime: "09:00",
    endTime: "17:00",
    byMonthDay: "",
  },
  "custom": {
    label: "Custom...",
    frequency: "WEEKLY",
    days: ["MO"],
    interval: 1,
    startTime: "09:00",
    endTime: "17:00",
  },
};

// ---------------------------------------------------------------------------
// Copy-to-clipboard hook
// ---------------------------------------------------------------------------

function useCopyButton(): [string | null, (text: string, id: string) => void] {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copy = useCallback(async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return; // Refused, or no clipboard outside https
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  }, []);

  return [copiedId, copy];
}

// ---------------------------------------------------------------------------
// Styles (CSS-in-JS via style objects + a single injected <style> tag)
// ---------------------------------------------------------------------------

const COMPONENT_STYLES = `
.rrule-gen {
  font-family: var(--sl-font, system-ui, sans-serif);
  color: var(--sl-color-text, #1a1a1a);
  background: var(--sl-color-bg, #fff);
  border: 1px solid var(--sl-color-hairline, #e2e8f0);
  border-radius: 10px;
  overflow: hidden;
  margin: 1.5rem 0;
}

.rrule-gen__header {
  background: var(--sl-color-bg-inline-code, #f1f5f9);
  padding: 1rem 1.25rem 0.75rem;
  border-bottom: 1px solid var(--sl-color-hairline, #e2e8f0);
}

.rrule-gen__title {
  font-size: 1rem;
  font-weight: 600;
  margin: 0 0 0.125rem;
  color: var(--sl-color-text-accent, var(--sl-color-accent, #7c3aed));
}

.rrule-gen__subtitle {
  font-size: 0.8rem;
  color: var(--sl-color-gray-3, #64748b);
  margin: 0;
}

.rrule-gen__body {
  padding: 1.25rem;
  display: grid;
  gap: 1.25rem;
}

.rrule-gen__section {
  display: grid;
  gap: 0.6rem;
}

.rrule-gen__row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.75rem;
}

@media (max-width: 560px) {
  .rrule-gen__row {
    grid-template-columns: 1fr;
  }
}

.rrule-gen__label {
  font-size: 0.78rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--sl-color-gray-3, #64748b);
  margin-bottom: 0.25rem;
  display: block;
}

.rrule-gen__select,
.rrule-gen__input {
  width: 100%;
  padding: 0.45rem 0.65rem;
  border: 1px solid var(--sl-color-hairline, #cbd5e1);
  border-radius: 6px;
  background: var(--sl-color-bg, #fff);
  color: var(--sl-color-text, #1a1a1a);
  font-size: 0.88rem;
  font-family: inherit;
  box-sizing: border-box;
  transition: border-color 0.15s;
  outline: none;
}

.rrule-gen__select:focus,
.rrule-gen__input:focus {
  border-color: var(--sl-color-accent, #7c3aed);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--sl-color-accent, #7c3aed) 15%, transparent);
}

.rrule-gen__days {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.rrule-gen__day-btn {
  padding: 0.3rem 0.6rem;
  border: 1.5px solid var(--sl-color-hairline, #cbd5e1);
  border-radius: 5px;
  background: var(--sl-color-bg, #fff);
  color: var(--sl-color-text, #1a1a1a);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.12s;
  user-select: none;
}

.rrule-gen__day-btn:hover {
  border-color: var(--sl-color-accent, #7c3aed);
  color: var(--sl-color-accent, #7c3aed);
}

.rrule-gen__day-btn--active {
  background: var(--sl-color-accent, #7c3aed);
  border-color: var(--sl-color-accent, #7c3aed);
  color: #fff;
}

.rrule-gen__divider {
  height: 1px;
  background: var(--sl-color-hairline, #e2e8f0);
  margin: 0 -1.25rem;
}

.rrule-gen__advanced-toggle {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  cursor: pointer;
  background: none;
  border: none;
  color: var(--sl-color-accent, #7c3aed);
  font-size: 0.83rem;
  font-weight: 600;
  font-family: inherit;
  padding: 0;
}

.rrule-gen__advanced-toggle:hover {
  opacity: 0.8;
}

.rrule-gen__caret {
  display: inline-block;
  transition: transform 0.2s;
  font-size: 0.7rem;
}

.rrule-gen__caret--open {
  transform: rotate(90deg);
}

.rrule-gen__output {
  background: var(--sl-color-bg-inline-code, #f8fafc);
  border-top: 1px solid var(--sl-color-hairline, #e2e8f0);
  padding: 1.25rem;
  display: grid;
  gap: 1rem;
}

.rrule-gen__output-block {
  display: grid;
  gap: 0.35rem;
}

.rrule-gen__output-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.rrule-gen__output-label {
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--sl-color-gray-3, #64748b);
}

.rrule-gen__copy-btn {
  font-size: 0.72rem;
  font-weight: 600;
  padding: 0.18rem 0.55rem;
  border: 1px solid var(--sl-color-hairline, #cbd5e1);
  border-radius: 4px;
  background: var(--sl-color-bg, #fff);
  color: var(--sl-color-text, #1a1a1a);
  cursor: pointer;
  font-family: inherit;
  transition: all 0.12s;
  white-space: nowrap;
}

.rrule-gen__copy-btn:hover {
  background: var(--sl-color-accent, #7c3aed);
  border-color: var(--sl-color-accent, #7c3aed);
  color: #fff;
}

.rrule-gen__copy-btn--copied {
  background: #16a34a;
  border-color: #16a34a;
  color: #fff;
}

.rrule-gen__code {
  background: var(--sl-color-bg, #fff);
  border: 1px solid var(--sl-color-hairline, #e2e8f0);
  border-radius: 6px;
  padding: 0.65rem 0.85rem;
  font-family: var(--sl-font-mono, 'Menlo', 'Consolas', monospace);
  font-size: 0.8rem;
  line-height: 1.6;
  white-space: pre;
  overflow-x: auto;
  color: var(--sl-color-text, #1a1a1a);
}

.rrule-gen__description {
  font-size: 0.88rem;
  color: var(--sl-color-text, #1a1a1a);
  line-height: 1.55;
  padding: 0.6rem 0.85rem;
  background: color-mix(in srgb, var(--sl-color-accent, #7c3aed) 8%, transparent);
  border-left: 3px solid var(--sl-color-accent, #7c3aed);
  border-radius: 0 6px 6px 0;
}

.rrule-gen__occurrences {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 0.2rem;
}

.rrule-gen__occurrence {
  font-family: var(--sl-font-mono, 'Menlo', 'Consolas', monospace);
  font-size: 0.8rem;
  color: var(--sl-color-text, #1a1a1a);
  padding: 0.25rem 0.5rem;
  border-radius: 4px;
  background: var(--sl-color-bg, #fff);
  border: 1px solid var(--sl-color-hairline, #e2e8f0);
}

.rrule-gen__occurrence::before {
  content: "– ";
  color: var(--sl-color-accent, #7c3aed);
  font-weight: 700;
}

.rrule-gen__empty {
  font-size: 0.82rem;
  color: var(--sl-color-gray-3, #94a3b8);
  font-style: italic;
}

.rrule-gen__warning {
  font-size: 0.8rem;
  color: #b45309;
  background: #fef3c7;
  border: 1px solid #fde68a;
  border-radius: 5px;
  padding: 0.4rem 0.65rem;
}
`;

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

interface CopyButtonProps {
  text: string;
  id: string;
  copiedId: string | null;
  onCopy: (text: string, id: string) => void;
}

function CopyButton({ text, id, copiedId, onCopy }: CopyButtonProps) {
  const isCopied = copiedId === id;
  return (
    <button
      className={`rrule-gen__copy-btn${isCopied ? " rrule-gen__copy-btn--copied" : ""}`}
      onClick={() => onCopy(text, id)}
      type="button"
      aria-label="Copy to clipboard"
    >
      {isCopied ? "Copied!" : "Copy"}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function RRuleGenerator() {
  const [state, setState] = useState<GeneratorState>(DEFAULT_STATE);
  const [copiedId, onCopy] = useCopyButton();

  // Inject component styles once
  useEffect(() => {
    const id = "rrule-gen-styles";
    if (!document.getElementById(id)) {
      const el = document.createElement("style");
      el.id = id;
      el.textContent = COMPONENT_STYLES;
      document.head.appendChild(el);
    }
  }, []);

  // The page is prerendered, so today's date is only known in the browser
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(localToday()), []);

  // Derived outputs
  const startDate = state.startDate || today || "";
  const rruleString = useMemo(() => buildRRule(state, startDate), [state, startDate]);
  const description = useMemo(() => buildDescription(state, startDate), [state, startDate]);
  const occurrences = useMemo(
    () => (today ? getNextOccurrences(state, today, 5) : null),
    [state, today],
  );
  const invalidExdates = invalidExcludedDates(state);

  const availabilityRuleInput = useMemo(() => {
    const lines: string[] = ["{"];
    lines.push(`  rrule: "${rruleString.replace(/\n/g, "\\n")}",`);
    lines.push(`  startTime: "${state.startTime}",`);
    lines.push(`  endTime: "${state.endTime}",`);
    lines.push(`  timezone: "${state.timezone}",`);
    lines.push("}");
    return lines.join("\n");
  }, [rruleString, state.startTime, state.endTime, state.timezone]);

  function formatOccurrence(date: string): string {
    const label = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
    return `${label} (${formatTime(state.startTime)} – ${formatTime(state.endTime)})`;
  }

  // Handlers
  function applyPreset(key: string) {
    const p = PRESETS[key];
    if (!p) return;
    setState((s) => ({
      ...s,
      preset: key,
      frequency: p.frequency,
      days: p.days,
      interval: p.interval,
      startTime: p.startTime,
      endTime: p.endTime,
      byMonthDay: p.byMonthDay ?? "",
      byMonth: p.byMonth?.toString() ?? "",
      count: p.count ?? "",
      until: p.until ?? "",
      exdate: p.exdate ?? "",
      startDate: "",
    }));
  }

  function toggleDay(day: DayValue) {
    setState((s) => {
      const has = s.days.includes(day);
      const next = has ? s.days.filter((d) => d !== day) : [...s.days, day];
      return { ...s, days: next, preset: "custom" };
    });
  }

  function set<K extends keyof GeneratorState>(key: K, value: GeneratorState[K]) {
    setState((s) => ({ ...s, [key]: value, preset: key === "preset" ? (value as string) : "custom" }));
  }

  const hasWeeklyDayWarning =
    state.frequency === "WEEKLY" && state.days.length === 0;
  const hasBothCountAndUntil = state.count.trim() !== "" && state.until.trim() !== "";

  return (
    <div className="rrule-gen" role="region" aria-label="RRULE Generator">
      {/* Header */}
      <div className="rrule-gen__header">
        <p className="rrule-gen__title">RRULE Generator</p>
        <p className="rrule-gen__subtitle">
          Build an iCalendar RRULE for use with{" "}
          <code>AvailabilityRuleInput</code> in @thebookingkit/core
        </p>
      </div>

      <div className="rrule-gen__body">
        {/* Preset */}
        <div className="rrule-gen__section">
          <label className="rrule-gen__label" htmlFor="rg-preset">
            Preset Template
          </label>
          <select
            id="rg-preset"
            className="rrule-gen__select"
            value={state.preset}
            onChange={(e) => applyPreset(e.target.value)}
          >
            {Object.entries(PRESETS).map(([key, p]) => (
              <option key={key} value={key}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div className="rrule-gen__divider" />

        {/* Frequency + Interval */}
        <div className="rrule-gen__row">
          <div className="rrule-gen__section">
            <label className="rrule-gen__label" htmlFor="rg-freq">
              Frequency
            </label>
            <select
              id="rg-freq"
              className="rrule-gen__select"
              value={state.frequency}
              onChange={(e) =>
                setState((s) => ({
                  ...s,
                  frequency: e.target.value as Frequency,
                  preset: "custom",
                  days: e.target.value === "WEEKLY" ? s.days : [],
                }))
              }
            >
              {FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>

          <div className="rrule-gen__section">
            <label className="rrule-gen__label" htmlFor="rg-interval">
              Interval (every N)
            </label>
            <input
              id="rg-interval"
              type="number"
              min="1"
              max="99"
              className="rrule-gen__input"
              value={state.interval}
              onChange={(e) => {
                const v = Math.max(1, parseInt(e.target.value, 10) || 1);
                setState((s) => ({ ...s, interval: v, preset: "custom" }));
              }}
            />
          </div>
        </div>

        {needsStartDate(state) && (
          <div className="rrule-gen__section">
            <label className="rrule-gen__label" htmlFor="rg-startdate">
              Starts On (INTERVAL and COUNT count from this date)
            </label>
            <input
              id="rg-startdate"
              type="date"
              className="rrule-gen__input"
              value={startDate}
              onChange={(e) =>
                setState((s) => ({ ...s, startDate: e.target.value, preset: "custom" }))
              }
            />
          </div>
        )}

        {/* Day selector — only for WEEKLY and MONTHLY */}
        {(state.frequency === "WEEKLY" || state.frequency === "MONTHLY") && (
          <div className="rrule-gen__section">
            <span className="rrule-gen__label">
              {state.frequency === "MONTHLY"
                ? "Day of Week (first occurrence in month)"
                : "Days of Week"}
            </span>
            <div className="rrule-gen__days" role="group" aria-label="Days of week">
              {DAYS_OF_WEEK.map((d) => (
                <button
                  key={d.value}
                  type="button"
                  className={`rrule-gen__day-btn${
                    state.days.includes(d.value)
                      ? " rrule-gen__day-btn--active"
                      : ""
                  }`}
                  onClick={() => toggleDay(d.value)}
                  aria-pressed={state.days.includes(d.value)}
                >
                  {d.label}
                </button>
              ))}
            </div>
            {hasWeeklyDayWarning && (
              <p className="rrule-gen__warning">
                Select at least one day for a WEEKLY rule.
              </p>
            )}
          </div>
        )}

        {/* Time range + Timezone */}
        <div className="rrule-gen__row">
          <div className="rrule-gen__section">
            <label className="rrule-gen__label" htmlFor="rg-start">
              Start Time
            </label>
            <input
              id="rg-start"
              type="time"
              className="rrule-gen__input"
              value={state.startTime}
              onChange={(e) =>
                setState((s) => ({ ...s, startTime: e.target.value, preset: "custom" }))
              }
            />
          </div>
          <div className="rrule-gen__section">
            <label className="rrule-gen__label" htmlFor="rg-end">
              End Time
            </label>
            <input
              id="rg-end"
              type="time"
              className="rrule-gen__input"
              value={state.endTime}
              onChange={(e) =>
                setState((s) => ({ ...s, endTime: e.target.value, preset: "custom" }))
              }
            />
          </div>
        </div>

        {(!state.startTime || !state.endTime) && (
          <p className="rrule-gen__warning">Set both a start and an end time.</p>
        )}

        <div className="rrule-gen__section">
          <label className="rrule-gen__label" htmlFor="rg-tz">
            Timezone
          </label>
          <select
            id="rg-tz"
            className="rrule-gen__select"
            value={state.timezone}
            onChange={(e) =>
              setState((s) => ({ ...s, timezone: e.target.value as Timezone }))
            }
          >
            {TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </div>

        {/* Advanced options */}
        <div className="rrule-gen__section">
          <button
            type="button"
            className="rrule-gen__advanced-toggle"
            onClick={() => setState((s) => ({ ...s, showAdvanced: !s.showAdvanced }))}
            aria-expanded={state.showAdvanced}
          >
            <span
              className={`rrule-gen__caret${state.showAdvanced ? " rrule-gen__caret--open" : ""}`}
            >
              &#9658;
            </span>
            Advanced Options
          </button>

          {state.showAdvanced && (
            <div style={{ display: "grid", gap: "0.85rem", marginTop: "0.5rem" }}>
              <div className="rrule-gen__row">
                <div className="rrule-gen__section">
                  <label className="rrule-gen__label" htmlFor="rg-count">
                    End After (COUNT occurrences)
                  </label>
                  <input
                    id="rg-count"
                    type="number"
                    min="1"
                    placeholder="e.g. 10"
                    className="rrule-gen__input"
                    value={state.count}
                    onChange={(e) =>
                      setState((s) => ({ ...s, count: e.target.value, preset: "custom" }))
                    }
                  />
                </div>
                <div className="rrule-gen__section">
                  <label className="rrule-gen__label" htmlFor="rg-until">
                    End By Date (UNTIL)
                  </label>
                  <input
                    id="rg-until"
                    type="date"
                    className="rrule-gen__input"
                    value={state.until}
                    onChange={(e) =>
                      setState((s) => ({ ...s, until: e.target.value, preset: "custom" }))
                    }
                  />
                </div>
              </div>

              {hasBothCountAndUntil && (
                <p className="rrule-gen__warning">
                  COUNT and UNTIL cannot both be set. Only COUNT will be used.
                </p>
              )}

              {(state.frequency === "MONTHLY" || state.frequency === "YEARLY") && (
                <div className="rrule-gen__section">
                  <label className="rrule-gen__label" htmlFor="rg-bymonthday">
                    By Day of Month (BYMONTHDAY, e.g. 1 or 15)
                  </label>
                  <input
                    id="rg-bymonthday"
                    type="number"
                    min="1"
                    max="31"
                    placeholder="e.g. 15"
                    className="rrule-gen__input"
                    value={state.byMonthDay}
                    onChange={(e) => {
                      const day = parseInt(e.target.value, 10);
                      const byMonthDay = isNaN(day) ? "" : String(Math.min(31, Math.max(1, day)));
                      setState((s) => ({ ...s, byMonthDay, preset: "custom" }));
                    }}
                  />
                </div>
              )}

              {state.frequency === "YEARLY" && (
                <div className="rrule-gen__section">
                  <label className="rrule-gen__label" htmlFor="rg-bymonth">
                    By Month (BYMONTH)
                  </label>
                  <select
                    id="rg-bymonth"
                    className="rrule-gen__select"
                    value={state.byMonth || "1"}
                    onChange={(e) =>
                      setState((s) => ({ ...s, byMonth: e.target.value, preset: "custom" }))
                    }
                  >
                    {MONTHS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="rrule-gen__section">
                <label className="rrule-gen__label" htmlFor="rg-exdate">
                  Exclude Dates (EXDATE — comma-separated UTC, e.g. 20260325T000000Z)
                </label>
                <input
                  id="rg-exdate"
                  type="text"
                  placeholder="20260325T000000Z,20260401T000000Z"
                  className="rrule-gen__input"
                  value={state.exdate}
                  onChange={(e) =>
                    setState((s) => ({ ...s, exdate: e.target.value, preset: "custom" }))
                  }
                />
                {invalidExdates.length > 0 && (
                  <p className="rrule-gen__warning">
                    Not a valid date: {invalidExdates.join(", ")}. Use YYYYMMDDT000000Z.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Output section */}
      <div className="rrule-gen__output">
        {/* RRULE string */}
        <div className="rrule-gen__output-block">
          <div className="rrule-gen__output-header">
            <span className="rrule-gen__output-label">RRULE String</span>
            <CopyButton
              text={rruleString}
              id="rrule"
              copiedId={copiedId}
              onCopy={onCopy}
            />
          </div>
          <pre className="rrule-gen__code">{rruleString}</pre>
        </div>

        {/* AvailabilityRuleInput */}
        <div className="rrule-gen__output-block">
          <div className="rrule-gen__output-header">
            <span className="rrule-gen__output-label">AvailabilityRuleInput</span>
            <CopyButton
              text={availabilityRuleInput}
              id="arInput"
              copiedId={copiedId}
              onCopy={onCopy}
            />
          </div>
          <pre className="rrule-gen__code">{availabilityRuleInput}</pre>
        </div>

        {/* Description */}
        <div className="rrule-gen__output-block">
          <div className="rrule-gen__output-header">
            <span className="rrule-gen__output-label">Human-Readable Description</span>
          </div>
          <div className="rrule-gen__description">{description}</div>
        </div>

        {/* Next 5 occurrences */}
        <div className="rrule-gen__output-block">
          <div className="rrule-gen__output-header">
            <span className="rrule-gen__output-label">Next 5 Occurrences</span>
          </div>
          {occurrences === null ? null : occurrences.length === 0 ? (
            <p className="rrule-gen__empty">
              No upcoming occurrences found — check your settings.
            </p>
          ) : (
            <ul className="rrule-gen__occurrences" aria-label="Next 5 occurrences">
              {occurrences.map((d) => (
                <li key={d} className="rrule-gen__occurrence">
                  {formatOccurrence(d)}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
