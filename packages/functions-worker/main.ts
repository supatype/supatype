/**
 * Standalone edge-functions worker (per-project or per-function).
 * The image runs it, and so do native `supatype dev` and `supatype functions serve`, from the copy
 * the CLI carries (scripts/functions-worker-source.mjs), so a function behaves the same in each.
 */

import { parseEnvText } from "./dotenv.ts"
import { scrubProcessEnv } from "./env-allowlist.ts"
import { isHookName } from "./routes.ts"
import { exitOnStop } from "./stop.ts"
import {
  runInvocation,
  type FunctionContext,
} from "./invocation.ts"
import { endUserAddress, HOOK_DEPTH_HEADER, installStackFetch } from "./stack-fetch.ts"
import { readLimits, runWithLimits, type LimitKind } from "./limits.ts"
import { discoverRoutes, type DiscoveredRoute } from "./discover.ts"
import {
  closeTails,
  installStructuredLogging,
  log,
  tailResponse,
} from "./logging.ts"

installStructuredLogging()
// The forwarding secret leaves the environment now, before any handler is imported, so user code
// cannot read it; only the patch below holds it.
const forwardingSecret = withholdForwardingSecret()
// Once, at startup. Hook depth and the end user's address then come from the invocation store rather
// than from a patch applied and reverted around every call.
installStackFetch({ origin: stackOrigin, forwardingSecret })

/**
 * Route names the worker answers itself.
 *
 * Underscore-prefixed, the convention Deno Deploy and Supabase both use, so a reserved route cannot
 * collide with a function somebody has already deployed. Discovery warns if one is shadowed rather
 * than silently winning.
 */
const RESERVED_ROUTES = new Set(["_logs", "_functions", "_health"])

/**
 * The answer to `GET /_health` (also under `/functions/v1`): 200 from this event loop. A handler that
 * blocks the loop with synchronous code leaves it unanswered, which is what makes it a liveness
 * probe: Kubernetes restarts a worker that stops answering, the only way to stop code no timer can
 * interrupt.
 */
function healthResponse(): Response {
  return new Response(JSON.stringify({ status: "ok" }), { headers: { "Content-Type": "application/json" } })
}

/** The limits `SUPATYPE_FUNCTION_TIMEOUT_MS` and `SUPATYPE_FUNCTION_FIRST_BYTE_MS` set; none when unset. */
const limits = readLimits((name) => Deno.env.get(name), (message) => log("warn", message))

/**
 * The public functions this worker serves, by name: what the server's function list asks for, and
 * what a 404 offers as `available`. A hook is procedural and the gateway refuses its route from
 * outside, so it is neither listed nor suggested.
 */
function publicFunctionNames(handlers: Record<string, Handler>): string[] {
  return Object.keys(handlers)
    .filter((name) => !name.startsWith(HOOKS_ROUTE_PREFIX))
    .sort()
}

/**
 * The answer to `GET /functions/v1/_functions`, in the shape Studio's Edge Functions page reads. The
 * worker keeps no call statistics, so the counts are zero rather than absent: a missing number is a
 * page that cannot render the row.
 */
function functionListResponse(handlers: Record<string, Handler>): Response {
  const data = publicFunctionNames(handlers).map((name) => ({ name, invocations24h: 0, avgDurationMs: 0 }))
  return new Response(JSON.stringify({ data }), { headers: { "Content-Type": "application/json" } })
}

type Handler = (req: Request, ctx: FunctionContext) => Response | Promise<Response>

/**
 * Root for public functions, or "" when this worker serves none.
 *
 * Empty is a real configuration, not a mistake: a per-hook worker mounts a hooks root and nothing else,
 * and its pod has no functions directory to point at. Requiring this one made such a pod crashloop,
 * which the API server sees as the hook refusing to answer, failing every write to its table. Startup
 * still fails when *both* roots are empty, since a worker with no source at all is a misconfiguration.
 */
