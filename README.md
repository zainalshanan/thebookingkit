# The Booking Kit

**The Headless Booking Primitive** — an open-source TypeScript toolkit for building production-grade booking and scheduling systems.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Integration Tests](https://github.com/zainalshanan/thebookingkit/actions/workflows/integration.yml/badge.svg)](https://github.com/zainalshanan/thebookingkit/actions/workflows/integration.yml)
[![E2E Tests](https://github.com/zainalshanan/thebookingkit/actions/workflows/e2e.yml/badge.svg)](https://github.com/zainalshanan/thebookingkit/actions/workflows/e2e.yml)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/zainalshanan/thebookingkit/pulls)
[![npm](https://img.shields.io/npm/v/@thebookingkit/core?label=%40thebookingkit%2Fcore)](https://www.npmjs.com/package/@thebookingkit/core)
[![npm](https://img.shields.io/npm/v/@thebookingkit/cli?label=%40thebookingkit%2Fcli)](https://www.npmjs.com/package/@thebookingkit/cli)
[![npm](https://img.shields.io/npm/v/@thebookingkit/server?label=%40thebookingkit%2Fserver)](https://www.npmjs.com/package/@thebookingkit/server)
[![npm](https://img.shields.io/npm/v/@thebookingkit/d1?label=%40thebookingkit%2Fd1)](https://www.npmjs.com/package/@thebookingkit/d1)
[![npm](https://img.shields.io/npm/v/@thebookingkit/db?label=%40thebookingkit%2Fdb)](https://www.npmjs.com/package/@thebookingkit/db)

**[Documentation](https://docs.thebookingkit.dev)** | **[Live Demo](https://thebookingkit.dev)** | **[GitHub](https://github.com/zainalshanan/thebookingkit)**

---

## What is The Booking Kit?

The Booking Kit gives you the database schema, scheduling math, and UI components to build a booking system — without locking you into a SaaS platform. It's designed for TypeScript developers building with Postgres who want full control over their booking flow. `@thebookingkit/core`, `@thebookingkit/db`, and `@thebookingkit/server` are framework-agnostic; the React components work with Next.js, Remix, Vite, Astro, or any React setup.

**Philosophy: "Hide the Math, Expose the UI."** The hard parts (timezone-aware slot computation, RRULE expansion, double-booking prevention, team scheduling algorithms) are encapsulated in `@thebookingkit/core`. The UI components are copy-paste source code you own entirely, following the [shadcn/ui](https://ui.shadcn.com/) convention.

### Who is it for?

- **SaaS builders** adding booking to their platform (clinics, salons, studios, tutoring)
- **Agencies** building custom scheduling for clients
- **Solo developers** who need Cal.com-level features without the Cal.com codebase

---

## Features

### Core Scheduling Engine
- **Slot computation pipeline** — Three-step: RRULE expansion → override masking → booking/buffer filtering
- **Timezone-safe** — All math in UTC, display in any IANA timezone via `date-fns-tz`
- **Double-booking prevention** — Postgres `EXCLUDE USING gist` constraint + `SERIALIZABLE` transactions with automatic retry
- **Buffer time** — Configurable before/after padding between appointments
- **Booking limits** — Daily and weekly caps, minimum notice, and maximum days ahead
- **Resources** — Slots, capacity, and assignment for tables, rooms, and courts
- **Walk-in queue** — Queue positions, wait estimates, and analytics next to booked appointments

### Event Types & Configuration
- **Custom booking questions** — Text, textarea, select, multiselect, checkbox, phone, number fields
- **Confirmation mode** — Auto-confirm or require manual approval with auto-reject deadlines
- **Recurring bookings** — Weekly, biweekly, monthly series with individual occurrence management
- **Group/seat bookings** — Capacity management with per-attendee tracking

### Team Scheduling
- **Round-robin** — Distribute bookings evenly across team members
- **Collective** — All members must be available (group interviews, panels)
- **Managed events** — Team templates with locked fields
- **Fixed assignment** — Direct booking with a specific team member

### Payments & Pricing
- **Stripe integration** — Payment intents, setup intents, holds, captures, and refunds through `StripePaymentAdapter`, with Connect support and a webhook handler
- **Deposits** — Per-event-type fixed-amount or percentage deposits, collected upfront and refunded per the cancellation policy
- **Cancellation policies** — Tiered fee schedules based on hours before appointment
- **No-show fees** — Authorize a hold at booking time and capture it when the customer does not show up

### Workflow Automation
- **Trigger-condition-action engine** — React to booking events with custom workflows
- **Built-in actions** — Send email, send SMS, fire webhook, update booking status, create calendar event
- **Template variables** — `{booking.title}`, `{booking.date}`, `{attendee.name}`, etc.

### Notifications & Calendar
- **Email templates** — Confirmation, reminder, cancellation, reschedule with HTML + plaintext
- **ICS attachments** — Calendar invites generated for confirmation emails
- **Calendar interface** — `CalendarAdapter` defines how to create events and read conflicts; you connect the provider (no Google Calendar implementation ships)

### Developer Tools
- **Webhooks** — HMAC-SHA256 signed payloads with replay protection and a retry schedule
- **REST API utilities** — API key auth, fixed-window rate limiting, cursor-based pagination
- **Embedding** — Show your booking page on another site in an iframe; helpers build the URL and theme parameters
- **CLI** — Adds components with everything they import, shows and applies updates, and runs the custom SQL migrations
- **Multi-tenancy** — Organization isolation, RBAC (owner/admin/member), cascading settings resolution
- **Routing forms** — Pre-booking questionnaires that route to different event types or providers
- **GDPR compliance** — Built-in SQL functions to anonymize customer PII while maintaining audit trails

---

## Packages

| Package | Path | Description |
|---|---|---|
| `@thebookingkit/core` | `packages/core/` | Framework-agnostic scheduling engine and business logic |
| `@thebookingkit/server` | `packages/server/` | Auth, API utilities, webhooks, workflows, email templates, multi-tenancy, and adapter interfaces |
| `@thebookingkit/db` | `packages/db/` | Drizzle ORM schema (26 tables), migrations, and type exports for PostgreSQL 15+ |
| `@thebookingkit/d1` | `packages/d1/` | Date handling, schema, and booking guards for Cloudflare D1 / SQLite |
| `@thebookingkit/cli` | `packages/cli/` | Adds the UI components to your project and runs the custom SQL migrations |

The 32 React components and 2 hooks live in `registry/ui/`. They are not published to npm: the CLI copies their source into your project.

### Framework Agnostic

- **`@thebookingkit/core`** is pure TypeScript with zero framework dependencies. It runs in Node.js, Deno, Bun, and edge runtimes.
- **`@thebookingkit/db`** uses standard Postgres via Drizzle ORM. The database-level constraints work regardless of your backend framework.
- **The UI components** need React. If you use Svelte, Vue, or Solid, use `@thebookingkit/core` for the math and build your own UI.

---

## Quick Start

### Prerequisites

- Node.js 22.12+
- PostgreSQL 15+ (local, Neon, Supabase, Railway, Vercel Postgres, AWS RDS)

### 1. Install

```bash
npm install @thebookingkit/core @thebookingkit/db
npm install -D drizzle-kit
```

### 2. Set up the database

```bash
export DATABASE_URL="postgresql://user:pass@localhost:5432/thebookingkit"

# Create tables, enums, and indexes
npx drizzle-kit push --dialect postgresql \
  --schema node_modules/@thebookingkit/db/dist/schema/index.js --url "$DATABASE_URL"

# Apply the custom SQL: double-booking constraints, audit trigger, GDPR functions
npx @thebookingkit/cli migrate
```

Do not skip the second command: without it, the database accepts overlapping bookings. A push offers to drop tables that are not in the given schema, so if your app has its own Drizzle schema, see [Migrations](https://docs.thebookingkit.dev/database/migrations) first.

### 3. Compute available slots

```typescript
import { getAvailableSlots, type BookingInput } from "@thebookingkit/core";

const existingBookings: BookingInput[] = []; // load from your database

const slots = getAvailableSlots(
  [
    {
      rrule: "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
      startTime: "09:00",
      endTime: "17:00",
      timezone: "America/New_York",
    },
  ],
  [], // overrides
  existingBookings,
  { start: new Date("2026-03-09"), end: new Date("2026-03-14") },
  "America/New_York", // customer's timezone
  { duration: 30, bufferBefore: 0, bufferAfter: 15 },
);
// Slot[]: { startTime, endTime } in UTC, { localStart, localEnd } in the customer's timezone
```

### 4. Add UI components

The CLI copies components into `src/components/thebookingkit/` and prints the packages they need:

```bash
npx @thebookingkit/cli add booking-calendar time-slot-picker use-availability
```

```tsx
"use client";

import { useState } from "react";
import type { Slot } from "@thebookingkit/core";
import { BookingCalendar } from "@/components/thebookingkit/booking-calendar";
import { TimeSlotPicker } from "@/components/thebookingkit/time-slot-picker";
import { useAvailability } from "@/components/thebookingkit/hooks/use-availability";

export function BookingPage({ providerId }: { providerId: string }) {
  const [date, setDate] = useState<Date | null>(null);
  const [slot, setSlot] = useState<Slot>();

  // Reads GET /api/slots, a route you write around getAvailableSlots()
  const { slots, isLoading, error, refetch } = useAvailability({
    providerId,
    date,
    duration: 30,
    timezone: "America/New_York",
  });

  return (
    <>
      <BookingCalendar selected={date ?? undefined} onSelect={setDate} />
      <TimeSlotPicker
        slots={slots}
        isLoading={isLoading}
        error={error}
        onRetry={refetch}
        selectedSlot={slot}
        onSelect={setSlot}
      />
    </>
  );
}
```

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                           Your application                          │
├──────────────────────────────────┬──────────────────────────────────┤
│          UI components           │      API routes (your code)      │
│ 32 React components, copy-paste, │      @thebookingkit/server       │
│           you own them           │  Auth, webhooks, workflows, API  │
├──────────────────────────────────┴──────────────────────────────────┤
│                         @thebookingkit/core                         │
│             Slot engine, scheduling math, business logic            │
├──────────────────────────────────┬──────────────────────────────────┤
│        @thebookingkit/db         │        Adapter interfaces        │
│    Drizzle schema, 26 tables     │     Auth, email, SMS, jobs,      │
│          PostgreSQL 15+          │    calendar, payment, storage    │
└──────────────────────────────────┴──────────────────────────────────┘
```

### Slot Computation Pipeline

```
RRULE rules  →  Base windows  →  Apply overrides  →  Subtract bookings  →  Available slots
                 (expand)         (mask)               (filter + buffer)
```

### Adapter Pattern

External services sit behind TypeScript interfaces in `@thebookingkit/server`. Stripe is the only implementation that ships; for the others you write a small class around the service you use. The [adapter guide](https://docs.thebookingkit.dev/database/adapters) has examples.

| Adapter | Ships with the package | Services you could connect |
|---|---|---|
| `AuthAdapter` | — | NextAuth.js, Supabase Auth, Clerk, Lucia |
| `EmailAdapter` | — | Resend, SendGrid, AWS SES, Postmark |
| `CalendarAdapter` | — | Google Calendar, Outlook, CalDAV |
| `JobAdapter` | — | Inngest, Trigger.dev, BullMQ |
| `PaymentAdapter` | `StripePaymentAdapter` | — |
| `StorageAdapter` | — | Env var encryption key, Vault, KMS |
| `SmsAdapter` | — | Twilio, MessageBird |

---

## UI Components

### Customer-Facing

| Component | Description |
|---|---|
| `BookingCalendar` | Date picker highlighting available dates |
| `TimeSlotPicker` | Time slot grid for selected date |
| `BookingQuestions` | Dynamic form from event type question config |
| `BookingConfirmation` | Summary and confirm step |
| `BookingStatusBadge` | Status pill (confirmed, pending, cancelled) |
| `BookingManagementView` | Customer booking list with cancel/reschedule |
| `RecurringBookingPicker` | Series frequency, count, and occurrence preview |
| `SeatsPicker` | Attendee count selector for group events |
| `RoutingForm` | Pre-booking questionnaire with conditional routing |
| `PaymentGate` | Payment step wrapper with prepayment / deposit / no-show-hold modes |
| `EmbedConfigurator` | Embed snippet generator |

### Host/Admin

| Component | Description |
|---|---|
| `AvailabilityEditor` | Weekly schedule builder with RRULE output |
| `OverrideManager` | Date-specific availability overrides |
| `AdminScheduleView` | Calendar view of bookings (react-big-calendar) |
| `BookingLifecycleActions` | Confirm, reject, cancel, no-show action buttons |
| `ManualBookingForm` | Admin-side booking creation |
| `ProviderAuth` | Login, signup, and password-reset form |
| `TeamAssignmentEditor` | Team member config with strategy selector |
| `WorkflowBuilder` | Visual workflow trigger/condition/action editor |
| `WebhookManager` | Webhook subscription management with delivery logs |
| `PaymentHistory` | Payment and refund ledger with type filtering and deposit revenue card |
| `EventTypeDepositFields` | Drop-in fieldset for configuring deposits on an event type |

### Walk-In Queue & Kiosk

| Component | Description |
|---|---|
| `WalkInEntryForm` | Form for adding walk-in customers |
| `WalkInToggle` | Switch for accepting walk-ins |
| `WalkInAnalytics` | Queue metrics dashboard |
| `QueueDisplay` | Public queue status display |
| `QueueManager` | Start, skip, and remove queue entries |
| `QueueTicket` | Ticket with queue position and estimated wait |
| `KioskCalendar` | Multi-provider calendar with drag-and-drop rescheduling |
| `KioskSettingsPanel` | Kiosk display settings |
| `KioskShell` | Full-screen wrapper with PIN lock and auto-lock |
| `BreakBlockForm` | Form for breaks and blocked time |

---

## Database

26 tables managed by Drizzle ORM with full TypeScript type inference:

| Group | Tables |
|---|---|
| **Core** | `providers`, `event_types`, `availability_rules`, `availability_overrides`, `out_of_office`, `bookings`, `booking_events` |
| **Booking details** | `booking_questions_responses`, `booking_seats`, `recurring_bookings`, `customer_preferences` |
| **Teams & organizations** | `organizations`, `teams`, `team_members` |
| **Resources** | `resources`, `resource_availability_rules`, `resource_availability_overrides` |
| **Payments** | `payments` |
| **Automation** | `workflows`, `workflow_logs`, `webhooks`, `webhook_deliveries`, `email_delivery_log` |
| **Routing forms** | `routing_forms`, `routing_submissions` |
| **Walk-ins** | `walk_in_queue` |

Key infrastructure:
- `btree_gist` extension with `EXCLUDE` constraints for double-booking prevention
- Append-only `booking_events` audit trail for every status change
- GDPR anonymization SQL function for PII removal

---

## Development

```bash
# Clone and install
git clone https://github.com/zainalshanan/thebookingkit.git
cd thebookingkit
npm install

# Build all packages (type checks and tests need the build output)
npm run build

# Type check
npm run typecheck

# Run all unit tests
npm test

# Run the demo app on http://localhost:3333
npm run dev -w @thebookingkit/demo

# Database: start Postgres, then set the matching connection string
docker compose up -d
export DATABASE_URL="postgresql://thebookingkit:thebookingkit@localhost:5432/thebookingkit"
npm run db:push                                    # Push the schema
npm run db:migrate:custom -w @thebookingkit/db     # Apply the custom SQL migrations
npm run db:seed                                    # Seed sample data
```

### Integration Tests

The `@thebookingkit/db` package includes integration tests that run against a real PostgreSQL 15 database. There are two ways to run them.

#### Against your dev database (quick)

Requires the dev database to be running, with the schema and the custom migrations applied (see above). Runs directly against port 5432 with no lifecycle management.

```bash
cd packages/db
npm run test:integration
```

#### Fresh isolated container (recommended)

Build the packages first (`npm run build`), because the schema push reads the build output. The script spins up a dedicated PostgreSQL 15 container on port **5433** (separate from your dev DB on 5432), runs the full schema push + custom migrations + test suite, then removes **both the container and its volume** — whether tests pass or fail.

```bash
cd packages/db
npm run test:integration:fresh
```

What happens under the hood (`scripts/test-integration.sh`):

1. `docker run` — starts `postgres:15-alpine` on port 5433 with a known container name
2. Waits up to 30 s for `pg_isready`
3. `drizzle-kit push` — applies the Drizzle ORM schema
4. Custom SQL migrations — exclusion constraints, audit triggers, GDPR functions, resource tables
5. `vitest run` — executes the integration tests
6. `docker stop && docker rm -v` — always runs via `trap`, removing the container **and its anonymous volume**

Your dev database on port 5432 is never touched.

#### CI (GitHub Actions)

The `integration` workflow (`.github/workflows/integration.yml`) runs on every push and pull request to `main`. It uses the same explicit Docker lifecycle approach as the local fresh script:

1. **`docker run`** — starts a named `postgres:15-alpine` container
2. Waits for `pg_isready` (up to 30 s)
3. **Build** — `turbo build` compiles all packages
4. **Schema push** — `echo "yes" | npx drizzle-kit push`
5. **Verify** — queries `pg_tables` to confirm tables were created
6. **Custom migrations** — run from the packed npm package, then again from source to confirm they can be repeated
7. **Agreement check** — a second `drizzle-kit push` must find nothing to change
8. **Tests** — `vitest run src/__tests__/integration.test.ts`
9. **`docker stop && docker rm -v`** — teardown step with `if: always()`, runs even on failure, removing both the container and its volume

> The workflow uses `docker run` rather than the GitHub Actions `services:` block so that container and volume teardown is fully explicit and controlled.

Two more workflows run on the same events: `checks.yml` (build, type check, unit tests, component registry check, CLI tests on Windows) and `e2e.yml` (Playwright tests of the demo app).

### Project Structure

```
thebookingkit/
├── packages/
│   ├── core/src/             # @thebookingkit/core
│   │   ├── slot-engine.ts          # Slot computation and availability checks
│   │   ├── slot-pipeline.ts        # Steps shared with the resource engine
│   │   ├── rrule-parser.ts         # RRULE expansion with EXDATE
│   │   ├── timezone.ts             # UTC normalization & conversion
│   │   ├── booking-limits.ts       # Daily/weekly caps, notice, max days ahead
│   │   ├── slot-release.ts         # Gradual slot release strategies
│   │   ├── resource-engine.ts      # Tables, rooms, courts
│   │   ├── team-scheduling.ts      # Round-robin, collective, managed
│   │   ├── payments.ts             # Cancellation policies, deposits, fees
│   │   ├── recurring-bookings.ts   # Series generation
│   │   ├── seats.ts                # Group/capacity booking
│   │   ├── routing-forms.ts        # Pre-booking routing
│   │   ├── walk-in.ts, kiosk.ts    # Queue and reception desk logic
│   │   └── embed.ts                # Embed URLs and snippets
│   ├── server/src/           # @thebookingkit/server
│   │   ├── adapters/               # Adapter interfaces, StripePaymentAdapter
│   │   ├── auth.ts                 # Auth middleware
│   │   ├── api.ts                  # API keys, rate limiting, pagination
│   │   ├── booking-tokens.ts       # Signed links for customers
│   │   ├── serialization-retry.ts  # withSerializableRetry()
│   │   ├── webhooks.ts             # Signing, verification, retry logic
│   │   ├── webhooks/stripe.ts      # Stripe webhook handler
│   │   ├── workflows.ts            # Trigger-condition-action engine
│   │   ├── notification-jobs.ts    # Emails, reminders, auto-reject
│   │   └── multi-tenancy.ts        # Organization roles & settings
│   ├── db/src/               # @thebookingkit/db
│   │   ├── schema/                 # 26 Postgres tables and their enums
│   │   ├── migrations/             # Custom SQL migrations
│   │   ├── client.ts               # Database connection
│   │   └── seed.ts                 # Sample data
│   ├── d1/                   # @thebookingkit/d1
│   └── cli/                  # @thebookingkit/cli
├── registry/ui/src/          # UI component sources
│   ├── components/                 # 32 React components
│   ├── hooks/                      # useAvailability, useProvider
│   └── utils/                      # cn() and other helpers
├── apps/
│   ├── demo/                 # Live demo (Next.js)
│   └── docs/                 # Documentation site (Astro Starlight)
├── scripts/                  # Registry build and package checks
├── turbo.json
└── package.json
```

---

## Deployment

### Database

The Booking Kit requires Postgres 15+ with the `btree_gist` extension. Use versioned Drizzle migrations in production, generated from a `drizzle.config.ts` whose `schema` is your own schema or `./node_modules/@thebookingkit/db/dist/schema/index.js`:

```bash
# When the schema changes: create the migration files and commit them
npx drizzle-kit generate

# On every deployment, with the production DATABASE_URL set
npx drizzle-kit migrate
npx @thebookingkit/cli migrate
```

`@thebookingkit/cli migrate` is safe to repeat. See [Database deployment](https://docs.thebookingkit.dev/deployment/database) for connection pooling and provider notes.

### Application

Deploy your application to Vercel, Railway, Fly.io, Render, or any Node.js host. The Booking Kit itself reads `DATABASE_URL` (migrations) and `THEBOOKINGKIT_API_KEY_SECRET` (API keys). Your adapters need the keys of the services they connect, for example:

```
DATABASE_URL=                  # Postgres connection string
THEBOOKINGKIT_API_KEY_SECRET=  # API keys, if you use the REST API helpers
STRIPE_SECRET_KEY=             # Payments, for StripePaymentAdapter
STRIPE_WEBHOOK_SECRET=         # Payments, for the Stripe webhook handler
RESEND_API_KEY=                # Email, if your EmailAdapter uses Resend
INNGEST_EVENT_KEY=             # Background jobs, if your JobAdapter uses Inngest
```

### Background Jobs

Reminders, auto-reject, and other delayed work go through a `JobAdapter` that you implement for your job runner. See [Background jobs](https://docs.thebookingkit.dev/deployment/background-jobs).

---

## Tech Stack

| Category | Technology |
|---|---|
| Language | TypeScript (strict mode) |
| Framework | Any (Next.js, Remix, Vite, Astro) — Next.js used in demo |
| Database | PostgreSQL 15+ via Drizzle ORM, or Cloudflare D1 / SQLite |
| Payments | Stripe (optional) |
| Testing | Vitest + fast-check (property-based), Playwright |
| UI | React, react-day-picker, react-big-calendar, react-hook-form |
| Dates | date-fns 3.x or 4.x + date-fns-tz 3.x |
| Monorepo | Turborepo + npm workspaces |

---

## Roadmap

Upcoming features:

| Feature | Description |
|---|---|
| **Slot Waitlist** | Join a queue when slots are full, auto-offer on cancellation |
| **Dynamic Pricing** | Peak/off-peak pricing, surge pricing, early bird discounts |

See the [roadmap](https://docs.thebookingkit.dev/roadmap/upcoming) and the [live demo](https://thebookingkit.dev) for more.

---

## Links

- **Documentation:** [docs.thebookingkit.dev](https://docs.thebookingkit.dev)
- **Live Demo:** [thebookingkit.dev](https://thebookingkit.dev)

### Branding

The favicon features a three-bar slot schedule icon in brand red (#e94560) on a dark background. Files located at `apps/demo/public/` (`favicon.ico`, `favicon.svg`).

---

## Contributing

Contributions are welcome!

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/my-feature`)
3. Write tests for your changes
4. Build, then make sure the type check and all tests pass (`npm run build`, `npm run typecheck`, `npm test`)
5. Submit a pull request

See [CONTRIBUTING.md](CONTRIBUTING.md) for changesets and the component registry.

---

## Publishing (Maintainers Only)

> **These steps are for the repository owner only.** Contributors do not need to publish packages.

### 1. Bump versions

[Changesets](https://github.com/changesets/changesets) sets the version of every package and writes the changelogs. The five published packages always share one version:

```bash
npx changeset version
```

### 2. Build all packages

```bash
npm run build
```

### 3. Run tests

```bash
npm run typecheck
npm test
```

### 4. Publish to npm

Publish each package separately (2FA browser prompt per package):

```bash
npm -w @thebookingkit/core publish
npm -w @thebookingkit/server publish
npm -w @thebookingkit/db publish
npm -w @thebookingkit/d1 publish
npm -w @thebookingkit/cli publish
```

> `@thebookingkit/ui` is private and not published to npm.

### 5. Commit and push

```bash
git add -A
git commit -m "chore: release v0.x.x"
git push
```

---

## License

[MIT](LICENSE) — use The Booking Kit in personal and commercial projects.
