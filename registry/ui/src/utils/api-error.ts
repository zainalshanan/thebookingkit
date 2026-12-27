/**
 * The message of a JSON error response, or "" when it carries none. Reads both
 * shapes `@thebookingkit/server` produces: `{ error: "..." }` from `withAuth()`
 * and `{ error: { code, message } }` from `createErrorResponse()`.
 *
 * @param body - The parsed response body
 */
export function apiErrorMessage(body: unknown): string {
  const error = (body as { error?: unknown } | null | undefined)?.error;
  if (typeof error === "string") return error;
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : "";
}
