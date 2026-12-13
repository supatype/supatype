import type { ModelChildDetails, ModelDetails, ModelFieldDetails } from "@supatype/common/model-details"
import { validateRecord, violationFieldErrors } from "@supatype/common/record-checks"
import { findModel, foreignKeyColumn } from "../inputs/hooks/use-models.js"
import { changedFields, defaultFields, formValuesOf, keyFilter, rowToWrite, unsetSwitches, type FormValues } from "./record-shape.js"

/**
 * The pure half of child-row editing: which relations of a model a form may edit, what a row is,
 * and what a set of rows comes to when it is checked and turned into the lists the nested write
 * takes. The state that holds the rows is `use-child-rows.ts`; the inputs only draw it.
 */

export type RowId = string

/** One relation of the model whose rows a form edits: where they live, what is drawn, and the link back that is never drawn or sent. */
export interface ChildRelation {
  field: string
  kind: "hasOne" | "hasMany"
  ops: ModelChildDetails["ops"]
  max: number
  /** The child model. */
  target: ModelDetails
  /** The child's link to the parent: filled by the route, so it is neither drawn nor written. */
  link: ModelFieldDetails
  /** The child column that holds the link, which a read of the rows filters on. */
  linkColumn: string
  /** The parent's key column the link points at. */
  ownerKey: string
  /** The child's fields a row draws, in order. */
  columns: readonly ModelFieldDetails[]
}

/** One row of a relation as the form holds it. */
export interface ChildRow {
  id: RowId
  /** The key columns of a row that exists; undefined for one not saved yet. */
  key: FormValues | undefined
  /** What the row shows now, by field name. */
  values: FormValues
  /** What the row held when it was read; undefined for a row not saved yet. */
  original: FormValues | undefined
}

/** What is wrong with one row: a sentence for the row as a whole, and one under each field. */
export interface RowProblem {
  message?: string | undefined
  fields: Readonly<Record<string, string>>
}

/** Each row's problems, by relation and row. */
export type ChildErrors = Readonly<Record<string, Readonly<Record<RowId, RowProblem>>>>

/** Everything a form holds of its child rows. A relation is absent until its rows have been read. */
export interface ChildState {
  rows: Readonly<Record<string, readonly ChildRow[]>>
  /** Rows that existed and were taken out, kept to be deleted on save. */
  removed: Readonly<Record<string, readonly ChildRow[]>>
  errors: ChildErrors
}

export const EMPTY_CHILD_STATE: ChildState = { rows: {}, removed: {}, errors: {} }

export const mayCreate = (relation: ChildRelation): boolean => relation.ops.includes("create")
export const mayUpdate = (relation: ChildRelation): boolean => relation.ops.includes("update")
export const mayDelete = (relation: ChildRelation): boolean => relation.ops.includes("delete")

/**
 * The fields of the child that point back at `owner`: the link a row never carries. When the model
 * names one with `via`, that one alone, so a child with two links back is settled by the schema.
 */
function linksBack(target: ModelDetails, owner: ModelDetails, models: readonly ModelDetails[], via: string | undefined): ModelFieldDetails[] {
  const links = target.fields.filter((f) => foreignKeyColumn(f) !== undefined && findModel(models, f.options?.target) === owner)
  return via === undefined ? links : links.filter((f) => f.name === via)
}

/** The relation as the form edits it, or undefined when the details do not settle it (no single link back, named by `via` when there are several, or a composite key). */
function relationOf(declared: ModelChildDetails, owner: ModelDetails, models: readonly ModelDetails[]): ChildRelation | undefined {
  const field = owner.fields.find((f) => f.name === declared.field)
  const target = findModel(models, field?.options?.target)
  const links = target === undefined ? [] : linksBack(target, owner, models, declared.via)
  const [link] = links
  const ownerKey = owner.primaryKey[0]
  const linkColumn = link === undefined ? undefined : foreignKeyColumn(link)
  if (target === undefined || link === undefined || links.length !== 1 || linkColumn === undefined || owner.primaryKey.length !== 1 || ownerKey === undefined) return undefined
  const columns = defaultFields(target).filter((f) => f !== link && f.widget !== "multirelation")
  return { field: declared.field, kind: declared.kind ?? "hasMany", ops: declared.ops, max: declared.max, target, link, linkColumn, ownerKey, columns }
}

