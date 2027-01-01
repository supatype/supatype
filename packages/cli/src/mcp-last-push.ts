/**
 * The guard against pushing over a change an agent made (the hosted MCP, or another). When the
 * environment's last schema push came from an agent and the local schema sources, or the hook handler code the push would
 * deploy, differ from what is deployed, a push from this checkout would silently undo that change,
 * so it is refused until the person runs `supatype pull --deployed` (or passes `--force-over-mcp`).
 */
import { ADAPTER_NAME, isArrayOf, isShape, isString, nullable, optional, type Guard } from "@supatype/shared"
import { collectSchemaSourcePaths } from "@supatype/schema-extract/type-extractor"
import { agentName, isAgentSource } from "./deploy-source.js"
import { errorMessage } from "./error-message.js"
import { askOrNull, askProjectOf, type AskProject } from "./deployed-ask.js"
import { targetHookSupport, type DeployTarget } from "./resolve-target.js"
import { loadConfig } from "./config.js"
import { hooksPathFromProject, projectRootFromConfig, schemaPathFromProject } from "./project-config.js"
import { changedHookNames, isHookSources, type SourceBundle } from "./hook-sources.js"
import { buildIntegrationMaps } from "./integrations/deploy-maps.js"
import { integrationHandlerNames } from "./integrations/handler-names.js"
import { readHookUpload } from "./hook-upload.js"

/** `GET /projects/:ref/schema/last-push`: where the environment's last schema push came from. */
export interface LastPush {
  via?: string | null
  /** The true source when `via` does not name it. Newer Clouds only. */
  agent?: string | null
  migration: string | null
  sources: Array<{ path: string; sha256: string }> | null
  pushedAt?: string | null
}

const isLastPush: Guard<LastPush> = isShape({
  via: optional(nullable(isString)),
  agent: optional(nullable(isString)),
  migration: nullable(isString),
  sources: nullable(isArrayOf(isShape({ path: isString, sha256: isString }))),
  pushedAt: optional(nullable(isString)),
})

/** The last push, or null when this Cloud has no such route (an older one). */
export async function fetchLastPush(ask: AskProject): Promise<LastPush | null> {
  const answer = await askOrNull(ask, "/schema/last-push")
  if (answer === null) return null
  if (!isLastPush(answer)) throw new Error("Unexpected answer from /schema/last-push")
  return answer
}

/** Why the push must stop, or undefined when it may go on. */
export function mcpPushRefusal(
  last: LastPush | null,
  local: () => ReadonlyArray<{ path: string; sha256: string }>,
): string | undefined {
  if (last === null || !isAgentSource(last.via) || last.sources === null) return undefined
  const files = local()
  const theirs = new Map(last.sources.map((file) => [file.path, file.sha256]))
  const same = theirs.size === files.length && files.every((file) => theirs.get(file.path) === file.sha256)
  if (same) return undefined
  return (
    `The last push to this environment came from ${agentName(last.via, last.agent)}, and the schema files here differ from it. ` +
    "Pushing now would undo that change. " +
    PULL_FIRST
  )
}

const PULL_FIRST =
  "Run `supatype pull --deployed` to bring it into this project first, or push anyway with --force-over-mcp. Nothing was changed."

/** The refusal text for hook handlers the agent `by` changed (named), or undefined when there are none. */
export function mcpHookRefusal(names: readonly string[], by: string): string | undefined {
  if (names.length === 0) return undefined
  return (
    `The last push to this environment came from ${by}, and the hook code deployed there differs ` +
    `from the hooks here (${names.join(", ")}). Pushing now would overwrite that code. ` +
    PULL_FIRST
  )
}

/** The deployed handlers, or none when this Cloud has no `/hooks/sources` route. */
async function deployedHooks(ask: AskProject): Promise<SourceBundle[]> {
  const answer = await askOrNull(ask, "/hooks/sources")
  if (answer === null) return []
  if (!isHookSources(answer)) throw new Error("Unexpected answer from /hooks/sources")
  return answer.handlers
}

/** The handlers this checkout's push would deploy, as the target takes them. */
async function localHooks(cwd: string, target: DeployTarget, ast: unknown): Promise<SourceBundle[]> {
  const config = loadConfig(cwd)
  const support = await targetHookSupport(target)
  const named = integrationHandlerNames(buildIntegrationMaps(cwd, config, ast).maps)
  return readHookUpload(cwd, hooksPathFromProject(config, cwd), ast, support.files, named)?.handlers ?? []
}

/** Why the push must stop over hook code, or undefined. A comparison that cannot be made stops it too, since it cannot be shown safe. */
async function hookRefusal(cwd: string, target: DeployTarget, ast: unknown, by: string): Promise<string | undefined> {
  try {
    const deployed = await deployedHooks(askProjectOf(target))
    if (deployed.length === 0) return undefined
    return mcpHookRefusal(changedHookNames(deployed, await localHooks(cwd, target, ast), ADAPTER_NAME), by)
  } catch (err) {
    return `The last push to this environment came from ${by}, and its hook code could not be compared with the hooks here (${errorMessage(err)}). ${PULL_FIRST}`
  }
}

/** The local schema sources, as the push would record them. */
function localSources(cwd: string): Array<{ path: string; sha256: string }> {
  const config = loadConfig(cwd)
  const graph = collectSchemaSourcePaths(schemaPathFromProject(config, cwd), projectRootFromConfig(config, cwd))
  return graph.files.map((file) => ({ path: file.relativePath, sha256: file.sha256 }))
}

/** For a Cloud target: the refusal text when the push would overwrite an agent's change, else undefined. */
export async function mcpOverwriteRefusal(cwd: string, target: DeployTarget, ast: unknown): Promise<string | undefined> {
  if (target.mode !== "cloud") return undefined
  const last = await fetchLastPush(askProjectOf(target))
  if (last === null || !isAgentSource(last.via)) return undefined
  return mcpPushRefusal(last, () => localSources(cwd)) ?? (await hookRefusal(cwd, target, ast, agentName(last.via, last.agent)))
}
