"use client"

import { useMemo } from "react"
import type { AnyDatabase, MaskedField, SupatypeError } from "@supatype/client"
import type { ModelDetails } from "@supatype/common/model-details"
import { useQuery, type UseQueryOptions } from "../../useQuery.js"
import { useSubscription } from "../../useSubscription.js"
import { useTrailingCall } from "../hooks/use-trailing-call.js"
import { useModels } from "../inputs/hooks/use-models.js"
import { useModelDetails } from "../use-model-details.js"
import { orderFor, rowKey, shownSort } from "../lib/list-order.js"
import { asRecord, type ListSort, type Row, type RowSelection, type RowShape } from "../lib/list-types.js"
import { searchableFields } from "../lib/searchable-fields.js"
import { fieldsToRead, resolveColumns, type ResolvedColumn, type TableColumn } from "./columns.js"
import { useBulkAction, type BulkActionState } from "./use-bulk-action.js"
import { useListControls, type ListControlActions, type ListControls } from "./use-list-controls.js"
import { useRowSelection } from "./use-row-selection.js"

export type { ListSort, Row, RowSelection } from "../lib/list-types.js"

const DEFAULT_PAGE_SIZE = 20

/** How long typing has to stop before the search is read, as the linked record search waits. */
const SEARCH_DELAY_MS = 300

/** How long after the last change a live list reads again, so a burst of changes is one read. */
const LIVE_DELAY_MS = 250

const NO_ROWS: never[] = []

export interface RecordListOptions<TRow extends RowShape = Row> {
  /** Equality filters that always apply, keyed by field name. */
  filter?: Record<string, unknown> | undefined
  /** The order the list starts in, ahead of the model's own default. */
  initialSort?: ListSort | undefined
  /** Rows to a page. Default 20. */
  pageSize?: number | undefined
  /** The columns to read and show. By default the model's list columns. */
  columns?: readonly TableColumn<TRow>[] | undefined
  /** Columns to leave out. */
  excludeColumns?: readonly string[] | undefined
  /**
   * Read every row in one read, with no page limit. The exact count is still read, so a read the
   * server cut short can be told (`truncated`). Default true: a page at a time.
   */
  paginate?: boolean | undefined
  /** Read again, once changes stop coming, when the server says a row of the table changed. Default false. */
  live?: boolean | undefined
}

export interface RecordList<TRow extends RowShape = Row> extends ListControlActions {
  details: ModelDetails
  /** The columns the rows are read for, in order. */
  columns: ResolvedColumn<TRow>[]
  /** The rows of this page, as the signed-in person is allowed to read them, with the columns shown and the key. */
  rows: TRow[]
  /** The key of each row, in the order of `rows`; worked out once for a set of rows. */
  rowKeys: readonly string[]
  /**
   * The columns the server said a field rule may withhold from the signed-in person. A withheld value
   * comes back as null, the same as an empty one, so a null in one of these may be withheld.
   */
  maskedFields: readonly MaskedField[]
  /** How many rows match in all, or null until the server has said. */
  count: number | null
  loading: boolean
  /** Why the read failed, in the server's words, or null. */
  error: SupatypeError | null
  refetch(): void
  /** The page the rows are from, counting from 0. */
  page: number
  /** Rows to a page, or null when the list is not paginated: there is no page size to speak of. */
  pageSize: number | null
  /**
   * True when the list is not paginated and the server's limit on one read (`max_rows`) cut it short:
   * the exact `count` is larger than the `rows` that came back.
   */
  truncated: boolean
  hasNext: boolean
  hasPrevious: boolean
  /** The order the rows are in. */
  sort: ListSort | null
  /** The text as typed; the rows follow it once typing has paused. */
  search: string
  /** The fields a text search reads. Empty when the model has none, and then a search box has nothing to do. */
  searchFields: string[]
  filters: Readonly<Record<string, unknown>>
  selection: RowSelection<TRow>
  /** Runs an action on the ticked rows; a success unticks them and reads again. */
  bulk: BulkActionState<TRow>
}

