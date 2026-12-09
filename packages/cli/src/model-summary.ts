/**
 * Each model's summary for the route manifest's `models` map: label, table name, key column, whether it
 * keeps drafts or versions, and its fields. Read by the project MCP service (`list_models`, `describe_model`), which has no schema
 * file to read.
 *
 * Small on purpose: no access rules and no defaults, and every key is left out when empty, so a
 * released server (which ignores an unknown top-level key) and an older manifest (which has none)
 * both keep working.
 */
import { isJsonObject, type ManifestModelEntry, type ManifestModelField, type ModelMap } from "@supatype/shared"
import { astModels, objectAt, primaryKeyColumns } from "./ast-read.js"
import { columnNameOf, resolveTableName } from "./augmentation-generator.js"
import { columnFieldsOf } from "./engine-columns.js"
import { keepsDrafts, resolveVersionsOptions } from "./model-versioning.js"

/** Per model name, what the manifest records of it: label, table, primary key, drafts, versions and columns. */
export function manifestModels(ast: unknown): ModelMap {
  const out: ModelMap = {}
  for (const model of astModels(ast)) {
    const name = model["name"]
    if (typeof name !== "string" || name.length === 0) continue
    out[name] = modelEntry(model)
  }
  return out
}

function modelEntry(model: Record<string, unknown>): ManifestModelEntry {
  const options = objectAt(model, "options")
  const label = options?.["label"]
  const fields = fieldsOf(model)
  const table = resolveTableName(model)
  const key = primaryKeyColumns(objectAt(model, "fields"))
  // A composite key is every column, never the first: a reader addresses a record by all of them.
  const primaryKey = key.length > 1 ? key : key[0] ?? "id"
  return {
    ...(typeof label === "string" && label.length > 0 && { label }),
    ...(table !== model["name"] && { table }),
    ...(primaryKey !== "id" && { primaryKey }),
    ...(keepsDrafts(model) && { drafts: true }),
    ...(resolveVersionsOptions(options?.["versions"]) !== undefined && { versions: true }),
    ...(fields.length > 0 && { fields }),
  }
}

/** The model's columns in table order: a composite as the columns it expands to, a relation as its key. */
function fieldsOf(model: Record<string, unknown>): ManifestModelField[] {
  const declared = objectAt(model, "fields") ?? {}
  const metas = Object.fromEntries(Object.entries(declared).flatMap(([name, meta]) => (isJsonObject(meta) ? [[name, meta]] : [])))
  const columns = columnFieldsOf({ fields: metas, options: objectAt(model, "options") })
  return Object.entries(columns).flatMap(([name, meta]) => {
    const column = columnNameOf(name, meta)
    if (column === null) return []
    const kind = meta["kind"]
    return [{ name: column, type: typeof kind === "string" ? kind : "unknown", ...(meta["required"] === true && { required: true }) }]
  })
}
