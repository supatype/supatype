"use client"

import type { AnyDatabase, SupatypeError } from "@supatype/client"
import type { ModelDetails } from "@supatype/common/model-details"
import { useQuery, type UseQueryOptions } from "../../useQuery.js"
import { useDebouncedValue } from "../hooks/use-debounced-value.js"
import { useModelDetails } from "../use-model-details.js"
import { orderFor, shownSort, type ListSort } from "../lib/list-order.js"
import { searchClause, searchableFields } from "../lib/search-clause.js"
import { useListControls, type ListControlActions, type ListControls } from "./use-list-controls.js"
import { useRowSelection, type Row, type RowSelection } from "./use-row-selection.js"

export type { ListSort } from "../lib/list-order.js"
export type { Row, RowSelection } from "./use-row-selection.js"

const DEFAULT_PAGE_SIZE = 20

/** How long typing has to stop before the search is read, as the linked record search waits. */
const SEARCH_DELAY_MS = 300

export interface RecordListOptions {
  /** Equality filters that always apply, keyed by field name. */
  filter?: Record<string, unknown> | undefined
  /** The order the list starts in, ahead of the model's own default. */
  initialSort?: ListSort | undefined
  /** Rows to a page. Default 20. */
  pageSize?: number | undefined
}

export interface RecordList extends ListControlActions {
  details: ModelDetails
  /** The rows of this page, as the signed-in person is allowed to read them. */
  rows: Row[]
  /** How many rows match in all, or null until the server has said. */
  count: number | null
  loading: boolean
  /** Why the read failed, in the server's words, or null. */
  error: SupatypeError | null
  refetch(): void
  /** The page shown, counting from 0. */
  page: number
  pageSize: number
  hasNext: boolean
  hasPrevious: boolean
  /** The order the rows are in. */
  sort: ListSort | null
  search: string
  /** The fields a text search reads. Empty when the model has none, and then a search box has nothing to do. */
  searchFields: string[]
  filters: Readonly<Record<string, unknown>>
  selection: RowSelection
}

interface ReadInputs {
  details: ModelDetails
  controls: ListControls
  sort: ListSort | null
  options: RecordListOptions
  pageSize: number
}

/** The read these inputs describe, as `useQuery` takes it. */
function readOptions({ details, controls, sort, options, pageSize }: ReadInputs): UseQueryOptions {
  const or = searchClause(searchableFields(details), controls.search)
  return {
    filter: { ...options.filter, ...controls.filters },
    order: orderFor(sort, details),
    limit: pageSize,
    offset: controls.page * pageSize,
    count: "exact",
    ...(or !== undefined && { or }),
  }
}

function hasNextPage(controls: ListControls, pageSize: number, count: number | null, shown: number): boolean {
  return count === null ? shown === pageSize : (controls.page + 1) * pageSize < count
}

/**
 * The list behind a table: one page of a model's rows, the count, and the paging, order, search,
 * filters and selection that change what is asked for. `model` is the table name, as `useQuery`
 * takes it. Reads go out as the signed-in person, so the rows are the ones their rules allow.
 */
export function useRecordList(model: string, options: RecordListOptions = {}): RecordList {
  const details = useModelDetails(model)
  const [controls, actions] = useListControls()
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE
  const sort = shownSort(controls.sort, options.initialSort, details)
  // The text shows as it is typed; the read waits for the typing to stop.
  const settled = { ...controls, search: useDebouncedValue(controls.search, SEARCH_DELAY_MS) }
  const read = readOptions({ details, controls: settled, sort, options, pageSize })
  const query = useQuery<AnyDatabase, string, Row>(details.tableName, read)
  const rows = query.data ?? []
  const selection = useRowSelection(details, rows, JSON.stringify(read))
  const { refetch, count, loading, error } = query
  return {
    ...actions, details, rows, count, loading, error, refetch, selection, sort, pageSize,
    page: controls.page, search: controls.search, filters: controls.filters,
    searchFields: searchableFields(details),
    hasNext: hasNextPage(controls, pageSize, count, rows.length),
    hasPrevious: controls.page > 0,
  }
}
