/** SSL settings accepted by postgres.js. */
export type SslOption = boolean | "require" | "allow" | "prefer" | "verify-full" | object;

/** Whether a connection string points at this machine. */
function isLocalHost(databaseUrl: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(databaseUrl).hostname;
  } catch {
    // Multi-host strings ("host1:5432,host2:5432") are not valid URLs.
    return false;
  }
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "[::1]" ||
    /^127\.\d+\.\d+\.\d+$/.test(hostname)
  );
}

/**
 * Work out the `ssl` option to hand to postgres.js.
 *
 * In order: an explicit option, then whatever the connection string says
 * (`sslmode`, `ssl` or `sslrootcert=system`, the settings postgres.js
 * understands), then `false` for this machine and `fallback` for any other host.
 *
 * Returns an object to spread rather than a value: postgres.js ignores the
 * connection string's own setting as soon as an `ssl` key is present, even an
 * undefined one.
 *
 * @internal
 */
export function sslOptions(
  databaseUrl: string,
  explicit: SslOption | undefined,
  fallback: "require" | "prefer",
): { ssl?: SslOption } {
  if (explicit !== undefined) return { ssl: explicit };
  if (/[?&](?:sslmode=[^&]|ssl=[^&]|sslrootcert=system(?:&|$))/.test(databaseUrl)) return {};
  return { ssl: isLocalHost(databaseUrl) ? false : fallback };
}
