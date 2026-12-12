/**
 * The table a model is stored in and the columns a field occupies on it, read from an untyped schema
 * AST. The CLI's generators and the manifest's model summary must name the same tables and columns, so
 * the rules live here once.
 *
 * Every name is as Postgres keeps it, cut to 63 bytes as the engine cuts it.
 */
import { objectAt } from "./ast-read.js"
import { keptName } from "./identifier-names.js"

type FieldMeta = Record<string, unknown>

export function toSnakeCase(name: string): string {
  return name.replace(/([A-Z])/g, "_$1").replace(/^_/, "").toLowerCase()
}

function declaredForeignKey(meta: FieldMeta): string | undefined {
  const declared = objectAt(meta, "annotations", "db")?.["foreignKey"]
  return typeof declared === "string" && declared.length > 0 ? declared : undefined
}

/** The column a `belongsTo` field occupies on its own table. */
export function foreignKeyColumn(name: string, meta: FieldMeta): string {
  return keptName(declaredForeignKey(meta) ?? `${toSnakeCase(name)}_id`)
}

/** The link columns of a relation to a composite-key target, which the extractor settled. */
export function declaredForeignKeys(meta: FieldMeta): string[] | undefined {
  const declared = objectAt(meta, "annotations", "db")?.["foreignKeys"]
  return isColumnList(declared) ? declared : undefined
}

/** A non-empty list of column names. */
function isColumnList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every((c) => typeof c === "string")
}

/** Every column a `belongsTo` field links through, in the target's key order: one unless the key is composite. */
export function foreignKeyColumns(name: string, meta: FieldMeta): string[] {
  const declared = declaredForeignKeys(meta)
  return declared === undefined ? [foreignKeyColumn(name, meta)] : declared.map((column) => keptName(column))
}

/**
 * The table name as the schema states it, before Postgres cuts it: its declared name, else the
 * model name in snake_case, as the engine names it. A junction is named from these, joined and then
 * cut, so it needs the full names rather than the kept ones.
 */
export function statedTableName(model: unknown): string {
  const fromAnnotations = objectAt(model, "annotations", "db")?.["tableName"]
  if (typeof fromAnnotations === "string" && fromAnnotations.length > 0) return fromAnnotations
  const own = objectAt(model)
  if (typeof own?.["tableName"] === "string" && own["tableName"].length > 0) return own["tableName"]
  if (typeof own?.["name"] === "string" && own["name"].length > 0) return toSnakeCase(own["name"])
  return "unknown"
}

/** The table a model is stored in, as Postgres keeps it (63 bytes, as the engine cuts it). */
export function resolveTableName(model: unknown): string {
  return keptName(statedTableName(model))
}

/**
 * The names of the columns field `name` occupies on its own table, none when it occupies none.
 * Only `belongsTo` puts a column on this table: the foreign key, one per key field of a composite
 * target. A non-relation field is its own column.
 */
export function columnNamesOf(name: string, meta: Record<string, unknown>): string[] {
  if (meta["kind"] !== "relation") return [name]
  return meta["cardinality"] === "belongsTo" ? foreignKeyColumns(name, meta) : []
}
