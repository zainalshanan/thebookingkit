# @thebookingkit/db

Drizzle ORM schema and migrations for PostgreSQL-backed booking systems.

[![npm version](https://img.shields.io/npm/v/@thebookingkit/db)](https://www.npmjs.com/package/@thebookingkit/db)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue)](https://www.typescriptlang.org/)

Part of [The Booking Kit](https://docs.thebookingkit.dev) — The Headless Booking Primitive.

## Install

```bash
npm install @thebookingkit/db drizzle-orm
```

## Quick Start

```ts
import { createDb } from "@thebookingkit/db";
import { bookings, eventTypes } from "@thebookingkit/db/schema";
import { asc, eq, gte } from "drizzle-orm";

const db = createDb(process.env.DATABASE_URL!);

const upcoming = await db
  .select({ startsAt: bookings.startsAt, customer: bookings.customerName, service: eventTypes.title })
  .from(bookings)
  .innerJoin(eventTypes, eq(bookings.eventTypeId, eventTypes.id))
  .where(gte(bookings.startsAt, new Date()))
  .orderBy(asc(bookings.startsAt));
```

`createDb` follows `sslmode` in the connection string. Without one, it connects to localhost in the clear and requires SSL everywhere else (pass `{ ssl: false }` or `?sslmode=disable` for a database on a private Docker network).

## Setting up and upgrading the database

Do both steps, in this order, on first setup and after every upgrade:

```bash
# 1. Tables, enums, indexes: point drizzle.config.ts at
#    ./node_modules/@thebookingkit/db/dist/schema/index.js
npx drizzle-kit push          # or: drizzle-kit generate && drizzle-kit migrate

# 2. Double-booking constraints, audit trigger, create_booking(), GDPR erasure
DATABASE_URL=postgresql://... npx -p @thebookingkit/db thebookingkit-db-migrate
```

Step 2 is also available as `runCustomMigrations(databaseUrl)`. It runs in one transaction, so a failure changes nothing, and it is safe to repeat. The connecting role must own the tables and be allowed to create the `btree_gist` and `pgcrypto` extensions. To apply the SQL with your own tool, the files are at `@thebookingkit/db/migrations/*.sql` (see `getCustomMigrationsDir()` and `CUSTOM_MIGRATION_FILES`).

If step 1 fails, or step 2 warns, that existing rows violate a `*_chk` constraint, repair those rows (for example a booking whose `ends_at` is not after its `starts_at`) and run both steps again.

## Key Features

- **26 PostgreSQL tables** — Organizations, providers, event types (with deposit configuration), availability rules, bookings, payments (prepayments, deposits, no-show holds, cancellation fees), webhooks, workflows, and more
- **Double-booking prevention** — `EXCLUDE USING gist` constraint with `btree_gist` extension
- **Full type exports** — Inferred select and insert types for every table (`Booking`, `NewBooking`, etc.)
- **GDPR erasure** — `SELECT anonymize_customer('jane@example.com')` removes a customer from every table that can hold their data, including JSON payloads and logs, and keeps financial records and the audit trail
- **Booking audit trail** — Append-only `booking_events` table records every change to a booking
- **Multi-tenancy ready** — Optional `organization_id` on teams, providers, event types, resources, routing forms, workflows, and webhooks
- **Custom migrations** — `runCustomMigrations` for btree_gist, audit triggers, and GDPR compliance
- **Multiple entry points** — `@thebookingkit/db`, `@thebookingkit/db/schema`, `@thebookingkit/db/client`, `@thebookingkit/db/migrate`

## Documentation

[**Full Documentation**](https://docs.thebookingkit.dev/database/schema/)

## License

MIT