/**
 * The relations of `owner` a form can edit: each one its `children` lists whose child model and
 * single link back the details settle. A relation the details cannot settle is left out, and so
 * stays read only.
 */
export function childRelations(owner: ModelDetails, models: readonly ModelDetails[]): Readonly<Record<string, ChildRelation>> {
  const found = (owner.children ?? []).flatMap((declared) => relationOf(declared, owner, models) ?? [])
  return Object.fromEntries(found.map((relation) => [relation.field, relation]))
}

let counter = 0

/** An id no other row has had, for a row not saved yet. */
function freshId(): RowId {
  counter += 1
  return `new-${counter}`
}

/** The rows a read gave, as rows that exist. */
export function rowsFromRead(relation: ChildRelation, rows: readonly Record<string, unknown>[]): ChildRow[] {
  return rows.map((row) => {
    const key = keyFilter(relation.target, row)
    const values = formValuesOf(relation.target, row)
    return { id: key === undefined ? freshId() : JSON.stringify(key), key, values, original: values }
  })
}

/** A row not saved yet, holding what a new record of the child starts with. */
export function blankRow(relation: ChildRelation): ChildRow {
  return { id: freshId(), key: undefined, values: unsetSwitches(relation.target), original: undefined }
}

/** The row with one field set. */
export function withValue(row: ChildRow, field: string, value: unknown): ChildRow {
  return { ...row, values: { ...row.values, [field]: value } }
}

/** The values a row's drawn fields hold. */
function drawn(relation: ChildRelation, row: ChildRow): FormValues {
  return Object.fromEntries(relation.columns.map((f) => [f.name, row.values[f.name]]))
}

/** The fields of an existing row that differ from what it was read with. */
function changesIn(relation: ChildRelation, row: ChildRow): FormValues {
  return row.original === undefined ? {} : changedFields(relation.target, row.original, drawn(relation, row))
}

/** True when a row is not saved yet, or an existing row's drawn fields differ from what was read. */
function isDirty(relation: ChildRelation, row: ChildRow): boolean {
  return row.original === undefined || Object.keys(changesIn(relation, row)).length > 0
}

/** What a row's drawn fields breach, by field name. */
function problemOf(relation: ChildRelation, row: ChildRow): RowProblem | undefined {
  const violations = validateRecord(relation.columns, row.values)
  if (violations.length === 0) return undefined
  return { fields: violationFieldErrors(relation.columns, violations) }
}

/** A row as a nested write takes it: columns by name. */
type WireRow = Record<string, unknown>

/** What one relation sends: lists of rows, or for a has-one the one row to create or change. */
export interface RelationChanges {
  create?: WireRow | WireRow[]
  update?: WireRow | WireRow[]
  delete?: WireRow[]
}

/** The lists one relation sends, and the rows each entry came from, in order. */
export interface RelationWrite {
  wire: RelationChanges
  origin: Readonly<Record<"create" | "update" | "delete", readonly RowId[]>>
  count: number
}

type Lists = Record<"create" | "update" | "delete", { rows: WireRow[]; ids: RowId[] }>

function emptyLists(): Lists {
  return { create: { rows: [], ids: [] }, update: { rows: [], ids: [] }, delete: { rows: [], ids: [] } }
}

function fileRow(lists: Lists, relation: ChildRelation, row: ChildRow): void {
  if (row.key === undefined) {
    lists.create.rows.push(rowToWrite(relation.target, drawn(relation, row)))
    lists.create.ids.push(row.id)
    return
  }
  const changes = changesIn(relation, row)
  if (Object.keys(changes).length === 0) return
  // A has-one's row is matched through the parent's key, so it carries none of its own.
  const own = relation.kind === "hasOne" ? {} : row.key
  lists.update.rows.push({ ...own, ...rowToWrite(relation.target, changes) })
  lists.update.ids.push(row.id)
}

/** A has-one's list of one is sent as the one row; a has-many sends its lists. */
function wireOf(relation: ChildRelation, lists: Lists): RelationChanges {
  const one = (rows: WireRow[]): WireRow | WireRow[] => (relation.kind === "hasOne" ? (rows[0] ?? {}) : rows)
  return {
    ...(lists.create.rows.length > 0 && { create: one(lists.create.rows) }),
    ...(lists.update.rows.length > 0 && { update: one(lists.update.rows) }),
    ...(lists.delete.rows.length > 0 && { delete: lists.delete.rows }),
  }
}

