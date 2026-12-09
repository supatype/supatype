import type { SupatypeClient } from "@supatype/client"
import type { FieldConfig, KeyColumn, ModelConfig } from "../config.js"
import { isJsonObject } from "./json.js"
import { idLabel, keyedFrom, keyValues, recordIdOf, whereAnyRecord, whereRecord, type KeyedModel } from "./record-key.js"

/**
 * How a relation field is linked to the record it points at.
 *
 * A relation to a model with one key field is stored in one column, `author_id`, and its value in the
 * form is that column's value. A relation to a model with a composite key has no column of its own:
 * it links through one column per key field (`keyColumns` in the field's options, in the target's key
 * order), and its value in the form is the target record's id, as `record-key.ts` forms it. This
 * module is the one place that knows the difference: loading a row into a form, splitting the form's
 * value back into columns, filtering the picker, finding a has-many field's back pointer, and the
 * labels of a list.
 *
 * A link column another field of the model declares too is shared: a save fills it only when it is
 * empty, and clearing the link leaves it alone.
 */

/** What these helpers read of a model: its fields, which a global has too. */
type FieldsOf = Pick<ModelConfig, "fields">

function isKeyColumn(value: unknown): value is KeyColumn {
  return (
    isJsonObject(value) &&
    typeof value["column"] === "string" &&
    typeof value["references"] === "string" &&
    typeof value["shared"] === "boolean"
  )
}

/** The link columns of a relation to a composite-key model, or undefined for any other field. */
export function keyColumnsOf(field: FieldConfig): KeyColumn[] | undefined {
  if (field.widget !== "relation") return undefined
  const declared = field.options?.["keyColumns"]
  if (!Array.isArray(declared) || declared.length === 0 || !declared.every(isKeyColumn)) return undefined
  return declared
}

/** The column a belongs-to relation to a one-field key is written to; undefined for any other field. */
export function foreignKeyColumn(field: FieldConfig): string | undefined {
  if (field.widget !== "relation" || field.options?.["cardinality"] !== "belongsTo") return undefined
  if (keyColumnsOf(field) !== undefined) return undefined
  const fk = field.options["foreignKey"]
  return typeof fk === "string" && fk !== "" ? fk : `${field.name}_id`
}

/** Every column a relation field is stored in: one, several for a composite key, none for any other field. */
export function linkColumns(field: FieldConfig): string[] {
  const composite = keyColumnsOf(field)
  if (composite !== undefined) return composite.map((k) => k.column)
  const single = foreignKeyColumn(field)
  return single === undefined ? [] : [single]
}

/** The target's key as the link names it: its `references` fields, in order. */
function linkKey(columns: readonly KeyColumn[]): KeyedModel {
  return keyedFrom(columns.map((k) => k.references))
}

/** The target record's id from a row's link columns, or null when any of them holds nothing. */
export function linkValue(field: FieldConfig, row: Record<string, unknown>): string | null {
  const columns = keyColumnsOf(field)
  if (columns === undefined) return null
  const id = recordIdOf(linkKey(columns), Object.fromEntries(columns.map((k) => [k.references, row[k.column]])))
  return id === "" ? null : id
}

/** `row` with each composite relation's value added, so the form holds what its picker shows. */
export function withLinkValues(model: FieldsOf, row: Record<string, unknown>): Record<string, unknown> {
  const out = { ...row }
  for (const field of model.fields) {
    if (keyColumnsOf(field) !== undefined) out[field.name] = linkValue(field, row)
  }
  return out
}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === ""
}

/** One composite relation's value written as its columns: owned ones always, shared ones only to fill. */
function splitLink(columns: readonly KeyColumn[], id: unknown, out: Record<string, unknown>): void {
  const values = isEmpty(id) ? undefined : keyValues(linkKey(columns), String(id))
  if (values !== undefined && values.length === 0) return
  columns.forEach((k, i) => {
    if (values === undefined) {
      if (!k.shared) out[k.column] = null
    } else if (!k.shared || isEmpty(out[k.column])) {
      out[k.column] = values[i]
    }
  })
}

/** Move each belongs-to relation's value to the column or columns PostgREST writes. */
export function applyLinks(model: FieldsOf, out: Record<string, unknown>): void {
  for (const field of model.fields) {
    if (!(field.name in out)) continue
    const composite = keyColumnsOf(field)
    if (composite !== undefined) {
      const id = out[field.name]
      delete out[field.name]
      splitLink(composite, id, out)
      continue
    }
    const fk = foreignKeyColumn(field)
    if (fk === undefined || field.name === fk) continue
    out[fk] = out[field.name]
    delete out[field.name]
  }
}

/** The picker's filter: each shared column the record already holds restricts the target's same-named key field. */
export function sharedFilters(field: FieldConfig, record: Record<string, unknown> | undefined): Record<string, string> {
  const filters: Record<string, string> = {}
  for (const k of keyColumnsOf(field) ?? []) {
    const held = record?.[k.column]
    if (k.shared && !isEmpty(held)) filters[k.references] = `eq.${String(held)}`
  }
  return filters
}

// ─── Reading records by key through a URL ────────────────────────────────────────────────────────

/**
 * A query builder that collects its filters as PostgREST URL parameters, so `whereRecord` and
 * `whereAnyRecord` name records the picker reads by URL exactly as they name them everywhere else.
 */
class UrlFilters {
  readonly params: Record<string, string> = {}

  eq(column: string, value: unknown): this {
    this.params[column] = `eq.${String(value)}`
    return this
  }

  in(column: string, values: unknown[]): this {
    this.params[column] = `in.(${values.map(String).join(",")})`
    return this
  }

  or(filters: string): this {
    this.params["or"] = `(${filters})`
    return this
  }

