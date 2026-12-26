import { KIT_VERSION } from "@/lib/kit-version";

export function PackageEcosystemSection() {
  const packages = [
    {
      name: "@thebookingkit/core",
      version: KIT_VERSION,
      env: "universal",
      envLabel: "Browser / Edge / Node",
      description:
        "The scheduling math engine. Framework-agnostic pure functions for slot computation, team scheduling, recurring bookings, routing forms, payments, kiosk, and walk-in.",
      exports: [
        "getAvailableSlots",
        "getTeamSlots",
        "assignHost",
        "computeBookingLimits",
        "generateOccurrences",
        "computeSeatAvailability",
        "estimateWaitTime",
        "evaluateRoutingRules",
        "evaluateCancellationFee",
        "resolveKioskSettings",
        "generateEmbedSnippet",
      ],
      snippet: `import { getAvailableSlots } from "@thebookingkit/core";

const slots = getAvailableSlots(
  rules, overrides, bookings,
  { start, end }, timezone,
  { duration: 30, bufferBefore: 5 }
);`,
    },
    {
      name: "@thebookingkit/server",
      version: KIT_VERSION,
      env: "node",
      envLabel: "Node / Edge",
      description:
        "Backend infrastructure: adapter interfaces for auth, email, jobs and payments, webhook signing, API key management, email templates, booking tokens, and multi-tenancy utilities.",
      exports: [
        "AuthAdapter",
        "EmailAdapter",
        "JobAdapter",
        "CalendarAdapter",
        "signWebhookPayload",
        "verifyWebhookSignature",
        "generateApiKey",
        "withSerializableRetry",
      ],
      snippet: `import { withSerializableRetry } from "@thebookingkit/server";

// Retries on SQLSTATE 40001, and turns an
// overlap into a BookingConflictError
const booking = await withSerializableRetry(() =>
  db.transaction(createBooking, {
    isolationLevel: "serializable",
  })
);`,
    },
    {
      name: "@thebookingkit/db",
      version: KIT_VERSION,
      env: "node",
      envLabel: "Node (Postgres)",
      description:
        "Drizzle ORM schema and migrations for PostgreSQL 15+. Includes btree_gist extension for EXCLUDE constraints, audit triggers, and GDPR helpers.",
      exports: [
        "bookings",
        "providers",
        "eventTypes",
        "availabilityRules",
        "bookingEvents",
        "createDb",
        "runCustomMigrations",
      ],
      snippet: `import { createDb, bookings } from "@thebookingkit/db";
import { eq } from "drizzle-orm";

const db = createDb(process.env.DATABASE_URL!);

// Drizzle ORM — type-safe queries
const upcoming = await db
  .select()
  .from(bookings)
  .where(eq(bookings.status, "confirmed"));`,
    },
    {
      name: "@thebookingkit/d1",
      version: KIT_VERSION,
      env: "edge",
      envLabel: "Cloudflare D1 / Edge",
      description:
        "Cloudflare D1 (SQLite) adapter with UTC date codec, an atomic overlap guard for double-booking prevention, advisory locking, and weekly schedule conversion utilities.",
      exports: [
        "D1DateCodec",
        "d1DayQuery",
        "insertBookingIfFree",
        "D1BookingLock",
        "weeklyScheduleToRules",
      ],
      snippet: `import { BookingConflictError } from "@thebookingkit/core";
import { insertBookingIfFree } from "@thebookingkit/d1";

// Overlap check + INSERT in one atomic statement,
// so concurrent requests cannot double-book
const { inserted } = await insertBookingIfFree(db, booking);
if (!inserted) throw new BookingConflictError();`,
    },
    {
      name: "@thebookingkit/cli",
      version: KIT_VERSION,
      env: "cli",
      envLabel: "CLI Tool",
      description:
        "Scaffolding CLI for adding components, running database migrations, and setting up a project.",
      exports: [
        "npx @thebookingkit/cli init",
        "npx @thebookingkit/cli add",
        "npx @thebookingkit/cli migrate",
        "npx @thebookingkit/cli list",
      ],
      snippet: `# Set up The Booking Kit in your project
npx @thebookingkit/cli init

# Add a UI component from the registry
npx @thebookingkit/cli add booking-calendar

# Run database migrations
npx @thebookingkit/cli migrate`,
    },
  ];

  return (
    <section className="section-shell alt" id="packages">
      <div className="section-inner">
        <div className="section-header">
          <span className="section-eyebrow">Package Ecosystem</span>
          <h2 className="section-title-lg">Five Focused Packages</h2>
          <p className="section-desc">
            Each package has a single responsibility and clear boundaries. Use only what you need.
          </p>
        </div>

        <div className="packages-grid">
          {packages.map((pkg) => (
            <div key={pkg.name} className="package-card">
              <div className="package-card-header">
                <span className="package-name">{pkg.name}</span>
                <span className="package-version">v{pkg.version}</span>
                <span className={`package-env-tag ${pkg.env}`}>{pkg.envLabel}</span>
              </div>

              <p className="package-desc">{pkg.description}</p>

              <div className="package-exports">
                {pkg.exports.slice(0, 6).map((exp) => (
                  <span key={exp} className="package-export-tag">
                    {exp}
                  </span>
                ))}
                {pkg.exports.length > 6 && (
                  <span className="package-export-tag" style={{ color: "var(--text-muted)", fontStyle: "italic" }}>
                    +{pkg.exports.length - 6} more
                  </span>
                )}
              </div>

              <pre className="package-snippet">{pkg.snippet}</pre>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
