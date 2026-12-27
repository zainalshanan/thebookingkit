/** Variables available in email templates */
export interface EmailTemplateVars {
  bookingId: string;
  eventTitle: string;
  providerName: string;
  customerName: string;
  customerEmail: string;
  date: string;
  time: string;
  duration: string;
  timezone: string;
  location?: string;
  managementUrl?: string;
  unsubscribeUrl?: string;
  cancelReason?: string;
  oldDate?: string;
  oldTime?: string;
  newDate?: string;
  newTime?: string;
  /** Title of the provider copy, e.g. "New Booking" */
  heading?: string;
}

/** Escape the characters that are significant in HTML text and attributes. */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Collapse control characters (including line breaks) to spaces, so that a
 * user-supplied value cannot add extra lines to an email header.
 */
export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim();
}

/**
 * Interpolate template variables into a template string.
 *
 * Variables use the format `{variableName}`; unknown or unset ones are left as
 * they are. Wrap optional parts in `{#variableName}...{/variableName}` to drop
 * them when that variable is empty.
 *
 * @param options.format - `"html"` (default) HTML-escapes the values. Use
 *   `"text"` for plain-text bodies, where escaping would corrupt names and URLs.
 */
export function interpolateTemplate(
  template: string,
  vars: EmailTemplateVars,
  options?: { format?: "html" | "text" },
): string {
  const values = vars as unknown as Record<string, string | undefined>;
  return template
    .replace(/\{#(\w+)\}([\s\S]*?)\{\/\1\}/g, (_match, key, body) =>
      values[key] ? body : "",
    )
    .replace(/\{(\w+)\}/g, (match, key) => {
      const value = values[key];
      if (value == null) return match;
      return options?.format === "text" ? value : escapeHtml(value);
    });
}

/** Default booking confirmation email template (HTML) */
export const CONFIRMATION_EMAIL_HTML = `
<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
  <h2>Booking Confirmed</h2>
  <p>Hi {customerName},</p>
  <p>Your booking has been confirmed. Here are the details:</p>
  <table style="width: 100%; border-collapse: collapse;">
    <tr><td style="padding: 8px; font-weight: bold;">Service</td><td style="padding: 8px;">{eventTitle}</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Provider</td><td style="padding: 8px;">{providerName}</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Date</td><td style="padding: 8px;">{date}</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Time</td><td style="padding: 8px;">{time} ({timezone})</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Duration</td><td style="padding: 8px;">{duration}</td></tr>
{#location}    <tr><td style="padding: 8px; font-weight: bold;">Location</td><td style="padding: 8px;">{location}</td></tr>
{/location}  </table>
{#managementUrl}  <p style="margin-top: 20px;">
    <a href="{managementUrl}" style="display: inline-block; padding: 12px 24px; background: #0070f3; color: white; text-decoration: none; border-radius: 6px;">
      Manage Booking
    </a>
  </p>
{/managementUrl}{#unsubscribeUrl}  <p style="margin-top: 30px; font-size: 12px; color: #666;">
    <a href="{unsubscribeUrl}">Unsubscribe</a> from booking notifications.
  </p>
{/unsubscribeUrl}</div>
`.trim();

/** Default booking confirmation email (plain text) */
export const CONFIRMATION_EMAIL_TEXT = `
Booking Confirmed

Hi {customerName},

Your booking has been confirmed:

Service: {eventTitle}
Provider: {providerName}
Date: {date}
Time: {time} ({timezone})
Duration: {duration}
{#location}Location: {location}
{/location}{#managementUrl}
Manage your booking: {managementUrl}
{/managementUrl}{#unsubscribeUrl}
To unsubscribe: {unsubscribeUrl}
{/unsubscribeUrl}
`.trim();

/** Default reminder email template */
export const REMINDER_EMAIL_HTML = `
<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
  <h2>Appointment Reminder</h2>
  <p>Hi {customerName},</p>
  <p>This is a reminder about your upcoming appointment:</p>
  <table style="width: 100%; border-collapse: collapse;">
    <tr><td style="padding: 8px; font-weight: bold;">Service</td><td style="padding: 8px;">{eventTitle}</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Provider</td><td style="padding: 8px;">{providerName}</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Date</td><td style="padding: 8px;">{date}</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Time</td><td style="padding: 8px;">{time} ({timezone})</td></tr>
{#location}    <tr><td style="padding: 8px; font-weight: bold;">Location</td><td style="padding: 8px;">{location}</td></tr>
{/location}  </table>
{#managementUrl}  <p style="margin-top: 20px;">
    <a href="{managementUrl}" style="display: inline-block; padding: 12px 24px; background: #0070f3; color: white; text-decoration: none; border-radius: 6px;">
      Manage Booking
    </a>
  </p>
{/managementUrl}{#unsubscribeUrl}  <p style="margin-top: 30px; font-size: 12px; color: #666;">
    <a href="{unsubscribeUrl}">Unsubscribe</a>
  </p>
{/unsubscribeUrl}</div>
`.trim();

/** Default cancellation email template */
export const CANCELLATION_EMAIL_HTML = `
<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
  <h2>Booking Cancelled</h2>
  <p>Hi {customerName},</p>
  <p>Your booking has been cancelled:</p>
  <table style="width: 100%; border-collapse: collapse;">
    <tr><td style="padding: 8px; font-weight: bold;">Service</td><td style="padding: 8px;">{eventTitle}</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Date</td><td style="padding: 8px;">{date}</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Time</td><td style="padding: 8px;">{time} ({timezone})</td></tr>
{#location}    <tr><td style="padding: 8px; font-weight: bold;">Location</td><td style="padding: 8px;">{location}</td></tr>
{/location}{#cancelReason}    <tr><td style="padding: 8px; font-weight: bold;">Reason</td><td style="padding: 8px;">{cancelReason}</td></tr>
{/cancelReason}  </table>
{#unsubscribeUrl}  <p style="margin-top: 30px; font-size: 12px; color: #666;">
    <a href="{unsubscribeUrl}">Unsubscribe</a>
  </p>
{/unsubscribeUrl}</div>
`.trim();

/** Default reschedule email template */
export const RESCHEDULE_EMAIL_HTML = `
<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
  <h2>Booking Rescheduled</h2>
  <p>Hi {customerName},</p>
  <p>Your booking has been rescheduled:</p>
  <table style="width: 100%; border-collapse: collapse;">
    <tr><td style="padding: 8px; font-weight: bold;">Service</td><td style="padding: 8px;">{eventTitle}</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Previous</td><td style="padding: 8px;">{oldDate} at {oldTime}</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">New Date</td><td style="padding: 8px;">{newDate}</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">New Time</td><td style="padding: 8px;">{newTime} ({timezone})</td></tr>
{#location}    <tr><td style="padding: 8px; font-weight: bold;">Location</td><td style="padding: 8px;">{location}</td></tr>
{/location}  </table>
{#managementUrl}  <p style="margin-top: 20px;">
    <a href="{managementUrl}" style="display: inline-block; padding: 12px 24px; background: #0070f3; color: white; text-decoration: none; border-radius: 6px;">
      Manage Booking
    </a>
  </p>
{/managementUrl}{#unsubscribeUrl}  <p style="margin-top: 30px; font-size: 12px; color: #666;">
    <a href="{unsubscribeUrl}">Unsubscribe</a>
  </p>
{/unsubscribeUrl}</div>
`.trim();

/** Default reminder email (plain text) */
export const REMINDER_EMAIL_TEXT = `
Appointment Reminder

Hi {customerName},

This is a reminder about your upcoming appointment:

Service: {eventTitle}
Provider: {providerName}
Date: {date}
Time: {time} ({timezone})
{#location}Location: {location}
{/location}{#managementUrl}
Manage your booking: {managementUrl}
{/managementUrl}{#unsubscribeUrl}
To unsubscribe: {unsubscribeUrl}
{/unsubscribeUrl}
`.trim();

/** Default cancellation email (plain text) */
export const CANCELLATION_EMAIL_TEXT = `
Booking Cancelled

Hi {customerName},

Your booking has been cancelled:

Service: {eventTitle}
Date: {date}
Time: {time} ({timezone})
{#location}Location: {location}
{/location}{#cancelReason}Reason: {cancelReason}
{/cancelReason}{#unsubscribeUrl}
To unsubscribe: {unsubscribeUrl}
{/unsubscribeUrl}
`.trim();

/** Default reschedule email (plain text) */
export const RESCHEDULE_EMAIL_TEXT = `
Booking Rescheduled

Hi {customerName},

Your booking has been rescheduled:

Service: {eventTitle}
Previous: {oldDate} at {oldTime}
New Date: {newDate}
New Time: {newTime} ({timezone})
{#location}Location: {location}
{/location}{#managementUrl}
Manage your booking: {managementUrl}
{/managementUrl}{#unsubscribeUrl}
To unsubscribe: {unsubscribeUrl}
{/unsubscribeUrl}
`.trim();

/**
 * Provider copy of a notification (HTML). Addressed to the provider, names the
 * customer, and leaves out the customer's management and unsubscribe links.
 * The "previous" and "reason" rows only appear when those variables are set.
 */
export const PROVIDER_EMAIL_HTML = `
<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
  <h2>{heading}</h2>
  <p>Hi {providerName},</p>
  <table style="width: 100%; border-collapse: collapse;">
    <tr><td style="padding: 8px; font-weight: bold;">Customer</td><td style="padding: 8px;">{customerName} ({customerEmail})</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Service</td><td style="padding: 8px;">{eventTitle}</td></tr>
{#oldDate}    <tr><td style="padding: 8px; font-weight: bold;">Previous</td><td style="padding: 8px;">{oldDate} at {oldTime}</td></tr>
{/oldDate}    <tr><td style="padding: 8px; font-weight: bold;">Date</td><td style="padding: 8px;">{date}</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Time</td><td style="padding: 8px;">{time} ({timezone})</td></tr>
    <tr><td style="padding: 8px; font-weight: bold;">Duration</td><td style="padding: 8px;">{duration}</td></tr>
{#location}    <tr><td style="padding: 8px; font-weight: bold;">Location</td><td style="padding: 8px;">{location}</td></tr>
{/location}{#cancelReason}    <tr><td style="padding: 8px; font-weight: bold;">Reason</td><td style="padding: 8px;">{cancelReason}</td></tr>
{/cancelReason}  </table>
</div>
`.trim();

/** Provider copy of a notification (plain text). See {@link PROVIDER_EMAIL_HTML}. */
export const PROVIDER_EMAIL_TEXT = `
{heading}

Hi {providerName},

Customer: {customerName} ({customerEmail})
Service: {eventTitle}
{#oldDate}Previous: {oldDate} at {oldTime}
{/oldDate}Date: {date}
Time: {time} ({timezone})
Duration: {duration}
{#location}Location: {location}
{/location}{#cancelReason}Reason: {cancelReason}
{/cancelReason}
`.trim();
