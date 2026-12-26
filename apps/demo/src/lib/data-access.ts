/**
 * Data access layer for the demo app.
 *
 * When DATABASE_URL is set, reads from real Postgres via @thebookingkit/db.
 * Otherwise uses sample data plus the visitor's own cookie sandbox.
 *
 * This dual-mode approach lets the demo work both as a static marketing site
 * (mock data, no DB required) and as a full-stack e2e test target (Docker Postgres).
 */
import type {
  AvailabilityRuleInput,
  AvailabilityOverrideInput,
  BookingInput,
  DateRange,
} from "@thebookingkit/core";
import {
  availabilityOverrides,
  availabilityRules,
  bookingQuestionsResponses,
  bookings,
  eventTypes,
  providers,
  type Database,
} from "@thebookingkit/db";
import { withSerializableRetry } from "@thebookingkit/server";
import { and, asc, eq, gt, inArray, lt } from "drizzle-orm";
import { getDb } from "./db";
import { AVAILABILITY_RULES, toBookingInputs, type StoredBooking } from "./barber-data";
import { DEMO_PROVIDER_USER_ID, SERVICES, type Service } from "./constants";
import { addSandboxBooking, getSandboxBookings, updateSandboxStatus } from "./demo-session";

export type { StoredBooking };

/** Everything the slot engine needs to decide what is bookable */
export interface Schedule {
  rules: AvailabilityRuleInput[];
  overrides: AvailabilityOverrideInput[];
  bookings: BookingInput[];
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Most recent bookings the admin view loads at once */
const ADMIN_PAGE_SIZE = 200;

async function getProviderId(db: Database | Transaction): Promise<string> {
  const [provider] = await db
    .select({ id: providers.id })
    .from(providers)
    .where(eq(providers.userId, DEMO_PROVIDER_USER_ID))
    .limit(1);
  if (!provider) {
    throw new Error("The demo provider is missing. Run: npx tsx src/lib/seed.ts");
  }
  return provider.id;
}

async function loadScheduleFromDb(
  db: Database | Transaction,
  providerId: string,
  range: DateRange,
): Promise<Schedule> {
  // Sequential on purpose: inside a transaction these share one connection
  const rules = await db
    .select()
    .from(availabilityRules)
    .where(eq(availabilityRules.providerId, providerId));
  const overrides = await db
    .select()
    .from(availabilityOverrides)
    .where(eq(availabilityOverrides.providerId, providerId));
  const existing = await db
    .select({ startsAt: bookings.startsAt, endsAt: bookings.endsAt, status: bookings.status })
    .from(bookings)
    .where(
      and(
        eq(bookings.providerId, providerId),
        lt(bookings.startsAt, range.end),
        gt(bookings.endsAt, range.start),
      ),
    );

  return {
    rules: rules.map((r) => ({
      rrule: r.rrule,
      startTime: r.startTime,
      endTime: r.endTime,
      timezone: r.timezone,
      validFrom: r.validFrom ?? undefined,
      validUntil: r.validUntil ?? undefined,
    })),
    overrides: overrides.map((o) => ({
      date: o.date,
      startTime: o.startTime ?? undefined,
      endTime: o.endTime ?? undefined,
      isUnavailable: o.isUnavailable,
    })),
    bookings: existing,
  };
}

/**
 * Load the barber's schedule around a date range — from DB or sample data.
 *
 * @param range - UTC range the caller will compute slots for
 */
export async function getSchedule(range: DateRange): Promise<Schedule> {
  const db = getDb();
  if (!db) {
    return {
      rules: AVAILABILITY_RULES,
      overrides: [],
      bookings: toBookingInputs(await getSandboxBookings()),
    };
  }
  return loadScheduleFromDb(db, await getProviderId(db), range);
}

/** Get all bookings (full objects) for the admin view — from DB or the visitor's sandbox */
export async function getAllBookings(): Promise<StoredBooking[]> {
  const db = getDb();
  if (!db) return getSandboxBookings();

  const providerId = await getProviderId(db);
  const rows = await db
    .select({ booking: bookings, eventType: eventTypes })
    .from(bookings)
    .innerJoin(eventTypes, eq(bookings.eventTypeId, eventTypes.id))
    .where(eq(bookings.providerId, providerId))
    .orderBy(asc(bookings.startsAt))
    .limit(ADMIN_PAGE_SIZE);
  if (rows.length === 0) return [];

  const answers = await db
    .select()
    .from(bookingQuestionsResponses)
    .where(inArray(bookingQuestionsResponses.bookingId, rows.map((r) => r.booking.id)));

  return rows.map(({ booking, eventType }) => {
    const own = answers.filter((a) => a.bookingId === booking.id);
    const service: Service = SERVICES.find((s) => s.slug === eventType.slug) ?? {
      slug: eventType.slug,
      title: eventType.title,
      duration: eventType.durationMinutes,
      description: eventType.description ?? "",
      price: (eventType.priceCents ?? 0) / 100,
      icon: "scissors",
    };
    return {
      id: booking.id,
      service,
      startsAt: booking.startsAt,
      endsAt: booking.endsAt,
      status: booking.status,
      customerName: booking.customerName,
      customerEmail: booking.customerEmail,
      customerPhone: booking.customerPhone ?? undefined,
      notes: (booking.metadata as { notes?: string } | null)?.notes,
      responses:
        own.length > 0
          ? Object.fromEntries(own.map((a) => [a.questionKey, a.responseValue ?? ""]))
          : undefined,
      createdAt: booking.createdAt,
    };
  });
}

/**
 * Check a slot and book it as one atomic step.
 *
 * In database mode the check and the insert share a SERIALIZABLE transaction,
 * so nothing can change between them, and `withSerializableRetry()` reruns the
 * whole thing if Postgres aborts it. The `bookings_no_overlap` EXCLUDE
 * constraint is the last line of defence and surfaces as `BookingConflictError`.
 *
 * @param booking - Validated booking
 * @param range - UTC range of existing bookings `assertAvailable` needs to see
 * @param assertAvailable - Throws if the slot can't be booked. May run more than once.
 * @throws {BookingConflictError} If the slot is already taken
 * @throws {SerializationRetryExhaustedError} If contention outlasts the retries
 */
export async function bookSlot(
  booking: Omit<StoredBooking, "id" | "createdAt">,
  range: DateRange,
  assertAvailable: (schedule: Schedule) => void,
): Promise<StoredBooking> {
  const db = getDb();
  if (!db) {
    assertAvailable(await getSchedule(range));
    return addSandboxBooking(booking);
  }
  return bookSlotInDb(db, booking, range, assertAvailable);
}

/**
 * Database half of {@link bookSlot}, separate so it can be tested against any Postgres.
 *
 * @param db - Database client
 * @param booking - Validated booking
 * @param range - UTC range of existing bookings `assertAvailable` needs to see
 * @param assertAvailable - Throws if the slot can't be booked
 */
export async function bookSlotInDb(
  db: Database,
  booking: Omit<StoredBooking, "id" | "createdAt">,
  range: DateRange,
  assertAvailable: (schedule: Schedule) => void,
): Promise<StoredBooking> {
  return withSerializableRetry(() =>
    db.transaction(
      async (tx) => {
        const providerId = await getProviderId(tx);
        const [eventType] = await tx
          .select({ id: eventTypes.id })
          .from(eventTypes)
          .where(
            and(
              eq(eventTypes.slug, booking.service.slug),
              eq(eventTypes.providerId, providerId),
              eq(eventTypes.isActive, true),
            ),
          )
          .limit(1);
        if (!eventType) throw new Error(`Event type "${booking.service.slug}" is not seeded.`);

        assertAvailable(await loadScheduleFromDb(tx, providerId, range));

        const [row] = await tx
          .insert(bookings)
          .values({
            eventTypeId: eventType.id,
            providerId,
            startsAt: booking.startsAt,
            endsAt: booking.endsAt,
            status: booking.status as "pending" | "confirmed",
            customerName: booking.customerName,
            customerEmail: booking.customerEmail,
            customerPhone: booking.customerPhone ?? null,
            metadata: booking.notes ? { notes: booking.notes } : {},
          })
          .returning();

        const answers = Object.entries(booking.responses ?? {});
        if (answers.length > 0) {
          await tx.insert(bookingQuestionsResponses).values(
            answers.map(([questionKey, responseValue]) => ({
              bookingId: row.id,
              questionKey,
              responseValue,
            })),
          );
        }

        return { ...booking, id: row.id, createdAt: row.createdAt };
      },
      { isolationLevel: "serializable" },
    ),
  );
}

/**
 * Move a booking from one status to another — in DB or the visitor's sandbox.
 *
 * The current status is part of the update's WHERE clause, so two admins acting
 * on the same booking can't both succeed from a stale view. In Postgres an
 * audit trigger records the change in `booking_events`.
 *
 * @param id - Booking id
 * @param from - Status the booking must currently have
 * @param to - New status
 * @returns Whether a booking was updated
 */
export async function updateBookingStatus(id: string, from: string, to: string): Promise<boolean> {
  const db = getDb();
  if (!db) return updateSandboxStatus(id, from, to);
  if (!UUID_RE.test(id)) return false;

  type Status = (typeof bookings.$inferSelect)["status"];
  const updated = await db
    .update(bookings)
    .set({ status: to as Status, updatedAt: new Date() })
    .where(and(eq(bookings.id, id), eq(bookings.status, from as Status)))
    .returning({ id: bookings.id });
  return updated.length > 0;
}
