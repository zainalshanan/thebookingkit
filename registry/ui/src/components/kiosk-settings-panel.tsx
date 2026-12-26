"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { cn } from "../utils/cn.js";

/** Block density mode */
export type BlockDensity = "compact" | "standard" | "detailed";

/** Color coding mode */
export type ColorCoding = "status" | "event_type" | "source";

/** Kiosk view type */
export type KioskView = "day" | "3day" | "week";

/** Kiosk settings values */
export interface KioskSettingsValues {
  defaultView: KioskView;
  blockDensity: BlockDensity;
  colorCoding: ColorCoding;
  dayStartHour: number;
  dayEndHour: number;
  autoLockMinutes: number;
  showWalkInSidebar: boolean;
  fields: {
    customerName: boolean;
    customerEmail: boolean;
    customerPhone: boolean;
    serviceName: boolean;
    bookingStatus: boolean;
    price: boolean;
    location: boolean;
    notes: boolean;
  };
  /**
   * `fields` under the name core's `KioskSettings` uses. Set by `onSave`, so
   * that the saved values work with `resolveKioskSettings()` as they are.
   */
  compactFields?: Partial<KioskSettingsValues["fields"]>;
}

/** Props for the KioskSettingsPanel component */
export interface KioskSettingsPanelProps {
  /**
   * Current settings: saved values, or the result of `resolveKioskSettings()`
   * from core. Fields that neither mentions are off.
   */
  settings: Omit<KioskSettingsValues, "fields"> & Partial<Pick<KioskSettingsValues, "fields">>;
  /**
   * Called when settings are saved. Settings the panel does not show (such as
   * `slotHeightPx`) are passed through.
   */
  onSave: (settings: KioskSettingsValues) => Promise<void>;
  /** Called when the panel is closed */
  onClose: () => void;
  /** Whether the panel is open */
  isOpen: boolean;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

/**
 * Slide-out settings panel for configuring the kiosk display.
 *
 * Allows providers to configure which fields appear on calendar blocks,
 * block density, color coding mode, working hours, and auto-lock. Hand the
 * result to KioskCalendar as `defaultView`, `showFields={settings.fields}`,
 * `blockDensity`, `colorMode={settings.colorCoding}`, `dayStartHour` and
 * `dayEndHour`.
 *
 * @example
 * ```tsx
 * <KioskSettingsPanel
 *   settings={currentSettings}
 *   isOpen={showSettings}
 *   onSave={async (s) => saveKioskSettings(s)}
 *   onClose={() => setShowSettings(false)}
 * />
 * ```
 */
export function KioskSettingsPanel(props: KioskSettingsPanelProps) {
  if (!props.isOpen) return null;
  // The draft starts from the saved settings whenever the panel opens or the
  // settings themselves change, but survives parent re-renders.
  return <SettingsDialog key={JSON.stringify(props.settings)} {...props} />;
}

function SettingsDialog({
  settings: initialSettings,
  onSave,
  onClose,
  className,
  style,
}: KioskSettingsPanelProps) {
  const [settings, setSettings] = useState<KioskSettingsValues>(() => ({
    ...initialSettings,
    fields: { ...NO_FIELDS, ...initialSettings.compactFields, ...initialSettings.fields },
  }));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const id = useId();

  // Move focus into the dialog, and back to where it was on close
  useEffect(() => {
    const previous = document.activeElement;
    panelRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  const handleClose = () => {
    if (!isSaving) onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      handleClose();
      return;
    }
    if (e.key !== "Tab" || !panelRef.current) return;
    const focusable = panelRef.current.querySelectorAll<HTMLElement>(
      "button:not(:disabled), input:not(:disabled), select:not(:disabled)",
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === panelRef.current)) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first?.focus();
    }
  };

  const update = <K extends keyof KioskSettingsValues>(
    key: K,
    value: KioskSettingsValues[K],
  ) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const updateField = (field: keyof KioskSettingsValues["fields"], value: boolean) => {
    setSettings((prev) => ({
      ...prev,
      fields: { ...prev.fields, [field]: value },
    }));
  };

