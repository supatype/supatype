import { isJsonObject, isShape, isString, optional, type Guard } from "./json.js"
import { studioGatewayHeaders } from "./studio-gateway-headers.js"

/** Where Studio serves the page an MCP client's sign-in is sent to, under Studio's own base. */
export const OAUTH_CONSENT_PATH = "/oauth/consent"

/** Where a person was headed when they left Studio to sign in, kept so they can be brought back. */
const PENDING_KEY = "supatype.oauth.pending"
const PENDING_TTL_MS = 15 * 60 * 1000

/** What a call to the auth server needs: where it is, and who is asking. */
export interface ConsentConnection {
  apiBaseUrl: string
  anonKey: string
  accessToken: string
}

/** Where the auth server is, before anyone has signed in. */
export type ConsentEndpoint = Omit<ConsentConnection, "accessToken">

/** The request a consent page answers: how to reach the auth server, which request, and for which project. */
export interface ConsentTarget {
  connection: ConsentConnection
  authorizationId: string
  /** The project's name, for "wants to access <project>". */
  projectName: string
}

/** Studio's base path without a trailing slash, or empty when Studio is served from the root. */
function basePrefix(basename: string | undefined): string {
  return (basename ?? "").replace(/\/$/, "")
}

export interface ConsentRequest {
  authorizationId: string
  redirectUri: string
  scope: string
  client: { name: string; uri: string; logoUri: string }
  user: { id: string; email: string }
}

/** The server's answer to a lookup: send the browser on, or ask the person. */
export type AuthorizationLookup =
  | { kind: "redirect"; url: string }
  | { kind: "request"; request: ConsentRequest }

export type ConsentAction = "approve" | "deny"

/** Why a call did not produce an answer, in the words the page shows. */
export class ConsentError extends Error {
  /** True when signing in again could change the outcome. */
  readonly signInAgain: boolean
  constructor(message: string, signInAgain = false) {
    super(message)
    this.signInAgain = signInAgain
  }
}

const isRedirectBody: Guard<{ redirect_url: string }> = isShape({ redirect_url: isString })

const isDetailsBody = isShape({
  authorization_id: isString,
  redirect_uri: optional(isString),
  scope: optional(isString),
  client: optional(isJsonObject),
  user: optional(isJsonObject),
})

function textOf(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function field(source: Record<string, unknown> | undefined, key: string): string {
  return source === undefined ? "" : textOf(source[key])
}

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

function endpoint(connection: ConsentConnection, authorizationId: string, suffix = ""): string {
  const base = connection.apiBaseUrl.replace(/\/$/, "")
  return `${base}/auth/v1/oauth/authorizations/${encodeURIComponent(authorizationId)}${suffix}`
}

function headers(connection: ConsentConnection): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${connection.accessToken}`,
    apikey: connection.anonKey,
    ...studioGatewayHeaders(),
  }
}

/** The refusal a status code means, in words for the person at the keyboard. */
function refusalFor(status: number): ConsentError {
  if (status === 404) {
    return new ConsentError(
      "This request has expired, never existed, or was started by a different account. Start the connection again from your MCP client, signed in as the account that started it.",
    )
  }
  if (status === 400) {
    return new ConsentError("This request has already been answered. Start the connection again from your MCP client if you still need it.")
  }
  if (status === 401 || status === 403) {
    return new ConsentError("Your sign-in is not valid for this request. Sign in again to continue.", true)
  }
  return new ConsentError(`The auth server could not handle this request (HTTP ${status}). Try again.`)
}

async function send(url: string, init: RequestInit): Promise<unknown> {
  let res: Response
  try {
    res = await fetch(url, init)
  } catch {
    throw new ConsentError("Could not reach the auth server. Check your connection and try again.")
  }
  if (!res.ok) throw refusalFor(res.status)
  try {
    return await res.json()
  } catch {
    throw new ConsentError("The auth server sent an answer this page could not read. Try again.")
  }
}

function lookupFrom(body: unknown): AuthorizationLookup {
  if (isRedirectBody(body)) return { kind: "redirect", url: body.redirect_url }
  if (!isDetailsBody(body)) throw new ConsentError("The auth server sent an answer this page could not read. Try again.")
  return {
    kind: "request",
    request: {
      authorizationId: body.authorization_id,
      redirectUri: textOf(body.redirect_uri),
      scope: textOf(body.scope),
      client: { name: field(body.client, "name"), uri: field(body.client, "uri"), logoUri: field(body.client, "logo_uri") },
      user: { id: field(body.user, "id"), email: field(body.user, "email") },
    },
  }
}

/** Ask the auth server about an authorization: already approved, or what is being asked. */
export async function lookupAuthorization(connection: ConsentConnection, authorizationId: string): Promise<AuthorizationLookup> {
  const body = await send(endpoint(connection, authorizationId), { headers: headers(connection) })
  return lookupFrom(body)
}

/** Answer an authorization; resolves with the address the browser goes to next. */
export async function answerAuthorization(
  connection: ConsentConnection,
  authorizationId: string,
  action: ConsentAction,
): Promise<string> {
  const body = await send(endpoint(connection, authorizationId, "/consent"), {
    method: "POST",
    headers: headers(connection),
    body: JSON.stringify({ action }),
  })
  if (!isRedirectBody(body)) throw new ConsentError("The auth server did not say where to go next. Try again.")
  return body.redirect_url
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
