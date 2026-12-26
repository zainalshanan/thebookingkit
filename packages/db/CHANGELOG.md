# @thebookingkit/db

## 0.6.0

### Minor Changes

- - **The SQL migrations now ship in the npm package.** They were missing, so `runCustomMigrations()` failed and the double-booking constraint was never installed. Run them with `npx -p @thebookingkit/db thebookingkit-db-migrate`.
  - Bundling `createDb` into an app no longer runs the migrations at startup.
  - Migrations run in one transaction with a lock, and retry instead of deadlocking with live bookings.
  - Migration 0008 adds integrity checks and missing indexes, and removes old `create_booking()` overloads. Existing rows that break a check are reported, not changed.
  - Migration 0009 completes `anonymize_customer()`, which left personal data in logs and metadata and could match other customers.
  - `createDb` honours `sslmode` in the connection string.
  
  **Action:** push the schema, run `npx -p @thebookingkit/db thebookingkit-db-migrate` at a quiet time, then repeat past GDPR erasures.

## 0.5.0

### Minor Changes

- Dependency and correctness release: Stripe 17–23 support, date-fns 4, drizzle-orm 0.45, plain-Node loading.
  
  **Fixes**
  
  - `@thebookingkit/server` — `withSerializableRetry` now finds the Postgres SQLSTATE anywhere down the error's `cause` chain. Drizzle ≥ 0.44 wraps driver errors in `DrizzleQueryError`, so on those versions an exclusion violation (23P01) used to escape as a raw "Failed query" error instead of `BookingConflictError`, and serialization failures (40001) were never retried.
  - `@thebookingkit/server` — `StripePaymentAdapter.cancelPaymentIntent` passes request options in the third argument (`cancel(id, undefined, { stripeAccount })`). stripe-node ≥ 22 no longer reads options from the params slot, so Connect cancels were sent to the platform account with an invalid parameter.
  - `@thebookingkit/server` — `createSetupIntent` no longer sends `receipt_email`, which is not a SetupIntent parameter (any call with `customerEmail` was rejected by Stripe). The option is still accepted and ignored.
  - `@thebookingkit/core` (and therefore `d1` and `server`) — packages now import under plain Node ESM, not only inside a bundler. rrule's UMD build exposes no named exports to Node, so `import { RRule } from "rrule"` threw outside Vite/Next/esbuild.
  
  **Compatibility**
  
  - `stripe` peer range widened from `^17.0.0` to `>=17.0.0 <24.0.0` (still optional). `StripeLike` now accepts a real Stripe client from either end of the range without a cast; this is enforced by a type test.
  - `@thebookingkit/core` and `@thebookingkit/d1` accept `date-fns` `^3.6.0 || ^4.0.0`, so projects on date-fns 4 no longer bundle a second copy. Slot output is identical under both.
  - `@thebookingkit/db` requires `drizzle-orm` `^0.45.4` (was `^0.39.0`): 0.45.2 fixes an SQL-injection advisory for improperly escaped identifiers. If your app pins its own drizzle-orm, upgrade it too.
  - `@thebookingkit/cli` uses commander 15 and requires Node ≥ 22.12 (Node 20 is end-of-life).
  
  **Tooling** — built with TypeScript 7 (emitted JavaScript is byte-identical to 5.9), tested with Vitest 5, and CI now runs build, plain-Node loading, typecheck, unit tests and lint for every published package.

## 0.4.0

### Minor Changes

