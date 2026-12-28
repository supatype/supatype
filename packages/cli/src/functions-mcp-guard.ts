/**
 * The refusal that keeps `supatype functions deploy` from replacing a function an agent deployed
 * last with local files that do not have the agent's change (Phase 15.8, decision H7).
 *
 * Cloud's list answer names how each function was last deployed (`lastDeployedVia`) and a sha256 for
 * every module it holds (`files`, by path, the entry as `index.ts`). A function an agent deployed last,
 * whose local modules differ from those, would be reverted by this deploy without a word. An older
 * Cloud answers neither field, and then nothing is refused.
 */

import { isArrayOf, isRecordOf, isShape, isString, nullable, optional, type FunctionDeployEntry } from "@supatype/shared"
import { agentName, isAgentSource, joinAgentNames } from "./deploy-source.js"
import { digestValue } from "./env-managed-record.js"
import { targetRequest } from "./target-request.js"
import { targetFetch } from "./target-client.js"
import type { DeployTarget } from "./resolve-target.js"

/** `GET /functions`, the part the guard reads. */
const isListedFunctions = isArrayOf(
  isShape({
    name: isString,
    lastDeployedVia: optional(nullable(isString)),
    agent: optional(nullable(isString)),
    files: optional(isRecordOf(isString)),
  }),
)

/** One function of Cloud's list, as far as the guard reads it. */
export interface ListedFunction {
  name: string
  lastDeployedVia?: string | null | undefined
  /** The true source when `lastDeployedVia` does not name it. Newer Clouds only. */
  agent?: string | null | undefined
  files?: Record<string, string> | undefined
}

/** The module the worker serves a function from; a deploy's `source` is this file. */
const ENTRY_PATH = "index.ts"

/** What the guard reads of one function about to be deployed. */
export type SentFunction = Pick<FunctionDeployEntry, "name" | "source" | "files">

/** The sha256 of every module of the function as the deploy sends it, by path, the entry as `index.ts`. */
export function localHashes(fn: SentFunction): Record<string, string> {
  const modules: Record<string, string> = { ...(fn.files ?? {}), [ENTRY_PATH]: fn.source }
  return Object.fromEntries(Object.entries(modules).map(([path, text]) => [path, digestValue(text)]))
}

/** Whether two maps of path to sha256 hold the same paths with the same hashes. */
function sameHashes(a: Record<string, string>, b: Record<string, string>): boolean {
  const paths = Object.keys(a)
  return paths.length === Object.keys(b).length && paths.every((path) => a[path] === b[path])
}

/**
 * The names of the functions this deploy would replace behind an agent's back: last deployed by
 * an agent, and not what is on disk. A function Cloud lists without the fields is never one.
 */
export function overwrittenMcpDeploys(listed: readonly ListedFunction[], sent: readonly SentFunction[]): string[] {
  const byName = new Map(listed.map((fn) => [fn.name, fn]))
  return sent
    .filter((fn) => {
      const live = byName.get(fn.name)
      return isAgentSource(live?.lastDeployedVia) && live?.files !== undefined && !sameHashes(localHashes(fn), live.files)
    })
    .map((fn) => fn.name)
}

/** The functions a deploy would overwrite, and what to call the agents that deployed them. */
export interface AgentConflicts {
  names: string[]
  by: string
}

/** Who last deployed each function of `names`, as one phrase. */
function deployersOf(listed: readonly ListedFunction[], names: readonly string[]): string {
  const agents = listed.flatMap((fn) =>
    names.includes(fn.name) && isAgentSource(fn.lastDeployedVia) ? [agentName(fn.lastDeployedVia, fn.agent)] : [],
  )
  return joinAgentNames(agents)
}

/** The refusal's text: which functions, why, and the two ways on. */
export function mcpOverwriteMessage({ names, by }: AgentConflicts, environment: string): string {
  const list = names.map((name) => `  ${name}`).join("\n")
  return (
    `The last deploy of ${names.length === 1 ? "this function" : "these functions"} to ${environment} came from ${by}, and your local files differ from it:\n${list}\n` +
    "Deploying now would replace that change. Run `supatype pull --deployed` first to bring it into your project, " +
    "or deploy anyway with --force-over-mcp."
  )
}

/**
 * The functions of `sent` that this deploy would overwrite behind an agent's back, read from the
 * target environment's list. A list that cannot be read is said and treated as nothing to refuse: the
 * deploy that follows asks the same server and fails the same way if it is down.
 */
export async function mcpDeployedConflicts(target: DeployTarget, sent: readonly SentFunction[], warn: (message: string) => void): Promise<AgentConflicts> {
  try {
    const listed = await targetFetch(target.apiBaseUrl, target.apiPrefix, targetRequest(target, { method: "GET", subpath: "/functions" }), isListedFunctions)
    const names = overwrittenMcpDeploys(listed, sent)
    return { names, by: deployersOf(listed, names) }
  } catch (err) {
    warn(`Could not check whether an agent deployed these functions last: ${err instanceof Error ? err.message : String(err)}`)
    return { names: [], by: "" }
  }
}
