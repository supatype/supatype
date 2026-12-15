/**
 * The wire shapes of the Supatype Cloud site build routes (`/projects/:ref/site/builds`). The CLI
 * and Studio read them from here, and a server that answers something else is refused by name.
 */
import { isArrayOf, isNumber, isOneOf, isShape, isString, nullable, optional, type FromShape, type Guard } from "./json.js"

/** Where one Cloud build is in the build state machine. */
export const SITE_BUILD_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled", "superseded"] as const
export type SiteBuildStatus = (typeof SITE_BUILD_STATUSES)[number]

/** A status the build will not leave on its own. */
export const SITE_BUILD_FINAL_STATUSES: readonly SiteBuildStatus[] = ["succeeded", "failed", "cancelled", "superseded"]

/** Whether a build in `status` is over. */
export function isFinalSiteBuild(status: SiteBuildStatus): boolean {
  return SITE_BUILD_FINAL_STATUSES.includes(status)
}

const ROW = {
  id: isString,
  status: isOneOf(SITE_BUILD_STATUSES),
  trigger: optional(isString),
  sourceSha256: optional(isString),
  createdAt: optional(isString),
  startedAt: optional(nullable(isString)),
  finishedAt: optional(nullable(isString)),
  durationSeconds: optional(nullable(isNumber)),
  exitCode: optional(nullable(isNumber)),
  log: optional(nullable(isString)),
  deploymentVersion: optional(nullable(isString)),
  error: optional(nullable(isString)),
} as const

/** One build row, as the builds route lists it. */
export const isSiteBuildRow = isShape(ROW)
export type SiteBuildRow = FromShape<typeof ROW>

/** `GET /projects/:ref/site/builds`: a list of builds, or an object holding `builds`. */
export type SiteBuildListAnswer = SiteBuildRow[] | { builds: SiteBuildRow[] }

const isBuildsObject = isShape({ builds: isArrayOf(isSiteBuildRow) })

export const isSiteBuildListAnswer: Guard<SiteBuildListAnswer> = (value): value is SiteBuildListAnswer =>
  isArrayOf(isSiteBuildRow)(value) || isBuildsObject(value)