function functionsRoot(): string {
  const root = (
    Deno.env.get("SUPATYPE_FUNCTIONS_ROOT") ??
    Deno.env.get("SUPATYPE_DENO_FUNCTIONS_DIR") ??
    ""
  ).trim()
  if (!root) return ""
  return root.endsWith("/") ? root.slice(0, -1) : root
}

/**
 * Root for **model hooks**, served under a `hooks/` route prefix.
 *
 * Hooks are procedural: the API server calls them around a write, while everything under the
 * functions root is a public endpoint anyone holding the anon key can invoke. Keeping them in one
 * worker rather than two costs a project no extra pod; keeping them under a route prefix is what lets
 * the gateway refuse them from outside, so the separation is structural rather than a deny-list that
 * a stale manifest could empty.
 */
function hooksRoot(): string {
  const root = (Deno.env.get("SUPATYPE_HOOKS_ROOT") ?? "").trim()
  if (!root) return ""
  return root.endsWith("/") ? root.slice(0, -1) : root
}

/** Route prefix for hook handlers. The gateway refuses this prefix on the public path. */
const HOOKS_ROUTE_PREFIX = "hooks/"

/** A comma-separated route list as a set, empty entries dropped. */
function parseRoutes(text: string): Set<string> {
  return new Set(
    text
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
  )
}

/** The routes file as last read: kept while its modification time and size are unchanged. */
let routesFileRead: { mtime: number; size: number; routes: Set<string> } | null = null

/**
 * The routes in `file`, read again only when its modification time or size changed: one stat a
 * call. Undefined when it has not been written (the environment's list applies); none when it is
 * there but cannot be read.
 */
async function routesFromFile(file: string): Promise<Set<string> | undefined> {
  let info: Deno.FileInfo
  try {
    info = await Deno.stat(file)
  } catch (err) {
    return err instanceof Deno.errors.NotFound ? undefined : new Set()
  }
  const mtime = info.mtime?.getTime() ?? -1
  if (routesFileRead !== null && routesFileRead.mtime === mtime && routesFileRead.size === info.size) return routesFileRead.routes
  try {
    routesFileRead = { mtime, size: info.size, routes: parseRoutes(await Deno.readTextFile(file)) }
  } catch {
    routesFileRead = null
    return new Set()
  }
  return routesFileRead.routes
}

/**
 * Public function routes allowed to see `SUPATYPE_SERVICE_ROLE_KEY`, looked up on every call: from
 * the file `SUPATYPE_SERVICE_ROLE_ROUTES_FILE` names once it is written, else
 * `SUPATYPE_SERVICE_ROLE_ROUTES`. Native dev writes the file when `functions.serviceRole` changes,
 * and a self-hosted control plane on every deploy, so a route taken off the list loses the key on its
 * next call, with no restart; the environment is fixed when the worker starts. A routes file that is
 * there but cannot be read grants nothing.
 *
 * Hooks do not appear here: they get the key by default (see serviceRoleGranted). This list is for
 * the public surface, where the default is nothing.
 */
async function serviceRoleRoutes(): Promise<Set<string>> {
  const file = Deno.env.get("SUPATYPE_SERVICE_ROLE_ROUTES_FILE")
  const fromFile = file ? await routesFromFile(file) : undefined
  return fromFile ?? parseRoutes(Deno.env.get("SUPATYPE_SERVICE_ROLE_ROUTES") ?? "")
}

/** The function every entry of a hook or validator map names (table, then event or column, then the entry). */
function functionsNamed(map: unknown): string[] {
  if (typeof map !== "object" || map === null) return []
  return Object.values(map).flatMap((entries: unknown) =>
    typeof entries !== "object" || entries === null
      ? []
      : Object.values(entries).flatMap((entry: unknown) =>
          typeof entry === "object" && entry !== null && "function" in entry && typeof entry.function === "string" ? [entry.function] : [],
        ),
  )
}

