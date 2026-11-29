import { isShape, isString } from "./json.js"

/**
 * Where an MCP client's sign-in lands in Studio, and how a person who leaves Studio to sign in is
 * brought back to it. The calls to the auth server are `auth.oauth` in `@supatype/client`, and the
 * screen is `McpConsent` in `@supatype/react`.
 */

/** Where Studio serves the page an MCP client's sign-in is sent to, under Studio's own base. */
export const OAUTH_CONSENT_PATH = "/oauth/consent"

/** Where a person was headed when they left Studio to sign in, kept so they can be brought back. */
const PENDING_KEY = "supatype.oauth.pending"
const PENDING_TTL_MS = 15 * 60 * 1000

/** Where the project's auth server is, before anyone has signed in. */
export interface ConsentEndpoint {
  apiBaseUrl: string
  anonKey: string
}

/** Studio's base path without a trailing slash, or empty when Studio is served from the root. */
function basePrefix(basename: string | undefined): string {
  return (basename ?? "").replace(/\/$/, "")
}

export type ConsentAction = "approve" | "deny"

/** The id the page's URL carries, or null when it carries none. */
export function authorizationIdFrom(search: string): string | null {
  const id = new URLSearchParams(search).get("authorization_id")
  return id === null || id.trim() === "" ? null : id.trim()
}

/** True when `pathname`, under Studio's `basename`, is the consent page. */
export function isConsentPath(pathname: string, basename: string | undefined): boolean {
  const prefix = basePrefix(basename)
  const path = pathname.replace(/\/$/, "")
  return path === `${prefix}${OAUTH_CONSENT_PATH}`
}

/** The scopes in a space-separated scope string. */
export function scopesOf(scope: string): string[] {
  return scope.split(/\s+/).filter((s) => s !== "")
}

/** Remember that `authorizationId` is waiting for a sign-in that will leave this page. */
export function rememberPending(authorizationId: string, now = Date.now()): void {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ authorizationId, at: now }))
  } catch {
    /* Storage can be off; the person is then brought back to Studio rather than to the request. */
  }
}

/** Forget a remembered authorization: it was answered, or it is no longer wanted. */
export function forgetPending(): void {
  try {
    sessionStorage.removeItem(PENDING_KEY)
  } catch {
    /* Nothing to forget. */
  }
}

const isPending = isShape({ authorizationId: isString, at: (v: unknown): v is number => typeof v === "number" })

/** The authorization waiting for a sign-in to finish, or null when none is or it has gone stale. */
export function pendingAuthorization(now = Date.now()): string | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY)
    const value: unknown = raw === null ? null : JSON.parse(raw)
    return isPending(value) && now - value.at < PENDING_TTL_MS ? value.authorizationId : null
  } catch {
    return null
  }
}

/** The consent page's path and query for `authorizationId`, under Studio's `basename`. */
export function consentLocation(authorizationId: string, basename: string | undefined): string {
  const prefix = basePrefix(basename)
  return `${prefix}${OAUTH_CONSENT_PATH}?authorization_id=${encodeURIComponent(authorizationId)}`
}
