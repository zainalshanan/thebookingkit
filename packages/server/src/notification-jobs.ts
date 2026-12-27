/**
 * Notification job payload types and helper functions for E-06.
 *
 * These types are used by background job functions (Inngest, Trigger.dev, BullMQ, etc.)
 * when sending booking notification emails and syncing calendar events.
 *
 * The actual job implementation lives in the consumer app (or a provided Inngest
 * functions file), but the payload shapes and builder functions are framework-agnostic.
 */

import type {
  EmailAdapter,
  SendEmailOptions,
  CalendarAdapter,
  CalendarEventOptions,
  JobAdapter,
} from "./adapters/index.js";
import { generateICSAttachment } from "./adapters/index.js";
import { formatDate, formatTime } from "./date-formatters.js";
import {
  interpolateTemplate,
  sanitizeHeaderValue,
  CONFIRMATION_EMAIL_HTML,
  CONFIRMATION_EMAIL_TEXT,
  REMINDER_EMAIL_HTML,
  REMINDER_EMAIL_TEXT,
  CANCELLATION_EMAIL_HTML,
  CANCELLATION_EMAIL_TEXT,
  RESCHEDULE_EMAIL_HTML,
  RESCHEDULE_EMAIL_TEXT,
  PROVIDER_EMAIL_HTML,
  PROVIDER_EMAIL_TEXT,
  type EmailTemplateVars,
} from "./email-templates.js";
import { JOB_NAMES } from "./adapters/job-adapter.js";

// ---------------------------------------------------------------------------
// Payload types for each notification job
// ---------------------------------------------------------------------------

/** Common booking data included in every notification payload */
export interface NotificationBookingData {
  bookingId: string;
  eventTitle: string;
  providerName: string;
  providerEmail: string;
  customerName: string;
  customerEmail: string;
  /** ISO datetime strings */
  startsAt: string;
  endsAt: string;
  timezone: string;
  location?: string;
  /** Signed management URL for the customer */
  managementUrl?: string;
  /** Unsubscribe URL */
  unsubscribeUrl?: string;
}

/** Payload for SEND_CONFIRMATION_EMAIL job */
export interface ConfirmationEmailPayload extends NotificationBookingData {
  /** Whether to also send a notification to the provider */
  notifyProvider?: boolean;
}

/** Payload for SEND_REMINDER_EMAIL job */
export interface ReminderEmailPayload extends NotificationBookingData {
  /** How many hours before the appointment this reminder is for (e.g., 24 or 1) */
  reminderHours: number;
}

/** Payload for SEND_CANCELLATION_EMAIL job */
export interface CancellationEmailPayload extends NotificationBookingData {
  /** Who initiated the cancellation */
  cancelledBy: "customer" | "provider" | "system";
  /** Optional reason for cancellation */
  reason?: string;
}

/** Payload for SEND_RESCHEDULE_EMAIL job */
export interface RescheduleEmailPayload extends NotificationBookingData {
  /** Original booking datetime strings */
  oldStartsAt: string;
  oldEndsAt: string;
}

/** Payload for SYNC_CALENDAR_EVENT job */
export interface CalendarSyncPayload {
  bookingId: string;
  providerId: string;
  /** External calendar event ID (for updates/deletes) */
  externalEventId?: string;
  eventTitle: string;
  customerName: string;
  customerEmail: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  location?: string;
  description?: string;
}

/** Payload for DELETE_CALENDAR_EVENT job */
export interface CalendarDeletePayload {
  bookingId: string;
  providerId: string;
  externalEventId: string;
}

/** Payload for AUTO_REJECT_PENDING job */
export interface AutoRejectPendingPayload {
  bookingId: string;
  /** Actor to record in the booking_event */
  actor?: string;
}

/** Who a notification can be sent to. */
export type NotificationRecipient = "customer" | "provider";

/** Options for the functions that email both the customer and the provider. */
export interface SendNotificationOptions {
  /**
   * Limit the send to these recipients. Job runners retry the whole step when
   * one send fails, so send to each recipient in its own step to avoid
   * emailing the other one again (or honour `idempotencyKey` in the adapter).
   * Defaults to everyone.
   */
  recipients?: NotificationRecipient[];
}

// ---------------------------------------------------------------------------
// Helper functions for building notification payloads
// ---------------------------------------------------------------------------

/**
 * Format a UTC datetime string in a given timezone for email templates.
 *
 * @returns `{ date, time }` formatted for the email template variables
 */
export function formatDateTimeForEmail(
  isoString: string,
  timezone: string,
): { date: string; time: string } {
  const dt = new Date(isoString);
  return {
    date: formatDate(dt, timezone),
    time: formatTime(dt, timezone),
  };
}