/**
 * The hooks the stack's manifest maps (its `hooks` and `validators`), from the file
 * `SUPATYPE_MANIFEST_PATH` names, the one the server reads; read on each call, which only a hook
 * route with no code makes. Null when no manifest is named (Cloud's worker), or the one named cannot
 * be read or parsed (caught mid-rewrite, say): the caller then fails closed.
 */
async function mappedHookNames(): Promise<Set<string> | null> {
  const path = (Deno.env.get("SUPATYPE_MANIFEST_PATH") ?? "").trim()
  if (!path) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(await Deno.readTextFile(path))
  } catch {
    return null
  }
  if (typeof parsed !== "object" || parsed === null) return null
  const maps = ["hooks" in parsed ? parsed.hooks : undefined, "validators" in parsed ? parsed.validators : undefined]
  return new Set(maps.flatMap(functionsNamed))
}

/**
 * Whether a hook route the worker has no code for answers 503 (the hook cannot be reached, and the
 * server refuses the write for it) rather than 404 (no such hook). With the manifest's map, only a
 * name it maps. Without one, every name that passes the hook-name rule: it fails closed, since a 404
 * is read by the server as the hook rejecting the write.
 */
async function unreachableHook(name: string): Promise<boolean> {
  const mapped = await mappedHookNames()
  if (mapped !== null) return mapped.has(name)
  return isHookName(name)
}

/**
 * Whether a route may see the service-role key.
 *
 * **Hooks: yes.** A hook is procedural, only the API server calls it, around a write the caller was
 * already permitted to make, and the gateway refuses its route from outside, so it is not reachable
 * by anyone who could choose to invoke it. Requiring each one to be listed would be friction with no
 * attacker to stop, and it is the same trust a trigger or a migration already has.
 *
 * **Public functions: only if named.** Those *are* invocable by anyone holding the anon key, so an
 * ambient admin credential there is read and write access past every access rule in the schema,
 * handed to code the internet can call.
 */
async function serviceRoleGranted(route: string): Promise<boolean> {
  if (route.startsWith(HOOKS_ROUTE_PREFIX)) return true
  return (await serviceRoleRoutes()).has(route)
}

/**
 * Take the service-role key out of the process environment, returning it for scoped re-injection.
 *
 * **Before handlers are imported**, which is the whole point: a handler's module body runs at import
 * time, so a key still in `Deno.env` then is a key any handler can copy and keep. Withholding it
 * afterwards would be theatre.
 *
 * The default is now "no admin credential". A function is a public endpoint, anyone holding the anon
 * key can invoke one, and an ambient service-role key made every one of them able to read and write
 * past every access rule in the schema. Opting in is a line in `supatype.config.ts`, which is
 * reviewable; ambient privilege is not.
 */
async function withholdServiceRoleKey(): Promise<string> {
  const key = Deno.env.get("SUPATYPE_SERVICE_ROLE_KEY") ?? ""
  if (key) Deno.env.delete("SUPATYPE_SERVICE_ROLE_KEY")
  const keyFile = (Deno.env.get("SUPATYPE_SERVICE_ROLE_KEY_FILE") ?? "").trim()
  return keyFile ? await readServiceRoleKeyFile(keyFile) : key
}

/**
 * The forwarding secret from the environment, or "" when the project has none, taken out of it.
 *
 * Like the service-role key above, and for the same reason: it is what makes the auth server believe
 * an address a request passes on, so a function able to read it could claim any address. Withheld
 * before any handler is imported, and handed to nothing but the patch on `fetch` that adds it to
 * calls to the stack's own address.
 */
function withholdForwardingSecret(): string {
  const secret = (Deno.env.get("SUPATYPE_FORWARDING_SECRET") ?? "").trim()
  Deno.env.delete("SUPATYPE_FORWARDING_SECRET")
  return secret
}

