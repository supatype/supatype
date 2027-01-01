import type { Command } from "commander"
import { errorMessage, isConnectionRefused } from "../error-message.js"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { resolve, join, relative, isAbsolute, dirname, basename } from "node:path"
import { execSync } from "node:child_process"
import { runUntilStopped } from "../run-until-stopped.js"
import { fetchWithin } from "../fetch-within.js"
import { targetAdminRequest, targetRequest, targetStreamRequest, type TargetCall } from "../target-request.js"
import { parseEnvText } from "../dotenv-parse.js"
import { withEnvValue, withoutEnvValue } from "../env-lines.js"
import { ensureFunctionsEnvLocal, functionEnvLocalName, FUNCTIONS_ENV_LOCAL } from "../functions-env-local.js"
import { STOP_SIGNALS } from "../stop-signals.js"
import { sayTargetWarning } from "../target-warning.js"
import { resolveProjectApiUrl } from "../resolve-api-url.js"
import { requireLocalStackApi } from "../local-stack-guard.js"
import { hasProjectConfig, loadConfig, rethrowIfConfigBroken } from "../config.js"
import { ensureBinary } from "../ensure-binary.js"
import {
  FUNCTIONS_SERVE_PORT,
  functionsPathCandidatesFromProject,
  hooksPathFromProject,
  preferredFunctionsPathFromProject,
  serviceRoleRoutes,
} from "../project-config.js"
import { syncFeatureHandlers } from "../feature-handlers.js"
import { discoverFunctionsOrExit, functionNameProblem, type DiscoveredFunctionRoute } from "../functions-discovery.js"
import {
  functionsServeDenoArgs,
  functionsWorkerEnv,
  installFunctionsWorker,
  WORKER_RESTART_REQUEST,
  type FunctionsWorkerProject,
} from "../functions-worker-files.js"
import { functionsServeKeyPath, sweepStaleServeKeyFiles, writeServiceRoleKeyFileUntilExit } from "../service-role-key-file.js"
import { functionSecretNameProblem } from "@supatype/types"
import { cloudAnonKey, publishedAnonKey } from "../frontend-values-linked.js"
import { loadProjectLink } from "../link.js"
import { projectRequest, resolveTarget, targetFunctions, targetLogs, type DeployTarget, type TargetStreamPath } from "../resolve-target.js"
import { TargetApiError, targetFetch, targetStream, type TargetFetchOptions } from "../target-client.js"
import { isArrayOf, isJsonObject, isNumber, isShape, isString, isUnknown, nullable, optional, type FunctionDeployBody, type FunctionDeployEntry, type Guard } from "@supatype/shared"
import {
  ensureFunctionsDenoTypes,
  sharedFunctionsReadmeSource,
} from "../functions-deno-types.js"
import { functionTemplateSource } from "../functions-template.js"
import { mcpDeployedConflicts, mcpOverwriteMessage } from "../functions-mcp-guard.js"
import { readSharedImports, readWorkerFiles } from "../worker-module-files.js"
import { error, info, plain } from "../ui/messages.js"
import { withSpinner } from "../ui/progress.js"
import { nextSteps } from "../ui/next-steps.js"
import { DENO_ENV } from "../native-dev-env.js"
import { nativeWorkerSecretSettings } from "../local-secrets.js"
import { workerDenyList } from "../worker-deny-list.js"
import { workerNetworkEnv } from "../worker-network-env.js"

// ─── Constants ───────────────────────────────────────────────────────────────

const SHARED_DIR = "_shared"
const ENV_PRODUCTION = ".env.production"
// The commands that exist: there is no `supatype cloud` group, login and link are top level.
const NOT_LOGGED_IN = "Not logged in. Run: supatype login"
const NOT_LINKED = "No linked project. Run: supatype link"
/**
 * Where a function reads its env values, said in every help that sets them: a function reading
 * `Deno.env.get` finds nothing, and help is where a user looks first.
 */
const ENV_HELP =
  "Values set with `functions env set`, in .env.local or in .env.<name>.local arrive in `ctx.env` " +
  "on each call, never in Deno.env, which every call running at once shares."

/** The environment flag of every command that reads or changes deployed functions. */
const ENV_OPTION = ["--env <name>", "Target environment when linked"] as const

/**
 * Said in the help of every env command: variables belong to an environment, so staging and preview
 * start with none and never see production's.
 */
const ENV_SCOPE_HELP =
  "On a linked project each environment holds its own variables: staging and preview start empty and " +
  "never receive production's, so set them with --env. Without --env, production's."

// ─── Registration ────────────────────────────────────────────────────────────

