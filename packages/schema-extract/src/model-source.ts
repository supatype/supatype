/**
 * A model's `source`: how rows of a table are fed from events or listings of an outside service.
 *
 * Two halves. `assertSourceShape` runs when the schema is extracted and refuses a block with a key
 * it does not know or a required part that is missing, naming the model and the key. `manifestSources`
 * lifts the block into the `sources` map the route manifest carries, keyed by table like `cache`.
 *
 * Kept free of the TypeScript compiler on purpose: the manifest half is run by Cloud too.
 */
import { keptName, isJsonObject } from "@supatype/shared"
import type { SourceMap, SourceSpec } from "@supatype/types"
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

type Json = Record<string, unknown>

const isString = (value: unknown): value is string => typeof value === "string" && value.length > 0
const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString)
const isStringMap = (value: unknown): boolean => isJsonObject(value) && Object.values(value).every(isString)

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

/** The optional parts that, when written, must be a string. */
function optionalStrings(source: Json): Array<[string, boolean]> {
  return ["root", "keep", "transform"].map((key): [string, boolean] => [key, source[key] === undefined || isString(source[key])])
}

/**
 * Refuse a `source` block that cannot work, naming the model and the key. `source` is what the
 * extractor read of the block as written, so a part it could not read has already been refused.
 */
export function assertSourceShape(source: unknown, model: string): Json {
  if (!isJsonObject(source)) throw new Error(`Model "${model}": \`source\` must be an object.`)
  for (const key of Object.keys(source)) {
    if (!(SOURCE_KEYS as readonly string[]).includes(key)) {
      throw new Error(`Model "${model}": \`source.${key}\` is not a setting of \`source\`. The settings are: ${SOURCE_KEYS.join(", ")}.`)
    }
  }
  for (const [key, ok] of [...requiredParts(source), ...optionalStrings(source)]) {
    if (!ok) throw new Error(`Model "${model}": \`source.${key}\` is missing or is not the kind of value it needs.`)
  }
  return source
}

/** A bare `version` path is `{ path }` in the compiled JSON. */
function versionOf(version: unknown): SourceSpec["version"] | undefined {
  if (typeof version === "string") return { path: version }
  return isJsonObject(version) ? (version as SourceSpec["version"]) : undefined
}

/** One model's declaration as the manifest carries it: the model's name added, `version` always an object. */
function toSpec(model: string, declared: Json): SourceSpec {
  const { version, ...rest } = declared
  const resolved = versionOf(version)
  return { ...(rest as unknown as Omit<SourceSpec, "model" | "version">), model, ...(resolved !== undefined && { version: resolved }) }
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
    if (typeof table !== "string" || table.length === 0 || declared === undefined) continue
    out[keptName(table)] = toSpec(typeof name === "string" ? name : table, declared)
  }
  return out
}
