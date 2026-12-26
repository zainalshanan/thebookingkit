/**
 * Integration tests for @thebookingkit/db
 *
 * These tests run against a real PostgreSQL 15 database. They require the
 * DATABASE_URL environment variable to be set and the schema to be pushed via
 * `drizzle-kit push` followed by the custom SQL migrations via
 * `runCustomMigrations()`.
 *
 * Run with:
 *   npm run test:integration
 *
 * Or set DATABASE_URL manually:
 *   DATABASE_URL=postgresql://... vitest run src/__tests__/integration.test.ts
 *
 * The entire suite is skipped when DATABASE_URL is absent, so `vitest run`
 * (unit mode) continues to pass in environments without a database.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq, and, sql, inArray } from "drizzle-orm";
import postgres from "postgres";
import { createDb, type Database } from "../client.js";
import { runCustomMigrations } from "../migrate.js";
import {
  providers,
  eventTypes,
  availabilityRules,
  bookings,
  bookingEvents,
  bookingQuestionsResponses,
  bookingSeats,
  customerPreferences,
  emailDeliveryLog,
  payments,
  resources,
  routingForms,
  routingSubmissions,
  webhookDeliveries,
  webhooks,
  workflowLogs,
  workflows,
} from "../schema/tables.js";

// ---------------------------------------------------------------------------
// Connection setup
// ---------------------------------------------------------------------------

const DATABASE_URL = process.env["DATABASE_URL"];
const hasDb = Boolean(DATABASE_URL);

/**
 * Await a rejected query and return its SQLSTATE. Drizzle ≥ 0.44 wraps the
 * driver error ("Failed query: …") with the postgres error as `cause`, so
 * assert on the code down the chain rather than on message wording.
 */
async function rejectionCode(query: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await query;
  } catch (err) {
    for (let e: unknown = err; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
      const code = (e as { code?: unknown }).code;
      if (typeof code === "string") return code;
    }
    return undefined;
  }
  throw new Error("expected the query to be rejected");
}

let db: Database;

/**
 * Helpers — unique suffix so parallel CI runs do not collide on UNIQUE columns.
 * We use a timestamp prefix combined with a short random suffix.
 */
const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
const uid = (label: string) => `${label}_${runId}`;

// ---------------------------------------------------------------------------
// Cleanup helpers — remove test rows in dependency order after each suite
// ---------------------------------------------------------------------------

/** Ids created during the run, collected so afterAll can delete them cleanly. */
const created = {
  bookingIds: [] as string[],
  availabilityRuleIds: [] as string[],
  eventTypeIds: [] as string[],
  providerIds: [] as string[],
};

async function cleanUp() {
  if (!db) return;

  // booking_events is append-only (trigger blocks DELETE) and has a RESTRICT FK to
  // bookings — meaning we cannot delete a booking while its audit rows exist, and we
  // cannot delete the audit rows directly either. This is intentional in production:
  // the audit trail must outlive the booking for compliance and dispute resolution.
  //
  // In tests we own the table, so we temporarily disable the delete-guard trigger to
  // remove only the audit rows that belong to our test bookings, then re-enable it.
  // This is the same pattern used by anonymize_customer() and is the only supported
  // path for hard-deleting booking audit data outside of GDPR anonymization.
  if (created.bookingIds.length > 0) {
    await db.execute(sql`ALTER TABLE booking_events DISABLE TRIGGER prevent_booking_events_delete`);
    try {
      await db.delete(bookingEvents).where(inArray(bookingEvents.bookingId, created.bookingIds));
    } finally {
      await db.execute(sql`ALTER TABLE booking_events ENABLE TRIGGER prevent_booking_events_delete`);
    }
    await db.delete(bookings).where(inArray(bookings.id, created.bookingIds));
  }

  if (created.availabilityRuleIds.length > 0) {
    await db.delete(availabilityRules).where(inArray(availabilityRules.id, created.availabilityRuleIds));
  }

  if (created.eventTypeIds.length > 0) {
    await db.delete(eventTypes).where(inArray(eventTypes.id, created.eventTypeIds));
  }

  if (created.providerIds.length > 0) {
    await db.delete(providers).where(inArray(providers.id, created.providerIds));
  }
}

// ---------------------------------------------------------------------------
// Suite: guard for missing DATABASE_URL
// ---------------------------------------------------------------------------

