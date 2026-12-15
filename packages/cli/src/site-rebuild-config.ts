/**
 * `build.rebuild.target` in `supatype.config.ts`: where the project's server sends a request when
 * content changes, so the user's CI rebuilds the static site. Which models trigger it is the
 * models' say (`site` in `ModelMeta`); this says only where the request goes.
 *
 * The secret is always an `env("NAME")` reference. The config is committed, so a value written here
 * is refused, and a push sends the name of the variable, never what it holds.
 */
import { isJsonObject } from "@supatype/shared"
import { envReferenceName } from "@supatype/types"

import { manifestSiteRebuild, type SiteRebuildConfigInput, type SiteRebuildTargetConfig } from "@supatype/schema-extract/model-site"

export type { SiteRebuildTargetConfig as SiteRebuildTarget }

/** The event a GitHub target dispatches when it names none. */
export const DEFAULT_SITE_REBUILD_EVENT = "supatype-content"

const GITHUB_KEYS = ["kind", "repo", "event", "token"] as const
const WEBHOOK_KEYS = ["kind", "url", "secret"] as const
const SUPATYPE_KEYS = ["kind"] as const
const TARGET_KINDS = '"github", "webhook" or "supatype"'
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/
const EVENT = /^[A-Za-z0-9._-]{1,100}$/

function refuseUnknownKeys(target: Record<string, unknown>, allowed: readonly string[], where: string): void {
  const unknown = Object.keys(target).find((key) => !allowed.includes(key))
  if (unknown !== undefined) throw new Error(`${where}.${unknown} is not a setting (${allowed.join(", ")})`)
}

function checkSecret(value: unknown, where: string, setting: string): void {
  if (isEnvReference(value)) return
  throw new Error(
    `${where}.${setting} must name an environment variable, not hold the secret: ${setting}: env("SITE_${setting.toUpperCase()}"), ` +
      "with the value in .env. The config is committed.",
  )
}

function checkGithub(target: Record<string, unknown>, where: string): void {
  refuseUnknownKeys(target, GITHUB_KEYS, where)
  if (typeof target["repo"] !== "string" || !REPO.test(target["repo"])) {
    throw new Error(`${where}.repo must be "owner/name", got ${JSON.stringify(target["repo"])}`)
  }
  const event = target["event"]
  if (event !== undefined && (typeof event !== "string" || !EVENT.test(event))) {
    throw new Error(`${where}.event must be a name of letters, digits, ".", "_" and "-" (default "${DEFAULT_SITE_REBUILD_EVENT}"), got ${JSON.stringify(event)}`)
  }
  checkSecret(target["token"], where, "token")
}

function checkWebhook(target: Record<string, unknown>, where: string): void {
  refuseUnknownKeys(target, WEBHOOK_KEYS, where)
  const url = target["url"]
  if (!isEnvReference(url) && !isHttpsUrl(url)) {
    // The refusal never quotes the value: a build hook URL is a secret, and this message reaches logs.
    throw new Error(`${where}.url must be an absolute https URL or env("NAME") (a build hook URL belongs in .env as env("NAME"))`)
  }
  checkSecret(target["secret"], where, "secret")
}

function checkSupatype(target: Record<string, unknown>, where: string): void {
  refuseUnknownKeys(target, SUPATYPE_KEYS, where)
}

function isEnvReference(value: unknown): boolean {
  return typeof value === "string" && envReferenceName(value) !== undefined
}

function isHttpsUrl(value: unknown): boolean {
  if (typeof value !== "string") return false
  try {
    return new URL(value).protocol === "https:"
  } catch {
    return false
  }
}

