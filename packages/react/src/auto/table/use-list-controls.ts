import { useCallback, useState } from "react"
import { nextSort, type ListSort } from "../lib/list-order.js"

/** What the person has changed about the list: which page, which order, what they searched and filtered. */
export interface ListControls {
  page: number
  sort: ListSort | null
  search: string
  filters: Readonly<Record<string, unknown>>
}

export interface ListControlActions {
  setPage(page: number): void
  toggleSort(field: string): void
  setSearch(text: string): void
  /** Filter on one field being equal to `value`; undefined takes the filter off. */
  setFilter(field: string, value: unknown): void
}

const START: ListControls = { page: 0, sort: null, search: "", filters: {} }

/** Without this key the value is gone: a filter set to undefined is removed, not kept as undefined. */
function withFilter(filters: ListControls["filters"], field: string, value: unknown): ListControls["filters"] {
  const { [field]: _removed, ...rest } = filters
  return value === undefined ? rest : { ...rest, [field]: value }
}

/**
 * The controls of a list and what changes them. A change to the order, the search or a filter
 * starts again at the first page, because the page the person was on may no longer exist.
 */
export function useListControls(): [ListControls, ListControlActions] {
  const [controls, setControls] = useState<ListControls>(START)
  const setPage = useCallback((page: number) => { setControls((c) => ({ ...c, page: Math.max(0, page) })) }, [])
  const toggleSort = useCallback((field: string) => { setControls((c) => ({ ...c, page: 0, sort: nextSort(c.sort, field) })) }, [])
  const setSearch = useCallback((search: string) => { setControls((c) => ({ ...c, page: 0, search })) }, [])
  const setFilter = useCallback((field: string, value: unknown) => {
    setControls((c) => ({ ...c, page: 0, filters: withFilter(c.filters, field, value) }))
  }, [])
  return [controls, { setPage, toggleSort, setSearch, setFilter }]
}
