import { useCallback, useState } from "react"
import type { ModelConfig } from "../config.js"
import type { RecordDraft } from "../lib/duplicate-record.js"
import { recordTitle } from "../lib/record-title.js"
import { fieldsAt, personColumns, storedColumns } from "../lib/unsaved.js"
import { useEditCount, type EditCount } from "./useEditCount.js"
import { useExternalRevisions } from "./useExternalRevisions.js"
import { useLatestState, type Updater } from "./useLatestState.js"
import { useLocale } from "./useLocale.js"
import { useRefusal, type Refusal } from "./useRefusal.js"

/** What an open record's form holds. */
export interface RecordState {
  values: Record<string, unknown>
  setValues: Updater<Record<string, unknown>>
  valuesRef: { current: Record<string, unknown> }
  /** The record as last loaded or saved: a save sends what differs from it. */
  baseline: Record<string, unknown> | null
  setBaseline: Updater<Record<string, unknown> | null>
  baselineRef: { current: Record<string, unknown> | null }
  refusal: Refusal
  /** The form holds edits nobody has saved: the publish panel says "Changed" and offers to publish them. */
  dirty: boolean
  setDirty: (dirty: boolean) => void
  edits: EditCount
  /** Change several values at once, as an edit. */
  change: (next: Record<string, unknown>) => void
  changeField: (fieldName: string, value: unknown) => void
  revisions: Record<string, number>
}

export function useRecordState(model: ModelConfig, draft: RecordDraft | undefined): RecordState {
  const [values, setValues, valuesRef] = useLatestState<Record<string, unknown>>(draft?.values ?? {})
  const [baseline, setBaseline, baselineRef] = useLatestState<Record<string, unknown> | null>(null)
  // Field errors are keyed by column. Both sources land there: a bound or constraint Studio checked
  // itself, and the server's refusal, which names the column it refused where it can.
  const refusal = useRefusal(draft?.fieldErrors ?? {})
  const [dirty, setDirty] = useState(false)
  const edits = useEditCount()
  const revisions = useExternalRevisions(model.fields, values)
  const change = useCallback((next: Record<string, unknown>): void => {
    edits.edited()
    setDirty(true)
    setValues((previous) => ({ ...previous, ...next }))
  }, [edits, setValues])
  const changeField = useCallback((fieldName: string, value: unknown): void => { change({ [fieldName]: value }) }, [change])
  return { values, setValues, valuesRef, baseline, setBaseline, baselineRef, refusal, dirty, setDirty, edits, change, changeField, revisions }
}

/** One write that reached a record: which fields it changed. */
export interface WrittenChange {
  recordId: string | undefined
  /** The changed columns, by their stored names, for the page to read again. */
  names: string[]
  /** Their labels, for a person; empty where the act changed no words of theirs (publish, delete). */
  labels: string[]
  title: string
}

export interface Announce {
  /** A write changed these columns of the record (`id` where it was only just created). */
  written: (columns: readonly string[], id?: string) => void
  /** An act changed the record as a whole (publish, delete): everything a person fills may differ. */
  writtenAll: () => void
}

interface Announced {
  model: ModelConfig
  recordId: string | undefined
  values: { current: Record<string, unknown> }
  onWritten: ((change: WrittenChange) => void) | undefined
}

/** Tells whoever is listening what each write of a record changed. */
export function useAnnounce({ model, recordId, values, onWritten }: Announced): Announce {
  const { currentLocale, defaultLocale } = useLocale()
  const tell = (columns: readonly string[], id: string | undefined, named: boolean): void => {
    const names = personColumns(model, columns)
    const labels = named ? fieldsAt(model.fields, names).map((f) => f.label) : []
    onWritten?.({ recordId: id, names, labels, title: recordTitle(model, values.current, currentLocale, defaultLocale) })
  }
  return {
    written: (columns, id = recordId) => { tell(columns, id, true) },
    writtenAll: () => { tell(storedColumns(model.fields), recordId, false) },
  }
}
