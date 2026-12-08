"use client"

import React from "react"
import type { ResolvedColumn } from "./columns.js"
import type { TableClassNames } from "./classnames.js"
import { isJsonObject } from "@supatype/common/record-checks"
import { cellText } from "../lib/cell-text.js"
import { maskedScopes, withheldOf, type MaskedScopes, type Withheld } from "../lib/withheld.js"
import { cn, useAutoParts } from "../parts.js"
import type { RecordList } from "./use-record-list.js"
import { asRecord, type Row, type RowShape } from "../lib/list-types.js"

interface TableSlots<TRow extends RowShape> {
  list: RecordList<TRow>
  classNames: TableClassNames | undefined
}

const ARROWS = { ascending: " ↑", descending: " ↓" } as const

/** How a heading reads its order, for assistive technology. */
function ariaSort<TRow extends RowShape>(list: RecordList<TRow>, column: ResolvedColumn<TRow>): "ascending" | "descending" | undefined {
  if (!column.sortable || list.sort?.field !== column.key) return undefined
  return list.sort.direction === "asc" ? "ascending" : "descending"
}

function HeadCell<TRow extends RowShape>({ list, column, classNames }: TableSlots<TRow> & { column: ResolvedColumn<TRow> }): React.ReactElement {
  const { Th, Button } = useAutoParts()
  const sort = ariaSort(list, column)
  const arrow = sort === undefined ? "" : ARROWS[sort]
  return (
    <Th scope="col" aria-sort={sort} className={classNames?.header}>
      {column.sortable ? (
        <Button type="button" variant="ghost" size="xs" className={classNames?.headerButton} onClick={() => { list.toggleSort(column.key) }}>
          {`${column.header}${arrow}`}
        </Button>
      ) : column.header}
    </Th>
  )
}

export interface TableHeadProps<TRow extends RowShape = Row> extends TableSlots<TRow> {
  selectable: boolean
}

/** The heading row: a box that ticks the page, then a heading for each column, a button where it can be sorted. */
export function TableHead<TRow extends RowShape>({ list, classNames, selectable }: TableHeadProps<TRow>): React.ReactElement {
  const { THead, Tr, Th, Checkbox } = useAutoParts()
  return (
    <THead className={classNames?.head}>
      <Tr>
        {selectable && (
          <Th scope="col" className={classNames?.header}>
            <Checkbox aria-label="Select all" className={classNames?.checkbox} checked={list.selection.allSelected} onChange={() => { list.selection.toggleAll() }} />
          </Th>
        )}
        {list.columns.map((column) => <HeadCell key={column.key} list={list} column={column} classNames={classNames} />)}
      </Tr>
    </THead>
  )
}

/** What a cell needs: its column and row, which columns were withheld, and the padlock's class. */
interface CellProps<TRow extends RowShape> {
  column: ResolvedColumn<TRow>
  row: TRow
  scopes: MaskedScopes
  withheldClass: string | undefined
}

/** A cell's value, and whether it was withheld: read off the row itself, or off the linked record the column reaches into. */
function readCell(column: Pick<ResolvedColumn, "field" | "link">, row: Row, scopes: MaskedScopes): { value: unknown; withheld: Withheld | undefined } {
  const { field, link } = column
  if (field === null) return { value: undefined, withheld: undefined }
  if (link === null) return { value: row[field.name], withheld: withheldOf(field, row, scopes) }
  const linked = row[link.alias]
  // The server names only the table's own columns as withheld, so a linked value it withheld arrives as null and reads as empty.
  return { value: isJsonObject(linked) ? linked[link.column] : undefined, withheld: undefined }
}

/**
 * What one cell draws. The single place a cell decides: an app's own cell, else a padlock for a value
 * the server withheld, else the value as its field reads in a list.
 */
function CellContent<TRow extends RowShape>({ column, row, scopes, withheldClass }: CellProps<TRow>): React.ReactNode {
  const { Text, WithheldValue } = useAutoParts()
  if (column.render !== null) return column.render(row)
  if (column.field === null) return null
  const { value, withheld } = readCell(column, asRecord(row), scopes)
  if (withheld !== undefined) return <WithheldValue access={withheld} {...(withheldClass !== undefined && { className: withheldClass })} />
  const cell = cellText(column.field, value)
  return <Text tone={cell.tone} {...(cell.title !== undefined && { title: cell.title })}>{cell.text}</Text>
}

export interface TableRowsProps<TRow extends RowShape = Row> extends TableSlots<TRow> {
  selectable: boolean
  onClick: ((row: TRow) => void) | undefined
}

function stopped(event: { stopPropagation: () => void }): void {
  event.stopPropagation()
}

function BodyRow<TRow extends RowShape>({ row, list, classNames, selectable, onClick, scopes }: TableRowsProps<TRow> & { row: TRow; scopes: MaskedScopes }): React.ReactElement {
  const { Tr, Td, Checkbox } = useAutoParts()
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
          <Checkbox aria-label="Select row" className={classNames?.checkbox} checked={list.selection.isSelected(row)} onChange={() => { list.selection.toggle(row) }} />
        </Td>
      )}
      {list.columns.map((column) => <Td key={column.key} className={classNames?.cell}><CellContent column={column} row={row} scopes={scopes} withheldClass={classNames?.withheld} /></Td>)}
    </Tr>
  )
}

/** The rows of the page. */
export function TableRows<TRow extends RowShape>(props: TableRowsProps<TRow>): React.ReactElement {
  const { TBody } = useAutoParts()
  const scopes = React.useMemo(() => maskedScopes(props.list.maskedFields), [props.list.maskedFields])
  return <TBody className={props.classNames?.body}>{props.list.rows.map((row, index) => <BodyRow key={props.list.rowKeys[index]} row={row} scopes={scopes} {...props} />)}</TBody>
}
