"use client";

import { BookingCalendarPreview } from "./registry-previews/booking-calendar-preview";
import { TimeSlotPreview } from "./registry-previews/time-slot-preview";
import { StatusBadgePreview } from "./registry-previews/status-badge-preview";
import { SeatsPickerPreview } from "./registry-previews/seats-picker-preview";
import { QueueDisplayPreview } from "./registry-previews/queue-display-preview";
import { REGISTRY_CATEGORIES, REGISTRY_COMPONENT_COUNT } from "@/lib/registry-components";
import { AvailabilityEditorPreview } from "./registry-previews/availability-editor-preview";
import { useCopy } from "@/lib/use-copy";

const LIVE_PREVIEWS = [
  {
    name: "booking-calendar",
    label: "BookingCalendar",
    category: "Booking Flow",
    description: "Date picker with availability indicators and timezone display",
    component: BookingCalendarPreview,
  },
  {
    name: "time-slot-picker",
    label: "TimeSlotPicker",
    category: "Booking Flow",
    description: "Selectable time slots grouped by Morning, Afternoon, Evening",
    component: TimeSlotPreview,
  },
  {
    name: "booking-status-badge",
    label: "BookingStatusBadge",
    category: "Booking Flow",
    description: "All 7 booking states rendered as color-coded badges",
    component: StatusBadgePreview,
  },
  {
    name: "seats-picker",
    label: "SeatsPicker",
    category: "Booking Flow",
    description: "Seat capacity visualization with reservation button",
    component: SeatsPickerPreview,
  },
  {
    name: "queue-display",
    label: "QueueDisplay",
    category: "Walk-In & Queue",
    description: "Public-facing auto-refreshing queue with wait estimates",
    component: QueueDisplayPreview,
  },
  {
    name: "availability-editor",
    label: "AvailabilityEditor",
    category: "Admin & Dashboard",
    description: "Weekly schedule editor with day toggles and time ranges",
    component: AvailabilityEditorPreview,
  },
];

function CopyBtn({ name }: { name: string }) {
  const [copied, copy] = useCopy();
  const command = `npx @thebookingkit/cli add ${name}`;

  const handleCopy = () => {
    void copy(command);
  };

  return (
    <button
      onClick={handleCopy}
      aria-label={`Copy install command for ${name}`}
      style={{
        background: "none",
        border: "none",
        fontSize: "0.68rem",
        color: "var(--text-muted)",
        cursor: "pointer",
        padding: 0,
        fontFamily: "inherit",
        flexShrink: 0,
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function ComponentCopyBtn({ name }: { name: string }) {
  const [copied, copy] = useCopy();
  const command = `npx @thebookingkit/cli add ${name}`;

  const handleCopy = () => {
    void copy(command);
  };

  return (
    <div className="component-install">
      <code>{command}</code>
      <button className="component-copy-btn" onClick={handleCopy} aria-label={`Copy install command for ${name}`}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function UILibrarySection() {
  return (
    <section className="section-shell" id="components">
      <div className="section-inner">
        <div className="section-header">
          <span className="section-eyebrow">UI Component Library</span>
          <h2 className="section-title-lg">{REGISTRY_COMPONENT_COUNT} Copy-Paste Components</h2>
          <p className="section-desc">
            React components built on shadcn/ui conventions. Add them to your project with the CLI.
            You own the source — customize freely.
          </p>
        </div>

        <div
          style={{
            background: "var(--surface-alt)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            padding: "1rem 1.25rem",
            marginBottom: "2rem",
            display: "flex",
            alignItems: "center",
            gap: "1rem",
            flexWrap: "wrap",
          }}
        >
          <div>
            <div style={{ fontSize: "0.82rem", fontWeight: 600, color: "var(--text)", marginBottom: "0.2rem" }}>
              Install any component
            </div>
            <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
              Components are copied directly into your project — not imported from npm.
              They follow shadcn/ui conventions and are fully TypeScript-typed.
            </div>
          </div>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: "0.85rem", background: "var(--brand)", color: "rgba(255,255,255,0.8)", padding: "0.55rem 1rem", borderRadius: "var(--radius-sm)", whiteSpace: "nowrap", flexShrink: 0 }}>
            npx @thebookingkit/cli add &lt;name&gt;
          </div>
        </div>

        {/* Live Component Previews */}
        <div style={{ marginBottom: "2.5rem" }}>
          <h3 style={{ fontSize: "1rem", fontWeight: 700, color: "var(--text)", marginBottom: "1rem" }}>
            Live Previews
          </h3>
          <div
            className="live-preview"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(min(340px, 100%), 1fr))",
              gap: "1.25rem",
            }}
          >
            {LIVE_PREVIEWS.map((preview) => (
              <div
                key={preview.name}
                className="component-preview"
                data-testid="component-preview"
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius)",
                  overflow: "hidden",
                  minWidth: 0,
                }}
              >
                <div
                  style={{
                    padding: "0.75rem 1rem",
                    borderBottom: "1px solid var(--border)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.4rem" }}>
                    <div style={{ fontFamily: "var(--font-mono)", fontSize: "0.82rem", fontWeight: 600, color: "var(--accent)" }}>
                      {preview.label}
                    </div>
                    <span style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>
                      {preview.category}
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", background: "var(--surface-dark, rgba(0,0,0,0.2))", borderRadius: 6, padding: "0.3rem 0.55rem", minWidth: 0 }}>
                    <code style={{ fontFamily: "var(--font-mono)", fontSize: "0.68rem", color: "var(--text-muted)", flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
                      npx @thebookingkit/cli add {preview.name}
                    </code>
                    <CopyBtn name={preview.name} />
                  </div>
                </div>
                <div style={{ padding: "1rem", minHeight: 120 }}>
                  <preview.component />
                </div>
                <div
                  style={{
                    padding: "0.5rem 1rem",
                    borderTop: "1px solid var(--border)",
                    fontSize: "0.75rem",
                    color: "var(--text-muted)",
                  }}
                >
                  {preview.description}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Full Component Catalog */}
        <h3 style={{ fontSize: "1rem", fontWeight: 700, color: "var(--text)", marginBottom: "1rem" }}>
          Full Component Catalog
        </h3>
        <div className="components-grid">
          {REGISTRY_CATEGORIES.map((cat) => (
            <div key={cat.label} className="component-category">
              <div className="component-category-label">{cat.label}</div>
              <div className="component-list">
                {cat.components.map((comp) => (
                  <div key={comp.name} className="component-item">
                    <div className="component-item-name">{comp.name}</div>
                    <div className="component-item-desc">{comp.description}</div>
                    <ComponentCopyBtn name={comp.name} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