export function registerFunctions(program: Command): void {
  const fnCmd = program
    .command("functions")
    .summary("Manage Supatype Edge Functions (Deno-based serverless TypeScript)")
    .description(`Manage Supatype Edge Functions (Deno-based serverless TypeScript).\n\n${ENV_HELP}`)

  fnCmd
    .command("new <name>")
    .description("Scaffold a new edge function")
    .action((name: string) => {
      scaffoldFunction(process.cwd(), name)
    })

  fnCmd
    .command("serve")
    .description("Start a local Deno server that serves all functions with hot reload")
    .option("--port <port>", "Port to serve on", String(FUNCTIONS_SERVE_PORT))
    .option("--host <host>", "Address to listen on (0.0.0.0 to be reachable from other machines)", "127.0.0.1")
    .option("--env-file <path>", "Path to env file", FUNCTIONS_ENV_LOCAL)
    .action(async (opts: { port: string; host: string; envFile: string }) => {
      await serve(process.cwd(), opts)
    })

  fnCmd
    .command("deploy")
    .description("Deploy all functions (or --only <name> for one) to the linked project")
    .option("--only <name>", "Deploy a single function")
    .option(...ENV_OPTION)
    .option("--dry-run", "Show what would be deployed without deploying")
    .option("--force-over-mcp", "Deploy a function even though its last deploy came from the hosted MCP or another agent and your local files differ")
    .action(async (opts: DeployOptions) => {
      await deploy(process.cwd(), opts)
    })

  fnCmd
    .command("list")
    .description("List all deployed functions for the linked project")
    .option(...ENV_OPTION)
    .action(async (opts: { env?: string }) => {
      await listFunctions(process.cwd(), opts.env)
    })

  fnCmd
    .command("delete <name>")
    .description("Remove a deployed function")
    .option(...ENV_OPTION)
    .action(async (name: string, opts: { env?: string }) => {
      await deleteFunction(process.cwd(), name, opts.env)
    })

  fnCmd
    .command("logs <name>")
    .description("Tail logs for a deployed function")
    .option("--since <duration>", "Show logs since duration (e.g. 1h, 30m)", "1h")
    .option(...ENV_OPTION)
    .action(async (name: string, opts: { since: string; env?: string }) => {
      await functionLogs(process.cwd(), name, opts)
    })

  fnCmd
    .command("invoke <name>")
    .description(
      "Invoke a local or deployed function and print its status and body. Exits 1 when it answers with a status of 400 or above.",
    )
    .option("--data <json>", "JSON body to send", "{}")
    .option("--auth", "Send a token: a test JWT on this machine; refused for a Cloud link and for a self-hosted server")
    .option(
      "--local",
      "Invoke locally: a running `functions serve` on --port if one answers, otherwise the dev API (the default when no Cloud project is linked)",
    )
    .option("--port <port>", "Port of the local `functions serve` to try first", String(FUNCTIONS_SERVE_PORT))
    .action(async (name: string, opts: InvokeOptions) => {
      await invoke(process.cwd(), name, opts)
    })

  const envCmd = fnCmd
    .command("env")
    .summary("Manage function environment variables")
    .description(`Manage function environment variables: on the linked project, else in the functions directory's .env.local (or .env.<name>.local with --function).\n\n${ENV_HELP}\n\n${ENV_SCOPE_HELP}`)

  envCmd
    .command("list")
    .description(`List environment variables (values masked).\n\n${ENV_SCOPE_HELP}`)
    .option(...FUNCTION_OPTION)
    .option(...ENV_OPTION)
    .action(async (opts: EnvScope) => {
      await envList(process.cwd(), opts)
    })

  envCmd
    .command("set <keyvalue>")
    .summary("Set an environment variable (KEY=value)")
    .description(`Set an environment variable (KEY=value).\n\n${ENV_HELP}\n\n${ENV_SCOPE_HELP}`)
    .option(...FUNCTION_OPTION)
    .option(...ENV_OPTION)
    .action(async (keyvalue: string, opts: EnvScope) => {
      await envSet(process.cwd(), keyvalue, opts)
    })

  envCmd
    .command("unset <key>")
    .description(`Remove an environment variable.\n\n${ENV_SCOPE_HELP}`)
    .option(...FUNCTION_OPTION)
    .option(...ENV_OPTION)
    .action(async (key: string, opts: EnvScope) => {
      await envUnset(process.cwd(), key, opts)
    })
}

// ─── Scaffold ────────────────────────────────────────────────────────────────

function scaffoldFunction(cwd: string, name: string): void {
  // Before anything is written: a folder the control plane would refuse is never created.
  const problem = functionNameProblem(name)
  if (problem !== undefined) {
    error(`Function ${problem}`)
    process.exit(1)
  }
  const functionsDir = resolveFunctionsDir(cwd, "write")
  const fnDir = resolve(functionsDir, name)
  if (existsSync(fnDir)) {
    error(`Function "${name}" already exists at ${relative(cwd, fnDir)}`)
    process.exit(1)
  }

  mkdirSync(fnDir, { recursive: true })

  writeFileSync(join(fnDir, "index.ts"), functionTemplateSource(name), "utf8")

  // Ensure _shared directory exists
  const sharedDir = resolve(functionsDir, SHARED_DIR)
  if (!existsSync(sharedDir)) {
    mkdirSync(sharedDir, { recursive: true })
    writeFileSync(
      join(sharedDir, "README.md"),
      sharedFunctionsReadmeSource(),
      "utf8",
    )
  }

  ensureFunctionsEnvLocal(functionsDir)

  const denoTypes = ensureFunctionsDenoTypes(cwd, functionsDir)

  const functionsDirLabel = relativeFunctionsDir(cwd, functionsDir)
  info(`Created function: ${functionsDirLabel}/${name}/index.ts`)
  if (denoTypes.wroteDenoDts) {
    info(`Added Deno IDE types: ${functionsDirLabel}/deno.d.ts`)
  }
  if (denoTypes.wroteTsconfig) {
    info(`Added functions tsconfig: ${functionsDirLabel}/tsconfig.json`)
  }
  if (denoTypes.rootExclude === "updated") {
    info('Updated root tsconfig.json to exclude "functions"')
  }

  const steps = [
    "Local dev:    npx supatype functions serve",
    `Invoke:       npx supatype functions invoke ${name}`,
    "Deploy:       npx supatype functions deploy",
    ...denoTypes.hints,
  ]
  nextSteps("Next steps:", steps)
}

// ─── Discover functions ──────────────────────────────────────────────────────

function resolveFunctionsDir(cwd: string, mode: "read" | "write"): string {
  try {
    const cfg = loadConfig(cwd)
    if (mode === "write") {
      return preferredFunctionsPathFromProject(cfg, cwd)
    }
    const candidates = functionsPathCandidatesFromProject(cfg, cwd)
    return candidates.find(dir => existsSync(dir)) ?? candidates[0] ?? resolve(cwd, "functions")
  } catch {
    // Keep commands usable even if config cannot be loaded yet.
    const modern = resolve(cwd, "functions")
    const legacy = resolve(cwd, "supatype/functions")
    if (mode === "write") return existsSync(legacy) ? legacy : modern
    return existsSync(modern) ? modern : legacy
  }
}

function relativeFunctionsDir(cwd: string, functionsDir: string): string {
  const rel = relative(cwd, functionsDir)
  return rel.length > 0 ? rel : "."
}

function resolveEnvFilePath(cwd: string, functionsDir: string, envFile: string): string {
  if (isAbsolute(envFile)) return envFile
  if (envFile.includes("/") || envFile.includes("\\")) return resolve(cwd, envFile)
  return resolve(functionsDir, envFile)
}

function discoverFunctions(cwd: string): DiscoveredFunctionRoute[] {
  return discoverFunctionsOrExit(resolveFunctionsDir(cwd, "read"))
}

// ─── Serve (local dev) ──────────────────────────────────────────────────────