/** The checks for `build.rebuild`, refused when the config is read. */
export function validateSiteRebuild(cfg: Readonly<Record<string, unknown>>, filename: string): void {
  const build = cfg["build"]
  const rebuild = isJsonObject(build) ? build["rebuild"] : undefined
  if (rebuild === undefined) return
  const where = `${filename}: build.rebuild`
  if (!isJsonObject(rebuild)) throw new Error(`${where} must be an object, as in { target: { kind: "github", repo: "acme/site", token: env("SITE_TOKEN") } }`)
  refuseUnknownKeys(rebuild, ["target"], where)
  const target = rebuild["target"]
  if (target === undefined) return
  if (!isJsonObject(target)) throw new Error(`${where}.target must be an object with a kind of ${TARGET_KINDS}`)
  if (target["kind"] === "github") checkGithub(target, `${where}.target`)
  else if (target["kind"] === "webhook") checkWebhook(target, `${where}.target`)
  else if (target["kind"] === "supatype") checkSupatype(target, `${where}.target`)
  else throw new Error(`${where}.target.kind must be ${TARGET_KINDS}, got ${JSON.stringify(target["kind"])}`)
}

/**
 * The environment variables the target's secret names, so a push sends them with the integration
 * secrets and the compose file passes them to the server. Empty with no target.
 */
export function siteRebuildSecretNames(config: { build?: { rebuild?: { target?: SiteRebuildTargetConfig | undefined } | undefined } | undefined }): string[] {
  const target = config.build?.rebuild?.target
  if (target === undefined) return []
  const references = target.kind === "github" ? [target.token] : target.kind === "webhook" ? [target.secret, target.url] : []
  return references.flatMap((reference) => {
    const name = envReferenceName(reference)
    return name === undefined ? [] : [name]
  })
}

/** What `supatype doctor` says about content rebuilds: where they are wired and where they are not. */
export interface SiteRebuildReport {
  /** The models that declare `site`, by name. */
  models: string[]
  /** Whether `build.rebuild.target` is set. */
  hasTarget: boolean
  /** The target's kind, when it is set. */
  targetKind?: SiteRebuildTargetConfig["kind"]
  /** The variable a webhook's URL is read from, when it is not written in the config. */
  urlEnv?: string
  /** The variables the target names that have no value here, so a push cannot send them to the stack. */
  unset: string[]
}

/** The report for a schema, config and environment; read from local files only, so it is the same with the stack down. */
export function siteRebuildReport(ast: unknown, config: SiteRebuildConfigInput, environment?: Readonly<Record<string, string | undefined>>): SiteRebuildReport {
  const models = Object.values(manifestSiteRebuild(ast)).map((entry) => entry.model).sort()
  const target = config.build?.rebuild?.target
  const urlName = target?.kind === "webhook" ? envReferenceName(target.url) : undefined
  const unset = environment === undefined ? [] : siteRebuildSecretNames(config).filter((name) => (environment[name] ?? "") === "")
  return {
    models,
    hasTarget: target !== undefined,
    ...(target !== undefined && { targetKind: target.kind }),
    ...(urlName !== undefined && { urlEnv: urlName }),
    unset,
  }
}

/**
 * The lines to print, or none when the project uses neither half. A model that declares `site` with no
 * target rebuilds nothing, and a target with no model never fires: nothing fails either way, so doctor says so.
 */
export function siteRebuildLines(report: SiteRebuildReport): string[] {
  if (report.models.length === 0 && !report.hasTarget) return []
  const lines = ["\nSite rebuilds:\n"]
  if (report.models.length > 0) lines.push(`  • Models that rebuild the site: ${report.models.join(", ")}`)
  if (report.models.length > 0 && !report.hasTarget) {
    lines.push("  ✗ No build target is set, so these changes rebuild nothing. Add build.rebuild.target to supatype.config.ts, then push.")
  }
  if (report.models.length === 0) lines.push("  ✗ A build target is set but no model declares `site: { rebuild: true }`, so nothing triggers it.")
  if (report.urlEnv !== undefined) lines.push(`  • The target's URL is read from ${report.urlEnv}, so it stays out of the config`)
  for (const name of report.unset) lines.push(`  ✗ ${name} is not set in .env or the shell, so a push cannot give it to the stack.`)
  if (report.targetKind === "supatype") {
    lines.push("  • Supatype builds run from the stored site source. Upload it with: supatype site source push")
    lines.push("  • Start a build with: supatype site rebuild --wait")
  } else if (report.hasTarget) {
    lines.push("  • Check the target with: supatype site rebuild test")
  }
  return lines
}