/**
 * The service-role key from `path`, or "" (no function is given it) when the file cannot be read.
 *
 * For a worker run under `deno run --watch`, as native `supatype dev` and `supatype functions serve`
 * run it. A reload evaluates this module again in the same process, whose environment the first
 * evaluation already took the key out of, so a key from the environment is there once only. The
 * file is still there however the earlier evaluation ended. Its path stays in the environment: a
 * function able to read the disk can read the file whether or not it is told where it is, and the
 * key a function is handed is still decided by serviceRoleGranted alone.
 */
async function readServiceRoleKeyFile(path: string): Promise<string> {
  try {
    return (await Deno.readTextFile(path)).trim()
  } catch (err) {
    log("error", `No function is given the service-role key: could not read ${path} (${errorText(err)})`)
    return ""
  }
}

function entrypointImportUrl(entrypoint: string): string {
  const normalized = entrypoint.replace(/\\/g, "/")
  if (normalized.startsWith("file://")) return normalized
  // A Windows absolute path is not a URL: `new URL("C:/x")` reads the drive letter as the scheme, and
  // Deno then refuses to import scheme "c". Invisible in a Linux container, where every root starts
  // with "/", and fatal the moment this worker runs on a developer's machine.
  if (/^[A-Za-z]:\//.test(normalized)) return `file:///${normalized}`
  if (normalized.startsWith("/")) return `file://${normalized}`
  return new URL(normalized, import.meta.url).href
}

/**
 * A function's exported handler. A boundary: what can be checked is that it is a function; what it
 * takes and returns is the function author's contract with the worker, which only calling it tests.
 */
function isHandler(value: unknown): value is Handler {
  return typeof value === "function"
}

/** The module's `default` export, else its `handler` export. */
function exportedHandler(mod: unknown): unknown {
  if (typeof mod !== "object" || mod === null) return undefined
  const fallback = "handler" in mod ? mod.handler : undefined
  return ("default" in mod ? mod.default : undefined) ?? fallback
}

async function loadHandlers(routes: DiscoveredRoute[]): Promise<Record<string, Handler>> {
  const handlers: Record<string, Handler> = {}

  for (const route of routes) {
    // The reserved route wins, because the worker answers it before the handler lookup. Say so
    // rather than leaving an author wondering why their function returns an event stream.
    if (RESERVED_ROUTES.has(route.name)) {
      log("warn", `Function "${route.name}" is shadowed: the worker reserves that route`, {
        function: route.name,
      })
      continue
    }
    handlers[route.name] = await loadHandler(route)
  }

  return handlers
}

/**
 * The route's handler, or, when its module fails to import or exports no handler, one that answers
 * the route with a 500 saying why. The first such module used to stop the worker starting, so one
 * broken function took every function in the project down with it. The message goes out as JSON,
 * so the escape codes come out of it: a client has no terminal to colour.
 */
async function loadHandler(route: DiscoveredRoute): Promise<Handler> {
  try {
    // A module loaded by URL is typed `any`; read its exports as unknown until checked.
    const mod: unknown = await import(entrypointImportUrl(route.entrypoint))
    const handler = exportedHandler(mod)
    if (!isHandler(handler)) throw new Error('it has neither a default export nor a named "handler" export')
    return handler
  } catch (err) {
    const message = `Function "${route.name}" failed to load: ${errorText(err)}`
    log("error", message, { function: route.name })
    return () => jsonError("function_load_failed", message, 500)
  }
}

/**
 * Terminal escape codes. Deno colours a missing module's location in its message, piped or not,
 * and a handler's own error can carry them too.
 */
const TERMINAL_ESCAPES = /\u001b\[[0-9;?]*[A-Za-z]/g

/**
 * What a thrown value says: an Error's message, anything else as a string, without escape codes,
 * since it goes out as JSON and a client has no terminal to colour.
 */
function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(TERMINAL_ESCAPES, "")
}

/** A JSON error answer, `{ error: code, message, ...extra }`, as every route of the worker gives one. */
function jsonError(code: string, message: string, status: number, extra: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ error: code, message, ...extra }), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