async function serve(cwd: string, opts: { port: string; host: string; envFile: string }): Promise<void> {
  const config = loadConfig(cwd)
  for (const line of syncFeatureHandlers(cwd, config)) info(line)
  const functionsDir = resolveFunctionsDir(cwd, "read")
  listServeFunctions(cwd, functionsDir)
  const project: FunctionsWorkerProject = { cwd, config, functionsDir, keyPath: writeServeKeyFile(cwd) }

  const envArgs = denoEnvFileArgs(resolveEnvFilePath(cwd, functionsDir, opts.envFile))

  info(`Serving functions at ${serveDisplayUrl(opts.host, opts.port)}`)
  info("Watching for changes...")
  plain()

  let denoBin: string
  try {
    denoBin = await ensureBinary("deno", config)
  } catch (err) {
    error(`Could not provision Deno: ${errorMessage(err)}`)
    process.exit(1)
  }

  // The functions and hooks directories are watched too, so a function added while it serves is found.
  const watchDirs = [functionsDir, hooksPathFromProject(config, cwd)].filter((dir) => existsSync(dir))
  const workerMain = installFunctionsWorker()
  const env = denoServeEnv(project, opts)
  const denied = workerDenyList(denoBin, workerMain, { cwd, env })
  const network = workerNetworkEnv({ denoBin, workerMain, envFileArgs: envArgs, env })
  const args = functionsServeDenoArgs(workerMain, watchDirs, [...network.args, ...envArgs], denied)
  await runDenoServe(denoBin, args, { cwd, env: { ...env, ...network.env } })
}

/**
 * Deno's flag for `envFilePath`, or nothing when there is no such file. One argument: `--env-file`
 * takes an optional value, which Deno reads only after `=`, so with the path as its own argument
 * Deno loaded `.env` and ran the env file as the script.
 */
export function denoEnvFileArgs(envFilePath: string): string[] {
  return existsSync(envFilePath) ? [`--env-file=${envFilePath}`] : []
}

/**
 * Runs the serve's Deno until it stops, then ends the command, with an error when it failed. It
 * exits on a clean stop too, in the same turn: a Ctrl+C heard once the stop listeners are gone
 * would kill the CLI without the `exit` that removes the key file.
 */
async function runDenoServe(denoBin: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }): Promise<void> {
  let status: number
  try {
    status = await runUntilStopped(denoBin, args, { ...opts, restartOn: WORKER_RESTART_REQUEST })
  } catch (err) {
    error(`Could not start Deno: ${errorMessage(err)}`)
    process.exit(1)
  }
  if (status !== 0) error("Function server exited with errors.")
  process.exit(status)
}

/** The functions under `functionsDir`, listed for the terminal, ending the command when there are none. */
function listServeFunctions(cwd: string, functionsDir: string): void {
  const routes = discoverFunctionsOrExit(functionsDir)
  if (routes.length === 0) {
    error(`No functions found in ${relativeFunctionsDir(cwd, functionsDir)}/`)
    error("Create one with: npx supatype functions new <name>")
    process.exit(1)
  }
  plain(`Discovered ${routes.length} function(s):`)
  for (const fn of routes) {
    plain(`  /${fn.name}  →  ${relative(cwd, fn.entrypoint)}`)
  }
  plain()
}

/**
 * Writes this serve's key file when the shell gave a key, removed when the serve stops, and returns
 * its path. The worker reads the key from that file, as it still can after a --watch reload, and
 * grants it only to the routes SUPATYPE_SERVICE_ROLE_ROUTES names. Key files of serves killed
 * outright are swept first.
 */
function writeServeKeyFile(cwd: string): string | undefined {
  sweepStaleServeKeyFiles(cwd)
  const serviceRoleKey = process.env["SUPATYPE_SERVICE_ROLE_KEY"] ?? ""
  if (serviceRoleKey === "") return undefined
  const keyPath = functionsServeKeyPath(cwd)
  writeServiceRoleKeyFileUntilExit(keyPath, serviceRoleKey)
  return keyPath
}

/**
 * The address `functions serve` announces for `host`: localhost for a wildcard bind (`0.0.0.0`, `::`),
 * which is no address a browser can open, and an IPv6 host in brackets, as a URL writes it.
 */
export function serveDisplayUrl(host: string, port: string): string {
  const bare = unbracketedHost(host)
  const shown = bare === "0.0.0.0" || bare === "::" ? "localhost" : bare.includes(":") ? `[${bare}]` : bare
  return `http://${shown}:${port}/functions/v1/`
}

/** `host` without the brackets a URL puts round an IPv6 address: `[::1]` is `::1`, as Deno binds it. */
function unbracketedHost(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host
}

/** Where `functions serve` listens. */
export interface ServeListen {
  port: string
  host: string
}

/**
 * The environment the serve's Deno runs with: this shell's, uncoloured, plus the worker's for
 * `project`, listening where `listen` says. Handlers reach the project's API where it answers
 * (resolve-api-url.ts): the native server for a native project, never a gateway a Docker run left
 * in `.env`.
 */
export function denoServeEnv(project: FunctionsWorkerProject, listen: ServeListen): NodeJS.ProcessEnv {
  const apiUrl = resolveProjectApiUrl(project.cwd, project.config)
  return {
    // The worker refuses hooks that are not signed with the project's secret, as a caller testing one
    // signs them. The shell's value wins over .env's.
    ...nativeWorkerSecretSettings(project.cwd),
    ...process.env,
    ...DENO_ENV,
    PORT: listen.port,
    SUPATYPE_FUNCTIONS_HOST: unbracketedHost(listen.host),
    SUPATYPE_URL: process.env["SUPATYPE_URL"] ?? apiUrl,
    SUPATYPE_PUBLIC_URL: process.env["SUPATYPE_PUBLIC_URL"] ?? apiUrl,
    SUPATYPE_ANON_KEY: process.env["SUPATYPE_ANON_KEY"] ?? "",
    ...functionsWorkerEnv(project),
  }
}

// ─── Deploy ──────────────────────────────────────────────────────────────────

/** What `functions deploy` takes. */
interface DeployOptions {
  only?: string
  env?: string
  dryRun?: boolean
  forceOverMcp?: boolean
}

/** Writes what the schema's packages bring. A folder of functions with no project around it has none. */
function syncPackageFunctions(cwd: string): void {
  if (!hasProjectConfig(cwd)) return
  for (const line of syncFeatureHandlers(cwd, loadConfig(cwd))) info(line)
}

