/**
 * Reload the compose functions worker when a function or hook source changes under `supatype dev`.
 *
 * The worker imports every handler once, when it starts, and serves those modules until it stops.
 * Native dev and `functions serve` reload because Deno runs with `--watch`; in a container that is
 * not enough, since file events from a Windows or macOS host do not reliably cross a Docker Desktop
 * bind mount, so an edit kept running the old code until somebody restarted the container by hand.
 * The CLI runs on the host, where every save is seen, so it restarts the worker instead. A restart
 * rather than a re-import also picks up a changed shared module and a newly added function.
 */
import { watch as fsWatch, existsSync, statSync } from "node:fs"
import { join, basename, dirname } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { debounce } from "./debounce.js"
import { clearPendingReload } from "./feature-handlers.js"
import { hooksPathFromProject, preferredFunctionsPathFromProject, type SupatypeProjectConfig } from "./project-config.js"
import { runDockerCompose } from "./self-host-compose.js"

export type WatchFn = (
  dir: string,
  options: { recursive: boolean },
  listener: (event: string, filename: string | null) => void,
) => { close: () => void }

/** The worker's two roots when nothing moves them: functions/ and hooks/ in the project directory. */
const DEFAULT_SOURCE_DIRS = ["functions", "hooks"] as const

/**
 * The worker's two roots as the compose file mounts them: `functions.path`, and the hooks folder
 * under `supatype.root`. Watching fixed names missed a project that moved either one.
 */
export function workerSourceDirs(config: SupatypeProjectConfig, cwd: string): string[] {
  return [preferredFunctionsPathFromProject(config, cwd), hooksPathFromProject(config, cwd)]
}

/** Source the worker imports. `.env*` files are read on every call, so they need no restart. */
const SOURCE_FILE = /\.(ts|tsx|js|mjs|json)$/

/**
 * Whether an event under a watched root is one the worker must restart for: a source file, or a
 * directory. A folder copied in arrives as an event for its own extensionless name, which the
 * source pattern alone dropped, and a function is a folder. A path that no longer exists and has no
 * extension is a deleted folder (or a deleted extensionless file, which the worker never imported,
 * and a spare restart is the cheap side of that doubt).
 */
function worthRestarting(root: string, filename: string | null): boolean {
  if (filename === null) return false
  if (SOURCE_FILE.test(filename)) return true
  const name = basename(filename)
  if (name.startsWith(".")) return false
  try {
    return statSync(join(root, filename)).isDirectory()
  } catch {
    return !name.includes(".")
  }
}

/**
 * Watch the worker's source folders (`dirs`, absolute) and call `restart` once per burst of saves.
 *
 * Each folder's parent is watched too, for the folder appearing. Only the ones that existed when
 * dev started used to be watched, so in a project with no functions/ yet, `supatype functions new`
 * made a directory nothing watched: the new function was not served, and editing it changed nothing.
 */
export function watchFunctionSources(
  cwd: string,
  restart: () => void | Promise<void>,
  watch: WatchFn = fsWatch,
  dirs: readonly string[] = DEFAULT_SOURCE_DIRS.map((dir) => join(cwd, dir)),
): { close: () => void } {
  const scheduled = debounce(() => {
    Promise.resolve(restart()).catch((err: unknown) => {
      console.warn(`[supatype] Restarting the functions worker failed: ${err instanceof Error ? err.message : String(err)}`)
    })
  })
  const watchers = new Map<string, { close: () => void }>()
  const watchSourceDir = (path: string): boolean => {
    if (watchers.has(path) || !existsSync(path)) return false
    const onChange = (_event: string, filename: string | null) => {
      if (worthRestarting(path, filename)) scheduled.trigger()
    }
    watchers.set(path, watch(path, { recursive: true }, onChange))
    return true
  }
  for (const dir of dirs) watchSourceDir(dir)
  const parents = [...new Set(dirs.map((dir) => dirname(dir)))].filter((parent) => existsSync(parent))
  const roots = parents.map((parent) =>
    watch(parent, { recursive: false }, (_event, filename) => {
      const dir = dirs.find((candidate) => dirname(candidate) === parent && basename(candidate) === filename)
      if (dir !== undefined && watchSourceDir(dir)) scheduled.trigger()
    }),
  )
  return {
    close: () => {
      scheduled.cancel()
      for (const root of roots) root.close()
      for (const watcher of watchers.values()) watcher.close()
    },
  }
}

