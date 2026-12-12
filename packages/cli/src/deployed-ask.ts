/**
 * One GET against the linked Cloud project, as a function the callers take, so the code that reads
 * what the hosted MCP deployed (the push refusal, `pull --deployed`) runs against a fake in tests.
 */
import { projectRequest, type DeployTarget } from "./resolve-target.js"
import { targetFetch, TargetApiError } from "./target-client.js"

/** Asks `subpath` of the project (under `/projects/:ref`, with the environment header); rejects with a TargetApiError. */
export type AskProject = (subpath: string) => Promise<unknown>

export function askProjectOf(target: DeployTarget): AskProject {
  return (subpath) => targetFetch(target.apiBaseUrl, target.apiPrefix, projectRequest(target, "GET", subpath))
}

/** The answer to `subpath`, or null when the route answers 404. */
export async function askOrNull(ask: AskProject, subpath: string): Promise<unknown> {
  try {
    return await ask(subpath)
  } catch (err) {
    if (isNotFound(err)) return null
    throw err
  }
}

/** True when `err` is the route answering 404: an older Cloud that has not got it, or nothing there. */
export function isNotFound(err: unknown): boolean {
  return err instanceof TargetApiError && err.status === 404
}
