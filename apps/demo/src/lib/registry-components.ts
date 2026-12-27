/** One component in the registry */
export interface RegistryComponent {
  name: string;
  description: string;
}

/**
 * Every component `npx @thebookingkit/cli add <name>` can install.
 *
 * Mirrors COMPONENT_REGISTRY in packages/cli/src/registry.ts, minus its hooks.
 * The e2e suite compares the two, so a listed name is always installable.
 */
export const REGISTRY_CATEGORIES: { label: string; components: RegistryComponent[] }[] = [
  {
    label: "Booking Flow",
    components: [
      { name: "booking-calendar", description: "Date picker for selecting a booking date" },
      { name: "time-slot-picker", description: "Time slot grid for selecting an available time" },
      { name: "booking-questions", description: "Custom question form for collecting booking info" },
      { name: "booking-confirmation", description: "Success screen after a booking is created" },
      { name: "booking-status-badge", description: "Status pill for booking lifecycle states" },
      { name: "booking-management-view", description: "Customer-facing cancel/reschedule flow" },
      { name: "recurring-booking-picker", description: "Recurring series picker for repeating appointments" },
      { name: "seats-picker", description: "Seat availability display for group events" },
    ],
  },
  {
    label: "Admin & Dashboard",
    components: [
      { name: "availability-editor", description: "Weekly schedule editor with time range inputs" },
      { name: "override-manager", description: "Date-specific availability override manager" },
      { name: "admin-schedule-view", description: "Calendar view of all bookings for a provider" },
      { name: "booking-lifecycle-actions", description: "Confirm/reject/cancel/no-show action buttons" },
      { name: "manual-booking-form", description: "Admin form for creating bookings manually" },
      { name: "provider-auth", description: "Login/signup/password-reset form for providers" },
      { name: "workflow-builder", description: "Visual workflow automation builder" },
      { name: "webhook-manager", description: "Webhook subscription management with delivery history" },
    ],
  },
  {
    label: "Walk-In & Queue",
    components: [
      { name: "walk-in-entry-form", description: "Form for adding walk-in customers to the queue" },
      { name: "walk-in-toggle", description: "Toggle switch to enable/disable walk-in acceptance" },
      { name: "walk-in-analytics", description: "Analytics dashboard for walk-in queue metrics" },
      { name: "queue-display", description: "Public-facing queue status display for waiting customers" },
      { name: "queue-manager", description: "Admin queue management with start/skip/remove actions" },
      { name: "queue-ticket", description: "Individual queue ticket display with position and wait time" },
    ],
  },
  {
    label: "Kiosk",
    components: [
      { name: "kiosk-calendar", description: "Multi-provider day, 3-day and week calendar with drag-and-drop rescheduling and off-hours dimming" },
      { name: "kiosk-settings-panel", description: "Settings panel for configuring kiosk display options" },
      { name: "kiosk-shell", description: "Full-screen kiosk shell with a header, fullscreen mode and optional PIN" },
      { name: "break-block-form", description: "Form for adding break or block-off periods to the schedule" },
    ],
  },
  {
    label: "Payments, Routing & Teams",
    components: [
      { name: "payment-gate", description: "Payment form wrapper for Stripe Elements" },
      { name: "payment-history", description: "Payment history table with filtering and revenue summary" },
      { name: "event-type-deposit-fields", description: "Fieldset for a fixed or percentage deposit per event type" },
      { name: "routing-form", description: "Customer intake form with conditional routing" },
      { name: "team-assignment-editor", description: "Team member assignment strategy editor" },
      { name: "embed-configurator", description: "Admin embed code generator for inline/popup/float modes" },
    ],
  },
];

/** Total shown in the marketing copy, counted so it can't drift. */
export const REGISTRY_COMPONENT_COUNT = REGISTRY_CATEGORIES.reduce(
  (total, category) => total + category.components.length,
  0,
);
