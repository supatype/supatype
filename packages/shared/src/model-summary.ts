/**
 * Each model's summary for the route manifest's `models` map: label, table name, key column, whether it
 * keeps drafts or versions, its fields and its children. Read by the project MCP service (`list_models`, `describe_model`), which has no schema
 * file to read.
 *
 * Small on purpose: no access rules and no defaults, and every key is left out when empty, so a
 * released server (which ignores an unknown top-level key) and an older manifest (which has none)
 * both keep working.
 */
import { astModels, objectAt, primaryKeyColumns } from "./ast-read.js"
import { columnFieldsOf } from "./engine-columns.js"
import { isJsonObject } from "./json.js"
import type { ManifestModelEntry, ManifestModelField, ModelMap } from "./manifest-maps.js"
import { childEntries } from "./model-children.js"
import { columnNamesOf, resolveTableName } from "./model-columns.js"
import { keepsDrafts, resolveVersionsOptions } from "./versions-options.js"

/**
 * Per model name, what the manifest records of it: label, table, primary key, drafts, versions,
 * columns and children. `schema` is the Postgres schema the project's tables live in, which each
 * child entry names for the nested write route.
 */
export function manifestModels(ast: unknown, schema = "public"): ModelMap {
  const out: ModelMap = {}
  const all = astModels(ast)
  for (const model of all) {
    const name = model["name"]
    if (typeof name !== "string" || name.length === 0) continue
    out[name] = modelEntry(all, model, schema)
  }
  return out
}

function modelEntry(models: readonly Record<string, unknown>[], model: Record<string, unknown>, schema: string): ManifestModelEntry {
  const options = objectAt(model, "options")
  const label = options?.["label"]
  const fields = fieldsOf(model)
  const table = resolveTableName(model)
  const key = primaryKeyColumns(objectAt(model, "fields"))
  // A composite key is every column, never the first: a reader addresses a record by all of them.
  const primaryKey = key.length > 1 ? key : key[0] ?? "id"
  const children = childEntries(models, model, schema)
  const versions = resolveVersionsOptions(options?.["versions"])
  return {
    ...(typeof label === "string" && label.length > 0 && { label }),
    ...(table !== model["name"] && { table }),
    ...(primaryKey !== "id" && { primaryKey }),
    ...(keepsDrafts(model) && { drafts: true }),
    ...(versions !== undefined && { versions: true }),
    ...(versions?.labels !== undefined && { versions_labels: versions.labels }),
    ...(versions?.include !== undefined && { versions_include: versions.include }),
    ...(fields.length > 0 && { fields }),
    ...(children.length > 0 && { children }),
  }
}

/** The model's columns in table order: a composite as the columns it expands to, a relation as its key. */
function fieldsOf(model: Record<string, unknown>): ManifestModelField[] {
  const declared = objectAt(model, "fields") ?? {}
  const metas = Object.fromEntries(Object.entries(declared).flatMap(([name, meta]) => (isJsonObject(meta) ? [[name, meta]] : [])))
  const columns = columnFieldsOf({ fields: metas, options: objectAt(model, "options") })
  return Object.entries(columns).flatMap(([name, meta]) => {
    const kind = meta["kind"]
    return columnNamesOf(name, meta).map((column) => ({
      name: column,
      type: typeof kind === "string" ? kind : "unknown",
      ...(meta["required"] === true && { required: true }),
    }))
  })
}
