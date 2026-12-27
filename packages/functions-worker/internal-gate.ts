/**
 * The check that only the platform can call the worker's internal routes: hooks and every
 * `_`-prefixed route but `_health`. The gateway and the control plane send the project's worker
 * secret in {@link WORKER_SECRET_HEADER}; with no secret configured, or a missing or wrong one, those
 * routes are refused. A public function call needs none.
 *
 * Function code shares this process, so it must not be able to read the secret, or change what the
 * check decides. The secret leaves the environment when this gate is made, before any handler is
 * imported, only its SHA-256 digest is kept, and the header is removed from the request before
 * anything else sees it. A handler's module body can replace any built-in afterwards, so from then on
 * the check calls only what was bound when this module was evaluated, reads strings and typed arrays
 * by index, and waits on no promise, whose result could be replaced too. The route it judged is the
 * one it hands on to be served.
 *
 * That keeps the check from being switched off; it does not make the process a sandbox. The runtime
 * reads headers into ordinary arrays, so code in this process that puts a setter on `Array.prototype`
 * can still see a header as it is read. A function run in an isolate has built-ins of its own.
 */

import { sha256 } from "./sha256.ts"

export const WORKER_SECRET_HEADER = "x-supatype-worker-secret"
const SECRET_ENV = "SUPATYPE_WORKER_SECRET"
/** What a hook's handler is keyed under, and the first segment of its path. The gateway refuses it on the public path. */
export const HOOKS_ROUTE_PREFIX = "hooks/"

/**
 * Where the digest of the secret is kept in the environment, for `deno run --watch`: a reload runs
 * this module again in the same process, whose environment the first run took the secret out of. A
 * digest cannot be turned back into the secret.
 */
const DIGEST_ENV = "SUPATYPE_WORKER_SECRET_SHA256"

const apply = Reflect.apply
const serve = Deno.serve.bind(Deno)
const PlainRequest = Request
const PlainHeaders = Headers
const PlainURL = URL
const Bytes = Uint8Array
const headersOf: (this: Request) => Headers = Object.getOwnPropertyDescriptor(Request.prototype, "headers")!.get!
const urlOf: (this: Request) => string = Object.getOwnPropertyDescriptor(Request.prototype, "url")!.get!
const pathnameOf: (this: URL) => string = Object.getOwnPropertyDescriptor(URL.prototype, "pathname")!.get!
const headerGet = Headers.prototype.get
const headerForEach = Headers.prototype.forEach
const encoder = new TextEncoder()
const encode = encoder.encode.bind(encoder)
const platformDigest = crypto.subtle.digest.bind(crypto.subtle)

const PATH_PREFIX = "/functions/v1"

/** Where the path below the optional `/functions/v1` begins. */
function routeStart(pathname: string): number {
  if (pathname.length < PATH_PREFIX.length) return 0
  for (let i = 0; i < PATH_PREFIX.length; i++) if (pathname[i] !== PATH_PREFIX[i]) return 0
  return PATH_PREFIX.length
}

/** The next path segment at or after `from`, "" when there is none, and where it ends. */
function segmentFrom(pathname: string, from: number): { segment: string; end: number } {
  let i = from
  while (i < pathname.length && pathname[i] === "/") i++
  let segment = ""
  while (i < pathname.length && pathname[i] !== "/") segment += pathname[i++]
  return { segment, end: i }
}

/**
 * The key of the handler a path names. A hook is addressed as `hooks/<name>`; with no second segment
 * no hook name is built, so the path is the plain route "hooks" and `hooks/<name>` always carries a
 * name the request sent.
 */
function routeName(pathname: string): string {
  const first = segmentFrom(pathname, routeStart(pathname))
  if (first.segment !== "hooks") return first.segment
  const second = segmentFrom(pathname, first.end).segment
  return second === "" ? first.segment : HOOKS_ROUTE_PREFIX + second
}

/** Whether only the platform may call this route. `_health` stays open, for probes. */
function isInternalRoute(route: string): boolean {
  if (route[0] === "_") return route !== "_health"
  return segmentFrom(route, 0).segment === "hooks"
}

async function digestHex(value: string): Promise<string> {
  const bytes = new Bytes(await platformDigest("SHA-256", encode(value)))
  let hex = ""
  for (let i = 0; i < bytes.length; i++) hex += bytes[i]!.toString(16).padStart(2, "0")
  return hex
}

/** Equality of two digests, in time that does not depend on where they differ. */
function sameDigest(presented: Uint8Array, expected: Uint8Array): boolean {
  let difference = 0
  for (let i = 0; i < 32; i++) difference |= presented[i]! ^ expected[i]!
  return difference === 0
}

/** The bytes a hex digest spells. Read once, as the gate is made. */
const digestBytes = (hex: string): Uint8Array =>
  Bytes.from({ length: 32 }, (_, i) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16))

/** Takes the secret out of the environment and returns its digest, or "" when none is configured. */
async function withholdWorkerSecret(): Promise<string> {
  const secret = (Deno.env.get(SECRET_ENV) ?? "").trim()
  Deno.env.delete(SECRET_ENV)
  if (secret === "") return Deno.env.get(DIGEST_ENV) ?? ""
  const digest = await digestHex(secret)
  Deno.env.set(DIGEST_ENV, digest)
  return digest
}

/** The request without the secret header, and what the header held. Untouched when it held nothing. */
function takeSecret(req: Request): { presented: string | null; request: Request } {
  const headers: Headers = apply(headersOf, req, [])
  const presented: string | null = apply(headerGet, headers, [WORKER_SECRET_HEADER])
  if (presented === null) return { presented, request: req }
  // The incoming headers are immutable, so the rest are copied onto a new request.
  const kept: [string, string][] = []
  apply(headerForEach, headers, [(value: string, name: string) => {
    if (name !== WORKER_SECRET_HEADER) kept[kept.length] = [name, value]
  }])
  return { presented, request: new PlainRequest(req, { headers: new PlainHeaders(kept) }) }
}

/** What the worker listens with. */
export interface ListenOptions {
  port: number
  hostname?: string
  onListen?: (params: { hostname: string; port: number }) => void
}

export interface InternalGate {
  /** Whether a secret was configured: without one, every internal route is refused. */
  readonly configured: boolean
  /** `Deno.serve`, with the check in front of `handler`, which never sees the secret header. */
  serve(
    options: ListenOptions,
    handler: (req: Request, route: string) => Promise<Response>,
    refuse: (path: string) => Response,
  ): Deno.HttpServer
}

/** Makes the gate. Call it before any handler is imported. */
export async function makeInternalGate(): Promise<InternalGate> {
  const hex = await withholdWorkerSecret()
  const expected = hex === "" ? null : digestBytes(hex)
  const admits = (presented: string | null): boolean =>
    expected !== null && presented !== null && sameDigest(sha256(presented), expected)
  return {
    configured: expected !== null,
    serve: (options, handler, refuse) =>
      serve(options, (req: Request): Response | Promise<Response> => {
        const { presented, request } = takeSecret(req)
        const url = new PlainURL(apply(urlOf, request, []))
        const pathname: string = apply(pathnameOf, url, [])
        const route = routeName(pathname)
        if (isInternalRoute(route) && !admits(presented)) return refuse(pathname)
        return handler(request, route)
      }),
  }
}
