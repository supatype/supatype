/**
 * The functions worker native `dev` and `functions serve` run: packages/functions-worker itself,
 * the code the deployed image runs, rather than a router generated to copy its rules. A copy
 * drifted from the worker three times (which export it took, who got the service-role key, which
 * env files it read), and every drift was a function that worked locally and failed once deployed.
 *
 * The CLI carries the worker's source (generated/functions-worker-source.ts) and writes it to the
 * cache under a directory named for its content, so every project and every serve of one CLI
 * version share one copy and nothing is left in a project when they stop.
 */
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { cacheRoot } from "./binary-cache.js"
import { discoverHandlersInDir, discoverTsFunctionsInDir, InvalidFunctionNameError } from "./functions-discovery.js"
import { fatalError } from "./ui/fatal.js"
import { FUNCTIONS_WORKER_SOURCE } from "./generated/functions-worker-source.js"
import { functionEnvSnapshot } from "./function-env-snapshot.js"
import { hooksPathFromProject, serviceRoleRoutes, type SupatypeProjectConfig } from "./project-config.js"
import type { RestartOn } from "./run-until-stopped.js"
import { writeIfChanged } from "./write-if-changed.js"

/** Where this CLI's worker source lives under `root`: one directory per distinct source. */
function functionsWorkerDir(root: string = cacheRoot()): string {
  const files = Object.entries(FUNCTIONS_WORKER_SOURCE).sort(([a], [b]) => a.localeCompare(b))
  const hash = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 16)
  return join(root, "functions-worker", hash)
}

/** Writes the worker's files under `root` (the CLI's cache by default) and returns its main.ts. */
export function installFunctionsWorker(root?: string): string {
  const dir = functionsWorkerDir(root)
  mkdirSync(dir, { recursive: true })
  for (const [name, text] of Object.entries(FUNCTIONS_WORKER_SOURCE)) writeIfChanged(join(dir, name), text)
  return join(dir, "main.ts")
}

/** The routes the worker serves from `hooksDir`, each as `hooks/<name>`, as it routes them. */
function hookRoutes(hooksDir: string): string[] {
  return discoverHandlersInDir(hooksDir).map((hook) => `hooks/${hook.name}`)
}

/**
 * Every route a local worker serves: the functions in `functionsDir`, then the hooks in `hooksDir`.
 * Throws when a function's name is one the control plane would refuse.
 */
export function localWorkerRoutes(functionsDir: string | undefined, hooksDir: string): string[] {
  const functions = functionsDir === undefined ? [] : discoverTsFunctionsInDir(functionsDir).map((fn) => fn.name)
  return [...functions, ...hookRoutes(hooksDir)]
}

/** {@link localWorkerRoutes}, ending the command with why when a function's name would be refused. */
export function localWorkerRoutesOrExit(functionsDir: string | undefined, hooksDir: string): string[] {
  try {
    return localWorkerRoutes(functionsDir, hooksDir)
  } catch (err: unknown) {
    if (err instanceof InvalidFunctionNameError) fatalError(err.message)
    throw err
  }
}

/** Where native dev writes the entry its server runs Deno on. */
export function devFunctionsEntryPath(cwd: string): string {
  return join(resolve(cwd, ".supatype"), "functions-worker.ts")
}

const ADAPTER_LINE = "// Hooks adapter: "

/**
 * The entry native dev's server runs: an import of the worker, and the routes (functions and
 * hooks) it found. The server runs Deno with a fixed `--watch` on this file, which reloads when a
 * file the worker imported changes; a function or hook added later was imported by nothing, so the
 * routes are rewritten when the set changes, and that change is what makes Deno reload and find it.
 *
 * It names the generated hooks adapter's content too ({@link hooksAdapterHash}): a hook made before
 * any model named it failed to import the adapter, which only a push writes, and Deno does not
 * watch a module that failed to import, so the push's adapter reloaded nothing (round 6c, N30).
 */
export function devFunctionsEntrySource(routes: readonly string[], workerMain: string, adapter = "none"): string {
  return [
    "// Written by supatype dev, do not edit. Runs packages/functions-worker, as the deployed image does.",
    `// Routes: ${routes.join(", ")}`,
    `${ADAPTER_LINE}${adapter}`,
    // Ahead of the worker: what tells it this is local development (local-development.ts).
    `import ${JSON.stringify(new URL("local-development.ts", pathToFileURL(workerMain)).href)}`,
    `import ${JSON.stringify(pathToFileURL(workerMain).href)}`,
    "",
  ].join("\n")
}

/** Writes {@link devFunctionsEntrySource} to {@link devFunctionsEntryPath} and returns that path. */
export function writeDevFunctionsEntry(cwd: string, routes: readonly string[], workerMain: string, hooksDir: string): string {
  const path = devFunctionsEntryPath(cwd)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, devFunctionsEntrySource(routes, workerMain, hooksAdapterHash(hooksDir)), "utf8")
  return path
}

