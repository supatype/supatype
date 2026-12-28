import type { SupatypeClient } from "@supatype/client"
import { isArrayOf, isBoolean, isNumber, isOneOf, isShape, isString, nullable, optional, readJson, type Guard } from "./json.js"
import { adminFetch, functionsAdminError } from "./functions-admin.js"

/** What a run came to. `skipped` is a run not made because the job's previous run was still going. */
export const RUN_OUTCOMES = ["ok", "rejected", "unavailable", "error", "skipped"] as const
export type RunOutcome = (typeof RUN_OUTCOMES)[number]

/** One job's latest result. */
export interface LastRun {
  outcome: RunOutcome
  status?: number | undefined
  reason?: string | undefined
  trigger: "timer" | "manual"
  at: string
  durationMs: number
}

/** Run outcomes plus the in-progress state stored while a function is still answering. */
export const RUN_STATUSES = ["running", ...RUN_OUTCOMES] as const
export type RunStatus = (typeof RUN_STATUSES)[number]

/** One stored job run as the history API returns it. */
export interface RunRecord {
  id: number
  jobName: string
  trigger: "timer" | "manual" | "queue"
  status: RunStatus
  startedAt: string
  finishedAt: string | null
  durationMs: number
  httpStatus?: number | undefined
  error?: string | undefined
  /** What a queue handler run did with its batch; null on a timed job's run. */
  detail?: RunDetail | null | undefined
}

/** Every message id of the batch, and how many of them were acked, retried and dead-lettered. */
export interface RunDetail {
  ids: string[]
  acked: number
  retried: number
  dead: number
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

const isRunDetail: Guard<RunDetail> = isShape({ ids: isArrayOf(isString), acked: isNumber, retried: isNumber, dead: isNumber })

const isRunRecord: Guard<RunRecord> = isShape({
  id: isNumber,
  jobName: isString,
  trigger: isOneOf(["timer", "manual", "queue"] as const),
  status: isOneOf(RUN_STATUSES),
  startedAt: isString,
  finishedAt: nullable(isString),
  durationMs: isNumber,
  httpStatus: optional(isNumber),
  error: optional(isString),
  detail: optional(nullable(isRunDetail)),
})

/**
 * A request to the timed jobs admin API, at `/admin/v1/schedules` beside the functions admin API and
 * reached the same way: as the signed-in user through Studio's proxy, on self-host and on Cloud.
 */
export function schedulesAdminFetch(client: SupatypeClient, path: string, init?: RequestInit): Promise<Response> {
  return adminFetch(client, "/admin/v1/schedules", path, init)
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

/** One page of a job's stored run history, newest first. */
export async function fetchRuns(client: SupatypeClient, name: string, limit = 50, before?: number): Promise<RunRecord[]> {
  const query = before === undefined ? `?limit=${limit}` : `?limit=${limit}&before=${before}`
  const res = await schedulesAdminFetch(client, `/${encodeURIComponent(name)}/runs${query}`)
  if (!res.ok) throw await functionsAdminError(res, `Could not load run history for ${name}`)
  return (await readJson(res, isShape({ runs: isArrayOf(isRunRecord) }))).runs
}
