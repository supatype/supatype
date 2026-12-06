/** A row of a list, as the signed-in person is allowed to read it. */
export type Row = Record<string, unknown>

/** The column a list is in order of, and which way. */
export interface ListSort {
  field: string
  direction: "asc" | "desc"
}

export interface RowSelection {
  /** The ticked rows that are on the page now. */
  selectedRows: Row[]
  isSelected(row: Row): boolean
  toggle(row: Row): void
  /** Ticks every row on the page, or unticks them all when they are all ticked. */
  toggleAll(): void
  allSelected: boolean
  clear(): void
}