async function deploy(cwd: string, opts: DeployOptions): Promise<void> {
  // Names are checked first: one that cannot be deployed is the first thing to hear about.
  discoverFunctions(cwd)
  syncPackageFunctions(cwd)
  const allFns = discoverFunctions(cwd)
  const fns = opts.only
    ? allFns.filter(f => f.name === opts.only)
    : allFns

  if (fns.length === 0) {
    const functionsDir = resolveFunctionsDir(cwd, "read")
    const functionsDirLabel = relativeFunctionsDir(cwd, functionsDir)
    if (opts.only) {
      error(`Function "${opts.only}" not found in ${functionsDirLabel}/`)
    } else {
      error(`No functions found in ${functionsDirLabel}/`)
    }
    process.exit(1)
  }

  if (opts.dryRun) {
    plain("Dry run: the following functions would be deployed:\n")
    for (const fn of fns) {
      plain(`  ${fn.name}  →  ${relative(cwd, fn.entrypoint)}`)
    }
    plain(`\nTotal: ${fns.length} function(s)`)
    return
  }

  // Ended outside the target's lookup: a failed deploy must not be taken for one, and deployed
  // again another way.
  const target = linkedTarget(cwd, opts.env)
  if (target !== null) {
    finishDeploy(fns.length, await deployViaTarget(cwd, target, fns, opts.forceOverMcp === true))
    // The deploy has already succeeded: an old link with no API address only loses this hint.
    try {
      info(`Invoke: ${targetFunctions(target).invokeBase}/<name>`)
    } catch (err) {
      info(err instanceof Error ? err.message : String(err))
    }
    return
  }

  const { selfHostComposePaths } = await import("../self-host-compose.js")
  if (existsSync(selfHostComposePaths(cwd).composePath)) {
    deploySelfHosted(cwd, resolveFunctionsDir(cwd, "read"), fns, FUNCTIONS_WORKER_RESTART_COMMAND)
    return
  }
  error(NOT_LINKED)
  process.exit(1)
}

/**
 * The command that restarts this project's functions worker: the CLI's own, which recreates it
 * with the current config and .env under the right project name, wherever it is run from.
 */
const FUNCTIONS_WORKER_RESTART_COMMAND = "supatype self-host compose restart functions-worker"

function deploySelfHosted(
  cwd: string,
  functionsDir: string,
  fns: DiscoveredFunctionRoute[],
  restartCommand: string,
): void {
  info("Self-host Compose deployment.")
  // The directory functions.path names, which the stack mounts; it is not always functions/.
  plain(`Functions are served from ${relativeFunctionsDir(cwd, functionsDir)}/ in your project (no bundle step).\n`)

  for (const fn of fns) {
    plain(`  ${fn.name}  →  ${relative(cwd, fn.entrypoint)}`)
  }

  plain(`\n${fns.length} function(s) ready on disk.`)
  info("Restart the functions-worker container to load changes:")
  plain(`  ${restartCommand}`)
  plain("\nKong → supatype-server → functions-worker (per-project worker).")
}

/**
 * The linked project's target, or null when the project is not linked. A link that cannot be used,
 * with no session or an environment that is not linked, ends the command and says why: it is never
 * taken for no link, which would send the work somewhere else. `needsToken` false is for invoke,
 * which calls a public function and needs no session.
 */
function linkedTarget(cwd: string, env: string | undefined, needsToken = true): DeployTarget | null {
  try {
    return resolveLinkedTarget(cwd, env, needsToken)
  } catch (err) {
    error(errorMessage(err))
    process.exit(1)
  }
}

/** {@link linkedTarget}, throwing rather than ending the command, for work under a spinner. */
function resolveLinkedTarget(cwd: string, env: string | undefined, needsToken: boolean): DeployTarget | null {
  if (!loadProjectLink(cwd)) return null
  const target = resolveTarget(cwd, { env, tokenOptional: !needsToken })
  if (needsToken && !target.token) throw new Error(NOT_LOGGED_IN)
  return target
}

/** {@link linkedTarget}, ending the command when the project is not linked. */
function requireLinkedTarget(cwd: string, env?: string): DeployTarget {
  const target = linkedTarget(cwd, env)
  if (target === null) {
    error(NOT_LINKED)
    process.exit(1)
  }
  return target
}

/** Asks `target` for `subpath` of its project, ending the command with `what` and the reason when it fails. */
async function askTarget<T>(target: DeployTarget, what: string, call: TargetCall, guard: Guard<T>): Promise<T> {
  try {
    const answer = await targetFetch(target.apiBaseUrl, target.apiPrefix, targetRequest(target, call), guard)
    sayTargetWarning(answer)
    return answer
  } catch (err) {
    error(`${what}: ${errorMessage(err)}`)
    process.exit(1)
  }
}

/**
 * Deploys through the linked target in one request carrying every function, so a self-hosted worker
 * restarts once a deploy rather than once a function; saying how each went. A refused request fails
 * every function it carried. Returns the names that failed.
 */
async function deployViaTarget(cwd: string, target: DeployTarget, fns: DiscoveredFunctionRoute[], forceOverMcp: boolean): Promise<string[]> {
  info(`Deploying to ${target.mode} project: ${target.projectRef} (${target.environment})`)
  plain()
  const serviceRole = serviceRoleRoutesFor(cwd)
  const { sent, failed } = readSources(fns)
  if (sent.length === 0) return failed
  if (target.mode === "cloud" && !forceOverMcp) await refuseOverMcpDeploys(target, sent)
  const start = Date.now()
  const body: FunctionDeployBody = { functions: sent, ...(serviceRole !== undefined && { serviceRole }) }
  try {
    const call = { method: "POST", subpath: "/functions/deploy", body, restartsWorker: true, handlers: sent.length }
    sayTargetWarning(await targetFetch(target.apiBaseUrl, target.apiPrefix, targetRequest(target, call)))
  } catch (err) {
    for (const fn of sent) plain(`  ${fn.name} ✗ ${errorMessage(err)}`)
    return [...failed, ...sent.map((fn) => fn.name)]
  }
  for (const fn of sent) plain(`  ${fn.name} ✓ deployed (${Date.now() - start}ms)`)
  return failed
}

/**
 * Ends the command, with nothing deployed, when a function in `sent` was last deployed from the hosted
 * MCP or another agent and its local files differ from what was deployed (functions-mcp-guard.ts).
 */