/**
 * Calculate duration in human-readable form from start/end ISO strings.
 */
export function formatDurationForEmail(startsAt: string, endsAt: string): string {
  const ms = new Date(endsAt).getTime() - new Date(startsAt).getTime();
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} minutes`;
  const hours = Math.floor(mins / 60);
  const remainder = mins % 60;
  return remainder === 0
    ? `${hours} hour${hours !== 1 ? "s" : ""}`
    : `${hours}h ${remainder}m`;
}

// ---------------------------------------------------------------------------
// Job execution helpers (framework-agnostic)
// ---------------------------------------------------------------------------

/**
 * Send a booking confirmation email to the customer (and optionally the provider).
 *
 * Call this from your Inngest/Trigger.dev/BullMQ job handler.
 *
 * @example
 * ```ts
 * // In your Inngest function:
 * export const sendConfirmation = inngest.createFunction(
 *   { id: "send-confirmation-email" },
 *   { event: JOB_NAMES.SEND_CONFIRMATION_EMAIL },
 *   async ({ event, step }) => {
 *     // One step per recipient: a retry never re-sends the one that worked.
 *     await step.run("customer", () =>
 *       sendConfirmationEmail(event.data, emailAdapter, { recipients: ["customer"] }));
 *     await step.run("provider", () =>
 *       sendConfirmationEmail(event.data, emailAdapter, { recipients: ["provider"] }));
 *   },
 * );
 * ```
 *
 * @throws If any email could not be sent, so the job runner retries.
 */
export async function sendConfirmationEmail(
  payload: ConfirmationEmailPayload,
  emailAdapter: EmailAdapter,
  options?: SendNotificationOptions,
): Promise<void> {
  const { date, time } = formatDateTimeForEmail(payload.startsAt, payload.timezone);
  const duration = formatDurationForEmail(payload.startsAt, payload.endsAt);

  const vars: EmailTemplateVars = {
    bookingId: payload.bookingId,
    eventTitle: payload.eventTitle,
    providerName: payload.providerName,
    customerName: payload.customerName,
    customerEmail: payload.customerEmail,
    date,
    time,
    duration,
    timezone: payload.timezone,
    location: payload.location,
    managementUrl: payload.managementUrl,
    unsubscribeUrl: payload.unsubscribeUrl,
  };

  const icsAttachment = generateBookingICS(payload);

  const emails: OutgoingEmails = {
    customer: {
      to: payload.customerEmail,
      subject: `Booking Confirmed: ${payload.eventTitle} on ${date}`,
      html: interpolateTemplate(CONFIRMATION_EMAIL_HTML, vars),
      text: interpolateTemplate(CONFIRMATION_EMAIL_TEXT, vars, { format: "text" }),
      attachments: icsAttachment ? [icsAttachment] : undefined,
      headers: buildEmailHeaders(payload.unsubscribeUrl),
    },
  };
  if (payload.notifyProvider) {
    emails.provider = providerEmail(
      payload,
      `New Booking: ${payload.customerName} — ${payload.eventTitle}`,
      { ...vars, heading: "New Booking" },
    );
  }

  await sendEmails(emailAdapter, `confirmation:${payload.bookingId}:${payload.startsAt}`, emails, options);
}

/**
 * Send a reminder email to the customer before their appointment.
 *
 * Does nothing if the appointment has already started (e.g. the job ran late).
 * The payload is a snapshot taken when the reminder was scheduled: before
 * calling this, load the booking and skip the reminder if it was cancelled or
 * its start time no longer matches `payload.startsAt`.
 *
 * @throws If the email could not be sent, so the job runner retries.
 */
export async function sendReminderEmail(
  payload: ReminderEmailPayload,
  emailAdapter: EmailAdapter,
): Promise<void> {
  if (new Date(payload.startsAt).getTime() <= Date.now()) return;

  const { date, time } = formatDateTimeForEmail(payload.startsAt, payload.timezone);

  const vars: EmailTemplateVars = {
    bookingId: payload.bookingId,
    eventTitle: payload.eventTitle,
    providerName: payload.providerName,
    customerName: payload.customerName,
    customerEmail: payload.customerEmail,
    date,
    time,
    duration: formatDurationForEmail(payload.startsAt, payload.endsAt),
    timezone: payload.timezone,
    location: payload.location,
    managementUrl: payload.managementUrl,
    unsubscribeUrl: payload.unsubscribeUrl,
  };

  const key = `reminder-${payload.reminderHours}h:${payload.bookingId}:${payload.startsAt}`;
  await sendEmails(emailAdapter, key, {
    customer: {
      to: payload.customerEmail,
      subject: `Reminder: ${payload.eventTitle} in ${formatReminderLead(payload.reminderHours)}`,
      html: interpolateTemplate(REMINDER_EMAIL_HTML, vars),
      text: interpolateTemplate(REMINDER_EMAIL_TEXT, vars, { format: "text" }),
      headers: buildEmailHeaders(payload.unsubscribeUrl),
    },
  });
}

/**
 * Send cancellation notification emails to customer and provider.
 *
 * @param options - Limit which recipients are emailed, e.g. one per job step.
 * @throws If any email could not be sent, so the job runner retries.
 */
export async function sendCancellationEmail(
  payload: CancellationEmailPayload,
  emailAdapter: EmailAdapter,
  options?: SendNotificationOptions,
): Promise<void> {
  const { date, time } = formatDateTimeForEmail(payload.startsAt, payload.timezone);

  const vars: EmailTemplateVars = {
    bookingId: payload.bookingId,
    eventTitle: payload.eventTitle,
    providerName: payload.providerName,
    customerName: payload.customerName,
    customerEmail: payload.customerEmail,
    date,
    time,
    duration: formatDurationForEmail(payload.startsAt, payload.endsAt),
    timezone: payload.timezone,
    location: payload.location,
    unsubscribeUrl: payload.unsubscribeUrl,
    cancelReason: payload.reason,
  };

  await sendEmails(
    emailAdapter,
    `cancellation:${payload.bookingId}`,
    {
      customer: {
        to: payload.customerEmail,
        subject: `Booking Cancelled: ${payload.eventTitle}`,
        html: interpolateTemplate(CANCELLATION_EMAIL_HTML, vars),
        text: interpolateTemplate(CANCELLATION_EMAIL_TEXT, vars, { format: "text" }),
        headers: buildEmailHeaders(payload.unsubscribeUrl),
      },
      provider: providerEmail(
        payload,
        `Booking Cancelled by ${payload.cancelledBy}: ${payload.customerName}`,
        { ...vars, heading: "Booking Cancelled" },
      ),
    },
    options,
  );
}

/**
 * Send reschedule notification emails to customer and provider.
 *
 * @param options - Limit which recipients are emailed, e.g. one per job step.
 * @throws If any email could not be sent, so the job runner retries.
 */
export async function sendRescheduleEmail(
  payload: RescheduleEmailPayload,
  emailAdapter: EmailAdapter,
  options?: SendNotificationOptions,
): Promise<void> {
  const { date: newDate, time: newTime } = formatDateTimeForEmail(
    payload.startsAt,
    payload.timezone,
  );
  const { date: oldDate, time: oldTime } = formatDateTimeForEmail(
    payload.oldStartsAt,
    payload.timezone,
  );

  const vars: EmailTemplateVars = {
    bookingId: payload.bookingId,
    eventTitle: payload.eventTitle,
    providerName: payload.providerName,
    customerName: payload.customerName,
    customerEmail: payload.customerEmail,
    date: newDate,
    time: newTime,
    duration: formatDurationForEmail(payload.startsAt, payload.endsAt),
    timezone: payload.timezone,
    location: payload.location,
    managementUrl: payload.managementUrl,
    unsubscribeUrl: payload.unsubscribeUrl,
    oldDate,
    oldTime,
    newDate,
    newTime,
  };

  await sendEmails(
    emailAdapter,
    `reschedule:${payload.bookingId}:${payload.oldStartsAt}:${payload.startsAt}`,
    {
      customer: {
        to: payload.customerEmail,
        subject: `Booking Rescheduled: ${payload.eventTitle}`,
        html: interpolateTemplate(RESCHEDULE_EMAIL_HTML, vars),
        text: interpolateTemplate(RESCHEDULE_EMAIL_TEXT, vars, { format: "text" }),
        headers: buildEmailHeaders(payload.unsubscribeUrl),
      },
      provider: providerEmail(
        payload,
        `Booking Rescheduled: ${payload.customerName} — ${payload.eventTitle}`,
        { ...vars, heading: "Booking Rescheduled" },
      ),
    },
    options,
  );
}

/**
 * Schedule the auto-rejection of a pending booking using the job adapter.
 *
 * Call this immediately after creating a booking that requires confirmation.
 *
 * @param bookingId - ID of the pending booking
 * @param deadline - Date at which to auto-reject (from `getAutoRejectDeadline`)
 * @param jobs - Your `JobAdapter` instance
 * @returns The scheduled job ID (store it if you need to cancel on manual confirm/reject)
 */
export async function scheduleAutoReject(
  bookingId: string,
  deadline: Date,
  jobs: JobAdapter,
): Promise<string> {
  const payload: AutoRejectPendingPayload = { bookingId, actor: "system" };
  return jobs.schedule(JOB_NAMES.AUTO_REJECT_PENDING, payload, deadline);
}

/**
 * Sync a confirmed booking to the provider's connected calendar.
 *
 * Updates the event when `payload.externalEventId` is set (reschedules),
 * otherwise creates one.
 *
 * @returns The external event ID. Store it and pass it to later calls.
 */
export async function syncBookingToCalendar(
  payload: CalendarSyncPayload,
  calendarAdapter: CalendarAdapter,
): Promise<string | undefined> {
  const event: CalendarEventOptions = {
    title: `${payload.eventTitle} — ${payload.customerName}`,
    description:
      payload.description ??
      `Customer: ${payload.customerName} (${payload.customerEmail})`,
    startsAt: new Date(payload.startsAt),
    endsAt: new Date(payload.endsAt),
    timezone: payload.timezone,
    location: payload.location,
    attendees: [payload.customerEmail],
    bookingId: payload.bookingId,
  };
  const result = payload.externalEventId
    ? await calendarAdapter.updateEvent(payload.externalEventId, event)
    : await calendarAdapter.createEvent(event);
  return result.eventId;
}

/**
 * Delete a calendar event when a booking is cancelled.
 *
 * Does nothing without an event ID, i.e. when the booking was never synced.
 */
export async function deleteBookingFromCalendar(
  externalEventId: string | null | undefined,
  calendarAdapter: CalendarAdapter,
): Promise<void> {
  if (!externalEventId) return;
  await calendarAdapter.deleteEvent(externalEventId);
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Emails by recipient, before their idempotency keys are added */
type OutgoingEmails = Partial<Record<NotificationRecipient, SendEmailOptions>>;

/**
 * Send each email, attempting all of them before reporting a failure so one
 * bad address does not keep the other party from being told.
 *
 * @param key - Identifies the notification, the same on every retry
 */
async function sendEmails(
  emailAdapter: EmailAdapter,
  key: string,
  emails: OutgoingEmails,
  options?: SendNotificationOptions,
): Promise<void> {
  const errors: unknown[] = [];
  for (const recipient of ["customer", "provider"] as const) {
    const email = emails[recipient];
    if (!email || (options?.recipients && !options.recipients.includes(recipient))) {
      continue;
    }
    try {
      const result = await emailAdapter.send({
        ...email,
        subject: sanitizeHeaderValue(email.subject),
        idempotencyKey: `${key}:${recipient}`,
      });
      // Adapters may report failure instead of throwing. Surface it, or the
      // job counts as done and the email is lost.
      if (result?.success === false) {
        throw new Error(
          `Failed to send ${recipient} email: ${result.error ?? "unknown error"}`,
        );
      }
    } catch (err) {
      errors.push(err);
    }
  }
  if (errors.length > 0) throw errors[0];
}

/** Build the provider's copy of a notification. */
function providerEmail(
  payload: NotificationBookingData,
  subject: string,
  vars: EmailTemplateVars,
): SendEmailOptions {
  return {
    to: payload.providerEmail,
    subject,
    html: interpolateTemplate(PROVIDER_EMAIL_HTML, vars),
    text: interpolateTemplate(PROVIDER_EMAIL_TEXT, vars, { format: "text" }),
  };
}

/** Format a reminder's lead time, e.g. "1 day", "36 hours" or "30 minutes". */
function formatReminderLead(hours: number): string {
  const [count, unit] =
    hours < 1
      ? [Math.round(hours * 60), "minute"]
      : hours % 24 === 0
        ? [hours / 24, "day"]
        : [hours, "hour"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

function buildEmailHeaders(
  unsubscribeUrl?: string,
): Record<string, string> | undefined {
  if (!unsubscribeUrl) return undefined;
  return {
    "List-Unsubscribe": `<${unsubscribeUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

function generateBookingICS(
  payload: NotificationBookingData,
): { filename: string; content: string; contentType: string } | null {
  try {
    const attachment = generateICSAttachment({
      id: payload.bookingId,
      title: payload.eventTitle,
      startsAt: new Date(payload.startsAt),
      endsAt: new Date(payload.endsAt),
      location: payload.location,
      description: `Booking with ${payload.providerName}`,
      organizerEmail: payload.providerEmail,
      attendeeEmail: payload.customerEmail,
    });
    return {
      filename: attachment.filename,
      content: attachment.content as string,
      contentType: attachment.contentType ?? "text/calendar",
    };
  } catch {
    return null;
  }
}

// Re-export for direct consumers of this module (the canonical export is via index.ts adapters barrel)
export { JOB_NAMES };

