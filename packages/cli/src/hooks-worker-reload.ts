/**
 * Brings a running compose stack's functions worker up to date with the handler types a push wrote:
 * the hooks module and the MCP tools module (`functions/_supatype/mcp-tools.ts`).
 *
 * The worker imports every handler once, when it starts. A stack brought up before the first push
 * started it before `hooks/_supatype/hooks.ts` existed, so each hook failed to load and the writes
 * to its table answered 503 until somebody restarted the worker. `dev` restarts it on a save
 * (dev-functions-watch.ts); a push from a plain terminal is the other way the file appears.
 */
import { restartComposeFunctionsWorker, type ComposeWorkerTarget } from "./dev-functions-watch.js"
import { enterLocalStack } from "./dev-session-lock.js"
import type { SupatypeProjectConfig } from "./project-config.js"
import { selfHostComposePaths } from "./self-host-compose.js"

/** Restarts the stack's worker when the push `written` changed either module; no-op otherwise. */
export async function reloadHooksWorker(
  cwd: string,
  config: SupatypeProjectConfig,
  written: { workerModulesWritten: boolean },
  stack: { baseUrl: string; anonKey: string | undefined },
  restart: (target: ComposeWorkerTarget) => Promise<void> = (target) =>
    restartComposeFunctionsWorker(target, undefined, "The handler types were written"),
): Promise<void> {
  if (!written.workerModulesWritten) return
  const project = enterLocalStack(cwd, config.project.name)
  await restart({ composePath: selfHostComposePaths(cwd).composePath, cwd, project, ...stack })
}
