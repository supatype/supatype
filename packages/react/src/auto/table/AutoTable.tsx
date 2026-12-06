"use client"

import React from "react"
import { cn } from "@supatype/ui"
import { resolveColumns, type TableColumn } from "./columns.js"
import type { TableClassNames } from "./classnames.js"
import { LiveRefetch } from "./LiveRefetch.js"
import { modelWords } from "./model-words.js"
import { useTableParts } from "./parts.js"
import { TableHead, TableRows } from "./TableBody.js"
import { BulkBar, FilterControls, SearchBox } from "./TableToolbar.js"
import { useBulkAction, type TableAction } from "./use-bulk-action.js"
import { useRecordList, type ListSort, type RecordList, type Row } from "./use-record-list.js"

export interface AutoTableProps {
  /** The table to list, by the name the model details know it by. */
  model: string
  /** The columns to show, in order. By default the fields the model marks as list columns. */
  columns?: readonly TableColumn[] | undefined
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
  /** Show a box on each row. Default true when `actions` are given, else false. */
  selectable?: boolean | undefined
  /** Buttons that act on the ticked rows. */
  actions?: readonly TableAction[] | undefined
  /** Called with a row when it is clicked, or when Enter is pressed on it. */
  onClick?: ((row: Row) => void) | undefined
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
function pagerLabel(list: RecordList): string {
  const from = list.page * list.pageSize + 1
  const to = from + list.rows.length - 1
  return list.count === null ? `${from} to ${to}` : `${from} to ${to} of ${list.count}`
}

function TablePager({ list, classNames }: { list: RecordList; classNames: TableClassNames | undefined }): React.ReactElement | null {
  const { Pager } = useTableParts()
  if (!list.hasNext && !list.hasPrevious) return null
  return (
    <Pager
      label={pagerLabel(list)}
      previous={{ label: "Previous", disabled: !list.hasPrevious || list.loading, onClick: () => { list.setPage(list.page - 1) } }}
      next={{ label: "Next", disabled: !list.hasNext || list.loading, onClick: () => { list.setPage(list.page + 1) } }}
      {...(classNames?.pager !== undefined && { className: classNames.pager })}
    />
  )
}

/** The words in place of rows: loading, or that there are none. Nothing when there are rows. */
function Placeholder({ list, emptyState, className }: { list: RecordList; emptyState: React.ReactNode; className: string | undefined }): React.ReactElement | null {
  const { EmptyState } = useTableParts()
  if (list.rows.length > 0 || list.error !== null) return null
  const words = modelWords(list.details)
  if (list.loading) return <EmptyState className={className}>Loading</EmptyState>
  return <EmptyState className={className}>{emptyState ?? `No ${words.many} found`}</EmptyState>
}

function Problems({ messages, className }: { messages: (string | null)[]; className: string | undefined }): React.ReactElement | null {
  const { Alert } = useTableParts()
  const shown = messages.filter((m): m is string => m !== null)
  return shown.length === 0 ? null : <>{shown.map((m) => <Alert key={m} className={className}>{m}</Alert>)}</>
}

/**
 * A model's rows as a table, drawn from its model details: the list columns, sorting, paging, a
 * search box, filters, selection with bulk actions, and a message when there is nothing to show.
 * Rows are read as the signed-in person, so it shows what their rules allow and says so when it
 * is refused.
 */
export function AutoTable(props: AutoTableProps): React.ReactElement {
  const { Card, Table, Toolbar } = useTableParts()
  const list = useRecordList(props.model, { filter: props.filter, initialSort: props.initialSort, pageSize: props.pageSize })
  const columns = resolveColumns(list.details, props.columns, props.excludeColumns)
  const actions = props.actions ?? []
  const selectable = props.selectable ?? actions.length > 0
  const bulk = useBulkAction(list.selection.selectedRows, () => { list.selection.clear(); list.refetch() })
  const classNames = props.classNames
  const showSearch = props.searchable !== false && list.searchFields.length > 0
  return (
    <Card padding="sm" className={cn("flex flex-col gap-3", props.className)}>
      {props.live === true && <LiveRefetch table={list.details.tableName} refetch={list.refetch} />}
      <Toolbar className={classNames?.toolbar}>
        {showSearch && <SearchBox list={list} classNames={classNames} />}
        <FilterControls list={list} classNames={classNames} />
        {selectable && <BulkBar list={list} classNames={classNames} actions={actions} bulk={bulk} />}
      </Toolbar>
      <Problems messages={[list.error?.message ?? null, bulk.error]} className={classNames?.error} />
      <Table aria-label={modelWords(list.details).many} aria-busy={list.loading} className={classNames?.table}>
        <TableHead list={list} columns={columns} classNames={classNames} selectable={selectable} />
        <TableRows list={list} columns={columns} classNames={classNames} selectable={selectable} onClick={props.onClick} />
      </Table>
      <Placeholder list={list} emptyState={props.emptyState} className={classNames?.empty} />
      <TablePager list={list} classNames={classNames} />
    </Card>
  )
}
