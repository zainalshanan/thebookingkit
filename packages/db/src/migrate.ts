import { existsSync, readFileSync, realpathSync } from "fs";
import { basename, dirname, join } from "path";
import { fileURLToPath } from "url";
import postgres from "postgres";
import { sslOptions, type SslOption } from "./ssl.js";

/** Names of the custom SQL migrations shipped with this package, in the order they run. */
export const CUSTOM_MIGRATION_FILES: readonly string[] = [
  "0001_setup_extensions.sql",
  "0002_booking_audit_trigger.sql",
  "0003_gdpr_anonymize.sql",
  "0004_create_booking_function.sql",
  "0005_resources.sql",
  "0006_deposits.sql",
  "0007_reconcile_inactive_statuses.sql",
  "0008_integrity_constraints.sql",
  "0009_complete_gdpr_erasure.sql",
];

/**
 * Queries that report whether a migration's work is already in place. Only for
 * migrations that are expensive to repeat: 0007 rebuilds both exclusion
 * constraints, which locks `bookings` against reads and writes meanwhile.
 */
const ALREADY_APPLIED: Record<string, string> = {
  "0007_reconcile_inactive_statuses.sql": `
    SELECT count(*) = 2 AS applied
      FROM pg_constraint
     WHERE conrelid = 'bookings'::regclass
       AND conname IN ('bookings_no_overlap', 'bookings_resource_no_overlap')
       AND pg_get_constraintdef(oid) LIKE '%no_show%'
       AND pg_get_constraintdef(oid) LIKE '%rescheduled%'`,
};

/** Keeps two migration runs from overlapping; released when the transaction ends. */
const ACQUIRE_LOCK =
  "SELECT pg_advisory_xact_lock(hashtextextended('thebookingkit:custom-migrations', 0))";

/**
 * Locks every table the migrations alter, before any work is done. Otherwise
 * the locks pile up one file at a time and deadlock with live traffic: a
 * booking reads `event_types` and then writes `bookings`, while the runner
 * holds `bookings` and asks for `event_types`.
 *
 * The timeout is below Postgres' one-second deadlock check, so when the two do
 * meet the runner steps back and retries instead of a booking being cancelled.
 * It also stops queries queueing up behind a runner that waits for a long one.
 */
const LOCK_TABLES = `
  SET LOCAL lock_timeout = '500ms';
  DO $$
  DECLARE v_tables TEXT;
  BEGIN
    SELECT string_agg(to_regclass(t)::text, ', ' ORDER BY ord) INTO v_tables
      FROM unnest(ARRAY['event_types', 'resources', 'bookings', 'booking_events',
                        'payments', 'workflow_logs']) WITH ORDINALITY AS x(t, ord)
     WHERE to_regclass(t) IS NOT NULL;
    IF v_tables IS NOT NULL THEN
      EXECUTE 'LOCK TABLE ' || v_tables || ' IN ACCESS EXCLUSIVE MODE';
    END IF;
  END $$;
  SET LOCAL lock_timeout = 0`;

/** Whether the server sees this connection as encrypted. */
const CONNECTION_IS_ENCRYPTED = "SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()";

/** How long to keep trying to lock the tables before giving up. */
const LOCK_DEADLINE_MS = 60_000;

/** Whether an error is Postgres' lock_not_available, raised by `lock_timeout`. */
function isLockTimeout(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "55P03";
}

/** Options for {@link runCustomMigrations}. */
export interface RunCustomMigrationsOptions {
  /**
   * SSL configuration. When omitted, `sslmode` in the connection string is
   * used, then the `PGSSL` environment variable; without either, SSL is off for this machine and otherwise used if the
   * server supports it, with a warning in the log if it does not. That fallback
   * does not protect against someone tampering with the connection: over an
   * untrusted network, use `"require"` or `"verify-full"`.
   */
  ssl?: SslOption;
  /** Receives progress messages. Defaults to `console.log`. */
  log?: (message: string) => void;
}

/**
 * Absolute path of the directory holding the custom SQL migration files, for
 * applying them with your own migration tool. See {@link CUSTOM_MIGRATION_FILES}
 * for the order.
 */
export function getCustomMigrationsDir(): string {
  // Resolved on use, not on import: a CommonJS bundle has no import.meta.url.
  return join(dirname(fileURLToPath(import.meta.url)), "migrations");
}

