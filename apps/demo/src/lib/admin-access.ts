import { ForbiddenError } from "@thebookingkit/core";
import { hasDb } from "./db";

/**
 * Guard for every admin server action.
 *
 * Server actions are public HTTP endpoints. Hiding the admin tab in the UI
 * protects nothing, so each action must check access itself.
 *
 * In mock mode each visitor administers only their own cookie sandbox, so no
 * login is needed. With a database the bookings are shared and contain other
 * people's contact details, so access is refused unless DEMO_PUBLIC_ADMIN=1
 * (set by the e2e suite, which uses throwaway data).
 *
 * In your app, replace the body with a session check through your AuthAdapter:
 *
 * ```ts
 * const user = await authAdapter.getCurrentUser(request);
 * if (!user) throw new UnauthorizedError();
 * if (user.role !== "provider" && user.role !== "admin") throw new ForbiddenError();
 * ```
 *
 * @throws {ForbiddenError} If the caller may not use the admin view
 */
export function assertAdminAccess(): void {
  if (hasDb() && process.env.DEMO_PUBLIC_ADMIN !== "1") {
    throw new ForbiddenError("The admin view is disabled for this deployment.");
  }
}