/** Where a dev session's compose stack is, so its worker can be restarted and then asked if it is back. */
export interface ComposeWorkerTarget {
  composePath: string
  cwd: string
  project: string
  /** The gateway origin on the host, the only way in: the worker's own port is not published. */
  baseUrl: string
  anonKey: string | undefined
}

/** What the readiness wait needs from outside, so a test can stand in for each. */
export interface WorkerHealthDeps {
  /** The HTTP status `url` answers with; throws when nothing answers at all. */
  fetchStatus: (url: string, headers: Record<string, string>) => Promise<number>
  sleep: (ms: number) => Promise<void>
  now: () => number
}

const HEALTH_WITHIN_MS = 30_000
const HEALTH_POLL_MS = 500

const liveHealthDeps: WorkerHealthDeps = {
  fetchStatus: async (url, headers) => (await fetch(url, { headers, signal: AbortSignal.timeout(2_000) })).status,
  sleep: (ms) => sleep(ms),
  now: () => Date.now(),
}

/**
 * True once the worker answers through the gateway. The worker's port is not published, and the gateway
 * answers every `_` path itself, the worker's `/_health` among them. So this asks for a function that
 * does not exist: a worker that is up answers 404, where a stopped one makes the gateway answer 502 or
 * 503, or nothing. Anything below 500 is the worker's own answer.
 */
export async function waitForWorkerHealth(
  target: Pick<ComposeWorkerTarget, "baseUrl" | "anonKey">,
  deps: WorkerHealthDeps = liveHealthDeps,
  withinMs: number = HEALTH_WITHIN_MS,
): Promise<boolean> {
  const url = `${target.baseUrl.replace(/\/+$/, "")}/functions/v1/supatype-worker-probe`
  const headers: Record<string, string> = target.anonKey ? { apikey: target.anonKey } : {}
  const deadline = deps.now() + withinMs
  do {
    try {
      if ((await deps.fetchStatus(url, headers)) < 500) return true
    } catch {
      // Not answering yet: the container is still starting.
    }
    await deps.sleep(HEALTH_POLL_MS)
  } while (deps.now() < deadline)
  return false
}

/**
 * Restart the stack's functions worker so it imports the sources on disk again, and say
 * "restarted" only once it answers: docker returns when the container has started, which is
 * before the worker has imported anything, and writes made by a hook in that gap fail closed.
 */
export async function restartComposeFunctionsWorker(
  target: ComposeWorkerTarget,
  deps: WorkerHealthDeps = liveHealthDeps,
  reason = "Function source changed",
): Promise<void> {
  console.log(`\n[supatype] ${reason}, restarting the functions worker...`)
  // --no-deps: the server's dependency on the worker says restart, which would restart it here too.
  const args = ["restart", "--no-deps", "functions-worker"]
  const status = runDockerCompose(target.composePath, args, target.cwd, target.project, { quiet: true })
  if (status !== 0) {
    console.warn(
      `[supatype] Could not restart the functions worker (exit ${status}). ` +
        "Run `supatype self-host compose restart functions-worker` to load the change.",
    )
    return
  }
  clearPendingReload(target.cwd)
  if (await waitForWorkerHealth(target, deps)) {
    console.log("[supatype] Functions worker restarted; it serves the saved code.")
    return
  }
  console.warn(
    "[supatype] The functions worker was restarted but is not answering yet, so hooks may fail until it is. " +
      "See `supatype self-host compose logs --service functions-worker`.",
  )
}