async function refuseOverMcpDeploys(target: DeployTarget, sent: readonly FunctionDeployEntry[]): Promise<void> {
  const conflicts = await mcpDeployedConflicts(target, sent, info)
  if (conflicts.names.length === 0) return
  error(mcpOverwriteMessage(conflicts, target.environment))
  process.exit(1)
}

/**
 * Each function's source, as the deploy request carries it; one that cannot be read is said and
 * failed here, and the rest are still sent.
 */
function readSources(fns: DiscoveredFunctionRoute[]): { sent: FunctionDeployEntry[]; failed: string[] } {
  const sent: FunctionDeployEntry[] = []
  const failed: string[] = []
  for (const fn of fns) {
    try {
      sent.push({ name: fn.name, entrypoint: `${fn.name}/index.ts`, ...readFunctionFiles(fn) })
    } catch (err) {
      failed.push(fn.name)
      plain(`  ${fn.name} ✗ ${errorMessage(err)}`)
    }
  }
  return { sent, failed }
}

/** Says how many deployed, or names those that failed and ends non-zero. */
function finishDeploy(total: number, failed: readonly string[]): void {
  if (failed.length === 0) {
    info(`Deployed ${total} function(s)`)
    return
  }
  error(`${failed.length} of ${total} function(s) failed to deploy: ${failed.join(", ")}`)
  process.exit(1)
}

/**
 * The project's `functions.serviceRole` list, or undefined when the config cannot be read.
 *
 * Undefined rather than `[]`: the platform replaces the stored list wholesale when the field is present,
 * so sending an empty array because a config failed to load would revoke every grant the project has.
 */
export function serviceRoleRoutesFor(cwd: string): string[] | undefined {
  try {
    return serviceRoleRoutes(loadConfig(cwd), cwd)
  } catch (err) {
    rethrowIfConfigBroken(err)
    return undefined
  }
}

/** `GET /functions`: each deployed function, with its last day's use. */
const isDeployedFunctions = isArrayOf(
  isShape({
    name: isString,
    deployedAt: optional(nullable(isString)),
    invocations24h: optional(nullable(isNumber)),
    avgDurationMs: optional(nullable(isNumber)),
  }),
)

/** `GET /functions/:name/logs`: the newest entries first. */
const isFunctionLogs = isArrayOf(isShape({ timestamp: isString, level: isString, message: optional(nullable(isString)) }))

/**
 * A function's source as the deploy request carries it. A file function is its own entry. A
 * directory function's entry is its index.ts, and every file under it the worker loads
 * ({@link readWorkerFiles}) goes in `files`, by a path with `/` on every OS.
 */
export function readFunctionFiles(fn: DiscoveredFunctionRoute): Pick<FunctionDeployEntry, "source" | "files" | "shared"> {
  const functionsRoot = dirname(fn.path)
  if (statSync(fn.path).isFile()) {
    const source = readFileSync(fn.path, "utf8")
    return { source, ...sharedField(readSharedImports(functionsRoot, functionsRoot, { [basename(fn.path)]: source }, undefined)) }
  }
  const files = readWorkerFiles(fn.path)
  return { source: files["index.ts"] ?? "", files, ...sharedField(readSharedImports(functionsRoot, fn.path, files, fn.path)) }
}

/** `shared` for the deploy body, left out when the function imports nothing from beside its directory. */
function sharedField(shared: Record<string, string>): { shared?: Record<string, string> } {
  return Object.keys(shared).length > 0 ? { shared } : {}
}

// ─── List ────────────────────────────────────────────────────────────────────

async function listFunctions(cwd: string, env: string | undefined): Promise<void> {
  const target = linkedTarget(cwd, env)
  if (target === null) return listLocalFunctions(cwd)
  const data = await askTarget(target, "Failed to list functions", { method: "GET", subpath: "/functions" }, isDeployedFunctions)
  if (data.length === 0) {
    info("No deployed functions.")
    return
  }
  plain("Deployed functions:\n")
  plain(`  ${"Name".padEnd(28)} ${"Last Deployed".padEnd(24)} ${"Invocations (24h)".padEnd(20)} Avg Duration`)
  plain(`  ${"─".repeat(28)} ${"─".repeat(24)} ${"─".repeat(20)} ${"─".repeat(12)}`)
  for (const fn of data) {
    const deployed = fn.deployedAt ? new Date(fn.deployedAt).toLocaleString() : "-"
    plain(`  ${fn.name.padEnd(28)} ${deployed.padEnd(24)} ${String(fn.invocations24h ?? 0).padEnd(20)} ${fn.avgDurationMs ?? 0}ms`)
  }
}

/** The functions on disk, for a project that is not linked. */
function listLocalFunctions(cwd: string): void {
  const fns = discoverFunctions(cwd)
  if (fns.length === 0) {
    info("No functions found locally or remotely.")
    return
  }
  plain("Local functions (not linked to a project):\n")
  for (const fn of fns) plain(`  ${fn.name.padEnd(30)} ${relative(cwd, fn.entrypoint)}`)
}

// ─── Delete ──────────────────────────────────────────────────────────────────

/**
 * Deletes a function from the linked project, through the project's own route on Cloud and on a
 * self-hosted server alike. A self-hosted server removes the function's env file with its code. A
 * project that is not linked has no server to delete from, so the command says so rather than
 * removing files from the working directory.
 */
async function deleteFunction(cwd: string, name: string, env: string | undefined): Promise<void> {
  const problem = functionNameProblem(name)
  if (problem !== undefined) {
    error(problem)
    process.exit(1)
  }
  const target = linkedTarget(cwd, env)
  if (target === null) {
    error(`${NOT_LINKED}. Nothing was deleted: a function is deleted from a linked project's server, and this project is not linked. To stop serving it locally, remove its files from the functions directory.`)
    process.exit(1)
  }
  const call = { method: "DELETE", subpath: `/functions/${encodeURIComponent(name)}`, restartsWorker: true }
  await askTarget(target, `Failed to delete "${name}"`, call, isUnknown)
  info(`Function "${name}" deleted. It will return 404 immediately.`)
}

// ─── Logs ────────────────────────────────────────────────────────────────────

/**
 * A function's logs from the linked target: a window of past lines from Supatype Cloud, or the
 * worker's live stream from a server, tailed until Ctrl+C.
 */