/** The one route a pinned worker serves (a per-function or per-hook pod), or undefined. */
function singleFunction(): string | undefined {
  return Deno.env.get("SUPATYPE_FUNCTION_NAME")?.trim()
}

/** Says in the log that a limit cut a call, with the variable that set it. */
function logCut(kind: LimitKind, requestId: string, fnName: string): void {
  const variable = kind === "first_byte" ? "SUPATYPE_FUNCTION_FIRST_BYTE_MS" : "SUPATYPE_FUNCTION_TIMEOUT_MS"
  log("error", `function_timeout: ${fnName} passed ${variable}`, { request_id: requestId, function: fnName, status: 504 })
}

const port = parseInt(Deno.env.get("PORT") ?? "8001", 10)
// Order matters: withhold and scrub, then import. See withholdServiceRoleKey and env-allowlist.ts.
const serviceRoleKey = await withholdServiceRoleKey()
scrubProcessEnv()
const root = functionsRoot()
const routes = root ? await discoverRoutes(root, singleFunction()) : []
const handlers = await loadHandlers(routes)

// Hooks are namespaced so one worker can serve both without a name in `hooks/` ever shadowing, or
// being reachable as: a public function of the same name.
const hooksDir = hooksRoot()
if (!root && !hooksDir) {
  throw new Error(
    "SUPATYPE_FUNCTIONS_ROOT or SUPATYPE_HOOKS_ROOT is required (a worker with neither serves nothing)",
  )
}
if (hooksDir) {
  const hookRoutes = await discoverRoutes(hooksDir, singleFunction())
  const hookHandlers = await loadHandlers(hookRoutes)
  for (const [name, handler] of Object.entries(hookHandlers)) {
    handlers[HOOKS_ROUTE_PREFIX + name] = handler
  }
}

// A worker pinned to one route still has to find it, and with two roots "absent from this one" is not
// "absent everywhere": a per-hook pod names its hook and has no functions directory at all. Checked
// once, after both roots, so the failure means what it says, and it stays a failure, because a pod
// serving nothing would answer 404 to the API server, which reads as the hook refusing to answer and
// fails every write to its table.
const single = singleFunction()
if (single && Object.keys(handlers).length === 0) {
  throw new Error(
    `Handler "${single}" not found under ${root}` + (hooksDir ? ` or ${hooksDir}` : ""),
  )
}

console.log(
  `[functions-worker] ${Object.keys(handlers).length} handler(s) on :${port}` +
    (Deno.env.get("SUPATYPE_FUNCTION_NAME") ? ` (single: ${Deno.env.get("SUPATYPE_FUNCTION_NAME")})` : ""),
)

// Falls back to the hooks root: a per-hook worker has no functions directory, and the shared env file
// is looked for beside whichever source this worker actually has.
const normalizedFunctionsDir = root || hooksDir
const sharedEnvPath =
  Deno.env.get("SUPATYPE_SHARED_ENV_FILE") ?? `${normalizedFunctionsDir}/.env.local`



/** The variables in the env file at `path`, read as the CLI and compose read one; none if it is absent. */
async function readEnvFile(path: string): Promise<Record<string, string>> {
  if (!path) return {}
  try {
    return parseEnvText(await Deno.readTextFile(path))
  } catch {
    return {}
  }
}

/**
 * The values `functions env set` gave a self-hosted project: the control plane's JSON map, which
 * compose names here. Without it a value set through the control plane never reached a function.
 * Read on every call, like the env files, so a set or unset is seen without a restart.
 */
const managedEnvPath = (Deno.env.get("SUPATYPE_FUNCTION_ENV_FILE") ?? "").trim()

