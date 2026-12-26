import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index.js";
import { sslOptions, type SslOption } from "./ssl.js";

/**
 * Create a database client connected to the given Postgres URL.
 * Uses postgres.js as the driver with Drizzle ORM.
 *
 * @param databaseUrl - Postgres connection string
 * @param options.max - Maximum number of connections in the pool (default: 10)
 * @param options.ssl - SSL configuration. When omitted, `sslmode` in the connection string is used;
 *   without one, SSL is off for this machine (localhost, 127.0.0.0/8, ::1) and `'require'` otherwise.
 */
export function createDb(databaseUrl: string, options?: { max?: number; ssl?: SslOption }) {
  const client = postgres(databaseUrl, {
    ...sslOptions(databaseUrl, options?.ssl, "require"),
    max: options?.max ?? 10,
  });
  return drizzle(client, { schema });
}

/** Database instance type */
export type Database = ReturnType<typeof createDb>;
