import type { ModelDetails } from "@supatype/common/model-details"

/** The column a list is in order of, and which way. */
export interface ListSort {
  field: string
  direction: "asc" | "desc"
}

/** One column of the order a read asks for. */
export interface OrderColumn {
  column: string
  ascending: boolean
}

/** Unsorted, then ascending, then descending, then unsorted again. */
export function nextSort(chosen: ListSort | null, field: string): ListSort | null {
  if (chosen?.field !== field) return { field, direction: "asc" }
  return chosen.direction === "asc" ? { field, direction: "desc" } : null
}

/** What the person chose, else what the table was told to start in, else the model's own. */
export function shownSort(chosen: ListSort | null, initial: ListSort | undefined, details: ModelDetails): ListSort | null {
  return chosen ?? initial ?? details.defaultSort
}

/**
 * The full order a read asks for: the shown sort, then every key column it does not name, in the
 * direction of the last column. Without that, two rows with the same value come back in whatever
 * order the database finds them, which can differ between two page reads and repeat or skip a row.
 */
export function orderFor(sort: ListSort | null, details: ModelDetails): OrderColumn[] {
  const base: OrderColumn[] = sort === null ? [] : [{ column: sort.field, ascending: sort.direction === "asc" }]
  const ascending = base.at(-1)?.ascending ?? true
  const named = new Set(base.map((o) => o.column))
  const ties = details.primaryKey.filter((column) => !named.has(column)).map((column) => ({ column, ascending }))
  return [...base, ...ties]
}

/** A row's identity: the values of every key column, so a composite key tells rows apart. */
export function rowKey(details: ModelDetails, row: Record<string, unknown>): string {
  return JSON.stringify(details.primaryKey.map((column) => row[column] ?? null))
}
