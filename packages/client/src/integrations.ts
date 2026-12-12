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
 * The key is never put in an error message, and is returned nowhere but in the request header.
 */

import { SupatypeCodedError } from "./errors.js"

/** What `integrationFetch` needs from a function's context: where the API is, and the service role key. */
export interface IntegrationContext {
  /** The project's API base URL, as reachable from where this code runs. */
  readonly url: string
  /** The service role key. Present only when the project granted this code the service role. */
  readonly serviceRoleKey?: string | undefined
}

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

const keys = new Map<string, HandedKey>()
const inflight = new Map<string, Promise<HandedKey>>()
const notBefore = new Map<string, number>()

/** Forget every cached key and pacing wait. For tests, and for code that switches projects. */
export function resetIntegrationCache(): void {
  keys.clear()
  inflight.clear()
  notBefore.clear()
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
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
  const code = isRecord(body) && typeof body.code === "string" ? body.code : "unknown"
  return new IntegrationError(`The key hand-out answered ${res.status} (${code})`, `INTEGRATION_${code.toUpperCase()}`, res.status)
}

/** Read the hand-out body into a key to use, and note the pacing it reports. */
function parseHandout(body: unknown, id: string, now: number): HandedKey {
  const header = isRecord(body) && isRecord(body.header) ? body.header : null
  if (!isRecord(body) || header === null || typeof header.name !== "string" || typeof header.value !== "string" || typeof body.baseUrl !== "string") {
    throw new IntegrationError("The key hand-out answered something unexpected", "INTEGRATION_BAD_HANDOUT")
  }
  noteBudget(id, body.budget)
  const expires = typeof body.expiresAt === "string" ? Date.parse(body.expiresAt) : Number.NaN
  const validUntil = Number.isNaN(expires) ? now + NO_EXPIRY_TTL_MS : expires - EXPIRY_MARGIN_MS
  return { header: { name: header.name, value: header.value }, baseUrl: body.baseUrl, validUntil }
}

/** A spent budget holds the next call back until a second after it was read. */
function noteBudget(id: string, budget: unknown): void {
  if (!isRecord(budget) || typeof budget.remaining !== "number" || budget.remaining > 0) return
  const at = typeof budget.updatedAt === "string" ? Date.parse(budget.updatedAt) : Number.NaN
  if (!Number.isNaN(at)) notBefore.set(id, at + SPENT_BUDGET_WAIT_MS)
}

async function requestHandout(ctx: IntegrationContext, integration: string, tenant: string): Promise<HandedKey> {
  if (ctx.serviceRoleKey === undefined || ctx.serviceRoleKey === "") {
    throw new IntegrationError("integrationFetch needs the service role key in the context", "INTEGRATION_SERVICE_ROLE_MISSING")
  }
  const res = await fetch(handoutUrl(ctx, integration), {
    method: "POST",
    headers: { "content-type": "application/json", apikey: ctx.serviceRoleKey, authorization: `Bearer ${ctx.serviceRoleKey}` },
    body: JSON.stringify({ tenant }),
  })
  if (!res.ok) throw await errorFrom(res)
  return parseHandout(await res.json().catch(() => null), cacheId(ctx, integration, tenant), Date.now())
}

/** The key to use now: the cached one while it is good, else one asked for once however many callers wait. */
async function keyFor(ctx: IntegrationContext, integration: string, tenant: string): Promise<HandedKey> {
  const id = cacheId(ctx, integration, tenant)
  const cached = keys.get(id)
  if (cached !== undefined && cached.validUntil > Date.now()) return cached
  const pending = inflight.get(id)
  if (pending !== undefined) return pending
  const asked = requestHandout(ctx, integration, tenant)
    .then((key) => {
      keys.set(id, key)
      return key
    })
    .finally(() => inflight.delete(id))
  inflight.set(id, asked)
  return asked
}

function sleep(ms: number, signal: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) return reject(signal.reason)
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

/** Hold the call back while the tenant's budget is spent. */
async function pace(id: string, signal: AbortSignal | null): Promise<void> {
  const wait = Math.min((notBefore.get(id) ?? 0) - Date.now(), MAX_WAIT_MS)
  if (wait > 0) await sleep(wait, signal)
}

/** A 429 with a Retry-After in seconds holds this tenant's next calls back that long. */
function noteRateLimit(id: string, res: Response): void {
  if (res.status !== 429) return
  const seconds = Number(res.headers.get("retry-after"))
  if (Number.isFinite(seconds) && seconds > 0) notBefore.set(id, Date.now() + seconds * 1000)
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
  keys.delete(cacheId(ctx, integration, tenant))
  return send(ctx, integration, tenant, path, init)
}
