import { isArrayOf, isJsonObject, isRecordOf, isShape, isString, optional, type Guard } from "@supatype/shared"
import { badRequest } from "./http.js"
import { setManifestKey } from "./manifest.js"

/**
 * The two content rebuild keys a hooks deploy body carries beside the maps:
 *
 *   `site_rebuild`        table to `{ model, sites, visibleAt? }`, the models that rebuild the site
 *   `site_rebuild_target` where the rebuild goes: GitHub, a webhook or Supatype, with secret NAMES only.
 *                         A webhook's `url` is a string, or `{ env: NAME }` when the address is itself the secret
 *
 * Both go into the manifest as sent. Absent leaves the manifest as it is; an empty `site_rebuild`
 * or an empty `site_rebuild_target`, the `{}` the CLI sends for no target, removes the key. A null
 * target is refused, as the shared deploy map check (`DEPLOY_MAPS`) refuses it. A target carrying a secret value instead of an
 * `{ env }` reference is refused, so a token can never be written into the manifest.
 */

export type SiteRebuildMap = Record<string, { model: string; sites: "all" | string[]; visibleAt?: string | undefined }>

const isSites = (value: unknown): value is "all" | string[] => value === "all" || isArrayOf(isString)(value)
const isSiteRebuildMap: Guard<SiteRebuildMap> = isRecordOf(isShape({ model: isString, sites: isSites, visibleAt: optional(isString) }))

const isEnvReference = isShape({ env: isString })
const isGithubTarget = isShape({ kind: (v: unknown): v is "github" => v === "github", repo: isString, event: optional(isString), token: isEnvReference })
/** A variable name, as Cloud and the server read it: capitals, digits and underscores. */
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,63}$/
/** A webhook's address, or the name of the variable that holds it when the address is itself the secret (a build hook URL). */
const isWebhookUrl = (value: unknown): value is string | { env: string } =>
  isString(value) || (isEnvReference(value) && ENV_NAME.test(value.env))
const isWebhookTarget = isShape({ kind: (v: unknown): v is "webhook" => v === "webhook", url: isWebhookUrl, secret: isEnvReference })
const isSupatypeTarget = (value: unknown): value is { kind: "supatype" } =>
  isJsonObject(value) && Object.keys(value).length === 1 && value["kind"] === "supatype"

/** The target as sent, or null to remove it (sent as the empty map the CLI sends); a 400 for anything that is not a target. */
function checkedTarget(value: unknown): Record<string, unknown> | null {
  if (isJsonObject(value) && Object.keys(value).length === 0) return null
  if (isGithubTarget(value) && /^[\w.-]+\/[\w.-]+$/.test(value.repo)) return value
  if (isWebhookTarget(value)) return value
  if (isSupatypeTarget(value)) return value
  throw badRequest(
    "site_rebuild_target must be {} for no target, { kind: github, repo: owner/name, event?, token: { env } }, { kind: webhook, url or url: { env }, secret: { env } } or { kind: supatype }; a secret is sent by name only",
  )
}

/** What a deploy body asked for, each key undefined when it was not sent. */
export interface SiteRebuildKeys {
  map?: SiteRebuildMap
  target?: Record<string, unknown> | null
}

/** The rebuild keys of `body`, checked; a bad one is a 400 that names it. */
export function checkedSiteRebuildKeys(body: unknown): SiteRebuildKeys {
  if (!isJsonObject(body)) return {}
  const keys: SiteRebuildKeys = {}
  const map = body["site_rebuild"]
  if (map !== undefined) {
    if (!isSiteRebuildMap(map)) throw badRequest("site_rebuild must be table to { model, sites: \"all\" or a list of names, visibleAt? }")
    keys.map = map
  }
  if (body["site_rebuild_target"] !== undefined) keys.target = checkedTarget(body["site_rebuild_target"])
  return keys
}

/** Write the checked keys into `manifest`; true when it changed. */
export function applySiteRebuildKeys(manifest: Record<string, unknown>, keys: SiteRebuildKeys): boolean {
  const mapChanged = keys.map !== undefined && setManifestKey(manifest, "site_rebuild", keys.map)
  if (keys.target === undefined) return mapChanged
  if (JSON.stringify(keys.target) === JSON.stringify(manifest["site_rebuild_target"] ?? null)) return mapChanged
  if (keys.target === null) delete manifest["site_rebuild_target"]
  else manifest["site_rebuild_target"] = keys.target
  return true
}
