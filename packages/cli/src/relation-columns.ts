/**
 * The link columns of a relation, once every model is known.
 *
 * A `RelatedTo` is read one field at a time, before the model it points at has been read, so the
 * columns it needs cannot be settled there. This pass runs after every model is extracted and
 * writes `annotations.db.foreignKeys` for a target with a composite primary key: one column per key
 * field, in the order the target declares them. A one-field target keeps `foreignKey`, as it always
 * did; `columns` on one of those only renames it.
 *
 * The messages are the engine's (V1, V6), so a schema refused here reads as it would there, earlier.
 */
import type { ExtractedSchemaAstV2, FieldAstV2 } from "./schema-ast-v2.js"

type ExtractedModel = ExtractedSchemaAstV2["models"][number]

/** The fields of `model` that make up its primary key, in declaration order. `id` when none does. */
export function primaryKeyFieldNames(model: ExtractedModel | undefined): string[] {
  const keyed = Object.entries(model?.fields ?? {}).filter(([, field]) => field["primaryKey"] === true)
  return keyed.length === 0 ? ["id"] : keyed.map(([name]) => name)
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

function refuseCount(model: string, relation: string, columns: string[], target: string, keys: string[]): never {
  const placeholders = keys.map(() => `"…"`).join(", ")
  throw new Error(
    `Model '${model}': relation '${relation}' names ${plural(columns.length, "column")} (${columns.join(", ")}), ` +
      `but ${target}'s primary key has ${plural(keys.length, "field")} (${keys.join(", ")}). ` +
      `Name one column per key field, in that order: columns: [${placeholders}].`,
  )
}

function refuseDuplicate(model: string, relation: string, columns: string[]): void {
  const twice = columns.find((column, i) => columns.indexOf(column) !== i)
  if (twice === undefined) return
  throw new Error(`Model '${model}': relation '${relation}' names column '${twice}' twice. Each key field needs its own column.`)
}

/** The columns a relation to a composite target gets when the author names none: `<base>_<key>`. */
function defaultColumns(foreignKey: string | undefined, relation: string, keys: string[]): string[] {
  const base = (foreignKey ?? `${relation}_id`).replace(/_id$/i, "")
  return keys.map((key) => `${base}_${key}`)
}

function resolveField(model: ExtractedModel, relation: string, field: FieldAstV2, byName: Map<string, ExtractedModel>): void {
  if (field.kind !== "relation" || field["cardinality"] !== "belongsTo") return
  const db = field.annotations?.db
  if (db === undefined) return
  const target = String(field["target"])
  const keys = primaryKeyFieldNames(byName.get(target))
  const declared = db.foreignKeys
  if (declared !== undefined && declared.length !== keys.length) refuseCount(model.name, relation, declared, target, keys)
  if (declared !== undefined) refuseDuplicate(model.name, relation, declared)
  if (keys.length === 1) {
    const renamed = declared?.[0]
    if (renamed !== undefined) db.foreignKey = renamed
    delete db.foreignKeys
    return
  }
  db.foreignKeys = declared ?? defaultColumns(db.foreignKey, relation, keys)
}

/** Settle the link columns of every `RelatedTo` in `models`, in place. */
export function resolveRelationColumns(models: ExtractedModel[]): void {
  const byName = new Map(models.map((model) => [model.name, model]))
  for (const model of models) {
    for (const [relation, field] of Object.entries(model.fields)) resolveField(model, relation, field, byName)
  }
}