- 88f91f5: Reconcile slot-occupancy semantics across the slot engine, PostgreSQL, and D1.

  The three backends disagreed about which terminal booking statuses free a slot,
  and were **inverted** on both of the statuses in question:

  |               | core / D1 (before) | PostgreSQL (before) |
  | ------------- | ------------------ | ------------------- |
  | `no_show`     | free               | **blocks**          |
  | `rescheduled` | **blocks**         | free                |

  A booking the slot engine offered could therefore be rejected by the database
  constraint, and a slot the database considered free could be hidden by the
  engine.

  All three now use the full set of terminal states — `cancelled`, `rejected`,
  `no_show`, `rescheduled`:

  - **`rescheduled` no longer blocks** (change for `core` and `d1`). A rescheduled
    booking moves to a _new_ row while the original keeps its original
    `startsAt`/`endsAt`; if it kept blocking, every reschedule would permanently
    burn the slot it left. PostgreSQL already had this right.
  - **`no_show` no longer blocks** (change for `db`). The appointment did not
    happen, so its slot is free. `core` already had this right.
  - `completed` still blocks: the appointment happened and the slot was consumed.

  `packages/db` adds migration `0007_reconcile_inactive_statuses.sql`, which drops
  and recreates `bookings_no_overlap` and `bookings_resource_no_overlap`. It only
  ever makes the constraints more permissive, so it cannot fail on existing data —
  no row satisfying the old constraint can violate the new one. Verified against
  PostgreSQL 15 with pre-migration data, including a re-run for idempotency.

  **Action required for PostgreSQL consumers:** run `runCustomMigrations()` (or
  apply `0007` directly). Until you do, your database keeps blocking `no_show`
  slots that the slot engine now offers, and `insertBookingIfFree` on D1 will
  disagree with it.

  `INACTIVE_STATUSES` (core) and `D1_INACTIVE_STATUSES` (d1) are now asserted
  equal in the test suite, so the three definitions cannot silently drift again.

## 0.3.1

## 0.3.0

### Minor Changes

- aac30ce: feat: Resource & Capacity-Based Booking (E-22)

  Adds resource-based booking to support restaurants, yoga studios, coworking spaces, and any venue with bookable physical units. New functions: `getResourceAvailableSlots`, `assignResource`, `isResourceSlotAvailable`, `getResourcePoolSummary`. New database tables: `resources`, `resource_availability_rules`, `resource_availability_overrides`. D1 adapter extended with resource helpers and locking. Full backward compatibility — existing provider-based booking is unchanged.

- d3ab748: Add Stripe deposits — a partial-upfront-charge payment type configurable per event type, collected via Stripe Connect.

  **Schema (additive, non-breaking)**

  - New `"deposit"` value on the `payment_type` enum (Postgres) and accepted as a TEXT value in D1.
  - `event_types.deposit_cents` and `event_types.deposit_percentage` columns on both DB targets, defaulting to 0.
  - Postgres migration `0006_deposits.sql`; D1 in-place upgrade exported as `MIGRATION_0002_DEPOSITS_DDL`.

  **`@thebookingkit/core`**

  - Widened `PaymentType` union with `"deposit"`.
  - New `computeDepositAmount(cfg, priceCents)` and `requiresDeposit(cfg, priceCents)` helpers; resolution rule: percentage wins when both set; result is always capped at `priceCents`.
  - `PaymentSummary` now exposes `depositRevenueCents` and `countByType`.

  **`@thebookingkit/server`**

  - New `StripePaymentAdapter` — concrete `PaymentAdapter` implementation with full Stripe Connect support. `stripe` is an optional peer dependency.
  - `PaymentAdapter` now accepts an optional `connectedAccountId` on `capture`, `cancel`, `refund`, and `createConnectOnboardingUrl` (additive).
  - New `handleStripeWebhook` framework-agnostic webhook handler with signature verification and idempotency on `event.id`.
  - New `initiateDeposit` / `refundDeposit` orchestration helpers.
  - New workflow triggers `deposit_collected` and `deposit_refunded`; new job names `PROCESS_DEPOSIT_REFUND` and `RETRY_DEPOSIT_CHARGE`.

  **Registry components (`@thebookingkit/ui`)**

  - `PaymentGate` accepts a `mode` prop (`"prepayment" | "deposit" | "no_show_hold"`) and a `totalPriceCents` prop to display the remaining balance for deposits.
  - `PaymentHistory` adds a payment-type filter, a deposit-revenue summary card, and a per-type CSS hook. The `paymentType` union includes `"deposit"`.
  - New `EventTypeDepositFields` component — drop-in fieldset for configuring deposits in event-type editors.

### Patch Changes

