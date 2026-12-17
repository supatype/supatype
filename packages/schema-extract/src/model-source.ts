/**
 * A model's `source`: how rows of a table are fed from events or listings of an outside service.
 *
 * Two halves. `assertSourceShape` runs when the schema is extracted and refuses a block with a key
 * it does not know or a required part that is missing, naming the model and the key. `manifestSources`
 * lifts the block into the `sources` map the route manifest carries, keyed by table like `cache`.
 *
 * Kept free of the TypeScript compiler on purpose: the manifest half is run by Cloud too.
 */
import { keptName, isJsonObject, isOneOf } from "@supatype/shared"
import type { SourceDecl, SourceMap, SourceSpec } from "@supatype/types"
import { astModels, objectAt } from "./ast-read.js"

/** The keys a `source` block may hold. Anything else is refused by name rather than dropped. */
const SOURCE_KEYS = [
  "integration",
  "root",
  "id",
  "version",
  "columns",
  "save",
  "remove",
  "map",
  "keep",
  "children",
  "refetch",
  "transform",
  "firstCopy",
  "changes",
] as const
const isSourceKey = isOneOf(SOURCE_KEYS)

type Json = Record<string, unknown>

const isString = (value: unknown): value is string => typeof value === "string" && value.length > 0
const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString)
const isStringMap = (value: unknown): boolean => isJsonObject(value) && Object.values(value).every(isString)

/** The fields each listing `page` style requires besides `style`. */
const PAGE_FIELDS: Record<string, readonly string[]> = {
  "graphql-cursor": ["pageInfo", "variable"],
  "id-cursor": ["param"],
  "link-header": [],
  single: [],
}

const PAGE_STYLES = Object.keys(PAGE_FIELDS)
const LISTING_KEYS = ["firstCopy", "changes"] as const

/**
 * A listing `page` whose shape is not valid: a known style, its required string fields, and no others.
 * `single` is accepted only when `allowSingle` is true (firstCopy); changes listings page with a cursor.
 */
export function listingPageProblem(page: unknown, at: string, model: string, allowSingle: boolean): string | undefined {
  if (!isJsonObject(page)) return `Model "${model}": \`${at}\` is missing or is not the kind of value it needs.`
  const style = page["style"]
  if (!isString(style)) return `Model "${model}": \`${at}.style\` is missing or is not the kind of value it needs.`
  const styles = allowSingle ? PAGE_STYLES : PAGE_STYLES.filter((name) => name !== "single")
  if (style === "single" && !allowSingle) {
    return `Model "${model}": \`${at}.style\` cannot be "single" on changes; use ${styles.map((name) => `"${name}"`).join(", ")}.`
  }
  const fields = PAGE_FIELDS[style]
  if (fields === undefined) {
    return `Model "${model}": \`${at}.style\` must be one of ${styles.map((name) => `"${name}"`).join(", ")}.`
  }
  const allowed = ["style", ...fields]
  const extra = Object.keys(page).find((field) => !allowed.includes(field))
  if (extra !== undefined) return `Model "${model}": \`${at}.${extra}\` is not a setting for style "${style}". The settings are: ${allowed.join(", ")}.`
  const missing = fields.find((field) => !isString(page[field]))
  return missing === undefined ? undefined : `Model "${model}": \`${at}.${missing}\` is missing or is not the kind of value it needs.`
}

/** The required parts of a block and whether each is well formed, in the order they are reported. */
function requiredParts(source: Json): Array<[string, boolean]> {
  const columns = source["columns"]
  return [
    ["integration", isString(source["integration"])],
    ["id", isString(source["id"])],
    ["columns", isJsonObject(columns)],
    ["columns.id", isJsonObject(columns) && isString(columns["id"])],
    ["save", isStringList(source["save"])],
    ["remove", isStringList(source["remove"])],
    ["map", isStringMap(source["map"])],
  ]
}

/** The optional parts that, when written, must be a string; `version` is a bare path or an object. */
function optionalStrings(source: Json): Array<[string, boolean]> {
  const strings = ["root", "keep", "transform"].map((key): [string, boolean] => [key, source[key] === undefined || isString(source[key])])
  const version = source["version"]
  return [...strings, ["version", version === undefined || isString(version) || isJsonObject(version)]]
}

/** True when `value` has every part a source needs, each well formed: the shape {@link SourceDecl} promises. */
function isSourceDecl(value: unknown): value is SourceDecl {
  return isJsonObject(value) && [...requiredParts(value), ...optionalStrings(value)].every(([, ok]) => ok)
}

/**
 * Refuse a `source` block that cannot work, naming the model and the key. `source` is what the
 * extractor read of the block as written, so a part it could not read has already been refused.
 */
export function assertSourceShape(source: unknown, model: string): Json {
  if (!isJsonObject(source)) throw new Error(`Model "${model}": \`source\` must be an object.`)
  for (const key of Object.keys(source)) {
    if (!isSourceKey(key)) {
      throw new Error(`Model "${model}": \`source.${key}\` is not a setting of \`source\`. The settings are: ${SOURCE_KEYS.join(", ")}.`)
    }
  }
  for (const [key, ok] of [...requiredParts(source), ...optionalStrings(source)]) {
    if (!ok) throw new Error(`Model "${model}": \`source.${key}\` is missing or is not the kind of value it needs.`)
  }
  for (const key of LISTING_KEYS) {
    const listing = source[key]
    if (listing === undefined) continue
    if (!isJsonObject(listing)) throw new Error(`Model "${model}": \`source.${key}\` is missing or is not the kind of value it needs.`)
    const problem = listingPageProblem(listing["page"], `source.${key}.page`, model, key === "firstCopy")
    if (problem !== undefined) throw new Error(problem)
  }
  return source
}

/** One model's declaration as the manifest carries it: the model's name added, a bare `version` path made `{ path }`. */
function toSpec(model: string, declared: SourceDecl): SourceSpec {
  const { version, ...rest } = declared
  return { ...rest, model, ...(version !== undefined && { version: typeof version === "string" ? { path: version } : version }) }
}

/**
 * Every model's `source`, keyed by table name as Postgres keeps it. A model with none is absent.
 * Read from `annotations.platform.source`, which the schema engine drops on its way to the server,
 * the reason the declaration travels as a manifest map and not inside the AST.
 */
export function manifestSources(ast: unknown): SourceMap {
  const out: SourceMap = {}
  for (const model of astModels(ast)) {
    const table = objectAt(model, "annotations", "db")?.["tableName"]
    const declared = objectAt(model, "annotations", "platform", "source")
    const name = model["name"]
    if (typeof table !== "string" || table.length === 0 || !isSourceDecl(declared)) continue
    out[keptName(table)] = toSpec(typeof name === "string" ? name : table, declared)
  }
  return out
}
