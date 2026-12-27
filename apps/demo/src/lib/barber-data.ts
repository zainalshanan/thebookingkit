/**
 * Barber shop schedule and sample bookings.
 * Used directly in mock mode and inserted by the seed script in database mode.
 */
import type { AvailabilityRuleInput, BookingInput } from "@thebookingkit/core";
import { BARBER_SHOP, SERVICES, type Service } from "./constants";
import { WEEKDAYS, makeET, nextDatesOn } from "./demo-utils";

// ---------------------------------------------------------------------------
// Availability Rules — Mon-Sat, closed Sundays
// ---------------------------------------------------------------------------

export const AVAILABILITY_RULES: AvailabilityRuleInput[] = [
  {
    rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
    startTime: "09:00",
    endTime: "19:00",
    timezone: BARBER_SHOP.timezone,
  },
  {
    rrule: "FREQ=WEEKLY;BYDAY=SA",
    startTime: "10:00",
    endTime: "17:00",
    timezone: BARBER_SHOP.timezone,
  },
];

// Seed bookings
// ---------------------------------------------------------------------------

/** A booking as the demo stores and displays it */
export interface StoredBooking {
  id: string;
  service: Service;
  startsAt: Date;
  endsAt: Date;
  status: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  notes?: string;
  responses?: Record<string, string>;
  createdAt: Date;
}

/**
 * Build the sample bookings every visitor starts with.
 *
 * Computed per call, not at module load: a server that stays up for a week
 * would otherwise keep showing "tomorrow's" appointments from last week.
 * The database seed script inserts these same bookings, so both modes match.
 *
 * @param now - Reference instant
 */
export function getSeedBookings(now: Date = new Date()): StoredBooking[] {
  const [day1, day2, day3] = nextDatesOn(3, WEEKDAYS, now);
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000);

  return [
    {
      id: "demo-bk-001",
      service: SERVICES[0],
      startsAt: makeET(day1, 9, 0),
      endsAt: makeET(day1, 9, 30),
      status: "confirmed",
      customerName: "Alex Rivera",
      customerEmail: "alex@example.com",
      customerPhone: "(555) 111-2222",
      createdAt: ago(24),
    },
    {
      id: "demo-bk-002",
      service: SERVICES[2],
      startsAt: makeET(day1, 10, 0),
      endsAt: makeET(day1, 10, 45),
      status: "confirmed",
      customerName: "Jordan Lee",
      customerEmail: "jordan@example.com",
      responses: { style: "Fade", beard_length: "Short stubble" },
      createdAt: ago(20),
    },
    {
      id: "demo-bk-003",
      service: SERVICES[1],
      startsAt: makeET(day1, 14, 0),
      endsAt: makeET(day1, 14, 20),
      status: "pending",
      customerName: "Sam Patel",
      customerEmail: "sam@example.com",
      createdAt: ago(1),
    },
    {
      id: "demo-bk-004",
      service: SERVICES[3],
      startsAt: makeET(day2, 11, 0),
      endsAt: makeET(day2, 11, 30),
      status: "confirmed",
      customerName: "Casey Morgan",
      customerEmail: "casey@example.com",
      createdAt: ago(12),
    },
    {
      id: "demo-bk-005",
      service: SERVICES[0],
      startsAt: makeET(day2, 15, 0),
      endsAt: makeET(day2, 15, 30),
      status: "cancelled",
      customerName: "Taylor Kim",
      customerEmail: "taylor@example.com",
      createdAt: ago(48),
    },
    {
      id: "demo-bk-006",
      service: SERVICES[5],
      startsAt: makeET(day3, 13, 0),
      endsAt: makeET(day3, 14, 15),
      status: "confirmed",
      customerName: "Riley Chen",
      customerEmail: "riley@example.com",
      responses: { style: "Pompadour", allergies: "Sensitive to fragrances", first_visit: "Yes" },
      createdAt: ago(2),
    },
  ];
}

/**
 * Reduce stored bookings to what the slot engine needs.
 *
 * @param bookings - Stored bookings
 */
export function toBookingInputs(bookings: StoredBooking[]): BookingInput[] {
  return bookings.map((b) => ({
    startsAt: b.startsAt,
    endsAt: b.endsAt,
    status: b.status as BookingInput["status"],
  }));
}