async function functionLogs(cwd: string, name: string, opts: { since: string; env?: string }): Promise<void> {
  const target = requireLinkedTarget(cwd, opts.env)
  const logs = targetLogs(target)
  if (logs.kind === "tail") return tailServerLogs(target, logs.tail, name)
  const subpath = `/functions/${encodeURIComponent(name)}/logs?since=${encodeURIComponent(opts.since)}`
  const lines = await askTarget(target, "Failed to fetch logs", { method: "GET", subpath }, isFunctionLogs)
  if (lines.length === 0) info(`No logs for "${name}" in the last ${opts.since}.`)
  for (const entry of lines) plain(formatLogLine(entry))
}

/** Tails the linked server's relay of the worker's log stream at `tail`, printing `name`'s lines. */
async function tailServerLogs(target: DeployTarget, tail: TargetStreamPath, name: string): Promise<void> {
  info(`Tailing logs for "${name}" on ${tail.baseUrl}. Press Ctrl+C to stop.`)
  let body: ReadableStream<Uint8Array>
  try {
    body = await targetStream(tail.baseUrl, tail.apiPrefix, targetStreamRequest(target, tail.path))
  } catch (err) {
    error(`Failed to tail logs: ${errorMessage(err)}`)
    process.exit(1)
  }
  await printLogStream(body, name)
}

/** Prints `name`'s lines from a server-sent event stream as they arrive, until it ends. */
async function printLogStream(body: ReadableStream<Uint8Array>, name: string): Promise<void> {
  const reader = body.getReader()
  // Ctrl+C closes the stream and the command ends by itself, with exit 0, rather than being killed.
  const stop = (): void => void reader.cancel().catch(() => undefined)
  for (const signal of STOP_SIGNALS) process.on(signal, stop)
  try {
    await printEvents(reader, name)
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, stop)
  }
}

/** Prints `name`'s lines from `reader` until the stream ends or is cancelled. */
async function printEvents(reader: ReadableStreamDefaultReader<Uint8Array>, name: string): Promise<void> {
  const decoder = new TextDecoder()
  let pending = ""
  // A reader rather than `for await`: the DOM lib the integration package compiles against gives a
  // ReadableStream no async iterator.
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    pending += decoder.decode(chunk.value, { stream: true })
    const lines = pending.split("\n")
    pending = lines.pop() ?? ""
    for (const line of lines) printLogEvent(line, name)
  }
  printLogEvent(pending, name)
}

const isLogEvent = isShape({ timestamp: isString, level: isString, message: optional(nullable(isString)), function: optional(isString) })

/** One `data:` line of the worker's stream, printed when it is `name`'s. Others are skipped. */
function printLogEvent(line: string, name: string): void {
  if (!line.startsWith("data: ")) return
  let event: unknown
  try {
    event = JSON.parse(line.slice("data: ".length))
  } catch {
    return
  }
  if (isLogEvent(event) && event.function === name) plain(formatLogLine(event))
}

/** A log line as both paths print it: time of day, level, message. */
function formatLogLine(entry: { timestamp: string; level: string; message?: string | null | undefined }): string {
  const ts = new Date(entry.timestamp).toISOString().slice(11, 23)
  return `${ts} [${entry.level.toUpperCase().padEnd(5)}] ${entry.message ?? ""}`
}


// ─── Invoke ──────────────────────────────────────────────────────────────────

/** What `functions invoke` takes. */
interface InvokeOptions {
  data: string
  auth?: boolean
  local?: boolean
  port: string
}

async function invoke(cwd: string, name: string, opts: InvokeOptions): Promise<void> {
  const body = jsonBodyOrExit(opts.data)
  const { url, headers } = await invokeRequest(cwd, name, opts)
  try {
    const start = Date.now()
    const res = await fetchWithin(url, 30_000, { method: "POST", headers, body })
    const duration = Date.now() - start
    printInvokeAnswer(res.status, duration, await res.text())
    // A script has only the exit code to tell a failed call by; the body is printed either way.
    if (res.status >= 400) process.exitCode = 1
  } catch (err) {
    reportInvokeFailure(url, err)
  }
}

/** `data` when it is JSON; otherwise the command ends saying so. */
function jsonBodyOrExit(data: string): string {
  try {
    JSON.parse(data)
    return data
  } catch {
    error("Invalid JSON data. Use --data '{\"key\": \"value\"}'")
    process.exit(1)
  }
}

/** Where the function is, the linked target's or this machine's, and the headers to send it. */
async function invokeRequest(cwd: string, name: string, opts: InvokeOptions): Promise<{ url: string; headers: Record<string, string> }> {
  const target = opts.local ? null : linkedTarget(cwd, undefined, false)
  const url = target === null
    ? `${await localFunctionsBase(cwd, opts.port)}/${name}`
    : `${targetFunctions(target).invokeBase}/${name}`
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (opts.auth && target?.mode === "cloud") refuseCloudAuth()
  // A Cloud gateway refuses a request with no project API key, so the environment's anon key goes with every call.
  if (target?.mode === "cloud") headers["apikey"] = await cloudApiKey(target, new URL(url).origin)
  if (opts.auth) headers["Authorization"] = `Bearer ${target === null ? LOCAL_TEST_JWT : invokeToken(target)}`
  return { url, headers }
}

/**
 * The Cloud environment's anon key, or the command ends saying why it could not be had. The
 * environment publishes it at its own address, which needs no session, and invoking a public
 * function never did; the control plane's keys route (a session) is the second place to ask.
 */
async function cloudApiKey(target: DeployTarget, projectUrl: string): Promise<string> {
  const published = await publishedAnonKey(projectUrl, true)
  if (published.value !== undefined) return published.value
  const fromControlPlane = target.token ? await cloudAnonKey(target, projectUrl) : undefined
  if (fromControlPlane?.value !== undefined) return fromControlPlane.value
  error(`Could not get the anon key of "${target.environment}" to call the function with: ${published.note ?? "no reason given"}`)
  process.exit(1)
}

/** The status, how long it took, and the body, as JSON when it is. */
function printInvokeAnswer(status: number, duration: number, responseBody: string): void {
  plain(`Status: ${status} (${duration}ms)`)
  plain()
  try {
    const json: unknown = JSON.parse(responseBody)
    plain(JSON.stringify(json, null, 2))
  } catch {
    plain(responseBody)
  }
}

