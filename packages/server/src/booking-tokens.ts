import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Generate a signed booking management token.
 *
 * The token is a signed payload containing the booking ID and expiry time.
 * It allows customers to view/manage their booking without authentication.
 *
 * It is a bearer credential for the whole booking: it is not bound to one
 * action and stays valid until it expires, however often it is used. Check the
 * booking's current status before acting on it, and keep expiries short.
 *
 * @param bookingId - The booking UUID
 * @param expiresAt - When the token expires
 * @param secret - HMAC signing secret (use 32+ random characters)
 * @throws {Error} If the secret is empty, the expiry is not a valid date, or
 *   the booking ID is empty or contains ":"
 */
export function generateBookingToken(
  bookingId: string,
  expiresAt: Date,
  secret: string,
): string {
  if (!secret) {
    throw new Error("A non-empty secret is required to sign booking tokens");
  }
  if (Number.isNaN(expiresAt.getTime())) {
    throw new Error("Booking token expiry is not a valid date");
  }
  if (!bookingId || bookingId.includes(":")) {
    throw new Error('Booking ID must be non-empty and must not contain ":"');
  }

  const payload = `${bookingId}:${expiresAt.getTime()}`;
  const signature = createHmac("sha256", secret)
    .update(payload)
    .digest("hex");
  return Buffer.from(`${payload}:${signature}`).toString("base64url");
}

/**
 * Verify and decode a booking management token.
 *
 * @param token - The base64url-encoded token
 * @param secret - HMAC signing secret (must match generation)
 * @returns The booking ID if valid, null if invalid or expired
 */
export function verifyBookingToken(
  token: string,
  secret: string,
): { bookingId: string; expiresAt: Date } | null {
  // An empty key would let anyone sign tokens
  if (!secret) return null;

  try {
    const decoded = Buffer.from(token, "base64url").toString("utf-8");

    // Canonical re-encode check: reject tokens whose base64url representation
    // differs from the canonical encoding (e.g. padding-bit tampering).
    if (Buffer.from(decoded).toString("base64url") !== token) return null;

    const parts = decoded.split(":");
    if (parts.length !== 3) return null;

    const [bookingId, expiresAtStr, signature] = parts;
    const expiresAt = new Date(Number(expiresAtStr));

    // Check expiry (an invalid date is not "in the future")
    if (!(expiresAt.getTime() >= Date.now())) return null;

    // Hex decoding ignores case and trailing garbage; allow one spelling only
    if (!/^[0-9a-f]{64}$/.test(signature)) return null;

    // Verify signature using constant-time comparison
    const payload = `${bookingId}:${expiresAtStr}`;
    const expectedSig = createHmac("sha256", secret)
      .update(payload)
      .digest("hex");

    const a = Buffer.from(expectedSig, "hex");
    const b = Buffer.from(signature, "hex");
    if (!timingSafeEqual(a, b)) return null;

    return { bookingId, expiresAt };
  } catch {
    return null;
  }
}
