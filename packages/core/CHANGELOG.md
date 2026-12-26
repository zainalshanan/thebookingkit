# @thebookingkit/core

## 0.6.0

### Minor Changes

- Slot engine and domain fixes from a full audit.
  
  - Listing slots and checking one slot now share the same rules, so a slot is accepted exactly when it is offered. Replacement hours, partial-day blocks and overnight windows previously disagreed.
  - Correct opening hours across DST changes, including zones that change at midnight. A rule inside the skipped hour no longer opens the whole day.
  - `INTERVAL` and `DTSTART` are honoured. Biweekly rules used to open every week. **Action:** an `INTERVAL` rule without `DTSTART` or `validFrom` now uses a fixed phase; add one to choose the "on" week.
  - The larger of `bufferBefore` and `bufferAfter` applies on both sides of a booking. Unequal buffers may offer fewer slots.
  - Malformed rule times, `INTERVAL` below 1 and sub-daily `FREQ` throw instead of hanging or exhausting memory.
  - New options: `timezone` for booking limits and recurring series, `mode: "choose_one"` for `filterSlotsByLimits`, `sharedCapacity` for resources. Defaults are unchanged.
  - Walk-in wait estimates, cancellation tiers, zero- and three-decimal currencies, question validation and the embed snippet (missing `</script>`, HTML injection) are fixed.
  - `validateReschedule` can return `"invalid_range"`, and treats `rescheduled` bookings as final. `breakBlockToOverride` throws for blocks longer than a day.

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

### Patch Changes

- Fix repository URL in package metadata and adopt lockstep versioning across all published packages.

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

## 0.2.0

### Minor Changes (2026-03-25)

Two major features, platform integration, an integration test suite, and internal decomposition for better reusability.

### New Features

#### Slot Release Strategies (`slot-release.ts`) — E-23

- **`applySlotRelease()`** — Control when time slots become visible to customers. Three strategies:
  - `fill_earlier_first`: Hide later time windows (e.g., afternoon) until earlier ones (e.g., morning) reach a fill threshold. Configurable via `windowBoundaries` (HH:mm) and `threshold` (0-100%).
  - `rolling_window`: Only show slots within N hours or days from now. Ideal for restaurants releasing dinner slots day-of.
  - `discount_incentive`: All slots remain visible, but harder-to-fill ones are annotated with `releaseMetadata.discountPercent` for dynamic pricing integration.
- **`computeWindowFillRates()`** — Exported helper to compute fill rates per time window for custom strategies.
- New types: `SlotReleaseConfig`, `FillEarlierFirstConfig`, `RollingWindowConfig`, `DiscountIncentiveConfig`, `SlotReleaseStrategy`, `SlotReleaseResult`
- `SlotComputeOptions` extended with optional `slotRelease` field (backward-compatible)
- `Slot` extended with optional `releaseMetadata` field (backward-compatible)
- Integrated into both `getAvailableSlots()` and `getResourceAvailableSlots()` — opt-in via `options.slotRelease`
- 44 new tests including 4 fast-check property-based invariants

#### Resource & Capacity Booking (`resource-engine.ts`) — E-22

#### Resource Engine (`resource-engine.ts`)

- **`getResourceAvailableSlots()`** — Compute capacity-aware available slots across a pool of resources. Runs the three-step pipeline (RRULE → overrides → filter) per-resource, then merges into a pool view with `availableResources` and `remainingCapacity` per slot.
- **`assignResource()`** — Auto-assign the best resource for a booking using four strategies: `best_fit` (smallest that fits), `first_available`, `round_robin`, and `largest_first`.
- **`isResourceSlotAvailable()`** — Quick single-slot availability check for a specific resource or pool-level (any resource).
- **`getResourcePoolSummary()`** — Admin dashboard utilization metrics with per-type breakdown and `utilizationPercent`.

#### Shared Pipeline Extraction (`slot-pipeline.ts`)

- Extracted Steps 1 (RRULE expansion) and 2 (override masking) from `slot-engine.ts` into shared internal utilities: `expandRules()`, `applyOverrides()`, `generateCandidateSlots()`, `formatSlots()`.
- Both `getAvailableSlots()` and `getResourceAvailableSlots()` now share the same pipeline code — bug fixes propagate to both paths.

#### New Types

