"use client"

import React from "react"
import type { ModelFieldDetails } from "@supatype/common/model-details"
import type { TableClassNames } from "./classnames.js"
import { yesNo } from "../lib/yes-no.js"
import { modelWords } from "./model-words.js"
import { cn, useAutoParts } from "../parts.js"
import type { TableAction } from "./use-bulk-action.js"
import type { RecordList } from "./use-record-list.js"

interface ListSlots {
  list: RecordList
  classNames: TableClassNames | undefined
}

/** The search box. The list reads once typing has paused; a read overtaken by a newer one is dropped. */
export function SearchBox({ list, classNames }: ListSlots): React.ReactElement {
  const { Input } = useAutoParts()
  const words = modelWords(list.details)
  return (
    <Input
      type="search"
      aria-label={`Search ${words.many}`}
      placeholder={`Search ${words.many}`}
      value={list.search}
      onChange={(event) => { list.setSearch(event.target.value) }}
      className={cn("w-64", classNames?.search)}
    />
  )
}

/** The values a filter on this field offers, or null when the field has no fixed set to pick from. */
function filterChoices(field: ModelFieldDetails): { value: string; label: string }[] | null {
  if (field.widget === "boolean") return [{ value: "true", label: yesNo(true) }, { value: "false", label: yesNo(false) }]
  if (field.widget === "select") return (field.options?.values ?? []).map((value) => ({ value, label: value }))
  return null
}

function FilterControl({ list, field, classNames }: ListSlots & { field: ModelFieldDetails }): React.ReactElement | null {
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

/** One filter for each field the model marks filterable that has a fixed set of values. */
export function FilterControls({ list, classNames }: ListSlots): React.ReactElement {
  const filterable = list.details.fields.filter((f) => f.filterable)
  return <>{filterable.map((field) => <FilterControl key={field.name} list={list} field={field} classNames={classNames} />)}</>
}

interface BulkBarProps extends ListSlots {
  actions: readonly TableAction[]
}

/** How many rows are ticked, and a button for each action that can run on them. Nothing while none are. */
export function BulkBar({ list, classNames, actions }: BulkBarProps): React.ReactElement | null {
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