async function readManagedEnv(path: string = managedEnvPath): Promise<Record<string, string>> {
  if (!path) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(await Deno.readTextFile(path))
  } catch {
    return {}
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {}
  return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
}

/**
 * The file of one function's own managed values: `fn.<name>.json`, in the directory of the managed
 * file, in the same JSON shape. Supatype Cloud writes one per function that has secrets of its own
 * (self-host keeps them in `.env.<name>.local`). Empty when there is no managed file, or when the name
 * is not a plain function name, so a route name can never reach outside that directory.
 */
function functionManagedEnvPath(fnName: string): string {
  if (!managedEnvPath || !/^[A-Za-z0-9_-]+$/.test(fnName)) return ""
  const slash = Math.max(managedEnvPath.lastIndexOf("/"), managedEnvPath.lastIndexOf("\\"))
  return `${managedEnvPath.slice(0, slash + 1)}fn.${fnName}.json`
}

/**
 * The shared env file, then the managed values, then the function's own file, which wins, then the
 * function's own managed values, which win over all of those. They are read together: every call waits
 * for them.
 */
async function scopedEnvForFunction(fnName: string): Promise<Record<string, string>> {
  const [shared, managed, fnVars, fnManaged] = await Promise.all([
    readEnvFile(sharedEnvPath),
    readManagedEnv(),
    readEnvFile(`${normalizedFunctionsDir}/.env.${fnName}.local`),
    readManagedEnv(functionManagedEnvPath(fnName)),
  ])
  return { ...shared, ...managed, ...fnVars, ...fnManaged }
}

/**
 * The database URL a function may use, when the deployment gave the worker one: off unless the
 * operator set SUPATYPE_FUNCTIONS_DB_URL (see `FunctionContext.dbUrl`). Never `DATABASE_URL`: that
 * is the stack's own connection, and the scrub removes it before any function loads.
 */
function dbUrlForFunctions(): string | undefined {
  const raw = Deno.env.get("SUPATYPE_DB_URL")
  return raw === undefined || raw.trim() === "" ? undefined : raw
}

/** The stack's own origin, or null when this worker was not told how to reach it. */
function stackOrigin(): string | null {
  const raw = Deno.env.get("SUPATYPE_INTERNAL_URL") ?? Deno.env.get("SUPATYPE_URL")
  if (raw === undefined || raw.trim() === "") return null
  try {
    return new URL(raw).origin
  } catch {
    return null
  }
}

/**
 * The project's public address, handed to every function as `ctx.publicUrl` (see FunctionContext).
 *
 * Read once, at start: it never differs between invocations, and a deployment that left it unset
 * should be told once rather than on every call. The fallback is `ctx.url`, which under compose is
 * an in-stack name, so a link built from it would reach nobody; the warning says so.
 */
function resolvePublicUrl(): string {
  const configured = (Deno.env.get("SUPATYPE_PUBLIC_URL") ?? "").trim()
  if (configured !== "") return configured
  const internal = Deno.env.get("SUPATYPE_URL") ?? ""
  log(
    "warn",
    "SUPATYPE_PUBLIC_URL is not set, so ctx.publicUrl falls back to ctx.url " +
      `(${internal || "unset"}), which may be an address only this stack can reach`,
  )
  return internal
}

const publicUrl = resolvePublicUrl()


