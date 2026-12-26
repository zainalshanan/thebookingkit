/**
 * Seed script for the demo's Docker Postgres database.
 *
 * Inserts the Fade & Shave barbershop data into real database tables
 * so e2e tests can run against the full stack.
 *
 * Usage: DATABASE_URL=... npx tsx apps/demo/src/lib/seed.ts
 */

import {
  availabilityRules,
  bookingQuestionsResponses,
  bookings,
  createDb,
  eventTypes,
  providers,
} from "@thebookingkit/db";
import { eq } from "drizzle-orm";
import { AVAILABILITY_RULES, getSeedBookings } from "./barber-data";
import {
  BARBER_SHOP,
  BOOKING_HORIZON_DAYS,
  BUFFER_MINUTES,
  DEMO_PROVIDER_USER_ID,
  SERVICES,
} from "./constants";

async function seed() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }

  const db = createDb(url);

  console.log("[demo-seed] Checking for existing data...");
  const existing = await db
    .select()
    .from(providers)
    .where(eq(providers.userId, DEMO_PROVIDER_USER_ID))
    .limit(1);
  if (existing.length > 0) {
    console.log("[demo-seed] Data already exists, skipping.");
    process.exit(0);
  }

  // One transaction: a failure halfway must not leave a provider behind,
  // or the check above would skip the rest forever.
  await db.transaction(async (tx) => {
    console.log("[demo-seed] Creating Fade & Shave provider...");
    const [provider] = await tx
      .insert(providers)
      .values({
        userId: DEMO_PROVIDER_USER_ID,
        displayName: BARBER_SHOP.name,
        email: "demo@fadeandshave.com",
        timezone: BARBER_SHOP.timezone,
      })
      .returning();

    console.log("[demo-seed] Creating event types...");
    const eventTypeIds: Record<string, string> = {};
    for (const svc of SERVICES) {
      // Showcase deposits on the highest-value services so the demo exercises
      // the full Stripe deposit flow end-to-end.
      const depositPercentage =
        svc.slug === "deluxe-grooming" ? 25 : svc.slug === "haircut-beard" ? 20 : 0;

      const [et] = await tx
        .insert(eventTypes)
        .values({
          providerId: provider.id,
          title: svc.title,
          slug: svc.slug,
          durationMinutes: svc.duration,
          bufferBefore: BUFFER_MINUTES,
          bufferAfter: BUFFER_MINUTES,
          maxFutureDays: BOOKING_HORIZON_DAYS,
          customQuestions: svc.questions ?? [],
          description: svc.description,
          priceCents: Math.round(svc.price * 100),
          depositPercentage,
          isActive: true,
        })
        .returning();
      eventTypeIds[svc.slug] = et.id;
    }

    console.log("[demo-seed] Creating availability rules...");
    await tx
      .insert(availabilityRules)
      .values(AVAILABILITY_RULES.map((rule) => ({ ...rule, providerId: provider.id })));

    console.log("[demo-seed] Creating seed bookings...");
    for (const b of getSeedBookings()) {
      const [row] = await tx
        .insert(bookings)
        .values({
          eventTypeId: eventTypeIds[b.service.slug],
          providerId: provider.id,
          startsAt: b.startsAt,
          endsAt: b.endsAt,
          status: b.status as (typeof bookings.$inferInsert)["status"],
          customerName: b.customerName,
          customerEmail: b.customerEmail,
          customerPhone: b.customerPhone,
          createdAt: b.createdAt,
        })
        .returning();
      const answers = Object.entries(b.responses ?? {});
      if (answers.length > 0) {
        await tx.insert(bookingQuestionsResponses).values(
          answers.map(([questionKey, responseValue]) => ({
            bookingId: row.id,
            questionKey,
            responseValue,
          })),
        );
      }
    }
  });

  console.log("[demo-seed] Done. Seeded provider, event types, rules, and bookings.");
  process.exit(0);
}

seed().catch((err) => {
  console.error("[demo-seed] Failed:", err);
  process.exit(1);
});
