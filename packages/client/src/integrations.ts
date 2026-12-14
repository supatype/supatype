/**
 * `@supatype/client/integrations`: call an outside service through a connection the server holds.
 *
 * The server keeps the key an integration's outside service issued. `integrationFetch` asks the
 * server for it with the service role, calls the outside service with it, and keeps the key in
 * memory only until shortly before it expires. It waits when the server or the outside service said
 * the tenant's call budget is spent, and when the outside service answers 401 it fetches a fresh key
 * and sends the request once more.
 *
 * Meant for code that runs with the service role: a hook or a function the project granted it.
 * `integrationFetchMatching` does the same for a tenant known only by its session values, such as a
 * number the outside service uses: it asks the server which tenant holds them and caches under it.
 *
 * The key is never put in an error message, and is returned nowhere but in the request header.
 */

import { SupatypeCodedError } from "./errors.js"
import { parseRetryAfter, sleep } from "./fetch-with-retry.js"
import { isJsonObject } from "./json.js"

/** What `integrationFetch` needs from a function's context: where the API is, and the service role key. */
export interface IntegrationContext {
  /** The project's API base URL, as reachable from where this code runs. */
  readonly url: string
  /** The service role key. Present only when the project granted this code the service role. */
  readonly serviceRoleKey?: string | undefined
}

/** What identifies a tenant by session values: value name to value. */
export type IntegrationMatch = Readonly<Record<string, string | number>>

/** A failure to get a key or to send the call. `code` says which; `status` is the hand-out's status when it answered. */
export class IntegrationError extends SupatypeCodedError {}
Object.defineProperty(IntegrationError.prototype, "name", { value: "IntegrationError", writable: true, configurable: true })

/** What the server hands out for one integration and tenant. */
interface HandedKey {
  readonly header: { readonly name: string; readonly value: string }
  readonly baseUrl: string
  /** When to stop using it, in milliseconds since the epoch. */
  readonly validUntil: number
}

/** Stop using a cached key this long before it expires. The server renews inside its last minute. */
const EXPIRY_MARGIN_MS = 60_000
/** How long a key with no stated expiry is kept. */
const NO_EXPIRY_TTL_MS = 5 * 60_000
/** Most a call is held back for pacing. */
const MAX_WAIT_MS = 60_000
/** How long a spent budget with no stated refill time holds calls back, as on the server. */
const SPENT_BUDGET_WAIT_MS = 1_000

/** What is held for one integration and tenant: its key, the request fetching one, and when calls may resume. */
interface CacheEntry {
  key?: HandedKey
  inflight?: Promise<HandedKey>
  /** Milliseconds since the epoch before which a call is held back. */
  notBefore?: number
}

const entries = new Map<string, CacheEntry>()

/** Match to the tenant it resolved to, or the request resolving it, so a later call with the same match skips the hand-out. */
const resolvedMatches = new Map<string, Promise<string>>()

/** Forget every cached key and pacing wait. For tests, and for code that switches projects. */
export function resetIntegrationCache(): void {
  entries.clear()
  resolvedMatches.clear()
}

function entryOf(id: string): CacheEntry {
  const found = entries.get(id)
  if (found !== undefined) return found
  const created: CacheEntry = {}
  entries.set(id, created)
  return created
}

/** Drop the entries that hold nothing live: an expired key, no request in flight, no wait pending. */
function dropExpired(now: number): void {
  for (const [id, entry] of entries) {
    const keyLive = entry.key !== undefined && entry.key.validUntil > now
    if (!keyLive && entry.inflight === undefined && (entry.notBefore ?? 0) <= now) entries.delete(id)
  }
}

function cacheId(ctx: IntegrationContext, integration: string, tenant: string): string {
  return [ctx.url, integration, tenant].join("\n")
}

function handoutUrl(ctx: IntegrationContext, integration: string): string {
  return `${ctx.url.replace(/\/+$/, "")}/integrations/v1/connections/${encodeURIComponent(integration)}/key`
}

