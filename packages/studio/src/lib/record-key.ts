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

/** Whether the model is keyed on more than one field: a record is then named by a key object, and its version rows by one column per key field. */
export function isComposite(model: KeyedModel): boolean {
  return keyFields(model).length > 1
}

/**
 * The record's id from its row: every key field, in declared order. Empty when the row does not
 * hold them all (a key not loaded or withheld): an empty id names no record, and nothing filters
 * on the text "undefined".
 */
export function recordIdOf(model: KeyedModel, row: Record<string, unknown>): string {
  return idFromColumns(model, row, keyFields(model))
}

/** The record id that `columns` of `row` hold, one column per key field in order; empty when any is missing. */
function idFromColumns(model: KeyedModel, row: Record<string, unknown>, columns: readonly string[]): string {
  const found = columns.map((column) => row[column])
  if (columns.length === 0 || found.some((value) => value === undefined || value === null)) return ""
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
function matchNothing<Q extends Filterable<Q>>(query: Q, column: string): Q {
  return query.is(column, null)
}

/**
 * `query` narrowed to the one record `id` names, by one column per key field in `columns` (the key
 * fields themselves, or the columns of a version table that hold them). To no record, filtering on
 * `none`, when the id does not fit or there are no columns.
 */
function narrowTo<Q extends Filterable<Q>>(query: Q, model: KeyedModel, columns: readonly string[], none: string, id: string): Q {
  const values = keyValues(model, id)
  if (columns.length === 0 || values.length === 0) return matchNothing(query, columns[0] ?? none)
  return columns.reduce((q, column, i) => q.eq(column, values[i] ?? ""), query)
}

/** A filter's terms for one record: each column equal to its value. */
function equals(columns: readonly string[], values: readonly string[]): string {
  return columns.map((column, i) => `${column}.eq.${quotedValue(values[i] ?? "")}`).join(",")
}

/** `query` narrowed to any of the records `ids` name, by every column of each. Ids that name none are left out. */
function narrowToAny<Q extends Filterable<Q>>(
  query: Q,
  model: KeyedModel,
  columns: readonly string[],
  none: string,
  ids: readonly string[],
): Q {
  const named = ids.map((id) => keyValues(model, id)).filter((values) => values.length > 0)
  if (columns.length === 0 || named.length === 0) return matchNothing(query, columns[0] ?? none)
  if (columns.length === 1) return query.in(columns[0] ?? none, named.map(([value]) => value))
  const each = named.map((values) => `and(${equals(columns, values)})`)
  return query.or(each.join(","))
}

/** `query` narrowed to the one record, by every key field; to no record when `id` names none. */
export function whereRecord<Q extends Filterable<Q>>(query: Q, model: KeyedModel, id: string): Q {
  return narrowTo(query, model, keyFields(model), "id", id)
}

/** `query` narrowed to any of the records, by every key field of each. Ids that name none are left out. */
export function whereAnyRecord<Q extends Filterable<Q>>(query: Q, model: KeyedModel, ids: readonly string[]): Q {
  return narrowToAny(query, model, keyFields(model), "id", ids)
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

/** The model's key as the database names a record's version rows: `record_org`, `record_seat`. */
export type SnapshotModel = KeyedModel & Pick<ModelConfig, "versions">

/** The one column that names a record in the version rows of a model with a one-field key. */
const SNAPSHOT_RECORD_ID = "record_id"

/**
 * The key as an object named by key field, each value as text: what the publishing functions take
 * as `record_key`. Null for a model with a one-field key, which names a record by its id, and for
 * an id that does not fit the key, so a partial key is never built.
 */
export function keyObject(model: KeyedModel, id: string): Record<string, string> | null {
  if (!isComposite(model)) return null
  const values = keyValues(model, id)
  if (values.length === 0) return null
  return Object.fromEntries(keyFields(model).map((field, i) => [field, values[i] ?? ""]))
}

/** How a call names one record: `record_id` for a one-field key, `record_key` for a composite one. */
export type RecordRef = { record_id: string } | { record_key: Record<string, string> }

/** `id` as the publishing functions take it, or null when it does not fit a composite key. */
export function recordRef(model: KeyedModel, id: string): RecordRef | null {
  if (!isComposite(model)) return { record_id: id }
  const key = keyObject(model, id)
  return key === null ? null : { record_key: key }
}

/** Why a record could not be named: the same words wherever the id is not the key's shape. */
export function idDoesNotFit(model: Pick<ModelConfig, "name">): string {
  return `This record's id does not fit the key of ${model.name}`
}

/**
 * The columns of the version rows that hold a record's key, one per key field in declared order.
 * `record_id` for a one-field key. For a composite key the engine's own list (`recordColumns`),
 * or none when it sent none or a list of another length: nothing then matches, rather than a
 * guess at the names.
 */
export function snapshotColumns(model: SnapshotModel): string[] {
  if (!isComposite(model)) return [SNAPSHOT_RECORD_ID]
  const columns = model.versions?.recordColumns ?? []
  return columns.length === keyFields(model).length ? columns : []
}

/** `query` over a model's version rows narrowed to one record, by every key column; to none when `id` names none. */
export function whereSnapshot<Q extends Filterable<Q>>(query: Q, model: SnapshotModel, id: string): Q {
  return narrowTo(query, model, snapshotColumns(model), SNAPSHOT_RECORD_ID, id)
}

/** `query` over a model's version rows narrowed to any of the records, by every key column of each. */
export function whereAnySnapshot<Q extends Filterable<Q>>(query: Q, model: SnapshotModel, ids: readonly string[]): Q {
  return narrowToAny(query, model, snapshotColumns(model), SNAPSHOT_RECORD_ID, ids)
}

/** `query` over a model's version rows narrowed to exactly these versions; to none when none names a record. */
export function whereAnySnapshotVersion<Q extends Filterable<Q>>(
  query: Q,
  model: SnapshotModel,
  wanted: ReadonlyArray<{ recordId: string; version: number }>,
): Q {
  const columns = snapshotColumns(model)
  const each = wanted.flatMap(({ recordId, version }) => {
    const values = keyValues(model, recordId)
    return values.length === 0 || columns.length === 0 ? [] : [`and(${equals(columns, values)},version.eq.${String(version)})`]
  })
  return each.length === 0 ? matchNothing(query, columns[0] ?? SNAPSHOT_RECORD_ID) : query.or(each.join(","))
}

/** The record id a version row names, as `recordIdOf` makes it from the live row; empty when the row holds no full key. */
export function recordIdOfSnapshot(model: SnapshotModel, row: Record<string, unknown>): string {
  return idFromColumns(model, row, snapshotColumns(model))
}
