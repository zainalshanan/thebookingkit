/**
 * Calendar sync adapter interface.
 * No implementation ships with the package: implement it for Google Calendar or similar.
 * Swap to Outlook Calendar or CalDAV by implementing this interface.
 */
export interface CalendarAdapter {
  /** Create a calendar event for a booking */
  createEvent(options: CalendarEventOptions): Promise<CalendarEventResult>;
  /** Update an existing calendar event */
  updateEvent(eventId: string, options: Partial<CalendarEventOptions>): Promise<CalendarEventResult>;
  /** Delete a calendar event */
  deleteEvent(eventId: string): Promise<void>;
  /** Get conflicts (busy times) from external calendar */
  getConflicts(timeMin: Date, timeMax: Date): Promise<CalendarConflict[]>;
}

/** Options for creating/updating a calendar event */
export interface CalendarEventOptions {
  /** Event title */
  title: string;
  /** Event description/notes */
  description?: string;
  /** Event start time */
  startsAt: Date;
  /** Event end time */
  endsAt: Date;
  /** Event location */
  location?: string;
  /** Attendee email addresses */
  attendees?: string[];
  /** Provider's timezone */
  timezone?: string;
  /**
   * Booking this event belongs to. Jobs can be retried after the event was
   * created, so derive the external event ID (or a lookup key) from it to
   * avoid creating duplicates.
   */
  bookingId?: string;
}

/** Result of creating/updating a calendar event */
export interface CalendarEventResult {
  /** External calendar event ID */
  eventId: string;
  /** Link to the calendar event */
  eventUrl?: string;
}

/** A busy time period from an external calendar */
export interface CalendarConflict {
  /** Start of busy period */
  start: Date;
  /** End of busy period */
  end: Date;
}
