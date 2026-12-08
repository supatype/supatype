import { useCallback, useMemo, useState } from "react"
import type { ModelDetails } from "@supatype/common/model-details"
import { rowKey } from "../lib/list-order.js"
import { asRecord, type Row, type RowSelection, type RowShape } from "../lib/list-types.js"

const NOTHING: ReadonlySet<string> = new Set()

/** The ticked keys, and the read they were ticked on: a different read starts with nothing ticked. */
interface Ticked {
  read: string
  keys: ReadonlySet<string>
}

/** What the selection reads off the list: the rows, each one's key, and the name of the read they came from. */
export interface SelectionSource<TRow extends RowShape = Row> {
  details: ModelDetails
  rows: readonly TRow[]
  rowKeys: readonly string[]
  read: string
}

/**
 * Which rows of the page are ticked. `read` names the page, order, search and filters the rows
 * came from, so changing any of them forgets the ticks without a call to clear them. A refetch of
 * the same read keeps them, and a ticked row that is no longer on the page is not counted.
 */
export function useRowSelection<TRow extends RowShape = Row>({ details, rows, rowKeys, read }: SelectionSource<TRow>): RowSelection<TRow> {
  const [ticked, setTicked] = useState<Ticked>({ read, keys: new Set() })
  const keys = ticked.read === read ? ticked.keys : NOTHING
  const keyOf = useMemo(() => new Map(rows.map((row, index) => [row, rowKeys[index] ?? rowKey(details, asRecord(row))])), [details, rows, rowKeys])
  const keyFor = useCallback((row: TRow) => keyOf.get(row) ?? rowKey(details, asRecord(row)), [keyOf, details])
  const change = useCallback((edit: (keys: Set<string>) => void) => {
    setTicked((current) => {
      const next = new Set(current.read === read ? current.keys : [])
      edit(next)
      return { read, keys: next }
    })
  }, [read])
  const toggle = useCallback((row: TRow) => {
    change((set) => { const key = keyFor(row); if (!set.delete(key)) set.add(key) })
  }, [change, keyFor])
  const selectedRows = useMemo(() => rows.filter((row) => keys.has(keyFor(row))), [rows, keys, keyFor])
  const allSelected = rows.length > 0 && selectedRows.length === rows.length
  const toggleAll = useCallback(() => {
    change((set) => { for (const key of rowKeys) { if (allSelected) set.delete(key); else set.add(key) } })
  }, [change, rowKeys, allSelected])
  const isSelected = useCallback((row: TRow) => keys.has(keyFor(row)), [keys, keyFor])
  const clear = useCallback(() => { change((set) => { set.clear() }) }, [change])
  return { selectedRows, isSelected, toggle, toggleAll, allSelected, clear }
}