  is(column: string, value: null | boolean): this {
    this.params[column] = `is.${String(value)}`
    return this
  }
}

/** The URL parameters that select the one record `id` of `model`. */
export function recordParams(model: KeyedModel, id: string): Record<string, string> {
  return whereRecord(new UrlFilters(), model, id).params
}

/** The URL parameters that select any of the records `ids` of `model`. */
export function anyRecordParams(model: KeyedModel, ids: readonly string[]): Record<string, string> {
  return whereAnyRecord(new UrlFilters(), model, ids).params
}

// ─── A has-many field's back pointer ─────────────────────────────────────────────────────────────

/** One pair of a link: the child's `column` holds the owner's `references` field. */
export interface LinkPair {
  column: string
  references: string
}

/** Where a has-many field's rows live: the other model, and the pairs of its columns that point back. */
export interface HasManySource {
  target: ModelConfig
  links: LinkPair[]
}

const modelFor = (models: readonly ModelConfig[], table: unknown): ModelConfig | undefined =>
  models.find((m) => m.tableName === table || m.name === table)

/** Whether a field is the "many" side of a one-to-many relation, which has no column of its own. */
export function isHasMany(config: FieldConfig): boolean {
  return config.widget === "multirelation" && config.options?.["cardinality"] === "hasMany"
}

/** The pairs by which `field` points at `owner`: its key columns, or its one column and the owner's key. */
function pairsOf(field: FieldConfig, owner: ModelConfig): LinkPair[] | undefined {
  const composite = keyColumnsOf(field)
  if (composite !== undefined) return composite.map(({ column, references }) => ({ column, references }))
  const fk = foreignKeyColumn(field)
  return fk === undefined ? undefined : [{ column: fk, references: owner.primaryKey }]
}

/**
 * The model a has-many field reads and the pairs of its columns that point back at the owner.
 * Undefined when the config does not settle it: no owner, or more than one column could be the one.
 */
export function hasManySource(models: readonly ModelConfig[], config: FieldConfig): HasManySource | undefined {
  const target = modelFor(models, config.options?.["target"])
  const owners = models.filter((m) => m.fields.some((f) => f.name === config.name && isHasMany(f) && modelFor(models, f.options?.["target"]) === target))
  const owner = owners.length === 1 ? owners[0] : undefined
  if (target === undefined || owner === undefined) return undefined
  const back = target.fields.filter((f) => modelFor(models, f.options?.["target"]) === owner && pairsOf(f, owner) !== undefined)
  const links = back.length === 1 && back[0] !== undefined ? pairsOf(back[0], owner) : undefined
  return links === undefined ? undefined : { target, links }
}

// ─── Labels in a list ────────────────────────────────────────────────────────────────────────────

/** What a target record is called: its display field, else a usual name, else its key. */
function labelOf(target: ModelConfig, displayField: string | undefined, row: Record<string, unknown>): string {
  for (const name of [displayField, "name", "title", "email"]) {
    const value = name === undefined ? undefined : row[name]
    if (typeof value === "string" && value !== "") return value
  }
  return idLabel(target, recordIdOf(target, row))
}

/** The distinct ids the rows hold for one composite relation, for batched reads. */
function idsOf(field: FieldConfig, rows: readonly Record<string, unknown>[]): string[] {
  return [...new Set(rows.flatMap((row) => linkValue(field, row) ?? []))]
}

/** Ids per read: each adds a clause to an `or=` filter in the URL, which a long list would outgrow. */
const IDS_PER_READ = 50

function chunksOf<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))
}

/** The rows of `target` named by `ids`, as far as they could be read. */
async function readTargets(client: SupatypeClient, target: ModelConfig, ids: readonly string[]): Promise<Record<string, unknown>[]> {
  const reads = chunksOf(ids, IDS_PER_READ).map(async (chunk) => {
    const result = await whereAnyRecord(client.from(target.tableName).select(), target, chunk)
    const read: unknown = result.data
    return Array.isArray(read) ? read.filter(isJsonObject) : []
  })
  return (await Promise.all(reads)).flat()
}

/** One composite relation's labels by target id; undefined when there is nothing to read or no model to read it from. */
async function labelsFor(
  client: SupatypeClient,
  models: readonly ModelConfig[],
  field: FieldConfig,
  rows: readonly Record<string, unknown>[],
): Promise<Map<string, string> | undefined> {
  const target = modelFor(models, field.options?.["target"])
  const ids = idsOf(field, rows)
  if (target === undefined || ids.length === 0) return undefined
  const display = field.options?.["displayField"]
  const displayField = typeof display === "string" ? display : undefined
  const found = await readTargets(client, target, ids)
  return new Map(found.map((row) => [recordIdOf(target, row), labelOf(target, displayField, row)]))
}

/**
 * `rows` with each composite relation's value replaced by the target record's label, read with one
 * batched lookup per relation (in chunks, for a long list), the relations read side by side. A
 * relation that cannot be read keeps its id, so the cell says something rather than nothing. Rows
 * with no composite relation come back as they are.
 */
export async function withLinkLabels(
  client: SupatypeClient,
  models: readonly ModelConfig[],
  model: FieldsOf,
  rows: Record<string, unknown>[],
): Promise<Record<string, unknown>[]> {
  const composite = model.fields.filter((field) => keyColumnsOf(field) !== undefined)
  if (composite.length === 0) return rows
  const read = await Promise.all(composite.map((field) => labelsFor(client, models, field, rows)))
  const labelled = rows.map((row) => ({ ...row }))
  composite.forEach((field, n) => {
    const labels = read[n]
    if (labels === undefined) return
    labelled.forEach((row, i) => {
      const id = linkValue(field, rows[i] ?? {})
      if (id !== null) row[field.name] = labels.get(id) ?? id
    })
  })
  return labelled
}
