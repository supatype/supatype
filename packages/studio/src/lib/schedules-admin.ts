import type { SupatypeClient } from "@supatype/client"
import { isArrayOf, isBoolean, isNumber, isOneOf, isShape, isString, nullable, optional, readJson, type Guard } from "./json.js"
import { functionsAdminError } from "./functions-admin.js"
import { studioAuthHeaders } from "./studio-auth-headers.js"

/** What a run came to. `skipped` is a run not made because the job's previous run was still going. */
export const RUN_OUTCOMES = ["ok", "rejected", "unavailable", "error", "skipped"] as const
export type RunOutcome = (typeof RUN_OUTCOMES)[number]

/** One run as the server remembers it: held in memory since the server started, never stored. */
export interface LastRun {
  outcome: RunOutcome
  status?: number | undefined
  reason?: string | undefined
  trigger: "timer" | "manual"
  at: string
  durationMs: number
}

/** One timed job: where it points, its schedule as the manifest states it, and how it last went. */
export interface JobEntry {
  name: string
  function: string
  everySeconds?: number | undefined
  cron?: string | undefined
  timeoutMs: number
  next: string | null
  last: LastRun | null
}

/**
 * The server's list. `leader` says whether the replica that answered keeps the clock: when it does not,
 * `last` holds only runs started from Studio on that replica. `off` is why no job runs on this server.
 */
export interface JobListing {
  leader: boolean
  off?: string | undefined
  jobs: JobEntry[]
}

const isLastRun: Guard<LastRun> = isShape({
  outcome: isOneOf(RUN_OUTCOMES),
  status: optional(isNumber),
  reason: optional(isString),
  trigger: isOneOf(["timer", "manual"] as const),
  at: isString,
  durationMs: isNumber,
})

const isJobEntry: Guard<JobEntry> = isShape({
  name: isString,
  function: isString,
  everySeconds: optional(isNumber),
  cron: optional(isString),
  timeoutMs: isNumber,
  next: nullable(isString),
  last: nullable(isLastRun),
})

const isJobListing: Guard<JobListing> = isShape({
  leader: isBoolean,
  off: optional(isString),
  jobs: isArrayOf(isJobEntry),
})

/**
 * A request to the timed jobs admin API, at `/admin/v1/schedules` beside the functions admin API and
 * reached the same way: as the signed-in user through Studio's proxy, on self-host and on Cloud.
 */
export function schedulesAdminFetch(client: SupatypeClient, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${client.url}/admin/v1/schedules${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...studioAuthHeaders(client), ...init?.headers },
  })
}

/** The jobs with their next run and last result. A refusal is thrown with its status, never read as no jobs. */
export async function fetchJobs(client: SupatypeClient): Promise<JobListing> {
  const res = await schedulesAdminFetch(client, "")
  if (!res.ok) throw await functionsAdminError(res, "Could not list scheduled jobs")
  return readJson(res, isJobListing)
}

/** Runs one job once, the way the timer does, and returns how the run came out. */
export async function runJobNow(client: SupatypeClient, name: string): Promise<LastRun> {
  const res = await schedulesAdminFetch(client, `/${encodeURIComponent(name)}/run`, { method: "POST" })
  if (!res.ok) throw await functionsAdminError(res, `Could not run ${name}`)
  return (await readJson(res, isShape({ result: isLastRun }))).result
}
