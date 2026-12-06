"use client"

import React from "react"
import { cn } from "@supatype/ui"
import type { ResolvedColumn } from "./columns.js"
import type { TableClassNames } from "./classnames.js"
import { cellText } from "./lib/cell-text.js"
import { useTableParts } from "./parts.js"
import type { RecordList, Row } from "./use-record-list.js"

interface TableSlots {
  list: RecordList
  columns: readonly ResolvedColumn[]
  classNames: TableClassNames | undefined
}

/** How a heading reads its order, for assistive technology. */
function ariaSort(list: RecordList, column: ResolvedColumn): "ascending" | "descending" | undefined {
  if (!column.sortable || list.sort?.field !== column.key) return undefined
  return list.sort.direction === "asc" ? "ascending" : "descending"
}

function HeadCell({ list, column, classNames }: Omit<TableSlots, "columns"> & { column: ResolvedColumn }): React.ReactElement {
  const { Th, Button } = useTableParts()
  const sort = ariaSort(list, column)
  const arrow = sort === undefined ? "" : sort === "ascending" ? " ↑" : " ↓"
  return (
    <Th scope="col" aria-sort={sort} className={classNames?.header}>
      {column.sortable ? (
        <Button type="button" variant="ghost" size="xs" onClick={() => { list.toggleSort(column.key) }}>
          {`${column.header}${arrow}`}
        </Button>
      ) : column.header}
    </Th>
  )
}

export interface TableHeadProps extends TableSlots {
  selectable: boolean
}

/** The heading row: a box that ticks the page, then a heading for each column, a button where it can be sorted. */
export function TableHead({ list, columns, classNames, selectable }: TableHeadProps): React.ReactElement {
  const { THead, Tr, Th, Checkbox } = useTableParts()
  return (
    <THead>
      <Tr>
        {selectable && (
          <Th scope="col" className={classNames?.header}>
            <Checkbox aria-label="Select all" checked={list.selection.allSelected} onChange={() => { list.selection.toggleAll() }} />
          </Th>
        )}
        {columns.map((column) => <HeadCell key={column.key} list={list} column={column} classNames={classNames} />)}
      </Tr>
    </THead>
  )
}

/**
 * What one cell draws. The single place a cell decides: an app's own cell, else the value as its
 * field reads in a list. A value the person may not see is decided here too, when that is built.
 */
function CellContent({ column, row }: { column: ResolvedColumn; row: Row }): React.ReactNode {
  const { CellValue } = useTableParts()
  if (column.render !== null) return column.render(row)
  if (column.field === null) return null
  const cell = cellText(column.field, row[column.field.name])
  return <CellValue tone={cell.tone} {...(cell.title !== undefined && { title: cell.title })}>{cell.text}</CellValue>
}

export interface TableRowsProps extends TableSlots {
  selectable: boolean
  onClick: ((row: Row) => void) | undefined
}

function stopped(event: { stopPropagation: () => void }): void {
  event.stopPropagation()
}

function BodyRow({ row, list, columns, classNames, selectable, onClick }: TableRowsProps & { row: Row }): React.ReactElement {
  const { Tr, Td, Checkbox } = useTableParts()
  const open = onClick === undefined ? undefined : (): void => { onClick(row) }
  return (
    <Tr
      className={cn(onClick !== undefined && "cursor-pointer", classNames?.row)}
      {...(open !== undefined && {
        onClick: open,
        tabIndex: 0,
        onKeyDown: (event: React.KeyboardEvent) => { if (event.key === "Enter") open() },
      })}
    >
      {selectable && (
        <Td className={classNames?.cell} onClick={stopped}>
          <Checkbox aria-label="Select row" checked={list.selection.isSelected(row)} onChange={() => { list.selection.toggle(row) }} />
        </Td>
      )}
      {columns.map((column) => <Td key={column.key} className={classNames?.cell}><CellContent column={column} row={row} /></Td>)}
    </Tr>
  )
}

/** The rows of the page. */
export function TableRows(props: TableRowsProps): React.ReactElement {
  const { TBody } = useTableParts()
  return <TBody>{props.list.rows.map((row, index) => <BodyRow key={rowId(props.list, row, index)} row={row} {...props} />)}</TBody>
}

function rowId(list: RecordList, row: Row, index: number): string {
  const key = list.details.primaryKey.map((column) => String(row[column] ?? "")).join("/")
  return key === "" ? String(index) : key
}