- `ResourceInput`, `ResourcePoolInput`, `AvailableResource`, `ResourceSlot`, `ResourceAssignmentStrategy`, `ResourceAssignmentResult`, `ResourceSlotAvailabilityResult`, `ResourcePoolSummary`, `ResourceSlotOptions`
- `ResourceUnavailableError` with typed reasons: `no_capacity`, `no_matching_type`, `all_booked`
- `BookingInput` extended with optional `resourceId` and `guestCount` fields (backward-compatible)

#### Conflict Detection Decomposition (`kiosk.ts`)

- **`findConflicts()`** — Generic overlap detection extracted from `validateReschedule()`. Accepts any `ConflictCheckBooking[]`, checks half-open interval overlap, excludes inactive statuses (`cancelled`, `no_show`, `rejected`), supports `excludeId` for self-exclusion during rescheduling.
- **`canReschedule()`** — Status check extracted from `validateReschedule()`. Only `confirmed` and `pending` bookings are reschedulable.
- **`describeConflicts()`** — Human-readable conflict descriptions extracted from inline formatting. Accepts an optional `formatTime` function for custom time formatting.
- New types: `ConflictCheckBooking`, `ConflictDetail`
- Both `validateReschedule` and `validateBreakBlock` now delegate to `findConflicts()` internally — eliminates duplicated overlap logic.

#### Performance

- Hot-loop optimization: pre-computed epoch-ms buffered bookings with zero-allocation overlap checks
- 30-day / 50-resource computation: ~45ms (budget: 200ms)
- Single slot check / 50 resources: ~5ms (budget: 50ms)

#### Integration Test Suite (`integration.test.ts`)

- **42 end-to-end flow tests** validating multi-module composition:
  - Flow 1: Barber shop (slots → book → limits → release → kiosk reschedule)
  - Flow 2: Restaurant resource (assign → capacity → pool summary → rolling window → discounts)
  - Flow 3: Team scheduling + recurring series (round-robin → occurrences → cancellation)
  - Flow 4: Walk-in queue + kiosk (queue → wait times → break blocks → settings)
  - Flow 5: Cross-feature edge cases (release + limits + buffer, DST, midnight-crossing, empty state)
  - Flow 6: Seats/group booking + resource capacity

#### Tests

- 68+ unit tests covering all four resource engine functions
- 44 slot release unit tests
- 5 property-based invariants × 500 random cases via fast-check
- Performance budget assertions
- 42 integration tests (above)

## 0.1.5

### Minor Changes — QA Audit (2026-03-12)

49 bugs fixed across the full monorepo. This release covers 13 fixes in `@thebookingkit/core`.

### Bug Fixes

#### Critical

- **C1** — Midnight-crossing availability windows (e.g. 22:00–02:00) now produce correct slots instead of zero slots (`slot-engine.ts`)
- **C2** — Slot filter uses a single `now` reference time instead of calling `new Date()` per-slot. Added `now` option to `SlotComputeOptions` (`slot-engine.ts`, `types.ts`)
- **C3** — RRULE `dtstart` preserved from original rule when `BYDAY` is present, preventing occurrence anchoring shifts (`rrule-parser.ts`)

#### High

- **H1** — `filterSlotsByLimits` now increments daily/weekly booking counters after a slot passes all checks (`booking-limits.ts`)
- **H4** — `estimateWaitTime` merges overlapping booking intervals before summing, eliminating double-counting (`walk-in.ts`)
- **H8** — `evaluateCondition` handles array responses element-wise for `equals`, `not_equals`, `contains` operators instead of joining to a string (`routing-forms.ts`)

#### Medium

- **M11** — `validateQuestionResponses` now validates `multi_select` answers against allowed options and rejects empty arrays for required questions (`event-types.ts`)
- **M13** — `breakBlockToOverride` returns the break's specific time window instead of marking the entire day unavailable (`kiosk.ts`)
- **M14** — `generateEmbedSnippet` HTML-escapes all user-supplied values to prevent XSS attribute injection (`embed.ts`)

#### Low

- **L2** — `generateSlug` returns `"untitled"` instead of empty string when title contains only special characters (`event-types.ts`)
- **L4** — `evaluateCancellationFee` throws `PaymentValidationError` when `cancelledAt` is after `bookingStartsAt` instead of silently falling through (`payments.ts`)
- **L6** — `reorderQueue` appends unmentioned queue entries after explicitly ordered ones instead of silently dropping them (`walk-in.ts`)
- **L7** — `getAutoRejectDeadline` clamps `timeoutHours` to a minimum of 1, preventing negative/zero values from creating instant auto-rejection deadlines (`confirmation-mode.ts`)

## 0.1.1

### Patch Changes

- Initial release of The Booking Kit packages.
