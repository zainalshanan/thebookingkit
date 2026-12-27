/**
 * Shared URL validation utilities.
 *
 * Centralises HTTPS enforcement and SSRF prevention for any external URL
 * accepted from user input (webhook subscriber URLs, workflow webhook action URLs, etc.).
 */

/** Names that never resolve to a public host: localhost and private-use domains */
const INTERNAL_NAME = /(^|\.)(localhost|localdomain|local|internal|home\.arpa)$/;

/** Whether an IPv4 address (as its first three octets) is outside the public unicast space. */
function isInternalIPv4(a: number, b: number, c: number): boolean {
  return (
    a === 0 || // "this network"; 0.0.0.0 reaches localhost on Linux
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    a >= 224 // multicast, reserved, broadcast
  );
}

/** Expand the canonical IPv6 text produced by the URL parser into its eight groups. */
function parseIPv6(address: string): number[] {
  const [head, tail] = address.split("::");
  const groups = (part: string | undefined) =>
    part ? part.split(":").map((group) => parseInt(group, 16)) : [];
  const start = groups(head);
  if (tail === undefined) return start;
  const end = groups(tail);
  return [...start, ...Array(8 - start.length - end.length).fill(0), ...end];
}

/** Whether an IPv6 address is anything other than public global unicast. */
function isInternalIPv6(address: string): boolean {
  const g = parseIPv6(address);

  // IPv4-mapped (::ffff:a.b.c.d): judge the embedded IPv4 address
  if (g.slice(0, 5).every((group) => group === 0) && g[5] === 0xffff) {
    return isInternalIPv4(g[6] >> 8, g[6] & 0xff, g[7] >> 8);
  }

  // Only 2000::/3 is global unicast. This excludes ::, ::1, fc00::/7, fe80::/10,
  // ff00::/8 and the 64:ff9b::/96 NAT64 prefix.
  if (g[0] >> 13 !== 1) return true;

  // Inside it, 2001::/23 (Teredo and other special use) and 2002::/16 (6to4)
  // can tunnel to private IPv4 addresses.
  return (g[0] === 0x2001 && g[1] < 0x200) || g[0] === 0x2002;
}

/** Whether a hostname, as normalised by the URL parser, points at an internal target. */
function isInternalHostname(hostname: string): boolean {
  if (hostname.startsWith("[")) return isInternalIPv6(hostname.slice(1, -1));

  // The parser has already turned decimal, octal, hex and short IPv4 forms
  // into dotted decimal.
  const ipv4 = /^(\d+)\.(\d+)\.(\d+)\.\d+$/.exec(hostname);
  if (ipv4) return isInternalIPv4(+ipv4[1], +ipv4[2], +ipv4[3]);

  // "localhost." is the same host as "localhost"
  const name = hostname.replace(/\.+$/, "");

  // A name without a dot can only resolve through hosts files, search domains
  // or container DNS.
  return !name.includes(".") || INTERNAL_NAME.test(name);
}

/**
 * Validate that an external URL is safe to contact.
 *
 * Checks:
 * - URL is parseable
 * - Protocol is HTTPS
 * - Hostname is not an internal address or name (SSRF prevention): loopback,
 *   private, link-local, CGNAT and other non-public IPv4/IPv6 ranges,
 *   `localhost`, single-label names, `.local`, `.internal`, `.home.arpa`
 *
 * This looks at the URL text only and makes no DNS query, so on its own it
 * does not stop every SSRF attack. When delivering a request, also:
 * - **Do not follow redirects** (`fetch(url, { redirect: "manual" })`): a public
 *   host can redirect to an internal one.
 * - **Check the resolved IP address** at connect time (custom `lookup`/agent, or
 *   an egress proxy or firewall): a public name can have a private address, and
 *   the answer can change after validation (DNS rebinding).
 * - Validate again before each delivery, so that URLs stored before a rule was
 *   added are covered.
 *
 * @param url - The raw URL string to validate
 * @param fieldName - Human-readable field name used in error messages (e.g. "Subscriber URL")
 * @throws {Error} If the URL fails any validation check
 */
export function validateExternalUrl(url: string, fieldName: string): void {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(`Invalid ${fieldName}: "${url}"`);
  }

  if (parsedUrl.protocol !== "https:") {
    throw new Error(`${fieldName} must use HTTPS`);
  }

  const hostname = parsedUrl.hostname.toLowerCase();
  if (isInternalHostname(hostname)) {
    throw new Error(`${fieldName} hostname is not allowed: "${hostname}"`);
  }
}
