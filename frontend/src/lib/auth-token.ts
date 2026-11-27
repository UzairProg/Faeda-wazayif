/**
 * lib/auth-token.ts
 * ==============================================================================
 * Pure helpers (no React / Axios / alias imports, so they are unit-testable) that
 * decide which stored tokens are GENUINE FAEDA credentials.
 *
 * Genuine credentials are the signed Bearer token issued by the backend on login
 * (or the cookie-session marker). Anything else - the old front-end demo tokens
 * ("demo-company-token", ...) and the offline fallback ("offline-demo-session-token") -
 * is never a credential: it is never sent as a Bearer header and never counts as a
 * signed-in session. The backend rejects them as well; this keeps the UI honest.
 * ==============================================================================
 */

/** Marker stored when the session lives only in the Flask session cookie. */
export const COOKIE_SESSION_TOKEN = "cookie-session-active"

const EMPTY_TOKENS = new Set(["", "null", "undefined"])

/** True for missing/empty tokens and for demo / offline placeholder tokens. */
export function isFakeToken(token: unknown): boolean {
  if (typeof token !== "string") return true
  const t = token.trim()
  if (EMPTY_TOKENS.has(t)) return true
  const lower = t.toLowerCase()
  return lower.startsWith("demo-") || lower.startsWith("offline-")
}

/** True when `token` may be sent as `Authorization: Bearer <token>`. */
export function isBearerToken(token: unknown): token is string {
  return !isFakeToken(token) && token !== COOKIE_SESSION_TOKEN
}

/** True when a persisted/received token represents a genuine session (Bearer or cookie). */
export function isGenuineSessionToken(token: unknown): token is string {
  return !isFakeToken(token)
}

/** HTTP status of an Axios-style error, if any. */
export function errorStatus(error: unknown): number | undefined {
  const status = (error as { response?: { status?: unknown } } | null)?.response?.status
  return typeof status === "number" ? status : undefined
}

export function isUnauthorizedError(error: unknown): boolean {
  const status = errorStatus(error)
  return status === 401 || status === 403
}

/** React-Query `retry`: never retry 401/403, otherwise at most 2 retries. */
export function retryUnlessUnauthorized(failureCount: number, error: unknown): boolean {
  if (isUnauthorizedError(error)) return false
  return failureCount < 2
}

/** React-Query `refetchInterval` helper: stop polling once the server says 401/403. */
export function pollIntervalUnlessUnauthorized(error: unknown, intervalMs: number): number | false {
  return isUnauthorizedError(error) ? false : intervalMs
}
