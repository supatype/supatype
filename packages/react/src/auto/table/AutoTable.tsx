"use client"

import React from "react"
import type { TableColumn } from "./columns.js"
import type { TableClassNames } from "./classnames.js"
import { FieldError } from "../field-error.js"
import { StatusMessage } from "./messages.js"
import { cn, useAutoParts } from "../parts.js"
import { Root } from "../root.js"
import { filterFields } from "./filter-fields.js"
import { TableHead, TableRows } from "./TableBody.js"
import { BulkBar, FilterControls, SearchBox } from "./TableToolbar.js"
import type { TableAction } from "./use-bulk-action.js"
import type { ListSort, Row, RowShape } from "../lib/list-types.js"
import { useRecordList, type RecordList } from "./use-record-list.js"

export interface AutoTableProps<TRow extends RowShape = Row> {
  /** The table to list, by the name the model details know it by. */
  model: string
  /** The columns to show, in order. By default the fields the model marks as list columns. */
  columns?: readonly TableColumn<TRow>[] | undefined
  /** Fields to leave out of the columns. */
  excludeColumns?: readonly string[] | undefined
  /** Equality filters that always apply, keyed by field name. */
  filter?: Record<string, unknown> | undefined
  /** The order the table starts in, ahead of the model's own. */
  initialSort?: ListSort | undefined
  /** Rows to a page. Default 20. */
  pageSize?: number | undefined
  /** Show a search box. Default true, and it shows only when the model has text fields to search. */
  searchable?: boolean | undefined
  /** Show every row at once, with no pager and no count read. Default true: a page at a time. */
  paginate?: boolean | undefined
  /**
   * Filter controls: true for each filterable field of the model (the default), false for none, or
   * the names of the fields to keep a control for. A name that is not a field is an error.
   */
  filterable?: boolean | readonly string[] | undefined
  /** Show a box on each row. Default true when `actions` are given, else false. */
  selectable?: boolean | undefined
  /** Buttons that act on the ticked rows. */
  actions?: readonly TableAction<TRow>[] | undefined
  /** Called with a row when it is clicked, or when Enter is pressed on it. */
  onClick?: ((row: TRow) => void) | undefined
  /** Read the list again when the server says a row of this table changed. Default false. */
  live?: boolean | undefined
  /** What to show when there are no rows. Default: a line in the model's own words. */
  emptyState?: React.ReactNode
  /** Added to the outermost element. */
  className?: string | undefined
  /** Added to the parts inside. */
  classNames?: TableClassNames | undefined
}

/** The pager's label: which rows are shown, and out of how many when the server has counted. */
function pagerLabel<TRow extends RowShape>(list: RecordList<TRow>, pageSize: number): string {
  const from = list.page * pageSize + 1
  const to = from + list.rows.length - 1
  return list.count === null ? `${from} to ${to}` : `${from} to ${to} of ${list.count}`
}

/** The two ways to turn the page: the label, the page it goes to, and whether there is one to go to. */
function pagerSteps<TRow extends RowShape>(list: RecordList<TRow>): { label: string; to: number; available: boolean }[] {
  return [
    { label: "Previous", to: list.page - 1, available: list.hasPrevious },
    { label: "Next", to: list.page + 1, available: list.hasNext },
  ]
}

/** Where the reader is, and the way to the page before and the page after. Nothing when everything fits on one page. */
function TablePager<TRow extends RowShape>({ list, classNames }: { list: RecordList<TRow>; classNames: TableClassNames | undefined }): React.ReactElement | null {
  const { Button, Surface, Text } = useAutoParts()
  if (list.pageSize === null || (!list.hasNext && !list.hasPrevious)) return null
  return (
    <Surface role="navigation" aria-label="Pages" className={cn("flex items-center justify-between gap-2 text-sm", classNames?.pager)}>
      <Text tone="muted">{pagerLabel(list, list.pageSize)}</Text>
      <Surface as="span" className="flex items-center gap-2">
        {pagerSteps(list).map((step) => (
          <Button key={step.label} type="button" variant="secondary" size="sm" disabled={!step.available || list.loading} onClick={() => { list.setPage(step.to) }}>
            {step.label}
          </Button>
        ))}
      </Surface>
    </Surface>
  )
}

