import type { ModelConfig } from "../config.js"
import { quotedValue } from "./postgrest-search.js"
import { modelKeyColumns } from "./list-order.js"

/**
 * How Studio names one record of a model.
 *
 * A record is named by every field of the model's primary key, in declared order. Everything that
 * points at a record (a list row, a link, a save, a delete, a copy, a count) goes through this
 * module, so a model keyed on two fields is never read, changed or removed by one of them alone.
 *
 * A record's id is a string. For a one-field key it is the field's value, exactly as it always was.
 * For a composite key it is a JSON array of the values, which the rest of Studio treats as opaque.
 */
export type KeyedModel = Pick<ModelConfig, "primaryKey" | "primaryKeyColumns">

/** The part of a query builder these helpers filter. */
interface Filterable<Q> {
  eq(column: string, value: unknown): Q
  in(column: string, values: unknown[]): Q
  or(filters: string): Q
  is(column: string, value: null | boolean): Q
}

/** The model's key fields, in declared order. */
export function keyFields(model: KeyedModel): string[] {
  return modelKeyColumns(model)
}

/** Whether `field` is one of the model's key fields. */
export function isKeyField(model: KeyedModel, field: string): boolean {
  return keyFields(model).includes(field)
}

function isComposite(model: KeyedModel): boolean {
  return keyFields(model).length > 1
}

/**
 * The record's id from its row: every key field, in declared order. Empty when the row does not
 * hold them all (a key not loaded or withheld): an empty id names no record, and nothing filters
 * on the text "undefined".
 */
export function recordIdOf(model: KeyedModel, row: Record<string, unknown>): string {
  const found = keyFields(model).map((field) => row[field])
  if (found.some((value) => value === undefined || value === null)) return ""
  const values = found.map(String)
  return isComposite(model) ? JSON.stringify(values) : (values[0] ?? "")
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string")
}

/** The id's value for each key field, in declared order. Empty when the id does not fit the key. */
export function keyValues(model: KeyedModel, id: string): string[] {
  if (id === "") return []
  if (!isComposite(model)) return [id]
  try {
    const parsed: unknown = JSON.parse(id)
    return isTextList(parsed) && parsed.length === keyFields(model).length ? parsed : []
  } catch {
    return []
  }
}

/**
 * Matches no row. A key column is never null, so `is null` on it selects nothing: the filter for an
 * id that names no record, so a read finds nothing and a write or delete changes nothing, rather
 * than filtering on blanks that could match a real row.
 */
function matchNothing<Q extends Filterable<Q>>(query: Q, model: KeyedModel): Q {
  return query.is(keyFields(model)[0] ?? "id", null)
}

/** `query` narrowed to the one record, by every key field; to no record when `id` names none. */
export function whereRecord<Q extends Filterable<Q>>(query: Q, model: KeyedModel, id: string): Q {
  const values = keyValues(model, id)
  if (values.length === 0) return matchNothing(query, model)
  return keyFields(model).reduce((q, field, i) => q.eq(field, values[i] ?? ""), query)
}

/** `query` narrowed to any of the records, by every key field of each. Ids that name none are left out. */
export function whereAnyRecord<Q extends Filterable<Q>>(query: Q, model: KeyedModel, ids: readonly string[]): Q {
  const named = ids.map((id) => keyValues(model, id)).filter((values) => values.length > 0)
  if (named.length === 0) return matchNothing(query, model)
  if (!isComposite(model)) return query.in(keyFields(model)[0] ?? "", named.map(([value]) => value))
  const fields = keyFields(model)
  const each = named.map((values) => `and(${fields.map((field, i) => `${field}.eq.${quotedValue(values[i] ?? "")}`).join(",")})`)
  return query.or(each.join(","))
}

/** The key fields' columns to select, so a row can be named afterwards. */
export function keySelect(model: KeyedModel): string {
  return keyFields(model).join(",")
}

/** The record's place in a URL: one encoded segment per key field, joined by `/`. */
export function recordPath(model: KeyedModel, id: string): string {
  return keyValues(model, id).map(encodeURIComponent).join("/")
}

/** Where a record opens. */
export function recordHref(model: Pick<ModelConfig, "name"> & KeyedModel, id: string): string {
  return `/models/${model.name}/${recordPath(model, id)}`
}

/** The id a URL's segments name (as `recordPath` made them), or undefined when they do not fit the key. */
export function recordIdFromSegments(model: KeyedModel, segments: readonly string[]): string | undefined {
  if (segments.length !== keyFields(model).length || segments.some((s) => s === "")) return undefined
  try {
    const values = segments.map(decodeURIComponent)
    return isComposite(model) ? JSON.stringify(values) : values[0]
  } catch {
    return undefined
  }
}

/** What names a record when it has no title: its key values, `acme / 3`. */
export function keyLabel(model: KeyedModel, row: Record<string, unknown>): string {
  const values = keyFields(model).map((field) => row[field]).filter((v) => v !== undefined && v !== null)
  return values.length === 0 ? "Record" : values.map(String).join(" / ")
}

/** A record's id as a person reads it: the value for one key field, `acme / 3` for two. */
export function idLabel(model: KeyedModel, id: string): string {
  const values = keyValues(model, id)
  return values.length === 0 ? id : values.join(" / ")
}

/** A record URL read back: which record, and whether it is the record's version history. */
export interface RecordRoute {
  id: string
  versions: boolean
}

/** Where a record's version history opens. */
export function recordVersionsHref(model: Pick<ModelConfig, "name"> & KeyedModel, id: string): string {
  return `${recordHref(model, id)}/versions`
}

/**
 * The record a URL names, from the router's own pathname (`/models/Membership/acme/3/versions`),
 * which has any basename such as `/studio` already removed. It reads the pathname rather than the
 * route's splat param because React Router decodes `%2F` in a splat, so a key value holding a slash
 * would split into extra segments. Undefined when the segments after the model do not fit the key.
 */
export function recordRouteOf(model: KeyedModel, pathname: string): RecordRoute | undefined {
  const rest = pathname.split("/").slice(3).filter((segment, i, all) => segment !== "" || i < all.length - 1)
  const versions = rest.length === keyFields(model).length + 1 && rest.at(-1) === "versions"
  const id = recordIdFromSegments(model, versions ? rest.slice(0, -1) : rest)
  return id === undefined ? undefined : { id, versions }
}

/** The key made of `fields`, in order: what the helpers here read of a model. `id` when there are none. */
export function keyedFrom(fields: readonly string[]): Required<KeyedModel> {
  return { primaryKey: fields[0] ?? "id", primaryKeyColumns: [...fields] }
}

/**
 * The key of a table read from the database's own columns, for a table with no model: its primary
 * key columns, or `id` where none is marked, which is what the data browser has always assumed.
 */
export function columnsKey(columns: ReadonlyArray<{ name: string; is_primary: boolean }>): Required<KeyedModel> {
  const primary = columns.filter((c) => c.is_primary).map((c) => c.name)
  return keyedFrom(primary.length > 0 ? primary : ["id"])
}
