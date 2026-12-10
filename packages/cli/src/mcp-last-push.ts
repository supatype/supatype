/**
 * The guard against pushing over a change the hosted MCP made. When the environment's last schema
 * push came from the MCP and the local schema sources differ from it, a push from this checkout would
 * silently undo that change, so it is refused until the person runs `supatype pull --deployed` (or
 * passes `--force-over-mcp`).
 */
import { isArrayOf, isShape, isString, nullable, optional, type Guard } from "@supatype/shared"
import { collectSchemaSourcePaths } from "@supatype/schema-extract/type-extractor"
import { askProjectOf, isNotFound, type AskProject } from "./deployed-ask.js"
import type { DeployTarget } from "./resolve-target.js"
import { loadConfig } from "./config.js"
import { projectRootFromConfig, schemaPathFromProject } from "./project-config.js"

/** `GET /projects/:ref/schema/last-push`: where the environment's last schema push came from. */
export interface LastPush {
  via: string
  migration: string | null
  sources: Array<{ path: string; sha256: string }> | null
  pushedAt?: string | null
}

export const isLastPush: Guard<LastPush> = isShape({
  via: isString,
  migration: nullable(isString),
  sources: nullable(isArrayOf(isShape({ path: isString, sha256: isString }))),
  pushedAt: optional(nullable(isString)),
})

/** The last push, or null when this Cloud has no such route (an older one). */
export async function fetchLastPush(ask: AskProject): Promise<LastPush | null> {
  try {
    const answer = await ask("/schema/last-push")
    if (!isLastPush(answer)) throw new Error("Unexpected answer from /schema/last-push")
    return answer
  } catch (err) {
    if (isNotFound(err)) return null
    throw err
  }
}

/** Why the push must stop, or undefined when it may go on. */
export function mcpPushRefusal(
  last: LastPush | null,
  local: () => ReadonlyArray<{ path: string; sha256: string }>,
): string | undefined {
  if (last === null || last.via !== "mcp" || last.sources === null) return undefined
  const files = local()
  const theirs = new Map(last.sources.map((file) => [file.path, file.sha256]))
  const same = theirs.size === files.length && files.every((file) => theirs.get(file.path) === file.sha256)
  if (same) return undefined
  return (
    "The last push to this environment came from the hosted MCP, and the schema files here differ from it. " +
    "Pushing now would undo that change. Run `supatype pull --deployed` to bring it into this project first, " +
    "or push anyway with --force-over-mcp. Nothing was changed."
  )
}

/** The local schema sources, as the push would record them. */
function localSources(cwd: string): Array<{ path: string; sha256: string }> {
  const config = loadConfig(cwd)
  const graph = collectSchemaSourcePaths(schemaPathFromProject(config, cwd), projectRootFromConfig(config, cwd))
  return graph.files.map((file) => ({ path: file.relativePath, sha256: file.sha256 }))
}

/** For a Cloud target: the refusal text when the push would overwrite an MCP change, else undefined. */
export async function mcpOverwriteRefusal(cwd: string, target: DeployTarget): Promise<string | undefined> {
  if (target.mode !== "cloud") return undefined
  const last = await fetchLastPush(askProjectOf(target))
  return last === null ? undefined : mcpPushRefusal(last, () => localSources(cwd))
}