interface ReadInputs {
  controls: ListControls
  sort: ListSort | null
  options: Pick<RecordListOptions, "filter">
  /** The rows to a page, or null to read them all. */
  pageSize: number | null
  details: ModelDetails
  searchFields: string[]
  select: string[] | null
}

/** The read these inputs describe, as `useQuery` takes it. */
function readOptions({ controls, sort, options, pageSize, details, searchFields, select }: ReadInputs): UseQueryOptions {
  return {
    ...(select !== null && { select: select.join(",") }),
    filter: { ...options.filter, ...controls.filters },
    order: orderFor(sort, details),
    ...pageOf(controls.page, pageSize),
    search: { columns: searchFields, text: controls.settledSearch },
  }
}

/** The page a read asks for; no limit when every row is read. The exact count is read either way. */
function pageOf(page: number, pageSize: number | null): Pick<UseQueryOptions, "limit" | "offset" | "count"> {
  return pageSize === null ? { count: "exact" } : { limit: pageSize, offset: page * pageSize, count: "exact" }
}

function hasNextPage(page: number, pageSize: number | null, count: number | null, shown: number): boolean {
  if (pageSize === null) return false
  return count === null ? shown === pageSize : (page + 1) * pageSize < count
}

/**
 * The list behind a table: one page of a model's rows, the count, and the paging, order, search,
 * filters and selection that change what is asked for. `model` is the table name, as `useQuery`
 * takes it. Reads go out as the signed-in person, so the rows are the ones their rules allow, and
 * only the columns shown, with the key, are read. `TRow` types the rows for an app that knows
 * their shape; it is a promise about what the server sends, as with any typed read.
 */
export function useRecordList<TRow extends RowShape = Row>(model: string, options: RecordListOptions<TRow> = {}): RecordList<TRow> {
  const details = useModelDetails(model)
  const models = useModels()
  const [controls, actions] = useListControls(SEARCH_DELAY_MS)
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE
  const paged = options.paginate !== false
  const sort = shownSort(controls.sort, options.initialSort, details)
  const columns = resolveColumns<TRow>({ details, models }, options.columns, options.excludeColumns)
  const searchFields = searchableFields(details)
  const select = fieldsToRead(details, columns)
  const read = readOptions({ controls, sort, options, pageSize: paged ? pageSize : null, details, searchFields, select })
  const query = useQuery<AnyDatabase, string, TRow>(details.tableName, read)
  const rows = query.data ?? NO_ROWS
  const rowKeys = useMemo(() => rows.map((row) => rowKey(details, asRecord(row))), [details, rows])
  const selection = useRowSelection({ details, rows, rowKeys, read: query.readKey })
  const bulk = useBulkAction(selection.selectedRows, () => { selection.clear(); query.refetch() })
  useLiveRefetch(details.tableName, options.live === true, query.refetch)
  const { refetch, count, loading, error, maskedFields } = query
  const page = paged ? controls.page : 0
  const truncated = !paged && count !== null && count > rows.length
  return {
    ...actions, details, columns, rows, rowKeys, maskedFields, count, loading, error, refetch, selection, bulk, sort, truncated, searchFields,
    pageSize: paged ? pageSize : null,
    page, search: controls.search, filters: controls.filters,
    hasNext: hasNextPage(page, paged ? pageSize : null, count, rows.length),
    hasPrevious: page > 0,
  }
}

/**
 * Reads again when the server says a row of `table` changed, or that it skipped changes it could
 * not read, once changes stop for a moment. Holds no subscription unless `live`. Lists of the same
 * table share one channel, which the client joins once and leaves with the last of them.
 */
function useLiveRefetch(table: string, live: boolean, refetch: () => void): void {
  const soon = useTrailingCall(refetch, LIVE_DELAY_MS)
  useSubscription(`auto-table:${table}`, { table, enabled: live, callback: soon, onChangesSkipped: soon })
}
