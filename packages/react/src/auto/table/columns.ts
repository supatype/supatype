import type { ReactNode } from "react"
import type { ModelDetails, ModelFieldDetails } from "@supatype/common/model-details"
import { findModel, foreignKeyColumn } from "../inputs/hooks/use-models.js"
import type { Row, RowShape } from "../lib/list-types.js"

/**
 * A column the table was asked for: a field by name, a field of a linked record as
 * `belongsToField.field` (for example `author_id.name`), either of those under another heading, or a
 * cell the app draws itself from the whole row.
 */
export type TableColumn<TRow extends RowShape = Row> =
  | string
  | { header: string; field: string }
  | { header: string; render: (row: TRow) => ReactNode; fields?: readonly string[] | undefined }

/** What a linked read is told apart by: the key a row holds the linked record under is the foreign key plus this. */
export const LINKED_SUFFIX = "__linked"

/** Where a linked column reads from: the belongs-to relation it goes through, and the linked model's column. */
export interface LinkedRead {
  relation: ModelFieldDetails
  /** The column of the list's own table that holds the link. */
  foreignKey: string
  /** The key the linked record is on each row under: the foreign key and `__linked`, so it never replaces a column. */
  alias: string
  /** The linked model. */
  target: ModelDetails
  /** The linked model's column the value is read from. */
  column: string
  /** True when the app gave the heading, so it is not changed to tell two linked columns apart. */
  titled: boolean
}

/** A column worked out: its heading, the field it reads if any, and how it draws a cell if the app does. */
export interface ResolvedColumn<TRow extends RowShape = Row> {
  key: string
  header: string
  /** The field whose kind draws the cell: the field of the list's own model, or of the linked model. */
  field: ModelFieldDetails | null
  /** Set when the column reads a field of a linked record. */
  link: LinkedRead | null
  render: ((row: TRow) => ReactNode) | null
  /** The fields a drawn column reads off the row, or null when it does not say, and so may read any. */
  reads: readonly string[] | null
  sortable: boolean
}

/** What a column is resolved against: the list's own model, and every model, to follow a relation into. */
export interface ColumnScope {
  details: ModelDetails
  models: readonly ModelDetails[]
}

export function fieldNamed(details: ModelDetails, name: string, asked: string = name): ModelFieldDetails {
  const field = details.fields.find((f) => f.name === name)
  if (field === undefined) {
    throw new Error(
      `The column "${asked}" is not a field of ${details.name}. Use one of: ${details.fields.map((f) => f.name).join(", ")}.`,
    )
  }
  return field
}

function fieldColumn<TRow extends RowShape>(field: ModelFieldDetails, header?: string): ResolvedColumn<TRow> {
  return { key: field.name, header: header ?? field.label, field, link: null, render: null, reads: [field.name], sortable: field.sortable }
}

/** The belongs-to relation a linked column goes through: the one that holds the key of the linked record. */
function belongsTo(details: ModelDetails, name: string, asked: string): Pick<LinkedRead, "relation" | "foreignKey"> {
  const relation = fieldNamed(details, name, asked)
  const foreignKey = foreignKeyColumn(relation)
  if (foreignKey === undefined) {
    throw new Error(`The column "${asked}" goes through "${name}", which is not a belongs-to relation of ${details.name}. Name the belongs-to field, such as "author_id", before the dot.`)
  }
  if (details.fields.some((f) => f.name === `${foreignKey}${LINKED_SUFFIX}`)) {
    throw new Error(`The column "${asked}" cannot be read: ${details.name} already has a field named "${foreignKey}${LINKED_SUFFIX}", which the linked record is read under.`)
  }
  return { relation, foreignKey }
}

/** The model a relation points at, or a failure when the details do not hold it (a system table, for one). */
function targetOf(scope: ColumnScope, relation: ModelFieldDetails, asked: string): ModelDetails {
  const target = findModel(scope.models, relation.options?.target)
  if (target === undefined) {
    throw new Error(`The column "${asked}" goes through "${relation.name}", whose linked table is not one of your models. Linked columns to that table are not supported.`)
  }
  return target
}

/** The linked model's field, which has to have a column of its own: a relation with no key column has nothing to read. */
function linkedField(target: ModelDetails, name: string, asked: string): ModelFieldDetails {
  const field = fieldNamed(target, name, asked)
  const relation = field.widget === "relation" || field.widget === "multirelation"
  if (relation && foreignKeyColumn(field) === undefined) {
    throw new Error(`The column "${asked}" names "${name}", which is a relation with no column of its own on ${target.name}. Name a field that has one.`)
  }
  return field
}

