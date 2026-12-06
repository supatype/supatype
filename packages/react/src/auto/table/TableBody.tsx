"use client"

import React from "react"
import type { ResolvedColumn } from "./columns.js"
import type { TableClassNames } from "./classnames.js"
import { cellText } from "../lib/cell-text.js"
import { maskedScopes, withheldOf, type MaskedScopes } from "../lib/withheld.js"
import { cn, useAutoParts } from "../parts.js"
import type { RecordList } from "./use-record-list.js"
import type { Row } from "../lib/list-types.js"

interface TableSlots {
  list: RecordList
  classNames: TableClassNames | undefined
}

const ARROWS = { ascending: " ↑", descending: " ↓" } as const

/** How a heading reads its order, for assistive technology. */
function ariaSort(list: RecordList, column: ResolvedColumn): "ascending" | "descending" | undefined {
  if (!column.sortable || list.sort?.field !== column.key) return undefined
  return list.sort.direction === "asc" ? "ascending" : "descending"
}

function HeadCell({ list, column, classNames }: TableSlots & { column: ResolvedColumn }): React.ReactElement {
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

export interface TableHeadProps extends TableSlots {
  selectable: boolean
}

/** The heading row: a box that ticks the page, then a heading for each column, a button where it can be sorted. */
export function TableHead({ list, classNames, selectable }: TableHeadProps): React.ReactElement {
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
interface CellProps {
  column: ResolvedColumn
  row: Row
  scopes: MaskedScopes
  withheldClass: string | undefined
}

/**
 * What one cell draws. The single place a cell decides: an app's own cell, else a padlock for a value
 * the server withheld, else the value as its field reads in a list.
 */
function CellContent({ column, row, scopes, withheldClass }: CellProps): React.ReactNode {
  const { Text, WithheldValue } = useAutoParts()
  if (column.render !== null) return column.render(row)
  if (column.field === null) return null
  const value = row[column.field.name]
  const withheld = withheldOf(column.field, row, scopes)
  if (withheld !== undefined) return <WithheldValue access={withheld} {...(withheldClass !== undefined && { className: withheldClass })} />
  const cell = cellText(column.field, value)
  return <Text tone={cell.tone} {...(cell.title !== undefined && { title: cell.title })}>{cell.text}</Text>
}

export interface TableRowsProps extends TableSlots {
  selectable: boolean
  onClick: ((row: Row) => void) | undefined
}

function stopped(event: { stopPropagation: () => void }): void {
  event.stopPropagation()
}

function BodyRow({ row, list, classNames, selectable, onClick, scopes }: TableRowsProps & { row: Row; scopes: MaskedScopes }): React.ReactElement {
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
export function TableRows(props: TableRowsProps): React.ReactElement {
  const { TBody } = useAutoParts()
  const scopes = React.useMemo(() => maskedScopes(props.list.maskedFields), [props.list.maskedFields])
  return <TBody className={props.classNames?.body}>{props.list.rows.map((row, index) => <BodyRow key={props.list.rowKeys[index]} row={row} scopes={scopes} {...props} />)}</TBody>
}
