import React, { useCallback, useEffect, useRef, useState } from "react"
import { useLocation } from "react-router-dom"
import { useOutsidePress } from "@supatype/editor"
import type { ModelConfig } from "../config.js"
import { useAdminClient } from "../hooks/useAdminClient.js"
import { useDebouncedValue } from "../hooks/useDebouncedValue.js"
import { useLocale } from "../hooks/useLocale.js"
import { useSearchColumns } from "../hooks/useSearchColumns.js"
import { isJsonObject } from "../lib/json.js"
import { getLocalizedFieldValue } from "../lib/localized-field.js"
import { modelRecordsQuery } from "../lib/model-records.js"
import { useStudioNavigate } from "../hooks/usePlaces.js"
import { keyFields, keyLabel, recordHref, recordIdOf } from "../lib/record-key.js"
import { recordTitleColumn } from "../lib/record-title.js"
import { IconChevronDown } from "./icons.js"
import { LeaveUnsavedQuestion } from "./LeaveUnsavedQuestion.js"
import { Button, Input, ListButton, Popover } from "./ui.js"

/** The record open in Galley, which the title pill switches from. */
export interface RecordSwitch {
  model: ModelConfig
  recordId: string
  /** The form holds edits nobody has saved, so leaving asks first. */
  dirty: boolean
  /** Told when the person chose to leave without saving. */
  onLeave?: (() => void) | undefined
}

/** How many records the list shows; a search finds the rest. */
const CHOICES = 20

interface Choice {
  id: string
  label: string
}

interface Choices {
  choices: Choice[]
  error: string | null
}

/** What a record is called in the list: its title in the editing language, or its key. */
function useChoiceLabel(model: ModelConfig): (row: Record<string, unknown>) => string {
  const { currentLocale, defaultLocale } = useLocale()
  const column = recordTitleColumn(model)
  const localized = model.fields.some((f) => f.name === column && f.localized)
  return useCallback((row) => {
    const value = column === undefined ? undefined : getLocalizedFieldValue(row[column], localized, currentLocale, defaultLocale)
    if (typeof value === "string" && value.trim() !== "") return value
    return typeof value === "number" ? String(value) : keyLabel(model, row)
  }, [model, column, localized, currentLocale, defaultLocale])
}

/** The model's first records in its list order, or those a search for `term` finds. */
function useRecordChoices(model: ModelConfig, term: string): Choices {
  const client = useAdminClient()
  const searchable = useSearchColumns(model)
  const labelOf = useChoiceLabel(model)
  const titleColumn = recordTitleColumn(model)
  const [found, setFound] = useState<Choices>({ choices: [], error: null })
  useEffect(() => {
    let current = true
    // The key and the title are all a choice shows: a row can hold whole documents.
    const columns = [...new Set([...keyFields(model), ...(titleColumn === undefined ? [] : [titleColumn])])].join(",")
    void modelRecordsQuery(client, model, { columns, search: term, searchable }).range(0, CHOICES - 1).then(
      (result) => {
        if (!current) return
        if (result.error) { setFound({ choices: [], error: result.error.message }); return }
        const rows = (result.data ?? []).filter(isJsonObject)
        setFound({ choices: rows.map((row) => ({ id: recordIdOf(model, row), label: labelOf(row) })), error: null })
      },
      (err: unknown) => { if (current) setFound({ choices: [], error: err instanceof Error ? err.message : "Could not load records" }) },
    )
    return () => { current = false }
  }, [client, model, titleColumn, term, searchable, labelOf])
  return found
}

/**
 * Goes to another record of the model in the same view, keeping the address's view, pane and
 * language. Over unsaved edits it asks first: `leaving` is the record it would go to.
 */
function useSwitchTo(switcher: RecordSwitch): { go: (id: string) => void; leaving: string | null; confirm: () => void; cancel: () => void } {
  const navigate = useStudioNavigate()
  const { search } = useLocation()
  const [leaving, setLeaving] = useState<string | null>(null)
  const goNow = (id: string): void => { navigate(`${recordHref(switcher.model, id)}${search}`) }
  return {
    go: (id) => { if (switcher.dirty) setLeaving(id); else goNow(id) },
    leaving,
    confirm: () => {
      if (leaving === null) return
      switcher.onLeave?.()
      goNow(leaving)
    },
    cancel: () => { setLeaving(null) },
  }
}

interface RecordListProps {
  switcher: RecordSwitch
  /** The pill and its list: a press outside it closes the list. Listened for only while it is open. */
  within: React.RefObject<HTMLDivElement | null>
  onClose: () => void
  onPick: (id: string) => void
}

/** The list the pill opens: a search box over the records it finds. */
function RecordList({ switcher, within, onClose, onPick }: RecordListProps): React.ReactElement {
  useOutsidePress(within, onClose)
  const [term, setTerm] = useState("")
  const settled = useDebouncedValue(term.trim(), 250)
  const { choices, error } = useRecordChoices(switcher.model, settled)
  return (
    <Popover role="dialog" aria-label={`Switch ${switcher.model.label}`} className="left-1/2 right-auto w-80 -translate-x-1/2 space-y-1.5">
      <Input autoFocus aria-label={`Search ${switcher.model.labelPlural}`} placeholder={`Search ${switcher.model.labelPlural.toLowerCase()}`} value={term} onChange={(e) => { setTerm(e.target.value) }} />
      {error !== null && <p className="px-2 py-1 text-xs text-destructive-text">{error}</p>}
      {error === null && choices.length === 0 && <p className="px-2 py-1 text-xs text-muted-foreground">No {switcher.model.labelPlural.toLowerCase()} found</p>}
      <div role="listbox" aria-label={switcher.model.labelPlural} className="max-h-72 overflow-y-auto">
        {choices.map((choice) => {
          const isOpen = choice.id === switcher.recordId
          return (
            <ListButton key={choice.id} role="option" selected={isOpen} aria-selected={isOpen} className="text-sm" onClick={() => { onPick(choice.id) }}>
              <span className="min-w-0 truncate" title={choice.label}>{choice.label}</span>
            </ListButton>
          )
        })}
      </div>
    </Popover>
  )
}

/**
 * The record's name at the top bar's centre, which opens a list of the model's other records to
 * switch to, with a search for the ones past the first twenty.
 */
export function GalleyRecordSwitcher({ switcher, children }: { switcher: RecordSwitch; children: React.ReactNode }): React.ReactElement {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => { setOpen(false) }, [])
  const to = useSwitchTo(switcher)
  return (
    <div ref={ref} data-galley-title className="relative hidden min-w-0 max-w-sm lg:inline-flex" onKeyDown={(e) => { if (e.key === "Escape") close() }}>
      <Button variant="secondary" size="xs" aria-haspopup="dialog" aria-expanded={open} className="min-w-0 max-w-full rounded-full bg-transparent px-3 text-xs font-normal text-muted-foreground" onClick={() => { setOpen(!open) }}>
        <span className="truncate">{children}</span>
        <IconChevronDown size={12} />
      </Button>
      {open && <RecordList switcher={switcher} within={ref} onClose={close} onPick={(id) => { close(); if (id !== switcher.recordId) to.go(id) }} />}
      {to.leaving !== null && <LeaveUnsavedQuestion what={`This ${switcher.model.label.toLowerCase()}`} act={to.confirm} onClose={to.cancel} />}
    </div>
  )
}
