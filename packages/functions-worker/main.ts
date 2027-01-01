/**
 * Standalone edge-functions worker (per-project or per-function).
 * The image runs it, and so do native `supatype dev` and `supatype functions serve`, from the copy
 * the CLI carries (scripts/functions-worker-source.mjs), so a function behaves the same in each.
 */

import { allowedEnv, scrubProcessEnv } from "./env-allowlist.ts"
import { NETWORK_ENV_VAR, parseNetworkSettings } from "./network-env.ts"
import { prepareFunctionSecrets } from "./function-secrets.ts"
import { HOOKS_ROUTE_PREFIX, makeInternalGate } from "./internal-gate.ts"
import { askForRestartAtEnd } from "./restart-request.ts"
import { isHookName } from "./routes.ts"
import { drainGraceMs, exitOnStop } from "./stop.ts"
import {
  runInvocation,
  type FunctionContext,
} from "./invocation.ts"
import { endUserAddress, HOOK_DEPTH_HEADER, installStackFetch } from "./stack-fetch.ts"
import { readPlatformSettings } from "./platform-settings.ts"
import { readLimits, runWithLimits, type LimitKind } from "./limits.ts"
import { requireHandler, type Handler } from "./handler-module.ts"
import { isolatedHandler } from "./isolated-handler.ts"
import { IsolatePool } from "./isolate-pool.ts"
import { readIsolateLimits } from "./isolate-limits.ts"
import { readWorkerSize } from "./worker-size.ts"
import { errorText, failureAnswers, jsonError, loadFailure, publicErrorText, withRequestId } from "./responses.ts"
import { captureFunctionSources } from "./source-snapshot.ts"
import { discoverRoutes, type DiscoveredRoute } from "./discover.ts"
import { parseRouteSnapshotText } from "./secret-env.ts"
import { runtime, type RuntimeFileInfo } from "./runtime.ts"
import {
  closeTails,
  installStructuredLogging,
  log,
  relay,
  tailResponse,
} from "./logging.ts"

installStructuredLogging()
// Everything below that the platform configures, read before any function can change it.
const settings = readPlatformSettings((name) => runtime.env.get(name))
// The forwarding secret leaves the environment now, before any handler is imported, so user code
// cannot read it; only the patch below holds it.
const forwardingSecret = withholdForwardingSecret()
/** What a function that threw or did not load answers (platform-settings.ts, errorDetails). */
const failed = failureAnswers(settings.errorDetails)
// Once, at startup. Hook depth and the end user's address then come from the invocation store rather
// than from a patch applied and reverted around every call.
installStackFetch({ origin: settings.stackOrigin, forwardingSecret })
// Also before any handler is imported: the worker secret leaves the environment (internal-gate.ts).
const internalGate = makeInternalGate()
const functionsLoaded = askForRestartAtEnd()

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
const limits = readLimits((name) => runtime.env.get(name), (message) => log("warn", message))

/**
 * What each function's isolate is held to, or undefined when none of `SUPATYPE_FUNCTION_MEMORY_MB`,
 * `SUPATYPE_FUNCTION_CPU_SOFT_MS` and `SUPATYPE_FUNCTION_CPU_HARD_MS` is set: functions then run in
 * this process, as they always have (a self-hosted stack, and native dev, which needs a change to a
 * function file to restart it).
 */
const isolateLimits = readIsolateLimits((name) => runtime.env.get(name), (message) => log("warn", message))

/** The container's size, which lets a busy function have more than one isolate. */
const workerSize = readWorkerSize(settings, (message) => log("warn", message))

const root = functionsRoot()
const hooksDir = hooksRoot()
/** Sources read once per worker start, so every copy in this pod loads the same code. */
const sourceSnapshot = isolateLimits === undefined
  ? undefined
  : captureFunctionSources([root, hooksDir])