/** The words in place of rows: loading, or that there are none. Nothing when there are rows. */
function Placeholder<TRow extends RowShape>({ list, emptyState, className }: { list: RecordList<TRow>; emptyState: React.ReactNode; className: string | undefined }): React.ReactElement | null {
  if (list.rows.length > 0 || list.error !== null) return null
  if (list.loading) return <StatusMessage className={className}>Loading</StatusMessage>
  return <StatusMessage className={className}>{emptyState ?? `No ${list.details.labelPlural} found`}</StatusMessage>
}

/** Said when the server's limit on one read cut a list that is not paginated short: how many are shown, out of how many. */
function Truncated<TRow extends RowShape>({ list }: { list: RecordList<TRow> }): React.ReactElement | null {
  const { Text } = useAutoParts()
  if (!list.truncated || list.count === null) return null
  const shown = list.rows.length.toLocaleString("en-US")
  return <Text as="div" tone="muted" role="status" className="text-sm">{`Showing the first ${shown} of ${list.count.toLocaleString("en-US")}. The server limits one read to ${shown} rows.`}</Text>
}

function Problems({ messages, className }: { messages: (string | null)[]; className: string | undefined }): React.ReactElement | null {
  const shown = messages.filter((m): m is string => m !== null)
  return shown.length === 0 ? null : <>{shown.map((m) => <FieldError key={m} as="div" className={className}>{m}</FieldError>)}</>
}

/**
 * A model's rows as a table, drawn from its model details: the list columns, sorting, paging, a
 * search box, filters, selection with bulk actions, and a message when there is nothing to show.
 * Rows are read as the signed-in person, so it shows what their rules allow and says so when it
 * is refused.
 */
export function AutoTable<TRow extends RowShape = Row>(props: AutoTableProps<TRow>): React.ReactElement
// The untyped form last, so `React.ComponentProps<typeof AutoTable>` reads the untyped row, as it always did.
export function AutoTable(props: AutoTableProps): React.ReactElement
export function AutoTable<TRow extends RowShape>(props: AutoTableProps<TRow>): React.ReactElement {
  const { Surface, Table } = useAutoParts()
  const list = useRecordList<TRow>(props.model, {
    filter: props.filter, initialSort: props.initialSort, pageSize: props.pageSize, columns: props.columns,
    excludeColumns: props.excludeColumns, live: props.live, paginate: props.paginate,
  })
  const actions = props.actions ?? []
  const selectable = props.selectable ?? actions.length > 0
  const classNames = props.classNames
  const showSearch = props.searchable !== false && list.searchFields.length > 0
  return (
    <Root className={props.className} base="flex flex-col gap-3">
      <Surface className={cn("flex flex-wrap items-center gap-2", classNames?.toolbar)}>
        {showSearch && <SearchBox list={list} classNames={classNames} />}
        <FilterControls list={list} fields={filterFields(list.details, props.filterable)} classNames={classNames} />
        {selectable && <BulkBar list={list} classNames={classNames} actions={actions} />}
      </Surface>
      <Problems messages={[list.error?.message ?? null, list.bulk.error]} className={classNames?.error} />
      <Table aria-label={list.details.labelPlural} aria-busy={list.loading} className={classNames?.table}>
        <TableHead list={list} classNames={classNames} selectable={selectable} />
        <TableRows list={list} classNames={classNames} selectable={selectable} onClick={props.onClick} />
      </Table>
      <Truncated list={list} />
      <Placeholder list={list} emptyState={props.emptyState} className={classNames?.empty} />
      <TablePager list={list} classNames={classNames} />
    </Root>
  )
}
