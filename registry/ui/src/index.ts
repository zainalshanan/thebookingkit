// Hooks
export { useAvailability, type UseAvailabilityParams, type UseAvailabilityReturn } from "./hooks/use-availability.js";
export { useProvider, type UseProviderOptions, type UseProviderReturn, type ProviderProfile } from "./hooks/use-provider.js";

// Customer Components
export { BookingCalendar, type BookingCalendarProps } from "./components/booking-calendar.js";
export { TimeSlotPicker, type TimeSlotPickerProps } from "./components/time-slot-picker.js";
export { BookingQuestions, type BookingQuestionsProps, type BookingFormData } from "./components/booking-questions.js";
export { BookingConfirmation, type BookingConfirmationProps } from "./components/booking-confirmation.js";
export { BookingStatusBadge, type BookingStatusBadgeProps, type BookingStatus } from "./components/booking-status-badge.js";
export { BookingManagementView, type BookingManagementViewProps, type BookingDetail } from "./components/booking-management-view.js";

// Host/Admin Components
export { AvailabilityEditor, scheduleToRRules, type AvailabilityEditorProps, type WeeklySchedule, type TimeRange } from "./components/availability-editor.js";
export { OverrideManager, type OverrideManagerProps, type OverrideEntry } from "./components/override-manager.js";
export { AdminScheduleView, type AdminScheduleViewProps, type ScheduleBooking } from "./components/admin-schedule-view.js";
export { BookingLifecycleActions, type BookingLifecycleActionsProps } from "./components/booking-lifecycle-actions.js";
export { ManualBookingForm, type ManualBookingFormProps, type ManualBookingFormValues, type EventTypeOption } from "./components/manual-booking-form.js";
export { ProviderAuth, type ProviderAuthProps } from "./components/provider-auth.js";

// Payment Components
export { PaymentGate, type PaymentGateProps, type PaymentGateMode } from "./components/payment-gate.js";
export { PaymentHistory, type PaymentHistoryProps, type PaymentDisplayRecord } from "./components/payment-history.js";
export { EventTypeDepositFields, type EventTypeDepositFieldsProps } from "./components/event-type-deposit-fields.js";

// Workflow Components
export { WorkflowBuilder, type WorkflowBuilderProps, type WorkflowFormValues, type BuilderAction, type BuilderCondition, type LegacyBuilderAction, type WorkflowLogDisplay, type TriggerOption, type ActionTypeOption } from "./components/workflow-builder.js";

// Webhook Components
export { WebhookManager, type WebhookManagerProps, type WebhookDisplay, type WebhookDeliveryLog } from "./components/webhook-manager.js";

// Routing Components
export { RoutingForm, type RoutingFormProps, type RoutingFormField } from "./components/routing-form.js";

// Team Components
export { TeamAssignmentEditor, type TeamAssignmentEditorProps, type TeamMemberDisplay } from "./components/team-assignment-editor.js";

// Recurring & Seats Components
export { RecurringBookingPicker, type RecurringBookingPickerProps, type OccurrenceDisplay } from "./components/recurring-booking-picker.js";
export { SeatsPicker, type SeatsPickerProps } from "./components/seats-picker.js";

// Embed Components
export { EmbedConfigurator, type EmbedConfiguratorProps, type EmbedEventTypeOption, type EmbedModeOption } from "./components/embed-configurator.js";

// Walk-In Queue Components (E-19)
export { WalkInEntryForm, type WalkInEntryFormProps, type WalkInEntryFormValues, type WalkInEntryResult, type WalkInProvider, type WalkInEventType } from "./components/walk-in-entry-form.js";
export { QueueDisplay, type QueueDisplayProps, type QueueDisplayEntry } from "./components/queue-display.js";
export { QueueTicket, type QueueTicketProps } from "./components/queue-ticket.js";
export { QueueManager, type QueueManagerProps, type QueueManagerEntry } from "./components/queue-manager.js";
export { WalkInToggle, type WalkInToggleProps } from "./components/walk-in-toggle.js";
export { WalkInAnalytics, type WalkInAnalyticsProps, type WalkInAnalyticsData } from "./components/walk-in-analytics.js";

// Kiosk Mode Components (E-20)
export { KioskCalendar, type KioskCalendarProps, type KioskEvent, type KioskColorMode, type KioskCalendarView, type KioskScheduleEntry } from "./components/kiosk-calendar.js";
export { KioskSettingsPanel, type KioskSettingsPanelProps, type KioskSettingsValues, type BlockDensity, type ColorCoding, type KioskView } from "./components/kiosk-settings-panel.js";
export { BreakBlockForm, type BreakBlockFormProps, type BreakBlockFormValues, type BlockType } from "./components/break-block-form.js";
export { KioskShell, type KioskShellProps } from "./components/kiosk-shell.js";

// Utilities
export { cn } from "./utils/cn.js";
export type { ScheduleRule } from "./utils/availability-rules.js";
