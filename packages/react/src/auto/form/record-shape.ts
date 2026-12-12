import type { ModelDetails, ModelFieldDetails, ModelFieldWidget } from "@supatype/common/model-details"
import { foreignKeyColumn } from "../inputs/hooks/use-models.js"
import { withheldOf, type MaskedScopes, type Withheld } from "../lib/withheld.js"

/** One record as a form holds it: a value for each field name, and the row's other columns beside them. */
export type FormValues = Record<string, unknown>

/** Whether the form is making a record or changing one that exists. */
export type FormMode = "create" | "edit"

/** How a widget's field is read and saved. */
interface WidgetShape {
  /** The field is a column of the row. A many-to-many field lives in a junction table, a has-many on the other side. */
  column: boolean
  /** A blank is a value, not an absent one. */
  keepsBlank: boolean
  /** The input is made from the other fields (a slug from a title) or from the record's key (a has-many). */
  usesRecord: boolean
}

const PLAIN: WidgetShape = { column: true, keepsBlank: false, usesRecord: false }

/** The one table of what differs by widget. A widget not listed is plain. */
const SHAPES: Partial<Record<ModelFieldWidget, WidgetShape>> = {
  multirelation: { column: false, keepsBlank: false, usesRecord: true },
  json: { column: true, keepsBlank: true, usesRecord: false },
  code: { column: true, keepsBlank: true, usesRecord: false },
  slug: { column: true, keepsBlank: false, usesRecord: true },
  derivedText: { column: true, keepsBlank: false, usesRecord: true },
}

/** A has-one has no column on this table either: its row is on the other side, and only a form that writes it with the record has anything to show. */
const HAS_ONE: WidgetShape = { column: false, keepsBlank: false, usesRecord: true }

function isHasOne(field: ModelFieldDetails): boolean {
  return field.widget === "relation" && field.options?.cardinality === "hasOne"
}

const shapeOf = (field: ModelFieldDetails): WidgetShape => (isHasOne(field) ? HAS_ONE : (SHAPES[field.widget] ?? PLAIN))

/** True for a field a form draws: a column, a has-many, which reads from the other side, or a has-one the model lists in `children`. */
function isRowField(model: ModelDetails, field: ModelFieldDetails): boolean {
  if (isHasOne(field)) return model.children?.some((child) => child.field === field.name) === true
  return shapeOf(field).column || field.options?.cardinality === "hasMany"
}

/** True when the field's input reads the whole record, so it is handed the record and the others are not. */
export function usesRecord(field: ModelFieldDetails): boolean {
  return shapeOf(field).usesRecord
}

/** The column a field is read from and written to: a belongs-to link's foreign key, else the field's own name. */
export function toColumn(field: ModelFieldDetails): string {
  return foreignKeyColumn(field) ?? field.name
}

/** A blank text is an absent value, as the database reads a check: `''` fails a length check that `NULL` passes. */
export function blankAsNull(field: ModelFieldDetails | undefined, value: unknown): unknown {
  return value === "" && field !== undefined && !shapeOf(field).keepsBlank ? null : value
}

/** True when the model marks the field read only, or it is not a column the form can write. */
function cannotWrite(field: ModelFieldDetails): boolean {
  return field.readOnly || !shapeOf(field).column
}

const byNameCache = new WeakMap<ModelDetails, ReadonlyMap<string, ModelFieldDetails>>()

/** The model's fields by name. */
function fieldsByName(model: ModelDetails): ReadonlyMap<string, ModelFieldDetails> {
  const kept = byNameCache.get(model)
  if (kept !== undefined) return kept
  const made = new Map(model.fields.map((f) => [f.name, f]))
  byNameCache.set(model, made)
  return made
}

/** The field of that name, or an error saying the model has none. */
export function fieldNamed(model: ModelDetails, name: string): ModelFieldDetails {
  const field = fieldsByName(model).get(name)
  if (field === undefined) throw new Error(`The model "${model.tableName}" has no field "${name}".`)
  return field
}

