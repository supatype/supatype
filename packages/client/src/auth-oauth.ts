import { SupatypeError } from "./errors.js"
import {
  isArrayOf,
  isBoolean,
  isJsonObject,
  isShape,
  isString,
  nullable,
  optional,
  type Guard,
} from "./json.js"

/**
 * The signed-in user's side of the auth server's OAuth and MCP routes: answering an authorization
 * request (the consent page), the apps they have approved, and their MCP API keys.
 *
 * `AuthClient` supplies the transport (the user's session, the anon headers, refusals parsed into
 * a `SupatypeError`); this file knows the routes and the shapes.
 */

/** What a call to the auth server came back with: a JSON body, or the refusal as an error. */
export type UserCallResult = { body: unknown; error: null } | { body: null; error: SupatypeError }

/** One request to the auth server as the signed-in user. `path` is under the auth address. */
export type UserCall = (path: string, init?: { method?: string; body?: unknown }) => Promise<UserCallResult>

/**
 * How a client came to be known to the auth server: it is identified by an HTTPS URL it publishes
 * (`metadata_document`), it registered itself (`dynamic`), or an administrator registered it (`manual`).
 */
export type OAuthRegistrationType = "metadata_document" | "dynamic" | "manual"

/** The app asking to connect, as the auth server's consent route describes it. */
export interface OAuthClientInfo {
  id: string
  name: string
  uri: string
  logoUri: string
  /** False for a client that registered itself; true for one an administrator registered. */
  verified: boolean
  /** How the client is known. Absent when the auth server is older than the field. */
  registrationType?: OAuthRegistrationType
}

/** A request waiting for the user's answer. */
export interface OAuthAuthorization {
  id: string
  redirectUri: string
  /** The scopes as the request carried them, space separated. */
  scope: string
  scopes: string[]
  /** The resource the token will be issued for (RFC 8707), or null when the request named none. */
  resource: string | null
  client: OAuthClientInfo
  user: { id: string; email: string }
}

/** The server's answer to a lookup: send the browser on, or ask the person. */
export type OAuthAuthorizationLookup =
  | { kind: "redirect"; url: string }
  | { kind: "request"; authorization: OAuthAuthorization }

/** An app the user has approved. */
export interface OAuthGrant {
  client: OAuthClientInfo
  scopes: string[]
  grantedAt: string
}

export interface McpKey {
  id: string
  name: string
  scopes: string[]
  createdAt: string
  /** Null until the key is first used. */
  lastUsedAt: string | null
}

/** A key just made: the only time its secret is shown. */
export interface CreatedMcpKey {
  id: string
  key: string
  name: string
  scopes: string[]
  createdAt: string
}

export type McpScope = "mcp:read" | "mcp:write"

type Result<T> = Promise<{ data: T; error: null } | { data: null; error: SupatypeError }>

const isRedirectBody: Guard<{ redirect_url: string }> = isShape({ redirect_url: isString })
const isStringList = isArrayOf(isString)

const isClientBody = isShape({
  id: isString,
  name: optional(isString),
  uri: optional(isString),
  logo_uri: optional(isString),
  verified: optional(isBoolean),
  registration_type: optional(isString),
})

const isDetailsBody = isShape({
  authorization_id: isString,
  redirect_uri: optional(isString),
  scope: optional(isString),
  scopes: optional(isStringList),
  resource: optional(isString),
  client: optional(isJsonObject),
  user: optional(isJsonObject),
})

const isGrantBody = isShape({
  client: isClientBody,
  scopes: optional(isStringList),
  granted_at: optional(isString),
})

const isKeyBody = isShape({
  id: isString,
  name: isString,
  scopes: optional(isStringList),
  created_at: optional(isString),
  last_used_at: optional(nullable(isString)),
})

const isCreatedKeyBody = isShape({
  id: isString,
  key: isString,
  name: isString,
  scopes: optional(isStringList),
  created_at: optional(isString),
})

/** The `code` of the error a successful answer of an unexpected shape comes back as. */
export const UNREADABLE_RESPONSE = "unreadable_response"

function unreadable(): SupatypeError {
  return new SupatypeError({ message: "The auth server sent an answer this client could not read.", code: UNREADABLE_RESPONSE })
}

function text(source: Record<string, unknown> | undefined, key: string): string {
  const value = source?.[key]
  return typeof value === "string" ? value : ""
}

const REGISTRATION_TYPES: readonly OAuthRegistrationType[] = ["metadata_document", "dynamic", "manual"]

/** The registration type a server sent, or undefined for an older server or a value this client does not know. */
function registrationTypeOf(value: string | undefined): OAuthRegistrationType | undefined {
  return REGISTRATION_TYPES.find((type) => type === value)
}

