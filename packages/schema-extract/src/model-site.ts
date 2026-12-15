/**
 * A model's `site` declaration: whether a committed change to it rebuilds the project's static sites,
 * and the column that makes a row visible by time.
 *
 * The server reads the declaration from the manifest key `site_rebuild`, keyed by **table** as
 * Postgres keeps the name, and nothing else: a model absent from the map never rebuilds a site. So a
 * declaration the reader cannot read, or one the server cannot honour yet, fails the push naming the
 * model. Dropping it would leave the author sure the site follows a model that it does not follow.
 *
 * Like `cache`, the declaration also rides `annotations.platform.site` in the AST, and reaches the
 * server through the manifest because the engine drops platform keys it does not know.
 */
import { columnFieldsOf, keptName, type ManifestSiteRebuildTarget, type SiteRebuildMap, type SiteRebuildTargetMap } from "@supatype/shared"
import { envReferenceName } from "@supatype/types"
import { astModels, objectAt } from "./ast-read.js"
import type { ModelSiteAst } from "./schema-ast-v2.js"

/** The settings a `site` block may carry. Any other key is refused. */
export const SITE_KEYS = ["rebuild", "visibleAt"] as const

/** The field kinds that hold a moment in time, so the server can ask for the next future one. */
export const VISIBLE_AT_KINDS: readonly string[] = ["datetime", "timestamp", "date"]

/** What the extractor read of a `site` block, before it is checked: any part may be missing or unreadable. */
export interface ParsedModelSite {
  rebuild?: true | string[]
  visibleAt?: string
  /** Keys written but not readable (not `true`, a tuple of string literals, or a string literal). */
  unreadable?: string[]
  /** Keys written that are not settings of a `site` block. */
  unknown?: string[]
}

/** What the checks need of the model. */
export interface SiteModelFacts {
  name: string
  fields: Record<string, Record<string, unknown>>
  options: Record<string, unknown>
}

/**
 * Said when a site list is written before a project can have several sites. The form is in the type
 * so it can be written later without changing it; until then it means nothing, and accepting it
 * would hide a typo.
 */
export const SITE_LIST_REFUSAL = "site names arrive with multi-site; until then use `rebuild: true`"

function refuseUnreadable(model: string, parsed: ParsedModelSite): void {
  const unknown = parsed.unknown?.[0]
  if (unknown !== undefined) {
    throw new Error(`Model "${model}": \`site.${unknown}\` is not a setting of \`site\`. The settings are ${SITE_KEYS.join(", ")}.`)
  }
  const unreadable = parsed.unreadable?.[0]
  if (unreadable === undefined) return
  if (unreadable === "site") {
    throw new Error(`Model "${model}": \`site\` could not be read; it must be an object type such as { rebuild: true; visibleAt: "published_at" }.`)
  }
  const wanted = unreadable === "rebuild" ? 'true, or a tuple of site names such as ["blog"]' : 'a field name written as a string literal, such as "published_at"'
  throw new Error(`Model "${model}": \`site.${unreadable}\` could not be read; it must be ${wanted}.`)
}

function refuseRebuild(model: string, parsed: ParsedModelSite): void {
  if (parsed.rebuild === undefined) {
    throw new Error(`Model "${model}": \`site\` needs \`rebuild: true\`. Without it the block rebuilds nothing; remove the block if that is the intent.`)
  }
  if (parsed.rebuild !== true && parsed.rebuild.length === 0) {
    throw new Error(`Model "${model}": \`site.rebuild\` is an empty list, which rebuilds no site. Use \`true\`, or remove the \`site\` block.`)
  }
  if (parsed.rebuild !== true) {
    throw new Error(`Model "${model}": \`site.rebuild\` names sites (${parsed.rebuild.join(", ")}), but ${SITE_LIST_REFUSAL}.`)
  }
}

function refuseVisibleAt(model: SiteModelFacts, visibleAt: string | undefined): void {
  if (visibleAt === undefined) return
  const column = columnFieldsOf({ fields: model.fields, options: model.options })[visibleAt]
  if (column === undefined) {
    throw new Error(`Model "${model.name}": \`site.visibleAt\` names "${visibleAt}", which is not a column of the model.`)
  }
  const kind = column["kind"]
  if (typeof kind !== "string" || !VISIBLE_AT_KINDS.includes(kind)) {
    throw new Error(
      `Model "${model.name}": \`site.visibleAt\` names "${visibleAt}", which is ${typeof kind === "string" ? `a ${kind}` : "not a date or timestamp"} field. ` +
        "It must be a date or timestamp field: the server reads its next future value to know when to rebuild.",
    )
  }
}

