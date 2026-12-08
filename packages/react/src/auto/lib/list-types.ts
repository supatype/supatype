import { isJsonObject } from "@supatype/common/record-checks"

/** A row of a list, as the signed-in person is allowed to read it. */
export type Row = Record<string, unknown>

/** What a typed row may be: any object, so an interface or a generated row type fits, not only a record. */
export type RowShape = object

/** A row as the plain record the server sent, for reading a value by name. */
export function asRecord(row: RowShape): Row {
  return isJsonObject(row) ? row : {}
}

/** The column a list is in order of, and which way. */
export interface ListSort {
  field: string
  direction: "asc" | "desc"
}

export interface RowSelection<TRow extends RowShape = Row> {
  /** The ticked rows that are on the page now. */
  selectedRows: TRow[]
  isSelected(row: TRow): boolean
  toggle(row: TRow): void
  /** Ticks every row on the page, or unticks them all when they are all ticked. */
  toggleAll(): void
  allSelected: boolean
  clear(): void
}
