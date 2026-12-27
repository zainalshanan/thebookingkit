import { sanitizeHeaderValue } from "../email-templates.js";

/**
 * Email sending adapter interface.
 * No implementation ships with the package. Implement it for Resend, SendGrid, AWS SES,
 * or Postmark by implementing this interface.
 */
export interface EmailAdapter {
  /** Send a single email */
  send(options: SendEmailOptions): Promise<EmailResult>;
  /** Send multiple emails in a batch */
  sendBatch(emails: SendEmailOptions[]): Promise<EmailResult[]>;
  /** Get delivery status of a previously sent email */
  getDeliveryStatus?(messageId: string): Promise<EmailDeliveryStatus>;
}

/** Options for sending an email */
export interface SendEmailOptions {
  /** Recipient email address */
  to: string;
  /** Subject line */
  subject: string;
  /** HTML body */
  html: string;
  /** Plain text body (fallback) */
  text?: string;
  /** From address (defaults to configured sender) */
  from?: string;
  /** Reply-to address */
  replyTo?: string;
  /** Additional headers (List-Unsubscribe, etc.) */
  headers?: Record<string, string>;
  /** File attachments */
  attachments?: EmailAttachment[];
  /** Tags for categorization */
  tags?: Record<string, string>;
  /**
   * The same for every attempt at the same notification to the same recipient.
   * Job runners retry a whole step when one of its emails fails, so pass this to
   * the provider (Resend: `Idempotency-Key`) or skip keys already sent;
   * otherwise a retry can email the same person again.
   */
  idempotencyKey?: string;
}

/** An email attachment */
export interface EmailAttachment {
  filename: string;
  /**
   * Raw file content; strings are UTF-8 text, not base64. Providers that
   * expect base64 (Resend, SendGrid, Postmark) need the adapter to encode it.
   */
  content: string | Buffer;
  contentType?: string;
}

/** Result of sending an email */
export interface EmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

/** Delivery status of an email */
export interface EmailDeliveryStatus {
  status: "sent" | "delivered" | "bounced" | "complained" | "failed";
  timestamp: Date;
}

/**
 * Generate an ICS calendar attachment for a booking.
 */
export function generateICSAttachment(booking: {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  location?: string;
  description?: string;
  organizerEmail?: string;
  attendeeEmail: string;
}): EmailAttachment {
  const formatICSDate = (d: Date) =>
    d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//TheBookingKit//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${sanitizeHeaderValue(booking.id)}@thebookingkit`,
    `DTSTART:${formatICSDate(booking.startsAt)}`,
    `DTEND:${formatICSDate(booking.endsAt)}`,
    `SUMMARY:${escapeICS(booking.title)}`,
    booking.location ? `LOCATION:${escapeICS(booking.location)}` : "",
    booking.description ? `DESCRIPTION:${escapeICS(booking.description)}` : "",
    booking.organizerEmail ? `ORGANIZER:mailto:${sanitizeHeaderValue(booking.organizerEmail)}` : "",
    `ATTENDEE:mailto:${sanitizeHeaderValue(booking.attendeeEmail)}`,
    `DTSTAMP:${formatICSDate(new Date())}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .filter(Boolean)
    .join("\r\n");

  return {
    filename: "booking.ics",
    content: ics,
    contentType: "text/calendar",
  };
}

function escapeICS(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    // RFC 5545 has a single line-break escape, \n
    .replace(/\r\n|\r|\n/g, "\\n");
}
