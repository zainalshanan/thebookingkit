"use client";

import React, { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { cn } from "../utils/cn.js";

/** Embed mode option */
export type EmbedModeOption = "inline" | "popup" | "float";

/** Event type option for the configurator */
export interface EmbedEventTypeOption {
  slug: string;
  title: string;
}

/** Props for the EmbedConfigurator component */
export interface EmbedConfiguratorProps {
  /** Available event types to embed */
  eventTypes: EmbedEventTypeOption[];
  /** Provider ID */
  providerId: string;
  /** Base URL of the The Booking Kit instance */
  baseUrl: string;
  /**
   * URL of the embed script you host. The kit ships no script yet, only the
   * markup it is called with. Default: `{baseUrl}/embed/thebookingkit-embed.js`,
   * the same as `generateEmbedSnippet()` in `@thebookingkit/core`.
   */
  scriptUrl?: string;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

/**
 * Admin component for generating embed code snippets.
 *
 * Lets the admin configure embed mode, event type, and brand colors,
 * then generates ready-to-paste HTML snippets for all three modes.
 *
 * @example
 * ```tsx
 * <EmbedConfigurator
 *   eventTypes={eventTypes}
 *   providerId="my-provider"
 *   baseUrl="https://booking.example.com"
 * />
 * ```
 */
export function EmbedConfigurator({
  eventTypes,
  providerId,
  baseUrl,
  scriptUrl = `${baseUrl.trim().replace(/\/+$/, "")}/embed/thebookingkit-embed.js`,
  className,
  style,
}: EmbedConfiguratorProps) {
  const [chosenSlug, setSelectedSlug] = useState("");
  // Derived, so event types that load later (or disappear) are handled
  const selectedSlug = eventTypes.some((et) => et.slug === chosenSlug)
    ? chosenSlug
    : (eventTypes[0]?.slug ?? "");
  const [mode, setMode] = useState<EmbedModeOption>("inline");
  const [primaryColor, setPrimaryColor] = useState("#6366f1");
  /** What is in the hex field; only complete colors reach the snippet */
  const [colorText, setColorText] = useState(primaryColor);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  const handleColorChange = (value: string) => {
    setColorText(value);
    if (/^#[0-9a-f]{6}$/i.test(value)) setPrimaryColor(value);
  };

  const snippets = useMemo(() => {
    if (!selectedSlug) return { inline: "", popup: "", float: "" };

    const baseAttrs = [
      `src="${escapeAttribute(scriptUrl)}"`,
      `data-provider="${escapeAttribute(providerId)}"`,
      `data-event-type="${escapeAttribute(selectedSlug)}"`,
      `data-color-primary="${primaryColor}"`,
    ];

    return {
      inline: `<div id="tbk-booking"></div>\n<script\n  ${[...baseAttrs, 'data-mode="inline"', 'data-container="#tbk-booking"'].join("\n  ")}\n  async\n></script>`,
      popup: `<script\n  ${[...baseAttrs, 'data-mode="popup"'].join("\n  ")}\n  async\n></script>`,
      float: `<script\n  ${[...baseAttrs, 'data-mode="float"'].join("\n  ")}\n  async\n></script>`,
    };
  }, [selectedSlug, providerId, scriptUrl, primaryColor]);

  const handleCopy = useCallback(
    async (text: string, key: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopyFailed(false);
        setCopied(key);
        clearTimeout(copiedTimer.current);
        copiedTimer.current = setTimeout(() => setCopied(null), 2000);
      } catch {
        // No permission, or no clipboard at all on a page without https
        setCopied(null);
        setCopyFailed(true);
      }
    },
    [],
  );

  return (
    <div
      className={cn("tbk-embed-configurator", className)}
      style={style}
    >
      <h3>Embed Booking Flow</h3>

      {/* Configuration */}
      <div className="tbk-embed-config">
        <div className="tbk-field">
          <label htmlFor="embed-event-type" className="tbk-label">
            Event Type
          </label>
          <select
            id="embed-event-type"
            className="tbk-select"
            value={selectedSlug}
            onChange={(e) => setSelectedSlug(e.target.value)}
          >
            {eventTypes.map((et) => (
              <option key={et.slug} value={et.slug}>
                {et.title}
              </option>
            ))}
          </select>
        </div>

        <div className="tbk-field">
          <label htmlFor="embed-color" className="tbk-label">
            Primary Color
          </label>
          <div className="tbk-color-input">
            <input
              id="embed-color"
              type="color"
              value={primaryColor}
              onChange={(e) => handleColorChange(e.target.value)}
            />
            <input
              type="text"
              className="tbk-input"
              aria-label="Primary color hex value"
              value={colorText}
              onChange={(e) => handleColorChange(e.target.value)}
              onBlur={() => setColorText(primaryColor)}
              pattern="^#[0-9A-Fa-f]{6}$"
            />
          </div>
        </div>
      </div>

      {/* Mode tabs */}
      <div className="tbk-embed-tabs">
        {(["inline", "popup", "float"] as EmbedModeOption[]).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            className={cn(
              "tbk-embed-tab",
              mode === m && "tbk-embed-tab-active",
            )}
            onClick={() => setMode(m)}
          >
            {m.charAt(0).toUpperCase() + m.slice(1)}
          </button>
        ))}
      </div>

      {/* Mode description */}
      <p className="tbk-embed-description">
        {mode === "inline" &&
          "Renders the booking calendar directly inside your page."}
        {mode === "popup" &&
          "Opens the booking flow in a centered modal overlay when triggered."}
        {mode === "float" &&
          "Adds a persistent floating button to open the booking flow."}
      </p>

      {/* Snippet */}
      <div className="tbk-embed-snippet-wrapper">
        <pre className="tbk-embed-snippet">
          <code>{snippets[mode]}</code>
        </pre>
        <button
          type="button"
          className="tbk-button-secondary tbk-copy-btn"
          onClick={() => handleCopy(snippets[mode], mode)}
        >
          {copied === mode ? "Copied!" : "Copy"}
        </button>
      </div>

      {copyFailed && (
        <p className="tbk-error" role="alert">
          The code could not be copied. Select it and copy it by hand.
        </p>
      )}

      {/* All snippets at a glance */}
      <details className="tbk-embed-all-snippets">
        <summary>All modes</summary>
        {(["inline", "popup", "float"] as EmbedModeOption[]).map((m) => (
          <div key={m} className="tbk-embed-snippet-block">
            <div className="tbk-embed-snippet-header">
              <strong>{m}</strong>
              <button
                type="button"
                className="tbk-button-secondary"
                onClick={() => handleCopy(snippets[m], m)}
              >
                {copied === m ? "Copied!" : "Copy"}
              </button>
            </div>
            <pre className="tbk-embed-snippet">
              <code>{snippets[m]}</code>
            </pre>
          </div>
        ))}
      </details>
    </div>
  );
}

/** Escape a value for a double-quoted HTML attribute */
function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
