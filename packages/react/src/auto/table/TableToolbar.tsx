"use client"

import React from "react"
import type { ModelFieldDetails } from "@supatype/common/model-details"
import type { TableClassNames } from "./classnames.js"
import type { RowShape } from "../lib/list-types.js"
import { cn, useAutoParts } from "../parts.js"
import { filterChoices } from "./filter-fields.js"
import type { TableAction } from "./use-bulk-action.js"
import type { RecordList } from "./use-record-list.js"

interface ListSlots<TRow extends RowShape> {
  list: RecordList<TRow>
  classNames: TableClassNames | undefined
}

/** The search box. The list reads once typing has paused; a read overtaken by a newer one is dropped. */
export function SearchBox<TRow extends RowShape>({ list, classNames }: ListSlots<TRow>): React.ReactElement {
  const { Input } = useAutoParts()
  return (
    <Input
      type="search"
      aria-label={`Search ${list.details.labelPlural}`}
      placeholder={`Search ${list.details.labelPlural}`}
      value={list.search}
      onChange={(event) => { list.setSearch(event.target.value) }}
      className={cn("w-64", classNames?.search)}
    />
  )
}

function FilterControl<TRow extends RowShape>({ list, field, classNames }: ListSlots<TRow> & { field: ModelFieldDetails }): React.ReactElement | null {
  const { Select } = useAutoParts()
  const choices = filterChoices(field)
  if (choices === null) return null
  const current = list.filters[field.name]
  return (
    <Select
      aria-label={`Filter by ${field.label}`}
      value={current === undefined ? "" : String(current)}
      onChange={(event) => { list.setFilter(field.name, event.target.value === "" ? undefined : event.target.value) }}
      className={cn("w-40", classNames?.filter)}
    >
      <option value="">{`All ${field.label}`}</option>
      {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
    </Select>
  )
}

export interface FilterControlsProps<TRow extends RowShape> extends ListSlots<TRow> {
  /** The fields to offer a filter on, as `filterFields` worked them out. */
  fields: readonly ModelFieldDetails[]
}

/** One filter for each of `fields` that has a fixed set of values. */
export function FilterControls<TRow extends RowShape>({ list, fields, classNames }: FilterControlsProps<TRow>): React.ReactElement {
  return <>{fields.map((field) => <FilterControl key={field.name} list={list} field={field} classNames={classNames} />)}</>
}

interface BulkBarProps<TRow extends RowShape> extends ListSlots<TRow> {
  actions: readonly TableAction<TRow>[]
}

/** How many rows are ticked, and a button for each action that can run on them. Nothing while none are. */
export function BulkBar<TRow extends RowShape>({ list, classNames, actions }: BulkBarProps<TRow>): React.ReactElement | null {
  const { Badge, Button } = useAutoParts()
  const count = list.selection.selectedRows.length
  if (count === 0 || actions.length === 0) return null
  return (
    <>
      <Badge className={classNames?.bulk}>{`${count} selected`}</Badge>
      {actions.map((action) => (
        <Button
          key={action.label}
          type="button"
          variant={action.variant ?? "secondary"}
          size="sm"
          disabled={list.bulk.busy !== null}
          onClick={() => { void list.bulk.start(action) }}
          className={classNames?.action}
        >
          {action.label}
        </Button>
      ))}
    </>
  )
}
