/**
 * Brings a running compose stack's functions worker up to date with the handler types a push wrote:
 * the hooks module and the MCP tools module (`functions/_supatype/mcp-tools.ts`), and with the
 * handlers a feature package brought (feature-handlers.ts).
 *
 * The worker imports every handler once, when it starts. A stack brought up before the first push
 * started it before `hooks/_supatype/hooks.ts` existed, so each hook failed to load and the writes
 * to its table answered 503 until somebody restarted the worker. `dev` restarts it on a save
 * (dev-functions-watch.ts); a push from a plain terminal is the other way the file appears.
 */
import { restartComposeFunctionsWorker, type ComposeWorkerTarget } from "./dev-functions-watch.js"
import { enterLocalStack } from "./dev-session-lock.js"
import { DockerNotResponding } from "./docker-exec.js"
import { clearPendingReload, isReloadPending, markPendingReload } from "./feature-handlers.js"
import type { SupatypeProjectConfig } from "./project-config.js"
import { writeAppliedAstArtifacts } from "./applied-ast-artifacts.js"
import { devApiKeys } from "./dev-api-keys.js"
import { isProjectDatabase, projectStackUrl } from "./local-stack.js"
import { resolveRuntimeProvider } from "./project-config.js"
import { runDockerComposeQuietly, selfHostComposePaths } from "./self-host-compose.js"
import { info, warn } from "./ui/messages.js"

/** Restarts the stack's worker when the push `written` changed anything it loads; no-op otherwise. */
export async function reloadHooksWorker(
  cwd: string,
  config: SupatypeProjectConfig,
  written: { workerModulesWritten: boolean },
  stack: { baseUrl: string; anonKey: string | undefined },
  restart: (target: ComposeWorkerTarget) => Promise<void> = (target) =>
    restartComposeFunctionsWorker(target, undefined, "The handler types were written"),
): Promise<void> {
  if (!written.workerModulesWritten && !isReloadPending(cwd)) return
  const project = enterLocalStack(cwd, config.project.name)
  await restart({ composePath: selfHostComposePaths(cwd).composePath, cwd, project, ...stack })
}

/**
 * Takes away a worker left running from before, so that the `up` which follows creates one that
 * imports the handlers now on disk: `up` leaves a running worker alone, with its old code. No-op when
 * there is none.
 */
export async function removeLeftoverWorker(
  target: Pick<ComposeWorkerTarget, "composePath" | "cwd" | "project">,
  compose: typeof runDockerComposeQuietly = runDockerComposeQuietly,
): Promise<void> {
  const args = ["rm", "--stop", "--force", "functions-worker"]
  const status = await compose(target.composePath, args, target.cwd, target.project)
  if (status === 0) clearPendingReload(target.cwd)
}

/**
 * What a command that applied `ast` straight to `databaseUrl` owes the project's own stack: the
 * handler files and hook maps written, and a worker that has loaded them. `deploy --local` and `reset`
 * applied the schema and stopped there, so a hook it had just declared did not run until a push.
 */
export async function finishDirectApply(cwd: string, config: SupatypeProjectConfig, ast: unknown, databaseUrl: string): Promise<void> {
  const { own, baseUrl, unanswered } = directApplyStack(cwd, config, databaseUrl)
  const written = writeAppliedAstArtifacts(cwd, config, ast, { rowCacheEnv: own })
  for (const line of written.lines) info(line)
  if (unanswered && written.workerModulesWritten) markPendingReload(cwd)
  if (baseUrl === undefined || resolveRuntimeProvider(config) !== "docker") return
  await reloadHooksWorker(cwd, config, written, { baseUrl, anonKey: devApiKeys(cwd).anonKey })
}

/**
 * Whether `databaseUrl` is the project's own stack's, and where that stack answers. The schema is
 * already applied when this is asked, so a Docker that is missing or silent must not fail the
 * command: the stack is left alone, and the next push or `up` brings its worker up to date.
 */
function directApplyStack(
  cwd: string,
  config: SupatypeProjectConfig,
  databaseUrl: string,
): { own: boolean; baseUrl: string | undefined; unanswered: boolean } {
  try {
    const own = isProjectDatabase(cwd, config, databaseUrl)
    return { own, baseUrl: own ? projectStackUrl(cwd, config, databaseUrl) : undefined, unanswered: false }
  } catch (error) {
    if (!(error instanceof DockerNotResponding)) throw error
    warn(`The schema was applied. Docker did not respond (${error.reason}), so a running local stack was not updated. Once Docker answers, run \`supatype push\`.`)
    return { own: false, baseUrl: undefined, unanswered: true }
  }
}