if (sourceSnapshot !== undefined) {
  if (sourceSnapshot.unavailable !== undefined) {
    log("warn", `source snapshot unavailable, isolates load from disk: ${sourceSnapshot.unavailable}`)
  } else {
    log("info", `source snapshot: ${sourceSnapshot.files} file(s), ${sourceSnapshot.bytes} byte(s)`)
  }
}

/** The import URL of each function that runs in an isolate, by route name; the pool reads it on the first call. */
const isolateEntrypoints: Record<string, string> = {}
const isolates = isolateLimits === undefined
  ? undefined
  : new IsolatePool(isolateEntrypoints, {
    limits: isolateLimits,
    ...(workerSize !== undefined && { size: workerSize }),
    ...(limits.timeoutMs !== undefined && { callMs: limits.timeoutMs }),
    ...(sourceSnapshot !== undefined && { sources: sourceSnapshot }),
    forwardingSecret,
    stackOrigin: settings.stackOrigin,
    env: { ...allowedEnv(), ...parseNetworkSettings(runtime.env.get(NETWORK_ENV_VAR)) },
    onLog: relay,
    onEvent: (level, message, fn) => log(level, message, { function: fn }),
  })

/**
 * The public functions this worker serves, by name: what the server's function list asks for, and
 * what a 404 offers as `available` in local development. A hook is procedural and the gateway refuses
 * its route from outside, so it is neither listed nor suggested.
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
    runtime.env.get("SUPATYPE_FUNCTIONS_ROOT") ??
    runtime.env.get("SUPATYPE_DENO_FUNCTIONS_DIR") ??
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
  const root = (runtime.env.get("SUPATYPE_HOOKS_ROOT") ?? "").trim()
  if (!root) return ""
  return root.endsWith("/") ? root.slice(0, -1) : root
}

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
  let info: RuntimeFileInfo
  try {
    info = await runtime.fs.stat(file)
  } catch (err) {
    return runtime.fs.isNotFound(err) ? undefined : new Set()
  }
  const mtime = info.mtime?.getTime() ?? -1
  if (routesFileRead !== null && routesFileRead.mtime === mtime && routesFileRead.size === info.size) return routesFileRead.routes
  try {
    routesFileRead = { mtime, size: info.size, routes: parseRoutes(await runtime.fs.readTextFile(file)) }
  } catch {
    routesFileRead = null
    return new Set()
  }
  return routesFileRead.routes
}

/**
 * Public function routes allowed to see `SUPATYPE_SERVICE_ROLE_KEY`, looked up on every call: from
 * the file `SUPATYPE_SERVICE_ROLE_ROUTES_FILE` named at start once it is written, else
 * `SUPATYPE_SERVICE_ROLE_ROUTES`. Native dev writes the file when `functions.serviceRole` changes,
 * and a self-hosted control plane on every deploy, so a route taken off the list loses the key on its
 * next call, with no restart; the list in the environment is the one read at start. A routes file
 * that is there but cannot be read grants nothing.
 *
 * Hooks do not appear here: they get the key by default (see serviceRoleGranted). This list is for
 * the public surface, where the default is nothing.
 */