describe.skipIf(!hasDb)("@thebookingkit/db — integration tests", () => {
  // -------------------------------------------------------------------------
  // beforeAll — create DB connection
  // -------------------------------------------------------------------------
  beforeAll(async () => {
    // DATABASE_URL is guaranteed non-null inside skipIf(!hasDb).
    // max: 3 keeps the pool small for test isolation.
    db = createDb(DATABASE_URL as string, { max: 3 });
  });

  // -------------------------------------------------------------------------
  // afterAll — clean up rows and close the connection
  // -------------------------------------------------------------------------
  afterAll(async () => {
    await cleanUp();
    // Allow postgres.js to drain its pool. Drizzle wraps the postgres.js
    // client internally; calling db.$client.end() drains the pool cleanly.
    // The cast is necessary because Drizzle's public type does not expose
    // $client, but it is stable at runtime.
    const client = (db as unknown as { $client: { end: () => Promise<void> } })
      .$client;
    if (client?.end) {
      await client.end();
    }
  });

  // =========================================================================
  // 1. Schema creation — verify critical tables exist
  // =========================================================================
  describe("1. Schema creation", () => {
    it("core tables are accessible via information_schema", async () => {
      const tableNames = [
        "providers",
        "event_types",
        "availability_rules",
        "bookings",
        "booking_events",
        "teams",
        "team_members",
      ];

      const rows = await db.execute<{ table_name: string }>(sql`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN (${sql.join(tableNames.map((t) => sql`${t}`), sql`, `)})
        ORDER BY table_name
      `);

      const found = rows.map((r) => r.table_name).sort();
      expect(found).toEqual([...tableNames].sort());
    });

    it("bookings table carries the bookings_no_overlap EXCLUDE constraint", async () => {
      /**
       * The EXCLUDE USING gist constraint is created by the custom migration
       * 0001_setup_extensions.sql, not by drizzle-kit push. If the custom
       * migrations have not been run this assertion will fail — that is
       * intentional, as the constraint is essential for double-booking
       * prevention and must exist in any production-ready database.
       */
      const rows = await db.execute<{ conname: string }>(sql`
        SELECT conname
        FROM pg_constraint
        WHERE conname = 'bookings_no_overlap'
          AND contype = 'x'
      `);

      expect(rows.length).toBe(1);
      expect(rows[0]!.conname).toBe("bookings_no_overlap");
    });

    it("btree_gist extension is installed", async () => {
      const rows = await db.execute<{ extname: string }>(sql`
        SELECT extname FROM pg_extension WHERE extname = 'btree_gist'
      `);
      expect(rows.length).toBe(1);
    });
  });

  // =========================================================================
  // 2. Provider CRUD
  // =========================================================================
  describe("2. Provider CRUD", () => {
    let providerId: string;

    it("inserts a provider and reads it back", async () => {
      const [inserted] = await db
        .insert(providers)
        .values({
          userId: uid("user_crud"),
          displayName: "CRUD Test Provider",
          email: "crud@test.example",
          timezone: "America/Chicago",
        })
        .returning();

      expect(inserted).toBeDefined();
      expect(inserted!.userId).toBe(uid("user_crud"));
      expect(inserted!.displayName).toBe("CRUD Test Provider");
      expect(inserted!.timezone).toBe("America/Chicago");
      expect(inserted!.id).toBeDefined();

      providerId = inserted!.id;
      created.providerIds.push(providerId);
    });

    it("reads the provider back by id", async () => {
      const [row] = await db
        .select()
        .from(providers)
        .where(eq(providers.id, providerId));

      expect(row).toBeDefined();
      expect(row!.displayName).toBe("CRUD Test Provider");
      expect(row!.email).toBe("crud@test.example");
    });

    it("updates displayName and verifies the change", async () => {
      await db
        .update(providers)
        .set({ displayName: "Updated Provider Name" })
        .where(eq(providers.id, providerId));

      const [updated] = await db
        .select()
        .from(providers)
        .where(eq(providers.id, providerId));

      expect(updated!.displayName).toBe("Updated Provider Name");
    });

    it("enforces userId UNIQUE constraint", async () => {
      // Attempt to insert a second provider with the same userId — must fail.
      await expect(
        db.insert(providers).values({
          userId: uid("user_crud"), // same as the first insert
          displayName: "Duplicate Provider",
          timezone: "UTC",
        }),
      ).rejects.toThrow();
    });
  });

  // =========================================================================
  // 3. Event type creation with foreign key to provider
  // =========================================================================
  describe("3. Event type creation", () => {
    let providerId: string;
    let eventTypeId: string;

    beforeAll(async () => {
      const [p] = await db
        .insert(providers)
        .values({
          userId: uid("user_et"),
          displayName: "EventType Provider",
          timezone: "UTC",
        })
        .returning();
      providerId = p!.id;
      created.providerIds.push(providerId);
    });

    it("inserts an event type linked to a provider", async () => {
      const [et] = await db
        .insert(eventTypes)
        .values({
          providerId,
          title: "30-Minute Consultation",
          slug: uid("consult"),
          durationMinutes: 30,
          locationType: "video",
          requiresConfirmation: false,
          maxSeats: 1,
        })
        .returning();

      expect(et).toBeDefined();
      expect(et!.providerId).toBe(providerId);
      expect(et!.title).toBe("30-Minute Consultation");
      expect(et!.durationMinutes).toBe(30);
      expect(et!.locationType).toBe("video");

      eventTypeId = et!.id;
      created.eventTypeIds.push(eventTypeId);
    });

    it("reads the event type back via its provider FK", async () => {
      const [row] = await db
        .select()
        .from(eventTypes)
        .where(
          and(
            eq(eventTypes.providerId, providerId),
            eq(eventTypes.id, eventTypeId),
          ),
        );

      expect(row!.slug).toBe(uid("consult"));
    });

    it("rejects an event type with a non-existent provider_id", async () => {
      await expect(
        db.insert(eventTypes).values({
          providerId: "00000000-0000-0000-0000-000000000000",
          title: "Orphan Event",
          slug: uid("orphan"),
          durationMinutes: 15,
          locationType: "in_person",
          requiresConfirmation: false,
          maxSeats: 1,
        }),
      ).rejects.toThrow();
    });
  });

  // =========================================================================
  // 4. Availability rules — RRULE-based
  // =========================================================================
  describe("4. Availability rules", () => {
    let providerId: string;

    beforeAll(async () => {
      const [p] = await db
        .insert(providers)
        .values({
          userId: uid("user_avail"),
          displayName: "Availability Provider",
          timezone: "America/New_York",
        })
        .returning();
      providerId = p!.id;
      created.providerIds.push(providerId);
    });

    it("inserts RRULE-based availability rules and reads them back", async () => {
      // Monday–Friday 9 AM–5 PM recurring weekly
      const [rule] = await db
        .insert(availabilityRules)
        .values({
          providerId,
          rrule: "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
          startTime: "09:00",
          endTime: "17:00",
          timezone: "America/New_York",
        })
        .returning();

      expect(rule).toBeDefined();
      expect(rule!.providerId).toBe(providerId);
      expect(rule!.rrule).toBe("RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
      expect(rule!.startTime).toBe("09:00");
      expect(rule!.endTime).toBe("17:00");

      created.availabilityRuleIds.push(rule!.id);
    });

    it("inserts a Saturday override rule with a different time window", async () => {
      const [rule] = await db
        .insert(availabilityRules)
        .values({
          providerId,
          rrule: "RRULE:FREQ=WEEKLY;BYDAY=SA",
          startTime: "10:00",
          endTime: "14:00",
          timezone: "America/New_York",
        })
        .returning();

      expect(rule!.startTime).toBe("10:00");
      expect(rule!.endTime).toBe("14:00");

      created.availabilityRuleIds.push(rule!.id);
    });

    it("retrieves all rules for the provider", async () => {
      const rows = await db
        .select()
        .from(availabilityRules)
        .where(eq(availabilityRules.providerId, providerId));

      expect(rows.length).toBeGreaterThanOrEqual(2);
    });
  });

  // =========================================================================
  // 5. Booking creation — verify all key fields round-trip correctly
  // =========================================================================
  describe("5. Booking creation", () => {
    let providerId: string;
    let eventTypeId: string;

    beforeAll(async () => {
      const [p] = await db
        .insert(providers)
        .values({
          userId: uid("user_book"),
          displayName: "Booking Provider",
          timezone: "UTC",
        })
        .returning();
      providerId = p!.id;
      created.providerIds.push(providerId);

      const [et] = await db
        .insert(eventTypes)
        .values({
          providerId,
          title: "Booking Test Event",
          slug: uid("book_et"),
          durationMinutes: 60,
          locationType: "in_person",
          requiresConfirmation: false,
          maxSeats: 1,
        })
        .returning();
      eventTypeId = et!.id;
      created.eventTypeIds.push(eventTypeId);
    });

    it("inserts a booking and reads back all fields", async () => {
      const startsAt = new Date("2026-06-01T10:00:00Z");
      const endsAt = new Date("2026-06-01T11:00:00Z");

      const [booking] = await db
        .insert(bookings)
        .values({
          providerId,
          eventTypeId,
          customerEmail: "alice@example.com",
          customerName: "Alice Wonderland",
          customerPhone: "+15550001234",
          startsAt,
          endsAt,
          status: "pending",
          source: "online",
        })
        .returning();

      expect(booking).toBeDefined();
      expect(booking!.providerId).toBe(providerId);
      expect(booking!.eventTypeId).toBe(eventTypeId);
      expect(booking!.customerEmail).toBe("alice@example.com");
      expect(booking!.customerName).toBe("Alice Wonderland");
      expect(booking!.customerPhone).toBe("+15550001234");
      expect(booking!.status).toBe("pending");
      expect(booking!.source).toBe("online");
      expect(new Date(booking!.startsAt).toISOString()).toBe(
        startsAt.toISOString(),
      );
      expect(new Date(booking!.endsAt).toISOString()).toBe(
        endsAt.toISOString(),
      );

      created.bookingIds.push(booking!.id);
    });
  });

  // =========================================================================
  // 6. Double-booking prevention via EXCLUDE USING gist
  // =========================================================================
  describe("6. Double-booking prevention (EXCLUDE USING gist)", () => {
    /**
     * Known limitation: the bookings_no_overlap EXCLUDE constraint is
     * created by 0001_setup_extensions.sql (a custom migration), NOT by
     * drizzle-kit push. If the custom migrations have not been applied to the
     * target database this test will be skipped with an explanatory message.
     *
     * In the GitHub Actions workflow, both drizzle-kit push and
     * runCustomMigrations() are executed before this suite, so the constraint
     * is always present in CI.
     */

    let providerId: string;
    let eventTypeId: string;
    let constraintExists = false;

    beforeAll(async () => {
      // Detect whether the constraint is present — skip gracefully if not.
      const rows = await db.execute<{ conname: string }>(sql`
        SELECT conname FROM pg_constraint
        WHERE conname = 'bookings_no_overlap' AND contype = 'x'
      `);
      constraintExists = rows.length > 0;

      const [p] = await db
        .insert(providers)
        .values({
          userId: uid("user_dbl"),
          displayName: "Double-Book Provider",
          timezone: "UTC",
        })
        .returning();
      providerId = p!.id;
      created.providerIds.push(providerId);

      const [et] = await db
        .insert(eventTypes)
        .values({
          providerId,
          title: "Double-Book Event",
          slug: uid("dbl_et"),
          durationMinutes: 60,
          locationType: "in_person",
          requiresConfirmation: false,
          maxSeats: 1,
        })
        .returning();
      eventTypeId = et!.id;
      created.eventTypeIds.push(eventTypeId);
    });

    it("rejects a second booking that exactly overlaps the first", async () => {
      if (!constraintExists) {
        console.warn(
          "[SKIP] bookings_no_overlap constraint not found — run custom migrations " +
            "(0001_setup_extensions.sql) to enable this test. " +
            "This is expected when using drizzle-kit push without the custom migration step.",
        );
        return;
      }

      const startsAt = new Date("2026-07-01T14:00:00Z");
      const endsAt = new Date("2026-07-01T15:00:00Z");

      // First booking — must succeed.
      const [first] = await db
        .insert(bookings)
        .values({
          providerId,
          eventTypeId,
          customerEmail: "first@example.com",
          customerName: "First Customer",
          startsAt,
          endsAt,
          status: "confirmed",
          source: "online",
        })
        .returning();

      expect(first).toBeDefined();
      created.bookingIds.push(first!.id);

      // Second booking with identical provider + overlapping time — must fail.
      // PostgreSQL raises SQLSTATE 23P01 (exclusion_violation).
      expect(
        await rejectionCode(
          db.insert(bookings).values({
            providerId, // same provider
            eventTypeId,
            customerEmail: "second@example.com",
            customerName: "Second Customer",
            startsAt, // same window — exact overlap
            endsAt,
            status: "confirmed",
            source: "online",
          }),
        ),
      ).toBe("23P01");
    });

    it("rejects a booking with a partially overlapping window", async () => {
      if (!constraintExists) return;

      // Base booking: 16:00 – 17:00 UTC on 2026-07-02
      const base = { startsAt: new Date("2026-07-02T16:00:00Z"), endsAt: new Date("2026-07-02T17:00:00Z") };
      const [first] = await db
        .insert(bookings)
        .values({
          providerId,
          eventTypeId,
          customerEmail: "overlap_base@example.com",
          customerName: "Overlap Base",
          ...base,
          status: "confirmed",
          source: "online",
        })
        .returning();
      created.bookingIds.push(first!.id);

      // Partial overlap: 16:30 – 17:30 — must be rejected.
      expect(
        await rejectionCode(
          db.insert(bookings).values({
            providerId,
            eventTypeId,
            customerEmail: "overlap_partial@example.com",
            customerName: "Overlap Partial",
            startsAt: new Date("2026-07-02T16:30:00Z"),
            endsAt: new Date("2026-07-02T17:30:00Z"),
            status: "confirmed",
            source: "online",
          }),
        ),
      ).toBe("23P01");
    });

    it("allows a booking for the same provider in a non-overlapping window", async () => {
      if (!constraintExists) return;

      // Non-overlapping: immediately after an existing 18:00–19:00 slot.
      const [first] = await db
        .insert(bookings)
        .values({
          providerId,
          eventTypeId,
          customerEmail: "nooverlap_a@example.com",
          customerName: "No Overlap A",
          startsAt: new Date("2026-07-03T18:00:00Z"),
          endsAt: new Date("2026-07-03T19:00:00Z"),
          status: "confirmed",
          source: "online",
        })
        .returning();
      created.bookingIds.push(first!.id);

      // Adjacent slot starting exactly at 19:00 — no overlap, must succeed.
      const [second] = await db
        .insert(bookings)
        .values({
          providerId,
          eventTypeId,
          customerEmail: "nooverlap_b@example.com",
          customerName: "No Overlap B",
          startsAt: new Date("2026-07-03T19:00:00Z"),
          endsAt: new Date("2026-07-03T20:00:00Z"),
          status: "confirmed",
          source: "online",
        })
        .returning();

      expect(second).toBeDefined();
      created.bookingIds.push(second!.id);
    });

    it("allows overlapping windows when the first booking is cancelled", async () => {
      if (!constraintExists) return;

      // Cancelled bookings are excluded from the EXCLUDE constraint's WHERE
      // clause, so a second booking in the same window must be accepted.
      const startsAt = new Date("2026-07-04T09:00:00Z");
      const endsAt = new Date("2026-07-04T10:00:00Z");

      const [cancelled] = await db
        .insert(bookings)
        .values({
          providerId,
          eventTypeId,
          customerEmail: "cancelled@example.com",
          customerName: "Cancelled Customer",
          startsAt,
          endsAt,
          status: "cancelled", // excluded from constraint
          source: "online",
        })
        .returning();
      created.bookingIds.push(cancelled!.id);

      const [replacement] = await db
        .insert(bookings)
        .values({
          providerId,
          eventTypeId,
          customerEmail: "replacement@example.com",
          customerName: "Replacement Customer",
          startsAt,
          endsAt,
          status: "confirmed",
          source: "online",
        })
        .returning();

      expect(replacement).toBeDefined();
      created.bookingIds.push(replacement!.id);
    });
  });

  // =========================================================================
  // 7. Cascading deletes — deleting a provider cascades to event types
  // =========================================================================
  describe("7. Cascading deletes", () => {
    it("deletes a provider and cascades to their event types", async () => {
      // Create a fresh provider + event type pair that we will delete entirely.
      const [p] = await db
        .insert(providers)
        .values({
          userId: uid("user_cascade"),
          displayName: "Cascade Provider",
          timezone: "UTC",
        })
        .returning();
      const cascadeProviderId = p!.id;

      const [et] = await db
        .insert(eventTypes)
        .values({
          providerId: cascadeProviderId,
          title: "Cascade Event",
          slug: uid("cascade_et"),
          durationMinutes: 30,
          locationType: "in_person",
          requiresConfirmation: false,
          maxSeats: 1,
        })
        .returning();
      const cascadeEventTypeId = et!.id;

      // Confirm both rows exist before deletion.
      const beforeProvider = await db
        .select()
        .from(providers)
        .where(eq(providers.id, cascadeProviderId));
      expect(beforeProvider.length).toBe(1);

      const beforeEventType = await db
        .select()
        .from(eventTypes)
        .where(eq(eventTypes.id, cascadeEventTypeId));
      expect(beforeEventType.length).toBe(1);

      // Delete the provider — event type should cascade.
      await db.delete(providers).where(eq(providers.id, cascadeProviderId));

      // Event type must no longer exist.
      const afterEventType = await db
        .select()
        .from(eventTypes)
        .where(eq(eventTypes.id, cascadeEventTypeId));
      expect(afterEventType.length).toBe(0);
    });

    it("deletes a provider and cascades to their availability rules", async () => {
      const [p] = await db
        .insert(providers)
        .values({
          userId: uid("user_cascade_avail"),
          displayName: "Cascade Avail Provider",
          timezone: "UTC",
        })
        .returning();
      const cascadeProviderId = p!.id;

      const [rule] = await db
        .insert(availabilityRules)
        .values({
          providerId: cascadeProviderId,
          rrule: "RRULE:FREQ=WEEKLY;BYDAY=MO",
          startTime: "09:00",
          endTime: "17:00",
          timezone: "UTC",
        })
        .returning();
      const ruleId = rule!.id;

      await db.delete(providers).where(eq(providers.id, cascadeProviderId));

      const afterRule = await db
        .select()
        .from(availabilityRules)
        .where(eq(availabilityRules.id, ruleId));

      expect(afterRule.length).toBe(0);
    });
  });

  // =========================================================================
  // 8. Booking status transitions — full lifecycle
  // =========================================================================
  describe("8. Booking status transitions", () => {
    let bookingId: string;
    let providerId: string;
    let eventTypeId: string;

    beforeAll(async () => {
      const [p] = await db
        .insert(providers)
        .values({
          userId: uid("user_status"),
          displayName: "Status Provider",
          timezone: "UTC",
        })
        .returning();
      providerId = p!.id;
      created.providerIds.push(providerId);

      const [et] = await db
        .insert(eventTypes)
        .values({
          providerId,
          title: "Status Test Event",
          slug: uid("status_et"),
          durationMinutes: 45,
          locationType: "phone",
          requiresConfirmation: true,
          maxSeats: 1,
        })
        .returning();
      eventTypeId = et!.id;
      created.eventTypeIds.push(eventTypeId);

      const [b] = await db
        .insert(bookings)
        .values({
          providerId,
          eventTypeId,
          customerEmail: "lifecycle@example.com",
          customerName: "Lifecycle Customer",
          startsAt: new Date("2026-08-01T11:00:00Z"),
          endsAt: new Date("2026-08-01T11:45:00Z"),
          status: "pending",
          source: "online",
        })
        .returning();
      bookingId = b!.id;
      created.bookingIds.push(bookingId);
    });

    it("booking starts as pending (requires_confirmation = true)", async () => {
      const [b] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, bookingId));
      expect(b!.status).toBe("pending");
    });

    it("transitions pending -> confirmed", async () => {
      await db
        .update(bookings)
        .set({ status: "confirmed" })
        .where(eq(bookings.id, bookingId));

      const [b] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, bookingId));
      expect(b!.status).toBe("confirmed");
    });

    it("transitions confirmed -> completed", async () => {
      await db
        .update(bookings)
        .set({ status: "completed" })
        .where(eq(bookings.id, bookingId));

      const [b] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, bookingId));
      expect(b!.status).toBe("completed");
    });

    it("can record a booking_event audit trail entry for the confirmed transition", async () => {
      const [event] = await db
        .insert(bookingEvents)
        .values({
          bookingId,
          eventType: "confirmed",
          actor: "test-runner",
          metadata: { note: "integration test confirmation" },
        })
        .returning();

      expect(event).toBeDefined();
      expect(event!.bookingId).toBe(bookingId);
      expect(event!.eventType).toBe("confirmed");
      expect(event!.actor).toBe("test-runner");

    });

    it("can record a booking_event audit trail entry for the completed transition", async () => {
      const [event] = await db
        .insert(bookingEvents)
        .values({
          bookingId,
          eventType: "completed",
          actor: "system",
          metadata: {},
        })
        .returning();

      expect(event).toBeDefined();
      expect(event!.eventType).toBe("completed");

    });

    it("retrieves the full audit trail for the booking in insertion order", async () => {
      const events = await db
        .select()
        .from(bookingEvents)
        .where(eq(bookingEvents.bookingId, bookingId));

      // At minimum the two events inserted above must be present.
      // The audit trigger (if applied) may add additional rows — we only
      // assert on the minimum expected set.
      const types = events.map((e) => e.eventType);
      expect(types).toContain("confirmed");
      expect(types).toContain("completed");
    });

    it("transitions booking to cancelled and back-to-back events are queryable", async () => {
      // Insert a fresh booking to test the cancellation branch without
      // interfering with the lifecycle tracking above.
      const [fresh] = await db
        .insert(bookings)
        .values({
          providerId,
          eventTypeId,
          customerEmail: "cancel_test@example.com",
          customerName: "Cancel Test Customer",
          startsAt: new Date("2026-08-02T15:00:00Z"),
          endsAt: new Date("2026-08-02T15:45:00Z"),
          status: "confirmed",
          source: "admin",
        })
        .returning();
      created.bookingIds.push(fresh!.id);

      await db
        .update(bookings)
        .set({ status: "cancelled" })
        .where(eq(bookings.id, fresh!.id));

      const [cancelled] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, fresh!.id));
      expect(cancelled!.status).toBe("cancelled");
    });

    it("transitions booking to no_show status", async () => {
      const [noShowBooking] = await db
        .insert(bookings)
        .values({
          providerId,
          eventTypeId,
          customerEmail: "noshow@example.com",
          customerName: "No Show Customer",
          startsAt: new Date("2026-08-03T10:00:00Z"),
          endsAt: new Date("2026-08-03T10:45:00Z"),
          status: "confirmed",
          source: "online",
        })
        .returning();
      created.bookingIds.push(noShowBooking!.id);

      await db
        .update(bookings)
        .set({ status: "no_show" })
        .where(eq(bookings.id, noShowBooking!.id));

      const [result] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, noShowBooking!.id));
      expect(result!.status).toBe("no_show");
    });
  });

  // =========================================================================
  // 9. Custom migrations — constraints, functions, triggers, GDPR erasure
  // =========================================================================
  describe("9. Custom migrations", () => {
    let providerId: string;
    let otherProviderId: string;
    let eventTypeId: string;
    let resourceId: string;

    /** Insert a booking directly and track it for cleanup. */
    async function book(
      startsAt: string,
      endsAt: string,
      values: Partial<typeof bookings.$inferInsert> = {},
    ) {
      const [row] = await db
        .insert(bookings)
        .values({
          providerId,
          eventTypeId,
          customerEmail: "constraints@example.com",
          customerName: "Constraint Customer",
          startsAt: new Date(startsAt),
          endsAt: new Date(endsAt),
          status: "confirmed",
          ...values,
        })
        .returning();
      created.bookingIds.push(row!.id);
      return row!;
    }

    beforeAll(async () => {
      const rows = await db
        .insert(providers)
        .values([
          { userId: uid("user_mig_a"), displayName: "Migration Provider A", timezone: "UTC" },
          { userId: uid("user_mig_b"), displayName: "Migration Provider B", timezone: "UTC" },
        ])
        .returning();
      providerId = rows[0]!.id;
      otherProviderId = rows[1]!.id;
      created.providerIds.push(providerId, otherProviderId);

      const [et] = await db
        .insert(eventTypes)
        .values({ providerId, title: "Migration Event", slug: uid("mig_et") })
        .returning();
      eventTypeId = et!.id;
      created.eventTypeIds.push(eventTypeId);

      const [resource] = await db
        .insert(resources)
        .values({ name: "Room", slug: uid("mig_room"), type: "room" })
        .returning();
      resourceId = resource!.id;
    });

    afterAll(async () => {
      // bookings.resource_id is ON DELETE SET NULL
      await db.delete(resources).where(eq(resources.id, resourceId));
    });

    it("can be run again, also from two processes at once", async () => {
      const constraints = () =>
        db.execute<{ conname: string; def: string }>(sql`
          SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE connamespace = 'public'::regnamespace ORDER BY conname`);
      const before = [...(await constraints())];
      const run = () => runCustomMigrations(DATABASE_URL as string, { log: () => {} });
      await Promise.all([run(), run()]);
      expect([...(await constraints())]).toEqual(before);
    });

    it("does not deadlock with a booking in progress", async (ctx) => {
      const [{ version }] = (await db.execute<{ version: string }>(sql`SELECT version()`)) as unknown as [
        { version: string },
      ];
      // PGlite runs one transaction at a time
      if (/wasm|emscripten/i.test(version)) return ctx.skip();

      const client = postgres(DATABASE_URL as string, { max: 1 });
      try {
        let migration: Promise<void> | undefined;
        const [row] = await client.begin(async (tx) => {
          await tx`SELECT 1 FROM event_types WHERE id = ${eventTypeId}`;
          migration = runCustomMigrations(DATABASE_URL as string, { log: () => {} });
          await new Promise((resolve) => setTimeout(resolve, 300));
          return tx`SELECT * FROM create_booking(${providerId}, ${eventTypeId},
            '2027-01-09T10:00:00Z', '2027-01-09T11:00:00Z', 'dl@example.com', 'Dl')`;
        });
        created.bookingIds.push(row!.id as string);
        await migration;
      } finally {
        await client.end();
      }
    });

    it("restores constraints dropped by hand", async () => {
      await db.execute(sql`ALTER TABLE bookings DROP CONSTRAINT bookings_no_overlap`);
      await runCustomMigrations(DATABASE_URL as string, { log: () => {} });
      const rows = await db.execute<{ def: string }>(sql`
        SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conname = 'bookings_no_overlap' AND contype = 'x'`);
      expect(rows[0]!.def).toContain("no_show");
    });

    it("rolls everything back when a migration fails", async () => {
      const run = () => runCustomMigrations(DATABASE_URL as string, { log: () => {} });
      const installed = async () =>
        (await db.execute(sql`SELECT 1 FROM pg_proc WHERE proname = 'anonymize_customer'`)).length;

      // 0003 creates the function, then 0006 fails for want of event_types.
      await db.execute(sql`DROP FUNCTION anonymize_customer(TEXT)`);
      await db.execute(sql`ALTER TABLE event_types RENAME TO event_types_hidden`);
      try {
        expect(await rejectionCode(run())).toBe("42P01");
        expect(await installed()).toBe(0);
      } finally {
        await db.execute(sql`ALTER TABLE event_types_hidden RENAME TO event_types`);
      }
      await run();
      expect(await installed()).toBe(1);
    });

    it("only live bookings hold a provider's slot", async () => {
      await book("2027-01-01T10:00:00Z", "2027-01-01T11:00:00Z", { status: "completed" });
      for (const status of ["cancelled", "rejected", "no_show", "rescheduled"] as const) {
        await book("2027-01-01T10:00:00Z", "2027-01-01T11:00:00Z", { status });
      }
      for (const status of ["pending", "confirmed", "completed"] as const) {
        expect(
          await rejectionCode(book("2027-01-01T10:30:00Z", "2027-01-01T10:45:00Z", { status })),
        ).toBe("23P01");
      }
    });

    it("a resource cannot be double-booked through different providers", async () => {
      await book("2027-01-02T10:00:00Z", "2027-01-02T11:00:00Z", { resourceId });
      expect(
        await rejectionCode(
          book("2027-01-02T10:30:00Z", "2027-01-02T11:30:00Z", {
            providerId: otherProviderId,
            resourceId,
          }),
        ),
      ).toBe("23P01");
      // Without a resource, or right after, there is no conflict.
      await book("2027-01-02T10:30:00Z", "2027-01-02T11:30:00Z", { providerId: otherProviderId });
      await book("2027-01-02T11:00:00Z", "2027-01-02T12:00:00Z", { resourceId });
    });

    it("rejects empty and reversed bookings, which would dodge the overlap check", async () => {
      expect(await rejectionCode(book("2027-01-03T10:00:00Z", "2027-01-03T10:00:00Z"))).toBe("23514");
      expect(await rejectionCode(book("2027-01-03T11:00:00Z", "2027-01-03T10:00:00Z"))).toBe("23514");
    });

    it("rejects negative amounts and impossible capacities", async () => {
      const update = (values: Partial<typeof eventTypes.$inferInsert>) =>
        db.update(eventTypes).set(values).where(eq(eventTypes.id, eventTypeId));
      expect(await rejectionCode(update({ priceCents: -1 }))).toBe("23514");
      expect(await rejectionCode(update({ depositPercentage: 101 }))).toBe("23514");
      expect(await rejectionCode(update({ durationMinutes: 0 }))).toBe("23514");
      expect(await rejectionCode(update({ maxSeats: 0 }))).toBe("23514");
      expect(
        await rejectionCode(
          db.update(resources).set({ capacity: 0 }).where(eq(resources.id, resourceId)),
        ),
      ).toBe("23514");
    });

    it("create_booking() works with only the required arguments", async () => {
      // Databases upgraded from before 0.2.1 kept the old overloads.
      await db.execute(sql`
        CREATE FUNCTION create_booking(
          p_provider_id UUID, p_event_type_id UUID, p_starts_at TIMESTAMPTZ, p_ends_at TIMESTAMPTZ,
          p_customer_email TEXT, p_customer_name TEXT, p_customer_phone TEXT DEFAULT NULL,
          p_metadata JSONB DEFAULT '{}'::jsonb
        ) RETURNS bookings LANGUAGE sql AS 'SELECT * FROM bookings LIMIT 1'`);
      await runCustomMigrations(DATABASE_URL as string, { log: () => {} });

      const [row] = await db.execute<{ id: string; status: string; source: string }>(sql`
        SELECT * FROM create_booking(${providerId}, ${eventTypeId},
          '2027-01-04T10:00:00Z', '2027-01-04T11:00:00Z', 'fn@example.com', 'Fn')`);
      created.bookingIds.push(row!.id);
      expect(row).toMatchObject({ status: "confirmed", source: "online" });
    });

    it("concurrent create_booking() calls for one slot produce one booking", async () => {
      const attempt = () =>
        db.execute<{ id: string }>(sql`
          SELECT * FROM create_booking(${providerId}, ${eventTypeId},
            '2027-01-05T10:00:00Z', '2027-01-05T11:00:00Z', 'race@example.com', 'Race',
            p_source => 'walk_in', p_resource_id => ${resourceId})`);
      const results = await Promise.allSettled([attempt(), attempt(), attempt()]);
      const won = results.filter((r) => r.status === "fulfilled");
      for (const r of won) created.bookingIds.push(r.value[0]!.id);
      expect(won).toHaveLength(1);
      for (const r of results) {
        if (r.status === "rejected") {
          // exclusion_violation, or a deadlock between two inserters
          expect(["23P01", "40P01"]).toContain(await rejectionCode(Promise.reject(r.reason)));
        }
      }
    });

    it("the audit trail names the actor, falling back to 'system'", async () => {
      const client = postgres(DATABASE_URL as string, { max: 1 });
      try {
        const insert = (day: string) =>
          `INSERT INTO bookings (provider_id, event_type_id, customer_email, customer_name, starts_at, ends_at)
           VALUES ('${providerId}', '${eventTypeId}', 'actor@example.com', 'Actor',
                   '${day}T10:00:00Z', '${day}T11:00:00Z') RETURNING id`;
        const first = await client.begin(async (tx) => {
          await tx.unsafe(`SET LOCAL app.current_user_id = 'user_42'`);
          return tx.unsafe(insert("2027-01-06"));
        });
        // Same connection, no user set: Postgres now reports '' for the setting.
        const second = await client.unsafe(insert("2027-01-07"));
        const ids = [first[0]!.id as string, second[0]!.id as string];
        created.bookingIds.push(...ids);

        const events = await db
          .select()
          .from(bookingEvents)
          .where(inArray(bookingEvents.bookingId, ids));
        expect(events.find((e) => e.bookingId === ids[0])!.actor).toBe("user_42");
        expect(events.find((e) => e.bookingId === ids[1])!.actor).toBe("system");
      } finally {
        await client.end();
      }
    });

    it("booking_events rows cannot be changed or deleted", async () => {
      const booking = await book("2027-01-08T10:00:00Z", "2027-01-08T11:00:00Z");
      const own = eq(bookingEvents.bookingId, booking.id);
      expect(await rejectionCode(db.update(bookingEvents).set({ actor: "x" }).where(own))).toBe("P0001");
      expect(await rejectionCode(db.delete(bookingEvents).where(own))).toBe("P0001");
    });

    describe("anonymize_customer()", () => {
      // Unique per run; the second address contains the first as a substring.
      const email = `ann.${runId}@example.com`;
      const otherEmail = `jo${email}`;
      const apostropheEmail = `o'${email}`;
      const erase = async (address: string) => {
        const [row] = await db.execute<{ r: { rows_updated: number; anonymized_email: string } }>(
          sql`SELECT anonymize_customer(${address}) AS r`,
        );
        return row!.r;
      };
      /** Every row in the database that contains the text, as "table: json". */
      const rowsContaining = async (text: string) => {
        const tables = await db.execute<{ t: string }>(
          sql`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'`,
        );
        const found: string[] = [];
        for (const { t } of tables) {
          const rows = await db.execute<{ j: string }>(sql`
            SELECT to_jsonb(x)::text AS j FROM ${sql.identifier(t)} x
            WHERE position(lower(${text}) IN lower(to_jsonb(x)::text)) > 0`);
          found.push(...rows.map((r) => `${t}: ${r.j}`));
        }
        return found;
      };

      let bookingId: string;
      let formId: string;
      let webhookId: string;
      let workflowId: string;

      beforeAll(async () => {
        const name = `Ann ${runId}`;
        const booking = await book("2027-02-01T10:00:00Z", "2027-02-01T11:00:00Z", {
          customerEmail: email,
          customerName: name,
          customerPhone: "+15550001111",
          metadata: { notes: `${name} is allergic to latex` },
        });
        bookingId = booking.id;
        await book("2027-02-02T10:00:00Z", "2027-02-02T11:00:00Z", {
          customerEmail: email.toUpperCase(),
          customerName: name,
        });
        const other = await book("2027-02-03T10:00:00Z", "2027-02-03T11:00:00Z", {
          customerEmail: otherEmail,
          customerName: "Joann",
          metadata: { guests: [email], notes: "keep me" },
        });

        await db.insert(bookingSeats).values([
          { bookingId: other.id, attendeeEmail: email, attendeeName: name },
          { bookingId: other.id, attendeeEmail: otherEmail, attendeeName: "Joann" },
        ]);
        await db.insert(bookingQuestionsResponses).values({
          bookingId,
          questionKey: "about",
          responseValue: `I am ${name}`,
        });
        await db.insert(bookingEvents).values({
          bookingId,
          eventType: "cancelled",
          actor: email,
          metadata: { reason: `${name} is ill`, refundId: "re_1", userId: email },
        });
        await db.insert(payments).values({
          bookingId,
          amountCents: 500,
          paymentType: "deposit",
          stripePaymentIntentId: "pi_1",
          metadata: { customer_email: email, customer_name: name, customer_id: email, chargeId: "ch_1" },
        });
        await db.insert(emailDeliveryLog).values([
          { bookingId, emailType: "confirmation", recipient: email },
          { bookingId: other.id, emailType: "confirmation", recipient: otherEmail },
        ]);
        await db
          .insert(customerPreferences)
          .values([{ email }, { email: email.toUpperCase() }, { email: otherEmail }]);

        const [form] = await db.insert(routingForms).values({ title: "Form" }).returning();
        formId = form!.id;
        await db.insert(routingSubmissions).values([
          { formId, responses: { contact: [{ message: `hi\n${email}. ${name}` }] } },
          { formId, responses: { email: otherEmail } },
          { formId, responses: { email: apostropheEmail } },
          { formId, responses: { note: `reach me at '${email}'` } },
        ]);
        const [hook] = await db
          .insert(webhooks)
          .values({ subscriberUrl: "https://example.com/hook" })
          .returning();
        webhookId = hook!.id;
        await db.insert(webhookDeliveries).values({
          webhookId,
          trigger: "BOOKING_CREATED",
          payload: { payload: { bookingId, responses: { name } } },
        });
        const [workflow] = await db
          .insert(workflows)
          .values({ name: "Reminder", trigger: "booking_created" })
          .returning();
        workflowId = workflow!.id;
        await db.insert(workflowLogs).values({
          workflowId,
          bookingId,
          actionType: "send_email",
          status: "failed",
          error: `${name} <${email}> bounced`,
        });
      });

      afterAll(async () => {
        await db.delete(emailDeliveryLog).where(inArray(emailDeliveryLog.bookingId, created.bookingIds));
        await db.delete(payments).where(inArray(payments.bookingId, created.bookingIds));
        await db.delete(workflows).where(eq(workflows.id, workflowId));
        await db.delete(webhooks).where(eq(webhooks.id, webhookId));
        await db.delete(routingForms).where(eq(routingForms.id, formId));
        await db.execute(sql`
          DELETE FROM customer_preferences
          WHERE email LIKE 'redacted-%@anonymized.local' OR email = ${otherEmail}`);
      });

      it("leaves nothing about the customer in any table", async () => {
        const { anonymized_email } = await erase(` ${email} `);
        expect(anonymized_email).toMatch(/^redacted-[0-9a-f]{12}@anonymized\.local$/);

        expect(await rowsContaining(`Ann ${runId}`)).toEqual([]);
        // The only rows left are of people whose address ends with this one.
        const left = await rowsContaining(email);
        expect(left.filter((r) => r.split(otherEmail).join("").split(apostropheEmail).join("").toLowerCase().includes(email.toLowerCase()))).toEqual([]);

        const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId));
        expect(booking).toMatchObject({ customerEmail: anonymized_email, customerPhone: null, metadata: {} });
      });

      it("keeps other customers, identifiers and amounts", async () => {
        const [other] = await db.select().from(bookings).where(eq(bookings.customerEmail, otherEmail));
        expect(other!.metadata).toMatchObject({ notes: "keep me" });
        const submissions = await db
          .select()
          .from(routingSubmissions)
          .where(eq(routingSubmissions.formId, formId));
        expect(submissions.map((s) => s.responses)).toContainEqual({ email: otherEmail });
        expect(submissions.map((s) => s.responses)).toContainEqual({ email: apostropheEmail });

        const [payment] = await db.select().from(payments).where(eq(payments.bookingId, bookingId));
        expect(payment).toMatchObject({
          amountCents: 500,
          stripePaymentIntentId: "pi_1",
          metadata: { chargeId: "ch_1", customer_name: "[REDACTED]" },
        });
        const events = await db.select().from(bookingEvents).where(eq(bookingEvents.bookingId, bookingId));
        expect(events.find((e) => e.eventType === "cancelled")!.metadata).toEqual({
          reason: "[REDACTED]",
          refundId: "re_1",
          userId: expect.stringMatching(/^redacted-/),
        });
      });

      it("is a no-op the second time and works for a customer who came back", async () => {
        expect((await erase(email)).rows_updated).toBe(0);
        await db.insert(customerPreferences).values({ email });
        expect((await erase(email)).rows_updated).toBe(1);
        expect(await db.select().from(customerPreferences).where(eq(customerPreferences.email, email))).toEqual([]);
      });

      it("refuses a blank address and leaves the audit guard on", async () => {
        expect(await rejectionCode(erase("  "))).toBe("22023");
        expect(
          await rejectionCode(
            db.update(bookingEvents).set({ actor: "x" }).where(eq(bookingEvents.bookingId, bookingId)),
          ),
        ).toBe("P0001");
      });
    });
  });
});