/** A path under the connection's base URL. An address that names another host would carry the key there. */
function resolveUrl(baseUrl: string, path: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("//")) {
    throw new IntegrationError("The path must be relative to the connection's base URL", "INTEGRATION_PATH")
  }
  const tail = path === "" || path.startsWith("/") || path.startsWith("?") ? path : `/${path}`
  return baseUrl.replace(/\/+$/, "") + tail
}

async function errorFrom(res: Response): Promise<IntegrationError> {
  const body: unknown = await res.json().catch(() => null)
  const code = isJsonObject(body) && typeof body.code === "string" ? body.code : "unknown"
  return new IntegrationError(`The key hand-out answered ${res.status} (${code})`, `INTEGRATION_${code.toUpperCase()}`, res.status)
}

/** Read the hand-out body into a key to use, and note the pacing it reports. */
function parseHandout(body: unknown, id: string, now: number): HandedKey {
  const header = isJsonObject(body) && isJsonObject(body.header) ? body.header : null
  if (!isJsonObject(body) || header === null || typeof header.name !== "string" || typeof header.value !== "string" || typeof body.baseUrl !== "string") {
    throw new IntegrationError("The key hand-out answered something unexpected", "INTEGRATION_BAD_HANDOUT")
  }
  noteBudget(id, body.budget)
  const expires = typeof body.expiresAt === "string" ? Date.parse(body.expiresAt) : Number.NaN
  const validUntil = Number.isNaN(expires) ? now + NO_EXPIRY_TTL_MS : expires - EXPIRY_MARGIN_MS
  return { header: { name: header.name, value: header.value }, baseUrl: body.baseUrl, validUntil }
}

/** A spent budget holds the next call back until a second after it was read. */
function noteBudget(id: string, budget: unknown): void {
  if (!isJsonObject(budget) || typeof budget.remaining !== "number" || budget.remaining > 0) return
  const at = typeof budget.updatedAt === "string" ? Date.parse(budget.updatedAt) : Number.NaN
  if (!Number.isNaN(at)) entryOf(id).notBefore = at + SPENT_BUDGET_WAIT_MS
}

