import { useCallback, useMemo, useState } from "react"
import type { ModelDetails } from "@supatype/common/model-details"
import { rowKey } from "../lib/list-order.js"

export type Row = Record<string, unknown>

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

/** The ticked keys, and the read they were ticked on: a different read starts with nothing ticked. */
interface Ticked {
  read: string
  keys: ReadonlySet<string>
}

/**
 * Which rows of the page are ticked. `read` names the page, order, search and filters the rows
 * came from, so changing any of them forgets the ticks without a call to clear them. A refetch of
 * the same read keeps them, and a ticked row that is no longer on the page is not counted.
 */
export function useRowSelection(details: ModelDetails, rows: readonly Row[], read: string): RowSelection {
  const [ticked, setTicked] = useState<Ticked>({ read, keys: new Set() })
  const keys = ticked.read === read ? ticked.keys : new Set<string>()
  const change = useCallback((edit: (keys: Set<string>) => void) => {
    setTicked((current) => {
      const next = new Set(current.read === read ? current.keys : [])
      edit(next)
      return { read, keys: next }
    })
  }, [read])
  const toggle = useCallback((row: Row) => {
    change((set) => { const key = rowKey(details, row); if (!set.delete(key)) set.add(key) })
  }, [change, details])
  const pageKeys = useMemo(() => rows.map((row) => rowKey(details, row)), [details, rows])
  const selectedRows = useMemo(() => rows.filter((row) => keys.has(rowKey(details, row))), [details, rows, keys])
  const allSelected = rows.length > 0 && selectedRows.length === rows.length
  const toggleAll = useCallback(() => {
    change((set) => { for (const key of pageKeys) { if (allSelected) set.delete(key); else set.add(key) } })
  }, [change, pageKeys, allSelected])
  const isSelected = useCallback((row: Row) => keys.has(rowKey(details, row)), [details, keys])
  const clear = useCallback(() => { change((set) => { set.clear() }) }, [change])
  return { selectedRows, isSelected, toggle, toggleAll, allSelected, clear }
}
