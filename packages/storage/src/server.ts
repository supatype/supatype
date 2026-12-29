import { createServer as httpCreateServer, type IncomingMessage, type ServerResponse } from "node:http"
import { authenticate, isServiceRole, type JwtPayload } from "./auth.js"
import { ensureSchema } from "./db.js"
import { withDatabaseRetry } from "./db-retry.js"
import * as bucketRoutes from "./routes/buckets.js"
import * as objectRoutes from "./routes/objects.js"
import { getDefaultCorsHeaders } from "./middleware/cors.js"
import { isShape, shapeMismatches, type FromShape, type Shape } from "./json.js"
import { storeUnreachable } from "./s3.js"

export interface RequestContext {
  req: IncomingMessage
  res: ServerResponse
  jwt: JwtPayload | null
  params: Record<string, string>
  url: URL
}

type RouteHandler = (ctx: RequestContext) => Promise<void>

interface Route {
  method: string
  pattern: RegExp
  paramNames: string[]
  handler: RouteHandler
  requireAuth: boolean
  requireServiceRole: boolean
}

const routes: Route[] = []

export function route(
  method: string,
  path: string,
  handler: RouteHandler,
  opts?: { requireAuth?: boolean; requireServiceRole?: boolean },
): void {
  const paramNames: string[] = []
  const pattern = new RegExp(
    "^" +
      path.replace(/:([a-zA-Z_]+)/g, (_, name: string) => {
        paramNames.push(name)
        return "([^/]+)"
      }).replace(/\*\*/g, () => {
        paramNames.push("wildcard")
        return "(.*)"
      }) +
      "$",
  )
  routes.push({
    method: method.toUpperCase(),
    pattern,
    paramNames,
    handler,
    requireAuth: opts?.requireAuth ?? false,
    requireServiceRole: opts?.requireServiceRole ?? false,
  })
}

function matchRoute(
  method: string,
  pathname: string,
): { handler: RouteHandler; params: Record<string, string>; route: Route } | null {
  for (const r of routes) {
    if (r.method !== method && r.method !== "*") continue
    const m = pathname.match(r.pattern)
    if (m) {
      const params: Record<string, string> = {}
      r.paramNames.forEach((name, i) => {
        params[name] = decodeURIComponent(m[i + 1]!)
      })
      return { handler: r.handler, params, route: r }
    }
  }
  return null
}

/**
 * The request's path as the client sent it. URL.pathname resolves "." and ".." parts (and %2E with
 * them) away, so "x/../a" was routed as "a" and wrote over it: an object name is judged as written
 * (object-names.ts). A request line naming a whole URL falls back to its pathname.
 */
function pathAsSent(requestUrl: string | undefined, url: URL): string {
  const path = (requestUrl ?? "/").split("?")[0] ?? "/"
  return path.startsWith("/") ? path : url.pathname
}

/**
 * The request URL resolved against the Host header, or null when the Host header or request target
 * cannot be parsed. Parsing used to throw before the handler's error boundary, so one malformed
 * Host header escaped as an unhandled rejection.
 */
export function requestUrl(requestUrl: string | undefined, host: string | undefined): URL | null {
  try {
    return new URL(requestUrl ?? "/", `http://${host ?? "localhost"}`)
  } catch {
    return null
  }
}

/** The matching route, or "malformed" when the path's percent-encoding cannot be decoded. */
function matchedOrMalformed(method: string, pathname: string): ReturnType<typeof matchRoute> | "malformed" {
  try {
    return matchRoute(method, pathname)
  } catch (err) {
    if (err instanceof URIError) return "malformed"
    throw err
  }
}

// ─── Register routes ────────────────────────────────────────────────────────────

// Bucket routes (all require service_role)
route("GET", "/bucket", bucketRoutes.list, { requireServiceRole: true })
route("POST", "/bucket", bucketRoutes.create, { requireServiceRole: true })
route("GET", "/bucket/:id", bucketRoutes.get, { requireServiceRole: true })
route("PUT", "/bucket/:id", bucketRoutes.update, { requireServiceRole: true })
route("DELETE", "/bucket/:id", bucketRoutes.remove, { requireServiceRole: true })
route("POST", "/bucket/:id/empty", bucketRoutes.empty, { requireServiceRole: true })

// Object routes: specific patterns must be registered before the wildcard upload route
route("POST", "/object/list/:bucket", objectRoutes.listObjects, { requireAuth: true })
route("POST", "/object/sign/:bucket/**", objectRoutes.createSignedUrl, { requireAuth: true })
route("POST", "/object/:bucket/**", objectRoutes.upload, { requireAuth: true })
route("GET", "/object/public/:bucket/**", objectRoutes.downloadPublic)
route("GET", "/object/authenticated/:bucket/**", objectRoutes.downloadAuthenticated, { requireAuth: true })
route("GET", "/object/sign/:bucket/**", objectRoutes.downloadSigned)
// Supabase serves an authenticated download at the bare path too. It goes after the `public`,
// `authenticated` and `sign` routes so that they keep matching first.
route("GET", "/object/:bucket/**", objectRoutes.downloadAuthenticated, { requireAuth: true })
route("DELETE", "/object/:bucket", objectRoutes.removeObjects, { requireAuth: true })

// ─── Server ─────────────────────────────────────────────────────────────────────