  const handleSave = async () => {
    const problem = findProblem(settings);
    setError(problem);
    if (problem) return;

    setIsSaving(true);
    try {
      await onSave({ ...settings, compactFields: settings.fields });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : "The settings could not be saved.",
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className={cn("tbk-kiosk-settings-overlay", className)}
      style={style}
    >
      <div
        className="tbk-kiosk-settings-backdrop"
        onClick={handleClose}
        aria-hidden="true"
      />
      <aside
        ref={panelRef}
        className="tbk-kiosk-settings-panel"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        aria-label="Kiosk settings"
      >
        <div className="tbk-kiosk-settings-header">
          <h2 className="tbk-form-title">Kiosk Settings</h2>
          <button
            type="button"
            className="tbk-popover-close"
            onClick={handleClose}
            disabled={isSaving}
            aria-label="Close settings"
          >
            &times;
          </button>
        </div>

        <div className="tbk-kiosk-settings-body">
          {/* Default View */}
          <div className="tbk-field">
            <span id={`${id}-view`} className="tbk-label">Default View</span>
            <div className="tbk-radio-group" role="radiogroup" aria-labelledby={`${id}-view`}>
              {(["day", "3day", "week"] as KioskView[]).map((v) => (
                <label key={v} className="tbk-radio-label">
                  <input
                    type="radio"
                    name={`${id}-defaultView`}
                    value={v}
                    checked={settings.defaultView === v}
                    onChange={() => update("defaultView", v)}
                  />
                  {v === "3day" ? "3-Day" : v.charAt(0).toUpperCase() + v.slice(1)}
                </label>
              ))}
            </div>
          </div>

          {/* Block Density */}
          <div className="tbk-field">
            <label htmlFor={`${id}-density`} className="tbk-label">Block Density</label>
            <select
              id={`${id}-density`}
              className="tbk-select"
              value={settings.blockDensity}
              onChange={(e) =>
                update("blockDensity", e.target.value as BlockDensity)
              }
            >
              <option value="compact">Compact (name + service)</option>
              <option value="standard">Standard (+ status)</option>
              <option value="detailed">Detailed (all fields)</option>
            </select>
          </div>

          {/* Color Coding */}
          <div className="tbk-field">
            <label htmlFor={`${id}-color`} className="tbk-label">Color Coding</label>
            <select
              id={`${id}-color`}
              className="tbk-select"
              value={settings.colorCoding}
              onChange={(e) =>
                update("colorCoding", e.target.value as ColorCoding)
              }
            >
              <option value="status">By Status</option>
              <option value="event_type">By Service Type</option>
              <option value="source">By Source (online/walk-in/phone)</option>
            </select>
          </div>

          <hr className="tbk-divider" />
          <h3 className="tbk-section-title">Visible Fields</h3>

          {/* Field Toggles */}
          <div className="tbk-checkbox-group">
            {(
              [
                ["customerName", "Customer Name"],
                ["customerEmail", "Customer Email"],
                ["customerPhone", "Customer Phone"],
                ["serviceName", "Service Name"],
                ["bookingStatus", "Booking Status"],
                ["price", "Price"],
                ["location", "Location"],
                ["notes", "Notes"],
              ] as [keyof KioskSettingsValues["fields"], string][]
            ).map(([key, label]) => (
              <label key={key} className="tbk-checkbox-label">
                <input
                  type="checkbox"
                  checked={settings.fields[key]}
                  onChange={(e) => updateField(key, e.target.checked)}
                />
                {label}
              </label>
            ))}
          </div>

          <hr className="tbk-divider" />
          <h3 className="tbk-section-title">Display Hours</h3>

          <div className="tbk-field-row">
            <div className="tbk-field">
              <label htmlFor="ks-start-hour" className="tbk-label">
                Start Hour
              </label>
              <input
                id="ks-start-hour"
                type="number"
                className="tbk-input"
                min={0}
                max={23}
                value={numberValue(settings.dayStartHour)}
                onChange={(e) =>
                  update("dayStartHour", parseInt(e.target.value, 10))
                }
              />
            </div>
            <div className="tbk-field">
              <label htmlFor="ks-end-hour" className="tbk-label">
                End Hour
              </label>
              <input
                id="ks-end-hour"
                type="number"
                className="tbk-input"
                min={1}
                max={24}
                value={numberValue(settings.dayEndHour)}
                onChange={(e) =>
                  update("dayEndHour", parseInt(e.target.value, 10))
                }
              />
            </div>
          </div>

          <hr className="tbk-divider" />
          <h3 className="tbk-section-title">Security</h3>

          <div className="tbk-field">
            <label htmlFor="ks-autolock" className="tbk-label">
              Auto-lock timeout (minutes, 0 = disabled)
            </label>
            <input
              id="ks-autolock"
              type="number"
              className="tbk-input"
              min={0}
              max={60}
              value={numberValue(settings.autoLockMinutes)}
              onChange={(e) =>
                update("autoLockMinutes", parseInt(e.target.value, 10))
              }
            />
          </div>

          <div className="tbk-field">
            <label className="tbk-checkbox-label">
              <input
                type="checkbox"
                checked={settings.showWalkInSidebar}
                onChange={(e) => update("showWalkInSidebar", e.target.checked)}
              />
              Show walk-in queue sidebar
            </label>
          </div>
        </div>

        {error && (
          <div className="tbk-alert tbk-alert-error" role="alert">
            {error}
          </div>
        )}

        <div className="tbk-kiosk-settings-footer">
          <button
            type="button"
            className="tbk-button-primary"
            onClick={handleSave}
            disabled={isSaving}
          >
            {isSaving ? "Saving..." : "Save Settings"}
          </button>
          <button
            type="button"
            className="tbk-button-secondary"
            onClick={onClose}
            disabled={isSaving}
          >
            Cancel
          </button>
        </div>
      </aside>
    </div>
  );
}

const NO_FIELDS: KioskSettingsValues["fields"] = {
  customerName: false,
  customerEmail: false,
  customerPhone: false,
  serviceName: false,
  bookingStatus: false,
  price: false,
  location: false,
  notes: false,
};

/** An emptied number field holds NaN, which must render as an empty field */
function numberValue(value: number): number | "" {
  return Number.isNaN(value) ? "" : value;
}

/** Why these settings cannot be saved, by the rules of `validateKioskSettings` in core */
function findProblem(settings: KioskSettingsValues): string | null {
  const { dayStartHour, dayEndHour, autoLockMinutes } = settings;
  if (!(dayStartHour >= 0 && dayStartHour <= 23)) return "Start hour must be between 0 and 23.";
  if (!(dayEndHour >= 1 && dayEndHour <= 24)) return "End hour must be between 1 and 24.";
  if (dayEndHour <= dayStartHour) return "End hour must be later than the start hour.";
  if (!(autoLockMinutes >= 0)) return "Auto-lock timeout must be 0 or more minutes.";
  return null;
}
