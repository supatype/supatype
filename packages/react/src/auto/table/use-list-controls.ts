import { useCallback, useState } from "react"
import { useDebouncedValue } from "../hooks/use-debounced-value.js"
import { nextSort } from "../lib/list-order.js"
import type { ListSort } from "../lib/list-types.js"

/** What the person has changed about the list: which page, which order, what they searched and filtered. */
export interface ListControls {
  /** The page the rows shown are from, counting from 0. */
  page: number
  sort: ListSort | null
  /** The text as typed. */
  search: string
  /** The text once typing has paused: what the read is made with. */
  settledSearch: string
  filters: Readonly<Record<string, unknown>>
}

export interface ListControlActions {
  setPage(page: number): void
  toggleSort(field: string): void
  setSearch(text: string): void
  /** Filter on one field being equal to `value`; undefined takes the filter off. */
  setFilter(field: string, value: unknown): void
}

interface Shape {
  sort: ListSort | null
  search: string
  filters: Readonly<Record<string, unknown>>
}

const START: Shape = { sort: null, search: "", filters: {} }

/** Without this key the value is gone: a filter set to undefined is removed, not kept as undefined. */
function withFilter(filters: Shape["filters"], field: string, value: unknown): Shape["filters"] {
  const { [field]: _removed, ...rest } = filters
  return value === undefined ? rest : { ...rest, [field]: value }
}

/** A page, and the order, settled search and filters it was chosen under. */
interface PageAt {
  index: number
  under: string
}

/**
 * The controls of a list and what changes them. A page belongs to the order, the settled search
 * and the filters it was chosen under: when any of them changes, the list is back at the first
 * page in that same render. The search changes only once typing has paused for `searchDelayMs`, so
 * a burst of typing on a later page makes one read, of the first page.
 */
export function useListControls(searchDelayMs: number): [ListControls, ListControlActions] {
  const [shape, setShape] = useState<Shape>(START)
  const settledSearch = useDebouncedValue(shape.search, searchDelayMs)
  const under = JSON.stringify([settledSearch, shape.sort, shape.filters])
  const [pageAt, setPageAt] = useState<PageAt>({ index: 0, under })
  if (pageAt.under !== under && pageAt.index !== 0) setPageAt({ index: 0, under })
  const page = pageAt.under === under ? pageAt.index : 0
  const setPage = useCallback((index: number) => { setPageAt({ index: Math.max(0, index), under }) }, [under])
  const toggleSort = useCallback((field: string) => { setShape((s) => ({ ...s, sort: nextSort(s.sort, field) })) }, [])
  const setSearch = useCallback((search: string) => { setShape((s) => ({ ...s, search })) }, [])
  const setFilter = useCallback((field: string, value: unknown) => {
    setShape((s) => ({ ...s, filters: withFilter(s.filters, field, value) }))
  }, [])
  return [{ ...shape, settledSearch, page }, { setPage, toggleSort, setSearch, setFilter }]
}