/** What one relation's rows come to as a write: the lists, and which row each entry came from. */
export function relationWrite(relation: ChildRelation, rows: readonly ChildRow[], removed: readonly ChildRow[]): RelationWrite {
  const lists = emptyLists()
  for (const row of rows) fileRow(lists, relation, row)
  for (const row of removed) {
    if (row.key === undefined) continue
    lists.delete.rows.push(row.key)
    lists.delete.ids.push(row.id)
  }
  const count = lists.create.ids.length + lists.update.ids.length + lists.delete.ids.length
  return { wire: wireOf(relation, lists), origin: { create: lists.create.ids, update: lists.update.ids, delete: lists.delete.ids }, count }
}

/** What a form's child rows come to: the children of a nested write, or what is wrong with them. */
export type ChildCheck =
  | { ok: true; children: Record<string, RelationChanges>; origins: Readonly<Record<string, RelationWrite["origin"]>> }
  | { ok: false; errors: ChildErrors; message: string }

/** True when any relation has a row added, changed or removed. */
export function hasChildChanges(relations: Readonly<Record<string, ChildRelation>>, state: ChildState): boolean {
  return Object.values(relations).some((relation) => {
    const rows = state.rows[relation.field]
    if (rows === undefined) return false
    return relationWrite(relation, rows, state.removed[relation.field] ?? []).count > 0
  })
}

/** Each relation's rows that breach their fields' bounds, by relation and row. */
function problemsIn(relations: readonly ChildRelation[], state: ChildState): Record<string, Record<RowId, RowProblem>> {
  const errors: Record<string, Record<RowId, RowProblem>> = {}
  for (const relation of relations) {
    for (const row of state.rows[relation.field] ?? []) {
      const problem = isDirty(relation, row) ? problemOf(relation, row) : undefined
      if (problem !== undefined) errors[relation.field] = { ...errors[relation.field], [row.id]: problem }
    }
  }
  return errors
}

/** Check every loaded relation's rows with the fields' own rules, and turn what changed into a nested write's children. */
export function checkChildren(relations: Readonly<Record<string, ChildRelation>>, state: ChildState): ChildCheck {
  const loaded = Object.values(relations).filter((relation) => state.rows[relation.field] !== undefined)
  const errors = problemsIn(loaded, state)
  if (Object.keys(errors).length > 0) {
    const rowCount = Object.values(errors).reduce((n, rows) => n + Object.keys(rows).length, 0)
    return { ok: false, errors, message: `${rowCount} ${rowCount === 1 ? "row needs" : "rows need"} fixing before this can be saved.` }
  }
  const children: Record<string, RelationChanges> = {}
  const origins: Record<string, RelationWrite["origin"]> = {}
  for (const relation of loaded) {
    const write = relationWrite(relation, state.rows[relation.field] ?? [], state.removed[relation.field] ?? [])
    if (write.count === 0) continue
    children[relation.field] = write.wire
    origins[relation.field] = write.origin
  }
  return { ok: true, children, origins }
}

/** The row a refused entry came from, by the path the route named: relation, operation and index into that list. */
export function rowOfEntry(origins: Readonly<Record<string, RelationWrite["origin"]>>, entry: { relation: string; op: "create" | "update" | "delete"; index: number }): RowId | undefined {
  return origins[entry.relation]?.[entry.op][entry.index]
}

/**
 * The rows after a save went through: a created row is now the row the route answered with, and a
 * changed one holds what it was written with. Removed rows are gone.
 */
export function committedRows(relation: ChildRelation, rows: readonly ChildRow[], answer: { created: readonly Record<string, unknown>[] } | undefined, createdIds: readonly RowId[]): ChildRow[] {
  return rows.map((row) => {
    const at = createdIds.indexOf(row.id)
    const stored = at < 0 ? undefined : answer?.created[at]
    if (stored !== undefined) return rowsFromRead(relation, [stored])[0] ?? row
    return row.key === undefined ? row : { ...row, original: row.values }
  })
}