function isKeyField(model: ModelDetails, field: ModelFieldDetails): boolean {
  return model.primaryKey.includes(field.name)
}

/**
 * Whether a person may not change the field now: it cannot be written, it is immutable and the record exists, or it is part of the key,
 * which a person types on create only when the model says so and nobody changes afterwards.
 */
export function isLocked(model: ModelDetails, field: ModelFieldDetails, mode: FormMode): boolean {
  if (cannotWrite(field) || (mode === "edit" && field.immutable === true)) return true
  return isKeyField(model, field) && (mode === "edit" || !model.primaryKeyTyped)
}

/** The fields drawn when the app names none: the model's fields in order, less what no form can fill. */
export function defaultFields(model: ModelDetails): readonly ModelFieldDetails[] {
  return model.fields.filter((f) => isRowField(model, f) && !(isKeyField(model, f) && !model.primaryKeyTyped))
}

/**
 * What a new record starts with for the switches the model requires an answer to. A switch shows
 * "No" until it is turned on, and a record saved without an answer is refused, so the "No" on
 * screen is what is saved. A switch the model does not require stays unanswered.
 */
export function unsetSwitches(model: ModelDetails): FormValues {
  const answers: FormValues = {}
  for (const field of defaultFields(model)) {
    if (field.widget === "boolean" && field.required && !isLocked(model, field, "create")) answers[field.name] = false
  }
  return answers
}

/** The columns a form reads: each field's column, and the key's, so the row can be named for a write. */
export function columnsToRead(model: ModelDetails): string {
  const own = model.fields.filter((f) => shapeOf(f).column).map(toColumn)
  return [...new Set([...model.primaryKey, ...own])].join(",")
}

/** The values a form starts from for a row: the row as it came, with each belongs-to link under its field's name. */
export function formValuesOf(model: ModelDetails, row: Record<string, unknown>): FormValues {
  const values: FormValues = { ...row }
  for (const field of model.fields) {
    const column = toColumn(field)
    if (column !== field.name && column in row) values[field.name] = row[column]
  }
  return values
}

/** A JSON value compared by what it holds, since a changed object is a new object each time. */
export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

/** The fields of a read record whose value the server withheld, by field name, and how surely. */
export function withheldFields(model: ModelDetails, base: FormValues, scopes: MaskedScopes): Readonly<Record<string, Withheld>> {
  const withheld: Record<string, Withheld> = {}
  for (const field of model.fields) {
    const access = shapeOf(field).column ? withheldOf(field, base, scopes) : undefined
    if (access !== undefined) withheld[field.name] = access
  }
  return withheld
}

/**
 * Which of the touched fields differ from `base`, by field name: what a save of an existing record
 * sends. Only the keys typed into are looked at, and a locked or withheld field is never in it.
 */
export function changedFields(model: ModelDetails, base: FormValues, touched: FormValues, withheld: Readonly<Record<string, Withheld>> = {}): FormValues {
  const changed: FormValues = {}
  for (const [name, value] of Object.entries(touched)) {
    const field = fieldsByName(model).get(name)
    if (field === undefined || isLocked(model, field, "edit") || name in withheld) continue
    if (!sameValue(base[name], value)) changed[name] = value
  }
  return changed
}

/** The row to write for `values` keyed by field name: blanks as null, each belongs-to link under its foreign key column. */
export function rowToWrite(model: ModelDetails, values: FormValues): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(values)) {
    const field = fieldsByName(model).get(name)
    if (value !== undefined) row[field === undefined ? name : toColumn(field)] = blankAsNull(field, value)
  }
  return row
}

/** Equality filters naming the row by its whole key, or undefined when the row does not hold every key column. */
export function keyFilter(model: ModelDetails, row: Record<string, unknown>): Record<string, unknown> | undefined {
  if (model.primaryKey.length === 0 || !model.primaryKey.every((k) => k in row)) return undefined
  return Object.fromEntries(model.primaryKey.map((k) => [k, row[k]]))
}
