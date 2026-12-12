/**
 * What a model's `versions` declaration resolves to, read from the extracted schema AST. Shared so
 * the CLI and anything that holds only a stored AST agree on which models keep drafts or versions.
 */
import { objectAt } from "./ast-read.js"
import { isJsonObject } from "./json.js"
import type { VersionLabels } from "./manifest-maps.js"

/** Versions kept per record when the model states no retention. */
export const DEFAULT_VERSIONS_KEPT = 20

/** What a model's `versions` declaration resolves to. */
export type VersionsOptions = {
  /** Editing writes a draft version rather than the live row. */
  drafts: boolean
  /** Versions kept per record, oldest pruned beyond it. */
  keep: number
  /** Relation fields whose rows are part of each version. Absent when the version holds the record alone. */
  include?: string[]
  /** `"semver"` when each version carries a major, minor and patch number. */
  labels?: VersionLabels
}

/**
 * Normalise a `versions` value from the AST.
 *
 * `true` is shorthand for `{ drafts: true }` with the default retention, and a non-positive or
 * unparseable `keep` falls back to the default rather than to "keep nothing": pruning to zero would
 * delete the draft the author is editing.
 */
export function resolveVersionsOptions(raw: unknown): VersionsOptions | undefined {
  if (raw === true) return { drafts: true, keep: DEFAULT_VERSIONS_KEPT }
  if (!isJsonObject(raw)) return undefined
  const { keep: declared, drafts } = raw
  const keep =
    typeof declared === "number" && Number.isFinite(declared) && declared >= 1
      ? Math.floor(declared)
      : DEFAULT_VERSIONS_KEPT
  const include = Array.isArray(raw["include"]) ? raw["include"].filter((name): name is string => typeof name === "string") : []
  return {
    drafts: drafts !== false,
    keep,
    ...(include.length > 0 && { include }),
    ...(raw["labels"] === "semver" && { labels: "semver" as const }),
  }
}

/**
 * Whether `model` keeps drafts: it declares `versions` without `drafts: false`. Where the client
 * routes an insert or an update through the publishing functions, and where `update` takes
 * `{ publish: true }`.
 */
export function keepsDrafts(model: unknown): boolean {
  return resolveVersionsOptions(objectAt(model, "options")?.["versions"])?.drafts === true
}