/** The client a body names, with every field present except `registrationType`, which older servers omit. */
function clientOf(body: {
  id: string
  name?: string | undefined
  uri?: string | undefined
  logo_uri?: string | undefined
  verified?: boolean | undefined
  registration_type?: string | undefined
}): OAuthClientInfo {
  const registrationType = registrationTypeOf(body.registration_type)
  return {
    id: body.id,
    name: body.name ?? "",
    uri: body.uri ?? "",
    logoUri: body.logo_uri ?? "",
    verified: body.verified === true,
    ...(registrationType !== undefined && { registrationType }),
  }
}

const NO_CLIENT: OAuthClientInfo = { id: "", name: "", uri: "", logoUri: "", verified: false }

function lookupFrom(body: unknown): OAuthAuthorizationLookup | null {
  if (isRedirectBody(body)) return { kind: "redirect", url: body.redirect_url }
  if (!isDetailsBody(body)) return null
  const scope = body.scope ?? ""
  return {
    kind: "request",
    authorization: {
      id: body.authorization_id,
      redirectUri: body.redirect_uri ?? "",
      scope,
      scopes: body.scopes ?? scope.split(/\s+/).filter((s) => s !== ""),
      resource: body.resource ?? null,
      client: isClientBody(body.client) ? clientOf(body.client) : NO_CLIENT,
      user: { id: text(body.user, "id"), email: text(body.user, "email") },
    },
  }
}

/** Run a call and turn its body into `T` with `parse`, or say it could not be read. */
async function read<T>(call: Promise<UserCallResult>, parse: (body: unknown) => T | null): Result<T> {
  const { body, error } = await call
  if (error !== null) return { data: null, error }
  const data = parse(body)
  return data === null ? { data: null, error: unreadable() } : { data, error: null }
}

/** A call whose success carries no body that matters. */
async function noContent(call: Promise<UserCallResult>): Result<null> {
  const { error } = await call
  return error === null ? { data: null, error: null } : { data: null, error }
}

/** The consent API, and the user's grants. Reached as `auth.oauth`. */
export interface OAuthApi {
  /** Look an authorization up: already approved (`redirect`), or what is being asked (`request`). */
  getAuthorization(id: string): Result<OAuthAuthorizationLookup>
  /** Approve it. `data.redirectUrl` is where the browser goes next. */
  approve(id: string): Result<{ redirectUrl: string }>
  /** Deny it. `data.redirectUrl` is where the browser goes next. */
  deny(id: string): Result<{ redirectUrl: string }>
  /** The apps this user has approved. */
  listGrants(): Result<OAuthGrant[]>
  /** Cut an app off: it must be approved again. */
  revokeGrant(clientId: string): Result<null>
}

export function createOAuthApi(call: UserCall): OAuthApi {
  const authorization = (id: string): string => `/oauth/authorizations/${encodeURIComponent(id)}`
  const answer = (id: string, action: "approve" | "deny"): Result<{ redirectUrl: string }> =>
    read(call(`${authorization(id)}/consent`, { method: "POST", body: { action } }), (body) =>
      isRedirectBody(body) ? { redirectUrl: body.redirect_url } : null,
    )
  return {
    getAuthorization: (id) => read(call(authorization(id)), lookupFrom),
    approve: (id) => answer(id, "approve"),
    deny: (id) => answer(id, "deny"),
    listGrants: () =>
      read(call("/user/oauth/grants"), (body) =>
        isArrayOf(isGrantBody)(body)
          ? body.map((g) => ({ client: clientOf(g.client), scopes: g.scopes ?? [], grantedAt: g.granted_at ?? "" }))
          : null,
      ),
    revokeGrant: (clientId) =>
      noContent(call(`/user/oauth/grants?client_id=${encodeURIComponent(clientId)}`, { method: "DELETE" })),
  }
}

/** The user's own MCP API keys. Reached as `auth.mcpKeys`. */
export interface McpKeysApi {
  list(): Result<McpKey[]>
  /** Make a key. The secret is in `data.key` and is never shown again. */
  create(params: { name: string; scopes: McpScope[] }): Result<CreatedMcpKey>
  revoke(id: string): Result<null>
}

export function createMcpKeysApi(call: UserCall): McpKeysApi {
  return {
    list: () =>
      read(call("/user/mcp-keys"), (body) =>
        isArrayOf(isKeyBody)(body)
          ? body.map((k) => ({
              id: k.id,
              name: k.name,
              scopes: k.scopes ?? [],
              createdAt: k.created_at ?? "",
              lastUsedAt: k.last_used_at ?? null,
            }))
          : null,
      ),
    create: ({ name, scopes }) =>
      read(call("/user/mcp-keys", { method: "POST", body: { name, scopes } }), (body) =>
        isCreatedKeyBody(body)
          ? { id: body.id, key: body.key, name: body.name, scopes: body.scopes ?? [], createdAt: body.created_at ?? "" }
          : null,
      ),
    revoke: (id) => noContent(call(`/user/mcp-keys/${encodeURIComponent(id)}`, { method: "DELETE" })),
  }
}