- f371ca0: fix: integration test infrastructure and audit trigger correctness (v0.2.1)

  - **Audit trigger**: Replace direct `NEW.status::booking_event_type` cast with explicit `CASE` expression — the direct cast silently failed when status values didn't align with enum labels; the `CASE` now maps each status explicitly with an `'updated'` fallback, making future enum divergence visible
  - **drizzle.config.ts**: Correct schema path from `./src/schema/index.ts` to `./dist/schema/index.js` — drizzle-kit requires the compiled JS output, not the TypeScript source; this was causing `drizzle-kit push` and `drizzle-kit generate` to fail when run after a clean build
  - **Integration tests**: Fix `ANY(array)` SQL queries that broke with postgres.js — replaced raw `sql\`id = ANY(${jsArray})\``with drizzle-orm's`inArray()`helper; fixed table-existence check to use`sql.join`with`IN`instead of`ANY`
  - **CI workflow**: Restore `echo "yes" | npx drizzle-kit push` — `--force` is not a valid drizzle-kit flag and was silently re-introduced, reverting a prior fix; CI now also manages the Postgres container explicitly (`docker run` / `docker rm -v`) rather than relying on GitHub Actions `services:`, ensuring both container and volume are removed after every run
  - **Local test script**: Add `scripts/test-integration.sh` and `test:integration:fresh` npm script — spins up an isolated Postgres 15 container on port 5433, runs schema push + custom migrations + vitest, then removes the container and volume via `trap cleanup EXIT` regardless of test outcome; does not affect the dev DB on port 5432

## 0.2.0

### Minor Changes — Resource & Capacity Booking (2026-03-17)

Adds three new tables and a migration for resource-based booking.

### New Features

#### Schema (`schema/tables.ts`)

- **`resources`** table — Bookable physical units (tables, rooms, courts) with `type`, `capacity`, `location`, and `is_active` fields.
- **`resourceAvailabilityRules`** table — RRULE-based recurring availability per resource (mirrors `availabilityRules`).
- **`resourceAvailabilityOverrides`** table — Date-specific availability exceptions per resource (mirrors `availabilityOverrides`).
- **`bookings.resource_id`** — Nullable FK to `resources` with `ON DELETE SET NULL`. Existing bookings are unaffected.
- **`EXCLUDE USING gist`** constraint on `(resource_id, tstzrange(starts_at, ends_at))` prevents overlapping bookings on the same resource. Scoped with `WHERE resource_id IS NOT NULL`.

#### Migration (`0005_resources.sql`)

- Creates all three tables with indexes
- Adds `resource_id` column and index to `bookings`
- Adds resource EXCLUDE constraint
- Updates `create_booking()` function with optional `p_resource_id UUID DEFAULT NULL` parameter (backward-compatible)
- All statements use `IF NOT EXISTS` for idempotent re-runs

#### Type Exports

- `Resource`, `NewResource`, `ResourceAvailabilityRule`, `NewResourceAvailabilityRule`, `ResourceAvailabilityOverride`, `NewResourceAvailabilityOverride`

## 0.1.5

### Minor Changes — QA Audit (2026-03-12)

9 bugs fixed in `@thebookingkit/db`.

### Bug Fixes

#### Critical

- **C1** — EXCLUDE constraint `bookings_no_overlap` now excludes `'rescheduled'` status alongside `'cancelled'` and `'rejected'`, preventing double-booking when rescheduling (`0001_setup_extensions.sql`)
- **C2** — Audit trigger ELSE branch uses `'updated'` as fallback event type instead of `'confirmed'`, preventing spurious confirmed events on non-status field updates (`0002_booking_audit_trigger.sql`)
- **C3** — Removed unconditional `v_metadata := '{}'::jsonb` line that silently discarded metadata computed in the IF/ELSIF/ELSE branches (`0002_booking_audit_trigger.sql`)

#### High

- **H4** — Added `.unique()` constraint to `teams.slug` column, preventing duplicate team slugs (`schema/tables.ts`)
- **H5** — Added `.unique()` constraint to `eventTypes.slug` column, preventing duplicate event type slugs (`schema/tables.ts`)

#### Medium

- **M4** — Changed `bookingEvents.bookingId` foreign key from `onDelete: "cascade"` to `onDelete: "restrict"`, protecting audit trail from accidental deletion when a booking is hard-deleted (`schema/tables.ts`)
- **M6** — Added `WalkInQueue` and `NewWalkInQueue` type exports to package index (`index.ts`)
- **M8** — Added `CREATE EXTENSION IF NOT EXISTS pgcrypto` to setup migration so the `digest()` function used by GDPR `anonymize_customer()` is available on fresh databases (`0001_setup_extensions.sql`)

#### Low

- **L5** — Added `"test": "vitest run"` script and `vitest` devDependency to `package.json`

## 0.1.1

### Patch Changes

- Initial release of The Booking Kit packages.
