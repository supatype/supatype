import type { ModelDetails, ModelFieldDetails } from "@supatype/common/model-details"
import { foreignKeyColumn } from "../inputs/hooks/use-models.js"

/** One record as a form holds it: a value for each field name, and the row's other columns beside them. */
export type FormValues = Record<string, unknown>

/** Whether the form is making a record or changing one that exists. */
export type FormMode = "create" | "edit"

/** True for a field that is a column of the row. A many-to-many field lives in a junction table. */
export function isRowField(field: ModelFieldDetails): boolean {
  return field.widget !== "multirelation" || field.options?.cardinality === "hasMany"
}

/** True for a field a row write can carry: a column, that the form may change. A has-many reads only. */
function isWritableColumn(field: ModelFieldDetails): boolean {
  return field.widget !== "multirelation" && !field.readOnly
}

function isKeyField(model: ModelDetails, field: ModelFieldDetails): boolean {
  return model.primaryKey.includes(field.name)
}

/**
 * Whether a person may not change the field now: it is read only, or it is part of the key, which
 * a person types on create only when the model says so and nobody changes afterwards.
 */
export function isLocked(model: ModelDetails, field: ModelFieldDetails, mode: FormMode): boolean {
  if (field.readOnly || field.widget === "multirelation") return true
  return isKeyField(model, field) && (mode === "edit" || !model.primaryKeyTyped)
}

/** The fields drawn when the app names none: the model's fields in order, less what no form can fill. */
export function defaultFields(model: ModelDetails): readonly ModelFieldDetails[] {
  return model.fields.filter((f) => isRowField(f) && !(isKeyField(model, f) && !model.primaryKeyTyped))
}

/** The values a form starts from for a row: the row as it came, with each belongs-to link under its field's name. */
export function formValuesOf(model: ModelDetails, row: Record<string, unknown>): FormValues {
  const values: FormValues = { ...row }
  for (const field of model.fields) {
    const column = foreignKeyColumn(field)
    if (column !== undefined && column !== field.name && column in row) values[field.name] = row[column]
  }
  return values
}

/** A JSON value compared by what it holds, since a changed object is a new object each time. */
export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

/**
 * The fields of the form that differ from `base`, by field name: what a save of an existing record
 * sends. A locked field is never in it.
 */
export function changedFields(model: ModelDetails, base: FormValues, values: FormValues): FormValues {
  const changed: FormValues = {}
  for (const field of model.fields) {
    if (!isWritableColumn(field) || isLocked(model, field, "edit")) continue
    if (field.name in values && !sameValue(base[field.name], values[field.name])) changed[field.name] = values[field.name]
  }
  return changed
}

/** A blank text is an absent value, as the database reads a check: `''` fails a length check that `NULL` passes. */
function blankToNull(field: ModelFieldDetails | undefined, value: unknown): unknown {
  const keepsBlank = field?.widget === "json" || field?.widget === "code"
  return value === "" && !keepsBlank ? null : value
}

/** The row to write for `values` keyed by field name: blanks as null, each belongs-to link under its foreign key column. */
export function rowToWrite(model: ModelDetails, values: FormValues): Record<string, unknown> {
  const byName = new Map(model.fields.map((f) => [f.name, f]))
  const row: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(values)) {
    const field = byName.get(name)
    const column = field === undefined ? undefined : foreignKeyColumn(field)
    if (value !== undefined) row[column ?? name] = blankToNull(field, value)
  }
  return row
}

/** Equality filters naming the row by its whole key, or undefined when the row does not hold every key column. */
export function keyFilter(model: ModelDetails, row: Record<string, unknown>): Record<string, unknown> | undefined {
  if (model.primaryKey.length === 0 || !model.primaryKey.every((k) => k in row)) return undefined
  return Object.fromEntries(model.primaryKey.map((k) => [k, row[k]]))
}