/** Ends the command with why the function could not be called. */
function reportInvokeFailure(url: string, err: unknown): never {
  // Node's fetch fails with a TypeError; the compiled CLI's (Bun) with a plain Error of its own.
  if (isConnectionRefused(err) || (err instanceof TypeError && errorMessage(err).includes("fetch"))) {
    error(`Cannot reach ${url}`)
    error("Is the function server running? Start it with: npx supatype functions serve")
  } else {
    error(`Error: ${errorMessage(err)}`)
  }
  process.exit(1)
}

/** A placeholder user token for a function served on this machine; never sent to a linked server. */
const LOCAL_TEST_JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ0ZXN0LXVzZXIiLCJyb2xlIjoiYXV0aGVudGljYXRlZCIsImlhdCI6MTcwMDAwMDAwMH0.test"

/**
 * Ends the command: `--auth` on a Cloud link would hand the user's Cloud session to the function.
 * That session manages the user's projects, and the function's code could log it or send it on. The
 * command sends nothing, not even the project API key, once it has refused.
 */
function refuseCloudAuth(): never {
  error("--auth is not available on a Cloud link: it would send your Supatype Cloud session, which can manage your projects, to the function.")
  error("Call the function with a signed-in user's access token instead (for example with curl), or use --local to test against this machine.")
  process.exit(1)
}

/**
 * The token `invoke --auth` sends to a linked target ({@link targetFunctions}), or the command ends
 * saying why there is none. A Cloud link never gets here ({@link refuseCloudAuth}); a self-hosted
 * server gets neither the placeholder nor the link's service-role key.
 */
function invokeToken(target: DeployTarget): string {
  const token = targetFunctions(target).invokeToken
  if (token !== undefined) return token
  error(`--auth has no user token for ${target.apiBaseUrl}. Call the function with a signed-in user's access token instead.`)
  process.exit(1)
}

// ─── Env management ──────────────────────────────────────────────────────────

/** Where an env command did its work: the linked target and its answer, or the local functions directory. */
type EnvOutcome<T> = { kind: "target"; target: DeployTarget; answer: T } | { kind: "local"; functionsDir: string }

/** What an env command shows while it works, says when it fails, and asks the target or reads locally. */
interface EnvWork<T> {
  spinner: string
  failed: string
  call: TargetCall
  guard: Guard<T>
  /** How the local functions directory is found when the project is not linked. */
  local: "read" | "write"
  /** The function whose own values the command is about, when it is not the shared ones. */
  fn?: string
  /** The Cloud environment whose variables the command is about; production when absent. */
  env?: string
  /** The answer to use when the target says the key is not there (a 404 on a function's key). */
  absent?: T
}

/** The `--function` option every env command takes. */
const FUNCTION_OPTION: readonly [string, string] = [
  "--function <name>",
  "Only this function's own values: a function's own value overrides a shared one of the same name",
]

/** What an env command is given by `--function` and `--env`. */
interface EnvScope {
  function?: string
  env?: string
}

/** The function an env command is about, or the command ends saying its name would be refused. */
function envFunction(scope: EnvScope): string | undefined {
  const fn = scope.function
  if (fn === undefined) return undefined
  const problem = functionNameProblem(fn)
  if (problem !== undefined) {
    error(problem)
    process.exit(1)
  }
  return fn
}

/** The `env` an env command's work carries, when `--env` named one. */
function envOf(scope: EnvScope): { env?: string } {
  return scope.env === undefined ? {} : { env: scope.env }
}

/** The env route on the target for the shared values, or for `fn`'s own, and for one `key` of them. */
function envSubpath(fn: string | undefined, key?: string): string {
  const base = fn === undefined ? "/functions/env" : `/functions/${encodeURIComponent(fn)}/env`
  return key === undefined ? base : `${base}/${encodeURIComponent(key)}`
}

/**
 * Where a function's own env values are served. Supatype Cloud serves them under the project; a
 * self-hosted or local server serves them from its admin API, which is not under `/projects/<ref>`.
 */
function envFetch<T>(target: DeployTarget, call: TargetCall, fn: string | undefined, guard: Guard<T>): Promise<T> {
  if (fn === undefined || target.mode === "cloud") return targetFetch(target.apiBaseUrl, target.apiPrefix, targetRequest(target, call), guard)
  return targetFetch(target.apiBaseUrl, "/admin/v1", targetAdminRequest(target, call), guard)
}

/**
 * Whose values a linked target changed, for what a command says: `project acme` or `function x on project acme`,
 * and the environment when `--env` named one.
 */
function envScopeText(fn: string | undefined, target: DeployTarget, env?: string): string {
  const project = fn === undefined ? `project ${target.projectRef}` : `function ${fn} on project ${target.projectRef}`
  return env === undefined ? project : `${project} (${env})`
}

/** What the local env file is called in what a command says. */
function localEnvLabel(fn: string | undefined): string {
  return fn === undefined ? "local env file" : `function ${fn}'s local env file`
}

/**
 * An env command's work under one spinner, from the start (reading the link and the config, which
 * runs it in a child process) to the target's answer, for every target: on a self-hosted stack it
 * takes seconds, and nothing on screen said it was working. A failure ends the command once the
 * spinner has stopped, saying what failed and why.
 */
async function envWork<T>(cwd: string, work: EnvWork<T>): Promise<EnvOutcome<T>> {
  let outcome: EnvOutcome<T>
  try {
    outcome = await withSpinner(work.spinner, async (): Promise<EnvOutcome<T>> => {
      const target = resolveLinkedTarget(cwd, work.env, true)
      if (target === null) return { kind: "local", functionsDir: resolveFunctionsDir(cwd, work.local) }
      try {
        return { kind: "target", target, answer: await envFetch(target, work.call, work.fn, work.guard) }
      } catch (err) {
        if (work.absent === undefined || !(err instanceof TargetApiError) || err.status !== 404) throw err
        return { kind: "target", target, answer: work.absent }
      }
    })
  } catch (err) {
    error(`${work.failed}: ${errorMessage(err)}`)
    process.exit(1)
  }
  if (outcome.kind === "target") sayTargetWarning(outcome.answer)
  return outcome
}