/** A short hash of `hooks/_supatype/hooks.ts` under `hooksDir`, or "none" when there is none. */
export function hooksAdapterHash(hooksDir: string): string {
  const file = join(hooksDir, "_supatype", "hooks.ts")
  if (!existsSync(file)) return "none"
  return createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16)
}

/** The adapter hash the entry in `cwd` was written with: "none" when it names none or is not there. */
export function entryAdapterHash(cwd: string): string {
  const path = devFunctionsEntryPath(cwd)
  if (!existsSync(path)) return "none"
  const line = readFileSync(path, "utf8").split(/\r?\n/).find((l) => l.startsWith(ADAPTER_LINE))
  return line === undefined ? "none" : line.slice(ADAPTER_LINE.length).trim()
}

/**
 * `deno run` arguments for `functions serve`: the worker under `--watch`, which reloads when a file
 * it imported changes, also watching `watchDirs`, so a function added while it serves is found.
 * `envArgs` are the flags about its environment: the env file, and worker-network-env.ts's.
 * `denyRead` is what function code may not read (worker-deny-list.ts).
 */
export function functionsServeDenoArgs(
  workerMain: string,
  watchDirs: readonly string[],
  envArgs: readonly string[],
  denyRead = "",
): string[] {
  const watch = watchDirs.length > 0 ? `--watch=${watchDirs.join(",")}` : "--watch"
  const deny = denyRead === "" ? [] : [`--deny-read=${denyRead}`]
  return ["run", "--allow-net", "--allow-env", "--allow-read", ...deny, watch, ...envArgs, workerMain]
}

/**
 * How a worker run under `--watch` asks for a new process: it takes the project's worker secret out of
 * its environment as it starts, so a reload in the same process no longer has it. The same names as in
 * the worker's restart-request.ts.
 */
export const WORKER_RESTART_REQUEST: RestartOn = {
  request: "supatype:restart-worker",
  tokenEnv: "SUPATYPE_WORKER_RESTART_TOKEN",
}

/** The project a local worker serves: its config, its functions directory and its key file. */
export interface FunctionsWorkerProject {
  cwd: string
  config: SupatypeProjectConfig
  functionsDir: string
  /** The service-role key file; without one no function is given the key. */
  keyPath: string | undefined
}

/**
 * The worker's environment for `project`, as self-host compose gives it to the image: functions
 * and hooks roots, the project ref its log lines carry, and the routes `functions.serviceRole`
 * grants the key. The key file stands in for the key itself, which a `--watch` reload would
 * otherwise not find again. The shared env file is left to the worker's own default,
 * `<functions root>/.env.local`.
 */
export function functionsWorkerEnv(project: FunctionsWorkerProject): Record<string, string> {
  const { cwd, config, keyPath } = project
  const hooksDir = hooksPathFromProject(config, cwd)
  const snapshot = functionEnvSnapshot({
    functionsDir: project.functionsDir,
    managedEnvFile: process.env["SUPATYPE_FUNCTION_ENV_FILE"],
    keyPath,
  })
  const routes = {
    functions: discoverHandlersInDir(project.functionsDir).map(({ name, entrypoint }) => ({ name, entrypoint })),
    hooks: discoverHandlersInDir(hooksDir).map(({ name, entrypoint }) => ({ name, entrypoint })),
  }
  return {
    SUPATYPE_FUNCTIONS_ROOT: project.functionsDir,
    SUPATYPE_HOOKS_ROOT: hooksDir,
    SUPATYPE_PROJECT_REF: config.project.name,
    SUPATYPE_SERVICE_ROLE_ROUTES: serviceRoleRoutes(config, cwd).join(","),
    // Both commands that use this run on the developer's machine, where a failed call says why.
    SUPATYPE_FUNCTIONS_ERROR_DETAILS: "true",
    ...(keyPath !== undefined && { SUPATYPE_SERVICE_ROLE_KEY_FILE: keyPath }),
    ...(snapshot !== undefined && { SUPATYPE_FUNCTION_ENV_SNAPSHOT: JSON.stringify(snapshot) }),
    ...(routes.functions.length > 0 || routes.hooks.length > 0
      ? { SUPATYPE_FUNCTION_ROUTES: JSON.stringify(routes) }
      : {}),
  }
}

/** Where native dev keeps `functions.serviceRole` for its worker, which reads it on every reload. */
export function devServiceRoleRoutesPath(cwd: string): string {
  return join(resolve(cwd, ".supatype"), "service-role-routes")
}

/** Writes the routes `functions.serviceRole` grants the key, comma-separated, as the worker reads them. */
export function writeServiceRoleRoutesFile(path: string, routes: readonly string[]): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, routes.join(","), "utf8")
}
