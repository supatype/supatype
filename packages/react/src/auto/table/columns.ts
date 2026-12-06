import type { ReactNode } from "react"
import type { ModelDetails, ModelFieldDetails } from "@supatype/common/model-details"
import type { Row } from "./use-row-selection.js"

/**
 * A column the table was asked for: a field by name, a field under another heading, or a cell
 * the app draws itself from the whole row.
 */
export type TableColumn =
  | string
  | { header: string; field: string }
  | { header: string; render: (row: Row) => ReactNode }

/** A column worked out: its heading, the field it reads if any, and how it draws a cell if the app does. */
export interface ResolvedColumn {
  key: string
  header: string
  field: ModelFieldDetails | null
  render: ((row: Row) => ReactNode) | null
  sortable: boolean
}

function fieldNamed(details: ModelDetails, name: string): ModelFieldDetails {
  const field = details.fields.find((f) => f.name === name)
  if (field === undefined) {
    throw new Error(
      `The column "${name}" is not a field of ${details.name}. Use one of: ${details.fields.map((f) => f.name).join(", ")}.`,
    )
  }
  return field
}

function fieldColumn(field: ModelFieldDetails, header?: string): ResolvedColumn {
  return { key: field.name, header: header ?? field.label, field, render: null, sortable: field.sortable }
}

function resolveOne(details: ModelDetails, column: TableColumn, index: number): ResolvedColumn {
  if (typeof column === "string") return fieldColumn(fieldNamed(details, column))
  if ("field" in column) return fieldColumn(fieldNamed(details, column.field), column.header)
  return { key: `custom-${index}`, header: column.header, field: null, render: column.render, sortable: false }
}

/** The columns a model lists when the app names none: its list columns, else the fields marked to show in a list. */
function defaultColumns(details: ModelDetails): TableColumn[] {
  if (details.listColumns.length > 0) return [...details.listColumns]
  return details.fields.filter((f) => f.showInList).map((f) => f.name)
}

/** The columns to draw, in order, with the ones the app left out removed. */
export function resolveColumns(
  details: ModelDetails,
  columns: readonly TableColumn[] | undefined,
  exclude: readonly string[] = [],
): ResolvedColumn[] {
  const asked = columns ?? defaultColumns(details)
  return asked.map((column, index) => resolveOne(details, column, index)).filter((c) => !exclude.includes(c.key))
}