/**
 * Run custom SQL migrations that Drizzle doesn't handle
 * (extensions, exclusion constraints, triggers, functions).
 *
 * Run it after `drizzle-kit push` / `drizzle-kit migrate`, on first setup and
 * after every upgrade. Every migration is idempotent and is run each time, so
 * this also restores anything that was dropped by hand.
 *
 * All migrations run in one transaction, so a failure leaves the database as
 * it was. Runs started at the same time wait for each other.
 *
 * Bookings can neither be read nor written while it runs. That is brief when
 * the database is up to date, but the first run after an upgrade scans tables
 * and builds indexes, so run it at a quiet time if you have many bookings. It
 * waits up to a minute for running transactions to release the tables, then
 * fails with Postgres error 55P03.
 *
 * @param databaseUrl - Postgres connection string, for a role that owns the tables
 * @param options - SSL and logging options
 */
export async function runCustomMigrations(
  databaseUrl: string,
  options?: RunCustomMigrationsOptions,
): Promise<void> {
  const log = options?.log ?? ((message: string) => console.log(message));

  // With no `ssl` key, postgres.js reads the connection string and then PGSSL.
  const connection =
    options?.ssl === undefined && process.env.PGSSL
      ? {}
      : sslOptions(databaseUrl, options?.ssl, "prefer");

  const sql = postgres(databaseUrl, {
    ...connection,
    max: 1,
    // "already exists, skipping" notices are expected on every run.
    onnotice: (notice) => {
      if (notice.severity === "WARNING") log(`  Warning: ${notice.message}`);
    },
  });

  try {
    const deadline = Date.now() + LOCK_DEADLINE_MS;
    for (let attempt = 1; ; attempt++) {
      try {
        await sql.begin(async (tx) => {
          await tx.unsafe(ACQUIRE_LOCK);
          if (attempt === 1 && connection.ssl === "prefer") {
            const [status] = await tx.unsafe(CONNECTION_IS_ENCRYPTED);
            if (status?.ssl === false) {
              log(
                "  Warning: the connection to the database is not encrypted. If the network is " +
                  "not private, add sslmode=require to the connection string.",
              );
            }
          }
          await tx.unsafe(LOCK_TABLES);

          for (const file of CUSTOM_MIGRATION_FILES) {
            const check = ALREADY_APPLIED[file];
            if (check && (await tx.unsafe(check))[0]?.applied) {
              log(`Skipping migration: ${file} (already applied)`);
              continue;
            }

            log(`Running migration: ${file}`);
            await tx.unsafe(readFileSync(join(getCustomMigrationsDir(), file), "utf-8"));
            log(`  Done: ${file}`);
          }
        });
        break;
      } catch (err) {
        if (!isLockTimeout(err) || Date.now() > deadline) throw err;
        if (attempt === 1) log("Waiting for other transactions to release the booking tables...");
        await new Promise((resolve) => setTimeout(resolve, 100 + Math.random() * 400));
      }
    }
  } finally {
    await sql.end({ timeout: 5 });
  }

  log("All custom migrations complete.");
}

/**
 * Command-line entry point: migrates the database named by `DATABASE_URL` and
 * sets a non-zero exit code on failure.
 *
 * @internal
 */
export async function runMigrationCli(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL environment variable is required");
    process.exitCode = 1;
    return;
  }
  try {
    await runCustomMigrations(databaseUrl);
  } catch (err) {
    console.error("Migration failed:", err);
    process.exitCode = 1;
  }
}

/**
 * Whether this file is the script Node was started with.
 *
 * Comparing paths is not enough: an application that bundles this package into
 * a single file shares `import.meta.url` with its own entry point, and must not
 * migrate its database just by starting. Hence the checks that the file is
 * still called migrate and still has the SQL next to it.
 */
function isMainModule(): boolean {
  try {
    const self = realpathSync(fileURLToPath(import.meta.url));
    return (
      realpathSync(process.argv[1] ?? "") === self &&
      /^migrate\.[jt]s$/.test(basename(self)) &&
      existsSync(join(getCustomMigrationsDir(), CUSTOM_MIGRATION_FILES[0]!))
    );
  } catch {
    // No script, or bundled: import.meta.url is missing or names no real file.
    return false;
  }
}

if (isMainModule()) {
  void runMigrationCli();
}