// `onListen` is supplied so Deno does not print its own "Listening on …" line. That line goes to
// stderr, which this worker's patched console reports as `level: "error"`, and on cloud `level` is
// a Loki label, so every startup would appear in the dashboards as an error.
// Every address in its container; `functions serve` and native dev name 127.0.0.1.
const hostname = Deno.env.get("SUPATYPE_FUNCTIONS_HOST") ?? "0.0.0.0"
const server = Deno.serve({
  hostname,
  port,
  onListen: ({ hostname, port: bound }) => {
    log("info", `functions-worker listening on http://${hostname}:${bound}`)
  },
}, async (req: Request): Promise<Response> => {
  const url = new URL(req.url)
  const pathParts = url.pathname.replace(/^\/functions\/v1\/?/, "").split("/").filter(Boolean)
  // A hook is addressed as `hooks/<name>`, so the first segment alone is not the handler key. With no
  // second segment no hook name is built: the path is looked up as the plain route "hooks", a 404
  // unless a function has that name, so `hooks/<name>` always carries a name the request sent.
  const fnName =
    pathParts[0] === "hooks" && pathParts[1]
      ? HOOKS_ROUTE_PREFIX + pathParts[1]
      : pathParts[0] ?? ""

  // Answered by the worker itself, before the handler lookup, so a project with no functions at all
  // still has a tail.
  if (RESERVED_ROUTES.has(fnName)) {
    if (fnName === "_logs") return tailResponse()
    if (fnName === "_functions") return functionListResponse(handlers)
    if (fnName === "_health") return healthResponse()
  }

  // A hook the map names with no code here (a new hook whose deploy failed) cannot be reached: 503,
  // which the server's hook dispatch treats as unavailable and refuses the write for. A 404 read as
  // the hook rejecting the write, with a "not found" message. Any other name stays a 404
  // (unreachableHook).
  if (fnName.startsWith(HOOKS_ROUTE_PREFIX) && !handlers[fnName]) {
    const hook = fnName.slice(HOOKS_ROUTE_PREFIX.length)
    if (await unreachableHook(hook)) return jsonError("hook_unavailable", `Hook "${hook}" is not deployed`, 503)
  }
  if (!fnName || !handlers[fnName]) {
    const message = fnName ? `Function "${fnName}" not found` : "No function specified"
    return jsonError("not_found", message, 404, { available: publicFunctionNames(handlers) })
  }

  // Nothing goes into the process environment, so nothing has to be taken back out and nothing has
  // to be serialised. This used to hold a lock across the whole handler, which meant the worker ran
  // one invocation at a time: a function waiting on a third-party API blocked every other function
  // in the project for as long as it waited.
  const dbUrl = dbUrlForFunctions()
  const context: FunctionContext = {
    executionId: crypto.randomUUID(),
    functionName: fnName,
    url: Deno.env.get("SUPATYPE_URL") ?? "",
    publicUrl,
    anonKey: Deno.env.get("SUPATYPE_ANON_KEY") ?? "",
    // From the closure, not the environment: the key was withheld before any handler was imported,
    // and only a route the project granted it receives it here.
    ...(serviceRoleKey && (await serviceRoleGranted(fnName)) && { serviceRoleKey }),
    ...(dbUrl !== undefined && { dbUrl }),
    region: Deno.env.get("SUPATYPE_REGION") ?? "local",
    env: await scopedEnvForFunction(fnName),
  }

  const start = performance.now()

  try {
    const inbound = { hookDepth: req.headers.get(HOOK_DEPTH_HEADER), clientAddress: endUserAddress(req.headers) }
    const response = await runWithLimits(
      req,
      limits,
      (limited) => runInvocation(context, inbound, async () => handlers[fnName]!(limited, context)),
      (kind) => logCut(kind, context.executionId, fnName),
    )
    log("info", `${req.method} /functions/v1/${fnName} → ${response.status}`, {
      request_id: context.executionId,
      function: fnName,
      status: response.status,
      duration_ms: Number((performance.now() - start).toFixed(1)),
    })
    return response
  } catch (err) {
    const message = errorText(err)
    log("error", message, {
      request_id: context.executionId,
      function: fnName,
      status: 500,
      duration_ms: Number((performance.now() - start).toFixed(1)),
    })
    return jsonError("function_error", message, 500)
  }
})
// A restart of its container waited out the stop timeout without this, and must not cut off the
// requests in flight (stop.ts). A log tail never ends on its own, so it is closed first.
exitOnStop(() => {
  closeTails()
  return server.shutdown()
})
