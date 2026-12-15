/**
 * The wire shapes of the static site rebuild routes (`/admin/site-rebuilds` on the project server,
 * `/projects/:ref/site/rebuilds` on a control plane). The CLI and Studio read them from here, and a
 * server that answers something else is refused by name rather than half drawn.
 */
import { isArrayOf, isBoolean, isNumber, isOneOf, isRecordOf, isShape, isString, nullable, optional, type FromShape, type Guard } from "./json.js"

/** Where one rebuild request is. `pending` waits for quiet, `sent` waits for the deploy it asked for. */
export const SITE_REBUILD_STATUSES = ["pending", "sending", "sent", "deployed", "failed", "no_deploy", "superseded"] as const
export type SiteRebuildStatus = (typeof SITE_REBUILD_STATUSES)[number]

/** What opened a row: committed changes, a time-based visibility moment, or someone pressing the button. */
export const SITE_REBUILD_REASONS = ["changes", "scheduled", "manual"] as const
export type SiteRebuildReason = (typeof SITE_REBUILD_REASONS)[number]

/** A status the row will not leave on its own. */
export const SITE_REBUILD_FINAL_STATUSES: readonly SiteRebuildStatus[] = ["deployed", "failed", "no_deploy", "superseded"]

/** Whether a row in `status` is over. */
export function isFinalSiteRebuild(status: SiteRebuildStatus): boolean {
  return SITE_REBUILD_FINAL_STATUSES.includes(status)
}

/** What happened to one model's rows since the last request. Counts only, never a row id or a value. */
export interface SiteRebuildChange {
  insert: number
  update: number
  delete: number
}

/** `Post +3 ~1 -0, Author +1` as `Post +3 ~1, Author +1`: each model's inserts, updates and deletes, a zero left out. Empty when nothing changed. */
export function siteRebuildChangesSummary(changes: Readonly<Record<string, SiteRebuildChange>>): string {
  return Object.entries(changes)
    .map(([model, change]) => {
      const counts = [change.insert > 0 && `+${change.insert}`, change.update > 0 && `~${change.update}`, change.delete > 0 && `-${change.delete}`]
      return [model, ...counts.filter((count): count is string => count !== false)].join(" ")
    })
    .join(", ")
}

const isChange: Guard<SiteRebuildChange> = isShape({ insert: isNumber, update: isNumber, delete: isNumber })

const isSites: Guard<"all" | string[]> = (value): value is "all" | string[] => value === "all" || isArrayOf(isString)(value)

const ROW = {
  id: isString,
  status: isOneOf(SITE_REBUILD_STATUSES),
  reason: isOneOf(SITE_REBUILD_REASONS),
  sites: isSites,
  changes: isRecordOf(isChange),
  scheduled: isNumber,
  firstChangeAt: nullable(isString),
  lastChangeAt: nullable(isString),
  heldUntil: nullable(isString),
  attempts: isNumber,
  sentAt: nullable(isString),
  targetStatus: nullable(isNumber),
  error: nullable(isString),
  deploymentVersion: nullable(isString),
  deployedAt: nullable(isString),
  requestedBy: nullable(isString),
  createdAt: isString,
} as const

/** One rebuild request, as `GET /site/rebuilds` lists it. */
export const isSiteRebuildRow = isShape(ROW)
export type SiteRebuildRow = FromShape<typeof ROW>

/**
 * The target as the server reports it: which kind and where, never a secret. A webhook is its host
 * only, since a build hook URL is itself the secret, and `urlEnv` names the variable the URL is read
 * from when it is not written in the config. `host` is absent while that variable is unset.
 */
export interface SiteRebuildReportedTarget {
  kind: "github" | "webhook" | "supatype"
  repo?: string
  host?: string
  urlEnv?: string
}

const isReportedTarget: Guard<SiteRebuildReportedTarget> = isShape({
  kind: isOneOf(["github", "webhook", "supatype"] as const),
  repo: optional(isString),
  host: optional(isString),
  urlEnv: optional(isString),
})

/** Where a reported target points, in words: the repo, the host, or nothing for Supatype builds. */
export function siteRebuildTargetWhere(target: SiteRebuildReportedTarget): string {
  if (target.kind === "github") return target.repo ?? ""
  if (target.kind === "supatype") return ""
  const fromEnv = target.urlEnv === undefined ? "" : `(from env ${target.urlEnv})`
  return [target.host ?? "", fromEnv].filter((part) => part !== "").join(" ")
}

/** The trigger's own state: its target, the models it watches, whether it is paused, and its hourly limit (0 is none). */
export interface SiteRebuildState {
  target: SiteRebuildReportedTarget | null
  watching: string[]
  paused: boolean
  nextVisibleAt: string | null
  limitPerHour: number
}

const isState: Guard<SiteRebuildState> = isShape({
  target: nullable(isReportedTarget),
  watching: isArrayOf(isString),
  paused: isBoolean,
  nextVisibleAt: nullable(isString),
  limitPerHour: isNumber,
})

/** `GET /site/rebuilds`: the state and the newest rows. */
export interface SiteRebuildListing {
  state: SiteRebuildState
  rebuilds: SiteRebuildRow[]
}

export const isSiteRebuildListing: Guard<SiteRebuildListing> = isShape({ state: isState, rebuilds: isArrayOf(isSiteRebuildRow) })

/** `POST /site/rebuilds/test`: how the target answered a test request. Not stored. */
export interface SiteRebuildTestResult {
  outcome: "delivered" | "final" | "retry"
  status: number | null
}

export const isSiteRebuildTestResult: Guard<SiteRebuildTestResult> = isShape({
  outcome: isOneOf(["delivered", "final", "retry"] as const),
  status: nullable(isNumber),
})

/** `POST /site/rebuilds/resume`. */
export const isSiteRebuildResumed: Guard<{ paused: boolean }> = isShape({ paused: isBoolean })