/** Post `request` to the integration's hand-out with the service role and return its answer's body. */
async function postHandout(ctx: IntegrationContext, integration: string, request: object): Promise<unknown> {
  if (ctx.serviceRoleKey === undefined || ctx.serviceRoleKey === "") {
    throw new IntegrationError("integrationFetch needs the service role key in the context", "INTEGRATION_SERVICE_ROLE_MISSING")
  }
  const res = await fetch(handoutUrl(ctx, integration), {
    method: "POST",
    headers: { "content-type": "application/json", apikey: ctx.serviceRoleKey, authorization: `Bearer ${ctx.serviceRoleKey}` },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await errorFrom(res)
  return res.json().catch(() => null)
}

async function requestHandout(ctx: IntegrationContext, integration: string, tenant: string): Promise<HandedKey> {
  const body = await postHandout(ctx, integration, { tenant })
  return parseHandout(body, cacheId(ctx, integration, tenant), Date.now())
}

/** Keep a key under the entry `id`, after dropping what has gone stale. */
function storeKey(id: string, key: HandedKey): void {
  dropExpired(Date.now())
  entryOf(id).key = key
}

/** The key to use now: the cached one while it is good, else one asked for once however many callers wait. */
async function keyFor(ctx: IntegrationContext, integration: string, tenant: string): Promise<HandedKey> {
  const id = cacheId(ctx, integration, tenant)
  const entry = entryOf(id)
  if (entry.key !== undefined && entry.key.validUntil > Date.now()) return entry.key
  if (entry.inflight !== undefined) return entry.inflight
  const asked = requestHandout(ctx, integration, tenant)
    .then((key) => {
      storeKey(id, key)
      return key
    })
    .finally(() => {
      const held = entries.get(id)
      if (held !== undefined) delete held.inflight
    })
  entry.inflight = asked
  return asked
}

/** Hold the call back while the tenant's budget is spent. */
async function pace(id: string, signal: AbortSignal | null): Promise<void> {
  const wait = Math.min((entries.get(id)?.notBefore ?? 0) - Date.now(), MAX_WAIT_MS)
  if (wait > 0) await sleep(wait, signal)
}

/** A 429 with a Retry-After in seconds holds this tenant's next calls back that long. */
function noteRateLimit(id: string, res: Response): void {
  if (res.status !== 429) return
  const seconds = parseRetryAfter(res.headers.get("retry-after"))
  if (seconds !== undefined && Number.isFinite(seconds) && seconds > 0) entryOf(id).notBefore = Date.now() + seconds * 1000
}

async function send(ctx: IntegrationContext, integration: string, tenant: string, path: string, init: RequestInit): Promise<Response> {
  const signal = init.signal ?? null
  const id = cacheId(ctx, integration, tenant)
  const key = await keyFor(ctx, integration, tenant)
  await pace(id, signal)
  const headers = new Headers(init.headers)
  headers.set(key.header.name, key.header.value)
  const res = await fetch(resolveUrl(key.baseUrl, path), { ...init, headers })
  noteRateLimit(id, res)
  return res
}

/** A body that was a stream is spent after one send, so the call cannot be sent again. */
function canReplay(init: RequestInit): boolean {
  return !(init.body instanceof ReadableStream)
}

/**
 * Call an outside service as a tenant of an integration.
 *
 * `path` is relative to the connection's base URL. `init` is a `fetch` init; the connection's key
 * header replaces any header of the same name. The answer is the outside service's, with any status,
 * except that a 401 is sent once more with a fresh key first. The signature is fixed by the build
 * contract, so its five parameters are not grouped into an object.
 */
export async function integrationFetch(
  ctx: IntegrationContext,
  integration: string,
  tenant: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const first = await send(ctx, integration, tenant, path, init)
  if (first.status !== 401 || !canReplay(init)) return first
  await first.body?.cancel()
  delete entries.get(cacheId(ctx, integration, tenant))?.key
  return send(ctx, integration, tenant, path, init)
}

/** What a match is called in the cache: the same match gives the same name whatever order its keys were written in. */
function matchId(ctx: IntegrationContext, integration: string, match: IntegrationMatch): string {
  const sorted = Object.entries(match).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return [ctx.url, integration, JSON.stringify(sorted)].join("\n")
}

/** Ask the hand-out by match: it answers with the key and the `tenant` it belongs to. The key is kept under that tenant. */
async function resolveMatch(ctx: IntegrationContext, integration: string, match: IntegrationMatch): Promise<string> {
  const body = await postHandout(ctx, integration, { match })
  if (!isJsonObject(body) || typeof body.tenant !== "string" || body.tenant === "") {
    throw new IntegrationError("The key hand-out answered something unexpected", "INTEGRATION_BAD_HANDOUT")
  }
  storeKey(cacheId(ctx, integration, body.tenant), parseHandout(body, cacheId(ctx, integration, body.tenant), Date.now()))
  return body.tenant
}

/** The tenant a match resolves to: remembered after the first answer, asked once however many callers wait, never remembered when it fails. */
function tenantFor(ctx: IntegrationContext, integration: string, match: IntegrationMatch): Promise<string> {
  const id = matchId(ctx, integration, match)
  const known = resolvedMatches.get(id)
  if (known !== undefined) return known
  const asked = resolveMatch(ctx, integration, match)
  resolvedMatches.set(id, asked)
  asked.catch(() => resolvedMatches.delete(id))
  return asked
}

/**
 * Call an outside service as the one tenant of an integration whose session values hold `match`.
 *
 * `match` maps a session value name to a value, as `{ account_id: "123" }`. The hand-out finds the one
 * active connection holding them (404 `no_connection` when none, 409 `ambiguous_match` when several)
 * and answers with its `tenant`. The key is cached under that tenant, and the match is remembered, so
 * the next call with it skips resolving. A 404 from a later hand-out by tenant forgets the match.
 * Everything else is as `integrationFetch`, including the one resend on a 401.
 */
export async function integrationFetchMatching(
  ctx: IntegrationContext,
  integration: string,
  match: IntegrationMatch,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const tenant = await tenantFor(ctx, integration, match)
  try {
    return await integrationFetch(ctx, integration, tenant, path, init)
  } catch (err) {
    if (err instanceof IntegrationError && err.status === 404) resolvedMatches.delete(matchId(ctx, integration, match))
    throw err
  }
}
