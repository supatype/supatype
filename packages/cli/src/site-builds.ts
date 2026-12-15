/**
 * `supatype site rebuild | rebuilds` for the Supatype target: starting a Cloud build and reading its
 * status from the project's `/projects/:ref/site/builds` route.
 */
import {
  isFinalSiteBuild,
  isOneOf,
  isShape,
  isSiteBuildListAnswer,
  isString,
  nullable,
  optional,
  SITE_BUILD_STATUSES,
  type FromShape,
  type SiteBuildRow,
} from "@supatype/shared"
import type { DeployTarget } from "./resolve-target.js"
import type { WaitClock } from "./site-rebuilds.js"
import { targetFetch } from "./target-client.js"
import { targetRequest, type TargetCall } from "./target-request.js"

const BASE = "/site/builds"

/** How often `--wait` asks, and the longest it waits: a Cloud build's 20 minute timeout plus slack. */
export const SITE_BUILD_WAIT_POLL_MS = 5_000
export const SITE_BUILD_WAIT_LIMIT_MS = 25 * 60_000
const BUILD_LIST_LIMIT = 100

const BUILD_START = {
  id: optional(isString),
  buildId: optional(isString),
  status: isOneOf(SITE_BUILD_STATUSES),
  trigger: optional(isString),
  sourceSha256: optional(isString),
  createdAt: optional(isString),
  startedAt: optional(nullable(isString)),
  finishedAt: optional(nullable(isString)),
} as const

const isBuildStart = isShape(BUILD_START)
type BuildStart = FromShape<typeof BUILD_START>

function call<T>(target: DeployTarget, request: TargetCall, guard: (value: unknown) => value is T): Promise<T> {
  return targetFetch(target.apiBaseUrl, target.apiPrefix, targetRequest(target, request), guard)
}

function startRow(start: BuildStart): SiteBuildRow {
  const id = start.id ?? start.buildId
  if (id === undefined) throw new Error("The site build answer did not name a build id.")
  return {
    id,
    status: start.status,
    ...(start.trigger !== undefined && { trigger: start.trigger }),
    ...(start.sourceSha256 !== undefined && { sourceSha256: start.sourceSha256 }),
    ...(start.createdAt !== undefined && { createdAt: start.createdAt }),
    ...(start.startedAt !== undefined && { startedAt: start.startedAt }),
    ...(start.finishedAt !== undefined && { finishedAt: start.finishedAt }),
  }
}

/** The newest Cloud site builds for the target environment. */
export async function listSiteBuilds(target: DeployTarget, limit: number): Promise<SiteBuildRow[]> {
  const answer = await call(target, { method: "GET", subpath: `${BASE}?limit=${limit}` }, isSiteBuildListAnswer)
  return Array.isArray(answer) ? answer : answer.builds
}

/** Ask Cloud to start a build, optionally of a specific stored source hash. */
export async function requestSiteBuild(target: DeployTarget, sourceSha256?: string): Promise<SiteBuildRow> {
  const body = sourceSha256 !== undefined ? { sourceSha256 } : {}
  const start = await call(target, { method: "POST", subpath: BASE, body }, isBuildStart)
  return startRow(start)
}

async function findBuild(target: DeployTarget, id: string): Promise<SiteBuildRow> {
  const rows = await listSiteBuilds(target, BUILD_LIST_LIMIT)
  const row = rows.find((candidate) => candidate.id === id)
  if (row === undefined) throw new Error(`Build ${id} was not found in the newest site builds.`)
  return row
}

const realClock: WaitClock = { now: () => Date.now(), sleep: (ms) => new Promise((done) => setTimeout(done, ms)) }

/** Poll `id` until it reaches a final build status or `limitMs` passes first. */
export async function waitForSiteBuild(
  target: DeployTarget,
  id: string,
  onChange: (row: SiteBuildRow) => void,
  clock: WaitClock = realClock,
  limitMs: number = SITE_BUILD_WAIT_LIMIT_MS,
): Promise<SiteBuildRow> {
  const stopAt = clock.now() + limitMs
  let row = await findBuild(target, id)
  let seen = ""
  for (;;) {
    if (row.status !== seen) onChange(row)
    seen = row.status
    if (isFinalSiteBuild(row.status) || clock.now() >= stopAt) return row
    await clock.sleep(SITE_BUILD_WAIT_POLL_MS)
    row = await findBuild(target, id)
  }
}
