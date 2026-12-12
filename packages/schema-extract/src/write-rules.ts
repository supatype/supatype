/**
 * The cross-model checks on the write rules a field declares: `RelatedTo<T, { inheritFrom }>` and a
 * primary key that is also a relation (`PrimaryKey<RelatedTo<T>>`).
 *
 * Both need the model on the other end of the relation, which the field parser has not read yet, so
 * they run once every model is extracted. Every message names the model and the field and says
 * what to change (write rules plan, sections 4.3 and 5, D4).
 */
import { astModels, objectAt, primaryKeyColumns } from "./ast-read.js"
import { modelNameOf } from "./model-mcp-children.js"

type Meta = Record<string, unknown>

function isBelongsTo(field: Meta | undefined): field is Meta {
  return field?.["kind"] === "relation" && field["cardinality"] === "belongsTo"
}

function targetOf(field: Meta): string {
  return typeof field["target"] === "string" ? field["target"] : ""
}

/** The relation `inheritFrom` copies through: a belongsTo field of the same model, other than the one being filled. */
function sourceRelation(model: Meta, field: string, source: string): Meta {
  const where = `Model '${modelNameOf(model)}': field '${field}' inherits from`
  if (source === field) throw new Error(`${where} itself. Name another RelatedTo relation of the model, such as the parent the row belongs to.`)
  const fields = objectAt(model, "fields") ?? {}
  const found = objectAt(fields, source)
  if (found === undefined) {
    const known = Object.keys(fields).filter((name) => isBelongsTo(objectAt(fields, name)) && name !== field)
    throw new Error(`${where} '${source}', which is not a field of the model. RelatedTo fields to inherit through: ${known.join(", ") || "none"}.`)
  }
  if (!isBelongsTo(found)) {
    throw new Error(`${where} '${source}', which is not a RelatedTo relation of the model. Name the RelatedTo field that points at the parent row.`)
  }
  return found
}

/** The relation of the same name on the model `source` points at: the column a child copies from its parent, which must never change. */
function parentRelation(models: readonly Meta[], model: Meta, field: Meta, name: string, source: string): void {
  const via = targetOf(sourceRelation(model, name, source))
  const parent = models.find((candidate) => modelNameOf(candidate) === via)
  const where = `Model '${modelNameOf(model)}': field '${name}' inherits from '${source}', but`
  const counterpart = objectAt(parent, "fields", name)
  if (parent === undefined || !isBelongsTo(counterpart)) {
    throw new Error(`${where} '${via}' has no RelatedTo field '${name}' to copy. Add \`${name}: RelatedTo<${targetOf(field)}>\` to '${via}', or drop inheritFrom.`)
  }
  if (targetOf(counterpart) !== targetOf(field)) {
    throw new Error(`${where} '${via}.${name}' points at '${targetOf(counterpart)}', not '${targetOf(field)}'. Both must point at the same model.`)
  }
  // A copy holds only while the parent keeps the value: a parent moved later would leave its rows behind, in another tenant.
  if (objectAt(counterpart, "annotations", "db")?.["immutable"] !== true) {
    throw new Error(
      `${where} '${via}.${name}' is not immutable: a '${via}' moved after its rows copied it would leave them behind. Mark '${name}' on '${via}' \`Immutable\`.`,
    )
  }
}

function inheritFromOf(field: Meta): string | undefined {
  const source = objectAt(field, "annotations", "db")?.["inheritFrom"]
  return typeof source === "string" ? source : undefined
}

/** A key that is a relation takes the target's one key field, so a target with several cannot be shared. */
function assertSharedKeyIsServable(models: readonly Meta[], model: Meta, name: string, field: Meta): void {
  if (field["primaryKey"] !== true || !isBelongsTo(field)) return
  const target = models.find((candidate) => modelNameOf(candidate) === targetOf(field))
  const keys = primaryKeyColumns(objectAt(target, "fields"))
  if (keys.length === 1) return
  throw new Error(
    `Model '${modelNameOf(model)}': field '${name}' is a primary key and a relation to '${targetOf(field)}', whose primary key has ${keys.length} fields (${keys.join(", ")}). ` +
      "A key that is a relation shares a one-field key. Give the model its own key and a plain RelatedTo.",
  )
}

/** Every `inheritFrom` and relation key against the models they point at. Refuses the first that could not work. */
export function assertWriteRulesAreServable(ast: unknown): void {
  const models = astModels(ast)
  for (const model of models) {
    for (const [name, declared] of Object.entries(objectAt(model, "fields") ?? {})) {
      const field = objectAt(declared)
      if (field === undefined) continue
      assertSharedKeyIsServable(models, model, name, field)
      const source = inheritFromOf(field)
      if (source !== undefined) parentRelation(models, model, field, name, source)
    }
  }
}