/** A dotted name, `belongsToField.field`, as a column that reads the linked record's field. */
function linkedColumn<TRow extends RowShape>(scope: ColumnScope, asked: string, header?: string): ResolvedColumn<TRow> {
  const parts = asked.split(".")
  if (parts.length !== 2 || parts.some((part) => part === "")) {
    throw new Error(`The column "${asked}" goes further than one relation. Name a field of ${scope.details.name}, or "belongsToField.field" for a field of a linked record.`)
  }
  const [relationName = "", fieldName = ""] = parts
  const { relation, foreignKey } = belongsTo(scope.details, relationName, asked)
  const target = targetOf(scope, relation, asked)
  const field = linkedField(target, fieldName, asked)
  const column = foreignKeyColumn(field) ?? field.name
  const link: LinkedRead = { relation, foreignKey, alias: `${foreignKey}${LINKED_SUFFIX}`, target, column, titled: header !== undefined }
  return { key: asked, header: header ?? field.label, field, link, render: null, reads: [], sortable: false }
}

function namedColumn<TRow extends RowShape>(scope: ColumnScope, name: string, header?: string): ResolvedColumn<TRow> {
  return name.includes(".") ? linkedColumn(scope, name, header) : fieldColumn(fieldNamed(scope.details, name), header)
}

function resolveOne<TRow extends RowShape>(scope: ColumnScope, column: TableColumn<TRow>, index: number): ResolvedColumn<TRow> {
  if (typeof column === "string") return namedColumn(scope, column)
  if ("field" in column) return namedColumn(scope, column.field, column.header)
  return { key: `custom-${index}`, header: column.header, field: null, link: null, render: column.render, reads: column.fields ?? null, sortable: false }
}

/** The columns a model lists when the app names none: its list columns, else the fields marked to show in a list. */
function defaultColumns(details: ModelDetails): string[] {
  if (details.listColumns.length > 0) return [...details.listColumns]
  return details.fields.filter((f) => f.showInList).map((f) => f.name)
}

/**
 * Two linked columns that would carry the same heading (two relations to one table, each showing its
 * `name`) are told apart by the relation's label in front: "Author name", "Editor name". A heading the
 * app wrote is never changed.
 */
function toldApart<TRow extends RowShape>(columns: ResolvedColumn<TRow>[]): ResolvedColumn<TRow>[] {
  const count = (header: string): number => columns.filter((c) => c.header === header).length
  return columns.map((column) => {
    const { link, field } = column
    if (link === null || link.titled || field === null || count(column.header) < 2) return column
    return { ...column, header: `${link.relation.label} ${field.label.charAt(0).toLowerCase()}${field.label.slice(1)}` }
  })
}

/** The columns to draw, in order, with the ones the app left out removed. */
export function resolveColumns<TRow extends RowShape = Row>(
  scope: ColumnScope,
  columns: readonly TableColumn<TRow>[] | undefined,
  exclude: readonly string[] = [],
): ResolvedColumn<TRow>[] {
  const asked: readonly TableColumn<TRow>[] = columns ?? defaultColumns(scope.details)
  return toldApart(asked.map((column, index) => resolveOne(scope, column, index)).filter((c) => !exclude.includes(c.key)))
}

/** What a read needs of a column, whatever the row type. */
type ReadingColumn = Pick<ResolvedColumn<RowShape>, "reads" | "link">

/** The embedded select for the linked columns, one embed to a relation: `author_id__linked:authors!author_id(name,bio)`. */
function embeds(columns: readonly ReadingColumn[]): string[] {
  const byAlias = new Map<string, { link: LinkedRead; columns: Set<string> }>()
  for (const { link } of columns) {
    if (link === null) continue
    const held = byAlias.get(link.alias) ?? { link, columns: new Set<string>() }
    held.columns.add(link.column)
    byAlias.set(link.alias, held)
  }
  return [...byAlias.values()].map(({ link, columns: named }) => `${link.alias}:${link.target.tableName}!${link.foreignKey}(${[...named].join(",")})`)
}

/**
 * What a list asks the server for: the fields the columns read, then the key, so a row can be told
 * apart, then the linked records the columns reach into. A drawn column that does not name its
 * fields could read any of them, so then every column is read, with the linked records after. When
 * nothing is linked and every column is read: `null`.
 */
export function fieldsToRead(details: ModelDetails, columns: readonly ReadingColumn[]): string[] | null {
  const linked = embeds(columns)
  const named: string[] = []
  for (const column of columns) {
    if (column.reads === null) return linked.length === 0 ? null : ["*", ...linked]
    named.push(...column.reads)
  }
  return [...new Set([...named, ...details.primaryKey]), ...linked]
}