async function serviceRoleRoutes(): Promise<Set<string>> {
  const file = settings.serviceRoleRoutesFile
  const fromFile = file ? await routesFromFile(file) : undefined
  return fromFile ?? parseRoutes(settings.serviceRoleRoutes)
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
  const path = settings.manifestPath
  if (!path) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(await runtime.fs.readTextFile(path))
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
 * The forwarding secret from the environment, or "" when the project has none, taken out of it.
 *
 * Like the service-role key above, and for the same reason: it is what makes the auth server believe
 * an address a request passes on, so a function able to read it could claim any address. Withheld
 * before any handler is imported, and handed to nothing but the patch on `fetch` that adds it to
 * calls to the stack's own address.
 */
function withholdForwardingSecret(): string {
  const secret = (runtime.env.get("SUPATYPE_FORWARDING_SECRET") ?? "").trim()
  runtime.env.delete("SUPATYPE_FORWARDING_SECRET")
  return secret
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
 * The handlers of `routes`, by route name. `prefix` is what the route is called inside the worker
 * (`hooks/` for a hook), which is the key its isolate is found by.
 */
async function loadHandlers(routes: DiscoveredRoute[], prefix = ""): Promise<Record<string, Handler>> {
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
    if (isolates === undefined) handlers[route.name] = await loadHandler(route)
    else {
      isolateEntrypoints[prefix + route.name] = entrypointImportUrl(route.entrypoint)
      handlers[route.name] = isolatedHandler(isolates, prefix + route.name, route.name, failed)
    }
  }

  return handlers
}

/**
 * The route's handler, or, when its module fails to import or exports no handler, one that answers
 * the route with a 500 ({@link failureAnswers}). The first such module used to stop the worker
 * starting, so one broken function took every function in the project down with it. Each call logs
 * why under its own request id. The source a message quotes stays in the log.
 */
async function loadHandler(route: DiscoveredRoute): Promise<Handler> {
  try {
    // A module loaded by URL is typed `any`; read its exports as unknown until checked.
    const mod: unknown = await runtime.importModule(entrypointImportUrl(route.entrypoint))
    return requireHandler(mod)
  } catch (err) {
    const logged = loadFailure(route.name, errorText(err))
    log("error", logged, { function: route.name })
    const why = loadFailure(route.name, publicErrorText(err))
    return (_req, ctx) => {
      log("error", withRequestId(logged, ctx.executionId), { function: route.name, request_id: ctx.executionId })
      return failed("function_load_failed", why, ctx.executionId)
    }
  }
}

/** Says in the log that a limit cut a call, with the variable that set it. */
function logCut(kind: LimitKind, requestId: string, fnName: string): void {
  const variable = kind === "first_byte" ? "SUPATYPE_FUNCTION_FIRST_BYTE_MS" : "SUPATYPE_FUNCTION_TIMEOUT_MS"
  log("error", `function_timeout: ${fnName} passed ${variable}`, { request_id: requestId, function: fnName, status: 504 })
}

if (!root && !hooksDir) {
  throw new Error(
    "SUPATYPE_FUNCTIONS_ROOT or SUPATYPE_HOOKS_ROOT is required (a worker with neither serves nothing)",
  )
}
// Falls back to the hooks root: a per-hook worker has no functions directory, and the shared env file
// is looked for beside whichever source this worker actually has.
const normalizedFunctionsDir = root || hooksDir
const sharedEnvPath =
  runtime.env.get("SUPATYPE_SHARED_ENV_FILE") ?? `${normalizedFunctionsDir}/.env.local`
const managedEnvPath = (runtime.env.get("SUPATYPE_FUNCTION_ENV_FILE") ?? "").trim()

// Order matters: read every secret file and make it unreadable to handlers, then scrub, then import.
// See function-secrets.ts and env-allowlist.ts.
const secrets = await prepareFunctionSecrets({
  functionsDir: normalizedFunctionsDir,
  sharedEnvPath,
  managedEnvPath,
  logError: (message) => log("error", message),
})
const serviceRoleKey = secrets.serviceRoleKey
const single = settings.functionName
const routeSnapshot = parseRouteSnapshotText(runtime.env.get("SUPATYPE_FUNCTION_ROUTES"))
const routesFor = async (dir: string, snapshot: readonly DiscoveredRoute[] | undefined): Promise<DiscoveredRoute[]> => {
  if (dir === "") return []
  try {
    return await discoverRoutes(dir, single)
  } catch (err) {
    if (snapshot === undefined) throw err
    return single === undefined ? [...snapshot] : snapshot.filter((route) => route.name === single)
  }
}
scrubProcessEnv()
const routes = await routesFor(root, routeSnapshot.functions)
const handlers = await loadHandlers(routes)

// Hooks are namespaced so one worker can serve both without a name in `hooks/` ever shadowing, or
// being reachable as: a public function of the same name.
if (hooksDir) {
  const hookRoutes = await routesFor(hooksDir, routeSnapshot.hooks)
  const hookHandlers = await loadHandlers(hookRoutes, HOOKS_ROUTE_PREFIX)
  for (const [name, handler] of Object.entries(hookHandlers)) {
    handlers[HOOKS_ROUTE_PREFIX + name] = handler
  }
}
functionsLoaded()

// A worker pinned to one route still has to find it, and with two roots "absent from this one" is not
// "absent everywhere": a per-hook pod names its hook and has no functions directory at all. Checked
// once, after both roots, so the failure means what it says, and it stays a failure, because a pod
// serving nothing would answer 404 to the API server, which reads as the hook refusing to answer and
// fails every write to its table.
if (single && Object.keys(handlers).length === 0) {
  throw new Error(
    `Handler "${single}" not found under ${root}` + (hooksDir ? ` or ${hooksDir}` : ""),
  )
}

console.log(
  `[functions-worker] ${Object.keys(handlers).length} handler(s) on :${settings.port}` +
    (single ? ` (single: ${single})` : ""),
)

/**
 * The project's public address, handed to every function as `ctx.publicUrl` (see FunctionContext).
 *
 * It never differs between invocations, and a deployment that left it unset is told once rather
 * than on every call. The fallback is `ctx.url`, which under compose is
 * an in-stack name, so a link built from it would reach nobody; the warning says so.
 */
function resolvePublicUrl(): string {
  if (settings.publicUrl !== "") return settings.publicUrl
  const internal = settings.url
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
if (!internalGate.configured) {
  log("warn", "SUPATYPE_WORKER_SECRET is not set, so hooks, _logs and _functions are refused")
}

/** The answer to an internal route called without a good signature: 503, so a hook's caller treats it as unreachable, not as a rejection. */
function refuseInternal(path: string): Response {
  log("warn", `Refused ${path}: the request had no valid signature of this project's platform`)
  return jsonError("worker_secret_required", "This route is for the platform only", 503)
}

const server = internalGate.serve({
  hostname: settings.hostname,
  port: settings.port,
  onListen: ({ hostname, port: bound }) => {
    log("info", `functions-worker listening on http://${hostname}:${bound}`)
  },
}, async (req: Request, fnName: string): Promise<Response> => {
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
    // The names are for a developer working locally; a deployed project does not list itself.
    const listed = settings.errorDetails ? { available: publicFunctionNames(handlers) } : {}
    return jsonError("not_found", message, 404, listed)
  }

  // Nothing goes into the process environment, so nothing has to be taken back out and nothing has
  // to be serialised. This used to hold a lock across the whole handler, which meant the worker ran
  // one invocation at a time: a function waiting on a third-party API blocked every other function
  // in the project for as long as it waited.
  const { dbUrl } = settings
  const context: FunctionContext = {
    executionId: crypto.randomUUID(),
    functionName: fnName,
    url: settings.url,
    publicUrl,
    anonKey: settings.anonKey,
    // From the closure, not the environment: the key was withheld before any handler was imported,
    // and only a route the project granted it receives it here.
    ...(serviceRoleKey && (await serviceRoleGranted(fnName)) && { serviceRoleKey }),
    ...(dbUrl !== undefined && { dbUrl }),
    region: settings.region,
    env: await secrets.envFor(fnName),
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
    log("error", withRequestId(errorText(err), context.executionId), {
      request_id: context.executionId,
      function: fnName,
      status: 500,
      duration_ms: Number((performance.now() - start).toFixed(1)),
    })
    return failed("function_error", publicErrorText(err), context.executionId)
  }
}, refuseInternal)
// A restart of its container waited out the stop timeout without this, and must not cut off the
// requests in flight (stop.ts): the isolates serve those, so they are closed last. A log tail never ends
// on its own, so it is closed first.
exitOnStop(() => {
  closeTails()
  return server.shutdown().finally(() => isolates?.close())
}, undefined, drainGraceMs(settings.drainMs))
