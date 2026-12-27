/**
 * The check that only the platform can call the worker's internal routes: hooks and every
 * `_`-prefixed route but `_health`. The gateway and the control plane sign each such call with the
 * project's worker secret, which is never sent, in {@link SIGNATURE_HEADER} (call-signature.ts). With
 * no secret configured, or a signature that is missing, wrong, too old or used before, those routes
 * are refused. A public function call needs none.
 *
 * Function code shares this process, so it must not be able to read the secret, or change what the
 * check decides. The secret leaves the environment when this gate is made, before any handler is
 * imported, and from then on only the check's own closure holds what it needs of it. The header is
 * removed from the request before anything else sees it. A handler's module body can replace any
 * built-in afterwards, so the check calls only what was bound when this module was evaluated, reads
 * strings and typed arrays by index, and waits on no promise, whose result could be replaced too. The
 * route it judged is the one it hands on to be served.
 *
 * That keeps the check from being switched off; it does not make the process a sandbox. The runtime
 * reads headers into ordinary arrays, so code in this process that puts a setter on `Array.prototype`
 * can still see a signature as it is read. By the time that code can use it the check has used it up,
 * unless the setter breaks that request, by throwing for one: then the signature is good for one
 * call of the same method and address, with any body, until it expires. A function run in an isolate
 * has built-ins of its own.
 */

import { makeCallVerifier, SIGNATURE_HEADER, type SignedCall } from "./call-signature.ts"

const SECRET_ENV = "SUPATYPE_WORKER_SECRET"
/** What a hook's handler is keyed under, and the first segment of its path. The gateway refuses it on the public path. */
export const HOOKS_ROUTE_PREFIX = "hooks/"

/**
 * Set to this process's id once the secret has been taken out of its environment. `deno run --watch`
 * evaluates the worker again in the same process, where the secret is gone, and anything left behind
 * for that evaluation function code could read as well. So a second evaluation asks for a new process
 * ({@link RESTART_REQUEST}). An id rather than a flag, so that a value another process left in an
 * inherited environment means nothing here.
 */
const TAKEN_ENV = "SUPATYPE_WORKER_SECRET_TAKEN_BY"

/**
 * What the worker prints to be started again as a new process, with its whole environment. Whoever runs
 * it under `--watch` looks for this in its output, ends the process and starts another: the server
 * (internal/deno/manager.go) and `supatype functions serve` (run-until-stopped.ts). Exiting would not
 * do, since Deno's watcher outlives `Deno.exit` and waits for the next change.
 */
export const RESTART_REQUEST = "supatype:restart-worker"

const apply = Reflect.apply
const serve = Deno.serve.bind(Deno)
const PlainRequest = Request
const PlainHeaders = Headers
const PlainURL = URL
const headersOf: (this: Request) => Headers = Object.getOwnPropertyDescriptor(Request.prototype, "headers")!.get!
const urlOf: (this: Request) => string = Object.getOwnPropertyDescriptor(Request.prototype, "url")!.get!
const methodOf: (this: Request) => string = Object.getOwnPropertyDescriptor(Request.prototype, "method")!.get!
const pathnameOf: (this: URL) => string = Object.getOwnPropertyDescriptor(URL.prototype, "pathname")!.get!
const headerGet = Headers.prototype.get
const headerForEach = Headers.prototype.forEach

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

/**
 * The call a signature is checked against, read from the address as the request line gave it: a
 * parsed URL could spell the path another way than the caller signed.
 */
function signedCall(method: string, url: string): SignedCall {
  let i = 0
  while (i < url.length && url[i] !== ":") i++
  // Past "://" and the host.
  i += 3
  while (i < url.length && url[i] !== "/") i++
  let path = ""
  while (i < url.length && url[i] !== "?") path += url[i++]
  let query = ""
  for (i++; i < url.length; i++) query += url[i]
  return { method, path, query }
}

/** Takes the secret out of the environment and returns it, or "" when none is configured. */
function withholdWorkerSecret(): string {
  if (Deno.env.get(TAKEN_ENV) === String(Deno.pid)) {
    console.log(`A file changed: the worker starts again in a new process (${RESTART_REQUEST})`)
    Deno.exit(0)
  }
  const secret = (Deno.env.get(SECRET_ENV) ?? "").trim()
  Deno.env.delete(SECRET_ENV)
  if (secret !== "") Deno.env.set(TAKEN_ENV, String(Deno.pid))
  return secret
}

/** The request without the signature header, and what the header held. Untouched when it held nothing. */
function takeSignature(req: Request): { presented: string | null; request: Request } {
  const headers: Headers = apply(headersOf, req, [])
  const presented: string | null = apply(headerGet, headers, [SIGNATURE_HEADER])
  if (presented === null) return { presented, request: req }
  // The incoming headers are immutable, so the rest are copied onto a new request.
  const kept: [string, string][] = []
  apply(headerForEach, headers, [(value: string, name: string) => {
    if (name !== SIGNATURE_HEADER) kept[kept.length] = [name, value]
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
  /** `Deno.serve`, with the check in front of `handler`, which never sees the signature header. */
  serve(
    options: ListenOptions,
    handler: (req: Request, route: string) => Promise<Response>,
    refuse: (path: string) => Response,
  ): Deno.HttpServer
}

/** Makes the gate. Call it before any handler is imported. */
export function makeInternalGate(): InternalGate {
  const secret = withholdWorkerSecret()
  const verify = secret === "" ? null : makeCallVerifier(new TextEncoder().encode(secret))
  return {
    configured: verify !== null,
    serve: (options, handler, refuse) =>
      serve(options, (req: Request): Response | Promise<Response> => {
        const url: string = apply(urlOf, req, [])
        const { presented, request } = takeSignature(req)
        const pathname: string = apply(pathnameOf, new PlainURL(url), [])
        const route = routeName(pathname)
        const admitted = !isInternalRoute(route) ||
          (verify !== null && verify(presented, signedCall(apply(methodOf, req, []), url)))
        return admitted ? handler(request, route) : refuse(pathname)
      }),
  }
}
