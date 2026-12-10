/**
 * The refusal that keeps `supatype functions deploy` from replacing a function the hosted MCP deployed
 * last with local files that do not have the MCP's change (Phase 15.8, decision H7).
 *
 * Cloud's list answer names how each function was last deployed (`lastDeployedVia`) and a sha256 for
 * every module it holds (`files`, by path, the entry as `index.ts`). A function the MCP deployed last,
 * whose local modules differ from those, would be reverted by this deploy without a word. An older
 * Cloud answers neither field, and then nothing is refused.
 */

import { createHash } from "node:crypto"
import { isArrayOf, isRecordOf, isShape, isString, nullable, optional, type FunctionDeployEntry } from "@supatype/shared"
import { targetRequest } from "./target-request.js"
import { targetFetch } from "./target-client.js"
import type { DeployTarget } from "./resolve-target.js"

/** `GET /functions`, the part the guard reads. */
const isListedFunctions = isArrayOf(
  isShape({
    name: isString,
    lastDeployedVia: optional(nullable(isString)),
    files: optional(isRecordOf(isString)),
  }),
)

/** One function of Cloud's list, as far as the guard reads it. */
export interface ListedFunction {
  name: string
  lastDeployedVia?: string | null | undefined
  files?: Record<string, string> | undefined
}

/** The module the worker serves a function from; a deploy's `source` is this file. */
const ENTRY_PATH = "index.ts"

/** What the guard reads of one function about to be deployed. */
export type SentFunction = Pick<FunctionDeployEntry, "name" | "source" | "files">

/** The sha256 (hex) of a module's text, as Cloud's list answer computes it. */
export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex")
}

/** The sha256 of every module of the function as the deploy sends it, by path, the entry as `index.ts`. */
export function localHashes(fn: SentFunction): Record<string, string> {
  const modules: Record<string, string> = { ...(fn.files ?? {}), [ENTRY_PATH]: fn.source }
  return Object.fromEntries(Object.entries(modules).map(([path, text]) => [path, sha256Hex(text)]))
}

/** Whether two maps of path to sha256 hold the same paths with the same hashes. */
function sameHashes(a: Record<string, string>, b: Record<string, string>): boolean {
  const paths = Object.keys(a)
  return paths.length === Object.keys(b).length && paths.every((path) => a[path] === b[path])
}

/**
 * The names of the functions this deploy would replace behind the hosted MCP's back: last deployed by
 * the MCP, and not what is on disk. A function Cloud lists without the fields is never one.
 */
export function overwrittenMcpDeploys(listed: readonly ListedFunction[], sent: readonly SentFunction[]): string[] {
  const byName = new Map(listed.map((fn) => [fn.name, fn]))
  return sent
    .filter((fn) => {
      const live = byName.get(fn.name)
      return live?.lastDeployedVia === "mcp" && live.files !== undefined && !sameHashes(localHashes(fn), live.files)
    })
    .map((fn) => fn.name)
}

/** The refusal's text: which functions, why, and the two ways on. */
export function mcpOverwriteMessage(names: readonly string[], environment: string): string {
  const list = names.map((name) => `  ${name}`).join("\n")
  return (
    `The last deploy of ${names.length === 1 ? "this function" : "these functions"} to ${environment} came from the hosted MCP, and your local files differ from it:\n${list}\n` +
    "Deploying now would replace that change. Run `supatype pull --deployed` first to bring it into your project, " +
    "or deploy anyway with --force-over-mcp."
  )
}

/**
 * The functions of `sent` that this deploy would overwrite behind the hosted MCP's back, read from the
 * target environment's list. A list that cannot be read is said and treated as nothing to refuse: the
 * deploy that follows asks the same server and fails the same way if it is down.
 */
export async function mcpDeployedConflicts(target: DeployTarget, sent: readonly SentFunction[], warn: (message: string) => void): Promise<string[]> {
  try {
    const listed = await targetFetch(target.apiBaseUrl, target.apiPrefix, targetRequest(target, { method: "GET", subpath: "/functions" }), isListedFunctions)
    return overwrittenMcpDeploys(listed, sent)
  } catch (err) {
    warn(`Could not check whether the hosted MCP deployed these functions last: ${err instanceof Error ? err.message : String(err)}`)
    return []
  }
}