export function createServer() {
  let schemaReady = false

  // Retried rather than fatal: a database that is not reachable *yet* is the normal case on a cold
  // start, and the only thing that used to hide it was the Compose healthcheck on a `db` container.
  // An external database has no such container, and any database can restart under a running stack.
  // A non-connection failure still exits, see db-retry.ts for where that line is drawn.
  withDatabaseRetry(() => ensureSchema(), { label: "storage schema" })
    .then(() => {
      schemaReady = true
      console.log("storage schema ready")
    })
    .catch((err) => {
      console.error("Failed to ensure storage schema:", err)
      process.exit(1)
    })

  return httpCreateServer(async (req, res) => {
    // No cache keeps an answer unless its route says it may: a 404 kept by a CDN went on answering
    // after the file was uploaded. Only a download sets its own, from the route that authorised it.
    res.setHeader("Cache-Control", "no-store")

    // Health check
    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ status: schemaReady ? "ok" : "starting" }))
      return
    }

    if (!schemaReady) {
      sendJson(res, 503, { error: "Storage service starting" })
      return
    }

    const url = requestUrl(req.url, req.headers.host)
    if (url === null) {
      sendJson(res, 400, { error: "Malformed request URL" })
      return
    }
    const method = req.method?.toUpperCase() ?? "GET"

    // CORS preflight: use default (permissive) headers since we don't
    // know the bucket yet during OPTIONS. Per-bucket CORS is applied by
    // each route handler after resolving the bucket.
    if (method === "OPTIONS") {
      res.writeHead(204, getDefaultCorsHeaders())
      res.end()
      return
    }

    const matched = matchedOrMalformed(method, pathAsSent(req.url, url))
    if (matched === "malformed") {
      sendJson(res, 400, { error: "Malformed percent-encoding in the path" })
      return
    }
    if (!matched) {
      sendJson(res, 404, { error: "Not found" })
      return
    }

    const jwt = authenticate(req)

    if (matched.route.requireServiceRole && !isServiceRole(jwt)) {
      sendJson(res, 403, { error: "Forbidden: service_role required" })
      return
    }

    if (matched.route.requireAuth && jwt === null) {
      sendJson(res, 401, { error: "Unauthorized" })
      return
    }

    try {
      // Default CORS headers: route handlers may override with
      // bucket-specific headers via applyCorsHeaders()
      for (const [k, v] of Object.entries(getDefaultCorsHeaders())) {
        res.setHeader(k, v)
      }
      await matched.handler({ req, res, jwt, params: matched.params, url })
    } catch (err) {
      answerFailure(res, err)
    }
  })
}

/**
 * The answer to a request whose handler threw: 400 for a body that cannot be read, 503 with a code
 * for an S3 store that cannot be reached (see {@link storeUnreachable}), else a plain 500.
 */
export function answerFailure(res: ServerResponse, err: unknown): void {
  if (err instanceof InvalidBody) {
    if (!res.headersSent) sendJson(res, 400, { error: err.message })
    return
  }
  const unreachable = storeUnreachable(err)
  if (unreachable !== undefined) {
    console.error(`[storage] ${unreachable}`)
    if (!res.headersSent) sendJson(res, 503, { error: unreachable, code: "store_unreachable" })
    return
  }
  console.error("Unhandled error:", err)
  if (!res.headersSent) sendJson(res, 500, { error: "Internal server error" })
}

// ─── Helpers ────────────────────────────────────────────────────────────────────

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" })
  res.end(JSON.stringify(body))
}

/** The whole request body. */
export async function readBody(req: IncomingMessage): Promise<Buffer> {
  return (await readBodyUpTo(req, -1)) ?? Buffer.alloc(0)
}

/**
 * The request body, or null as soon as more than `limit` bytes of it have arrived (-1 for no
 * limit). The rest is left unread: the caller answers, and the connection closes after it.
 */
export function readBodyUpTo(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const stop = (result: Buffer | null): void => {
      req.off("data", onData).off("end", onEnd).off("error", reject)
      resolve(result)
    }
    const onData = (chunk: Buffer): void => {
      size += chunk.length
      if (limit !== -1 && size > limit) {
        req.pause()
        stop(null)
      } else chunks.push(chunk)
    }
    const onEnd = (): void => stop(Buffer.concat(chunks))
    req.on("data", onData).on("end", onEnd).on("error", reject)
  })
}

/** A request body this service cannot read: answered with a 400 that says why. */
export class InvalidBody extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InvalidBody"
  }
}

/**
 * The request's JSON body when it has `shape`; an `InvalidBody` when it is not JSON or not that,
 * naming the fields whose type does not match.
 */
export async function readShapedJson<S extends Shape>(req: IncomingMessage, shape: S): Promise<FromShape<S>> {
  const text = (await readBody(req)).toString("utf8")
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new InvalidBody("The request body must be JSON")
  }
  if (isShape(shape)(body)) return body
  const fields = shapeMismatches(shape, body)
  throw new InvalidBody(
    fields.length > 0
      ? `The request body's ${fields.join(", ")} ${fields.length === 1 ? "does" : "do"} not have the type this route reads`
      : "The request body does not have the fields this route reads, with their types",
  )
}

// CORS headers are now managed by middleware/cors.ts
// See getDefaultCorsHeaders() and applyCorsHeaders()
