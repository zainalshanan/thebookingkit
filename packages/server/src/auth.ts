import {
  UnauthorizedError,
  ForbiddenError,
  BookingConflictError,
  ResourceUnavailableError,
  SerializationRetryExhaustedError,
} from "@thebookingkit/core";
import { TenantAuthorizationError } from "./multi-tenancy.js";

/** Represents an authenticated user in the system */
export interface AuthUser {
  id: string;
  email: string;
  name?: string;
  role?: "admin" | "provider" | "member" | "customer";
}

/** Session returned by the auth adapter */
export interface AuthSession {
  user: AuthUser;
  expires: Date;
}

/**
 * Pluggable authentication adapter interface.
 * Default implementation uses NextAuth.js.
 * Swap to Supabase Auth, Clerk, or Lucia by implementing this interface.
 */
export interface AuthAdapter {
  /** Get the currently authenticated user from the request */
  getCurrentUser(request: Request): Promise<AuthUser | null>;
  /** Get the full session */
  getSession(request: Request): Promise<AuthSession | null>;
  /** Verify an API token or signed booking token */
  verifyToken(token: string): Promise<AuthUser | null>;
}

/** Request with injected auth context */
export interface AuthenticatedRequest extends Request {
  user: AuthUser;
}

/** Options for the withAuth middleware */
export interface WithAuthOptions {
  /** Require a specific role */
  requiredRole?: "admin" | "provider" | "member" | "customer";
}

const ROLE_HIERARCHY = new Map<string, number>([
  ["admin", 3],
  ["provider", 2],
  ["member", 1],
  ["customer", 0],
]);

/**
 * Whether a user's role satisfies the required one. A user role outside the
 * hierarchy (or none at all) grants no more than "customer"; an unknown
 * requirement is never satisfied.
 */
function satisfiesRole(role: string | null | undefined, required: string): boolean {
  const userLevel = ROLE_HIERARCHY.get(role ?? "") ?? 0;
  const requiredLevel = ROLE_HIERARCHY.get(required);
  return requiredLevel !== undefined && userLevel >= requiredLevel;
}

/**
 * Middleware wrapper that injects the authenticated user into every request.
 *
 * - Rejects unauthenticated requests with 401.
 * - Optionally checks user role (admin > provider > member > customer). Any
 *   other user role, such as "owner" or "staff", counts as "customer".
 * - Passes the authenticated user to the handler, along with any further
 *   arguments (e.g. the Next.js route context holding `params`).
 * - Maps known errors thrown by the handler to 401/403/409 responses.
 *
 * It authenticates; it does not check that the user owns the rows the handler
 * touches. Scope every query, or use `assertProviderOwnership()`,
 * `assertCustomerAccess()` or `assertTenantScope()`.
 *
 * @example
 * ```ts
 * // In a Next.js API route
 * export const GET = withAuth(authAdapter, async (req) => {
 *   // Provider can only access their own data. A provider's ID is not the user's ID.
 *   const provider = await db.query.providers.findFirst({
 *     where: eq(providers.userId, req.user.id)
 *   });
 *   if (!provider) return Response.json([]);
 *   return Response.json(await db.query.bookings.findMany({
 *     where: eq(bookings.providerId, provider.id)
 *   }));
 * });
 * ```
 */
export function withAuth<Args extends unknown[] = []>(
  adapter: AuthAdapter,
  handler: (req: AuthenticatedRequest, ...args: Args) => Promise<Response>,
  options?: WithAuthOptions,
): (req: Request, ...args: Args) => Promise<Response> {
  return async (req: Request, ...args: Args): Promise<Response> => {
    try {
      // Try to get user from session first
      let user = await adapter.getCurrentUser(req);

      // If no session, try Bearer token
      if (!user) {
        // The auth scheme is case-insensitive (RFC 9110 §11.1)
        const bearer = /^Bearer +(.+)$/i.exec(
          req.headers.get("authorization") ?? "",
        );
        if (bearer) {
          user = await adapter.verifyToken(bearer[1]);
        }
      }

      if (!user) {
        throw new UnauthorizedError();
      }

      // Check required role if specified — use hierarchy so admin satisfies provider requirement
      if (
        options?.requiredRole != null &&
        !satisfiesRole(user.role, options.requiredRole)
      ) {
        throw new ForbiddenError();
      }

      // Inject user into request
      const authReq = req as AuthenticatedRequest;
      authReq.user = user;

      return await handler(authReq, ...args);
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        return Response.json(
          { error: error.message, code: error.code },
          { status: 401 },
        );
      }
      if (error instanceof ForbiddenError) {
        return Response.json(
          { error: error.message, code: error.code },
          { status: 403 },
        );
      }
      if (error instanceof TenantAuthorizationError) {
        return Response.json(
          { error: error.message, code: "FORBIDDEN" },
          { status: 403 },
        );
      }
      if (error instanceof SerializationRetryExhaustedError) {
        return Response.json(
          { error: error.message, code: error.code },
          { status: 409 },
        );
      }
      if (error instanceof BookingConflictError) {
        return Response.json(
          { error: error.message, code: "BOOKING_CONFLICT" },
          { status: 409 },
        );
      }
      if (error instanceof ResourceUnavailableError) {
        return Response.json(
          { error: error.message, code: error.code, reason: error.reason },
          { status: 409 },
        );
      }
      console.error("[withAuth] Unhandled error:", error);
      return Response.json(
        { error: "Internal server error", code: "INTERNAL_ERROR" },
        { status: 500 },
      );
    }
  };
}

/**
 * Helper to scope database queries to the authenticated user.
 * Providers can only access their own rows (user_id matches).
 * A missing ID on either side is denied.
 *
 * @example
 * ```ts
 * const provider = await db.query.providers.findFirst({ where: eq(providers.id, providerId) });
 * assertProviderOwnership(req.user.id, provider.userId);
 * ```
 * @throws {ForbiddenError} If the IDs do not match
 */
export function assertProviderOwnership(
  userId: string,
  resourceUserId: string,
): void {
  if (!userId || userId !== resourceUserId) {
    throw new ForbiddenError(
      "You do not have permission to access this provider's data.",
    );
  }
}

/**
 * Helper to verify customer access to their own bookings.
 * Customers can only access bookings where customer_email matches, ignoring
 * case and surrounding spaces. A missing or blank email on either side is
 * denied (walk-in bookings may store "").
 *
 * @throws {ForbiddenError} If the emails do not match
 */
export function assertCustomerAccess(
  userEmail: string,
  bookingCustomerEmail: string,
): void {
  const normalize = (email: unknown) =>
    typeof email === "string" ? email.trim().toLowerCase() : "";
  const userKey = normalize(userEmail);
  if (!userKey || userKey !== normalize(bookingCustomerEmail)) {
    throw new ForbiddenError(
      "You do not have permission to access this booking.",
    );
  }
}