async function envList(cwd: string, scope: EnvScope): Promise<void> {
  const fn = envFunction(scope)
  const call = { method: "GET", subpath: envSubpath(fn) }
  const work = { spinner: "Listing environment variables", failed: "Failed to list env vars", call, guard: isEnvListing, local: "read", ...(fn !== undefined && { fn }), ...envOf(scope) } as const
  const outcome = await envWork(cwd, work)
  if (outcome.kind === "local") return listLocalEnv(outcome.functionsDir, fn)
  const listed = outcome.answer
  // Every target lists the names. An older self-hosted control plane answers a map of names to
  // values, read here for its names alone.
  const keys = Array.isArray(listed) ? listed : Object.keys(listed)
  if (keys.length === 0) {
    info("No environment variables set.")
    return
  }
  plain("Environment variables (values masked):\n")
  for (const key of keys) plain(`  ${key} = ••••••••`)
}

const isEnvListing = (value: unknown): value is string[] | Record<string, unknown> =>
  isArrayOf(isString)(value) || isJsonObject(value)

/** The variables in the functions' local env file (or one function's), for a project that is not linked. */
function listLocalEnv(functionsDir: string, fn: string | undefined): void {
  const envPath = resolve(functionsDir, fn === undefined ? FUNCTIONS_ENV_LOCAL : functionEnvLocalName(fn))
  if (!existsSync(envPath)) {
    info(fn === undefined ? "No environment variables configured." : `No environment variables configured for function ${fn}.`)
    return
  }
  plain(fn === undefined ? "Local environment variables:\n" : `Local environment variables for function ${fn}:\n`)
  for (const key of Object.keys(parseEnvText(readFileSync(envPath, "utf8")))) plain(`  ${key} = ••••••••`)
}

async function envSet(cwd: string, keyvalue: string, scope: EnvScope): Promise<void> {
  const fn = envFunction(scope)
  const eqIdx = keyvalue.indexOf("=")
  if (eqIdx <= 0) {
    error("Invalid format. Use: npx supatype functions env set KEY=value")
    process.exit(1)
  }
  const key = keyvalue.slice(0, eqIdx)
  const nameProblem = functionSecretNameProblem(key)
  if (nameProblem !== undefined) {
    error(nameProblem)
    process.exit(1)
  }
  const value = keyvalue.slice(eqIdx + 1)
  const call = { method: "POST", subpath: envSubpath(fn), body: { key, value }, restartsWorker: true }
  const work = { spinner: `Setting ${key}`, failed: "Failed to set env var", call, guard: isUnknown, local: "write", ...(fn !== undefined && { fn }), ...envOf(scope) } as const
  const outcome = await envWork(cwd, work)
  if (outcome.kind === "local") return setLocalEnv(outcome.functionsDir, key, value, fn)
  info(`Set ${key} for ${envScopeText(fn, outcome.target, scope.env)}.`)
}

/** Sets `key` in the functions' local env file (or one function's), replacing its line or adding one. */
function setLocalEnv(functionsDir: string, key: string, value: string, fn: string | undefined): void {
  const envPath = ensureFunctionsEnvLocal(functionsDir, fn).path
  writeFileSync(envPath, withEnvValue(readFileSync(envPath, "utf8"), key, value, relative(process.cwd(), envPath)), "utf8")
  info(`Set ${key} in ${localEnvLabel(fn)}.`)
}

async function envUnset(cwd: string, key: string, scope: EnvScope): Promise<void> {
  const fn = envFunction(scope)
  const call = { method: "DELETE", subpath: envSubpath(fn, key), restartsWorker: true }
  const absent = fn === undefined ? {} : { absent: { removed: false } }
  const work = { spinner: `Removing ${key}`, failed: "Failed to unset env var", call, guard: isUnknown, local: "read", ...(fn !== undefined && { fn }), ...envOf(scope), ...absent } as const
  const outcome = await envWork(cwd, work)
  if (outcome.kind === "local") return unsetLocalEnv(outcome.functionsDir, key, fn)
  const { answer, target } = outcome
  // A self-hosted server says whether the key was there to remove.
  if (isJsonObject(answer) && answer["removed"] === false) info(`${key} was not set for ${envScopeText(fn, target, scope.env)}.`)
  else info(`Removed ${key} for ${envScopeText(fn, target, scope.env)}.`)
}

/** Removes `key` from the functions' local env file (or one function's). */
function unsetLocalEnv(functionsDir: string, key: string, fn: string | undefined): void {
  const envPath = resolve(functionsDir, fn === undefined ? FUNCTIONS_ENV_LOCAL : functionEnvLocalName(fn))
  if (!existsSync(envPath)) {
    error(`No ${localEnvLabel(fn)} found.`)
    process.exit(1)
  }
  const { text, removed } = withoutEnvValue(readFileSync(envPath, "utf8"), key)
  if (removed === 0) {
    info(`${key} was not set in ${fn === undefined ? "the " : ""}${localEnvLabel(fn)}.`)
    return
  }
  writeFileSync(envPath, text, "utf8")
  info(removed === 1 ? `Removed ${key} from ${localEnvLabel(fn)}.` : `Removed ${key} from ${localEnvLabel(fn)} (${removed} lines).`)
}

/**
 * Where a local invoke goes: a running `functions serve` on `port` when one answers, otherwise the
 * project's own dev API, as every other command that calls the API finds it. A fixed localhost port
 * reached whatever else on the machine listened there.
 */
async function localFunctionsBase(cwd: string, port: string): Promise<string> {
  const serve = await runningServeBase(port)
  if (serve !== undefined) return serve
  // Not a serve, so the stack's API: refused while the stack is stopped (issue 45).
  requireLocalStackApi(cwd, "functions invoke")
  return `${resolveProjectApiUrl(cwd)}/functions/v1`
}

/** The functions worker's answer to a bare request: a 404 listing the functions it serves. */
const isServeListing = isShape({ available: isArrayOf(isString) })

/**
 * The base URL of the `functions serve` listening on `port`, or undefined when none answers. A bare
 * request is how the worker is recognised: it answers 404 with the list of functions it serves,
 * which nothing else on that port would.
 */
export async function runningServeBase(port: string): Promise<string | undefined> {
  const base = `http://127.0.0.1:${port}/functions/v1`
  try {
    const res = await fetchWithin(`${base}/`, 1000)
    const body: unknown = await res.json()
    return isServeListing(body) ? base : undefined
  } catch {
    return undefined
  }
}