/**
 * Check a parsed `site` block and return what the AST carries. Absent when the model wrote none.
 * Refuses, naming the model: a setting it cannot read, an empty list, a list of site names (Q3), and
 * a `visibleAt` that is not a date or timestamp field of the model.
 */
export function assertSiteIsServable(parsed: ParsedModelSite | undefined, model: SiteModelFacts): ModelSiteAst | undefined {
  if (parsed === undefined) return undefined
  refuseUnreadable(model.name, parsed)
  refuseRebuild(model.name, parsed)
  refuseVisibleAt(model, parsed.visibleAt)
  return { rebuild: true, ...(parsed.visibleAt !== undefined && { visibleAt: parsed.visibleAt }) }
}

/**
 * Every model's site declaration, keyed by table name. A model that declared nothing is absent, so
 * the server never rebuilds a site for it.
 */
export function manifestSiteRebuild(ast: unknown): SiteRebuildMap {
  const out: SiteRebuildMap = {}
  for (const model of astModels(ast)) {
    const table = objectAt(model, "annotations", "db")?.["tableName"]
    const site = objectAt(model, "annotations", "platform", "site")
    const name = model["name"]
    if (typeof table !== "string" || table.length === 0 || site === undefined || typeof name !== "string") continue
    const rebuild = site["rebuild"]
    const sites = rebuild === true ? "all" : Array.isArray(rebuild) ? rebuild.filter((item): item is string => typeof item === "string") : undefined
    if (sites === undefined || sites.length === 0) continue
    const visibleAt = site["visibleAt"]
    out[keptName(table)] = { model: name, sites, ...(typeof visibleAt === "string" && { visibleAt }) }
  }
  return out
}

/** `build.rebuild.target` in the project config. Secrets are `env("NAME")` references, never values. */
export type SiteRebuildTargetConfig =
  | {
      kind: "github"
      /** owner/name */
      repo: string
      /** The `repository_dispatch` event type. Default `supatype-content`. */
      event?: string
      /** A fine-grained token with Contents: read and write on the repository. */
      token: string
    }
  | {
      kind: "webhook"
      /** An https URL, or `env("NAME")` when the URL is itself the secret, as a build hook URL is. */
      url: string
      /** The Standard Webhooks secret, `whsec_<base64>`. */
      secret: string
    }
  | { kind: "supatype" }

/** The slice of the project config the rebuild target is read from. */
export interface SiteRebuildConfigInput {
  build?: { rebuild?: { target?: SiteRebuildTargetConfig | undefined } | undefined } | undefined
}

function secretName(reference: string): { env: string } {
  const env = envReferenceName(reference)
  // The config's own checks refuse this before the manifest is written.
  if (env === undefined) throw new Error(`build.rebuild.target holds a value where env("NAME") is required: ${JSON.stringify(reference)}`)
  return { env }
}

/** A literal address as it is, or the name of the variable that holds it. */
function webhookUrl(url: string): string | { env: string } {
  return envReferenceName(url) === undefined ? url : secretName(url)
}

/**
 * The manifest's `site_rebuild_target` for `config`: the target with each secret as the name of its
 * environment variable. Empty when the config has no target, so the key is removed. No secret value
 * is ever read here, so none can be sent.
 */
export function manifestSiteRebuildTarget(config: SiteRebuildConfigInput): SiteRebuildTargetMap {
  const target = config.build?.rebuild?.target
  return target === undefined ? {} : manifestTarget(target)
}

function manifestTarget(target: SiteRebuildTargetConfig): ManifestSiteRebuildTarget {
  if (target.kind === "github") {
    return { kind: "github", repo: target.repo, ...(target.event !== undefined && { event: target.event }), token: secretName(target.token) }
  }
  if (target.kind === "supatype") return { kind: "supatype" }
  return { kind: "webhook", url: webhookUrl(target.url), secret: secretName(target.secret) }
}
