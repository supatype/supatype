import { useCallback, useMemo, useRef, useState } from "react"
import type { AnyDatabase, SupatypeError } from "@supatype/client"
import type { ModelDetails } from "@supatype/common/model-details"
import { useModelDetails } from "../use-model-details.js"
import { useQuery } from "../../useQuery.js"
import { useMutation } from "../../useMutation.js"
import { changedFields, formValuesOf, keyFilter, sameValue, type FormMode, type FormValues } from "./record-shape.js"
import { saveRecord, type SaveFailure, type SaveInput, type SaveResult } from "./save-record.js"

/** Which record the form is for, and what a new one starts with. */
export interface RecordFormOptions {
  /** The key of the record to change. With neither `id` nor `findBy`, the form makes a new record. */
  id?: string | number | undefined
  /** Columns that name the record to change, when it has no single-column key or is found another way. */
  findBy?: Record<string, unknown> | undefined
  /** Values a new record starts with, and is written with. Not used for a record that exists. */
  defaultValues?: FormValues | undefined
}

/** Where loading the record stands. A form that makes a new record is always `ready`. */
export type RecordStatus = "loading" | "ready" | "missing" | "failed"

export interface RecordForm {
  model: ModelDetails
  mode: FormMode
  status: RecordStatus
  /** Why the record could not be read, when `status` is `failed`. */
  loadError: SupatypeError | null
  /** Names the record being edited, and changes when another is loaded. */
  recordKey: string
  values: FormValues
  setValue(name: string, value: unknown): void
  /** The sentence under each field a check or a refusal named, by field name. */
  errors: Record<string, string>
  /** Why the last save failed, for the form as a whole. */
  message: string | null
  /** What a save would send, by field name: the changed fields of a record, or what was typed in a new one. */
  changed: FormValues
  hasChanges: boolean
  saving: boolean
  /** Check and write the record. Never throws. */
  save(): Promise<SaveResult>
}

interface Loaded {
  mode: FormMode
  filter: Record<string, unknown> | undefined
  row: FormValues | undefined
  status: RecordStatus
  error: SupatypeError | null
}

/** The row an update changes after a save: what the server returned, or the changes where it returned none. */
interface Applied {
  source: FormValues | undefined
  values: FormValues
}

interface Problems {
  message: string | null
  fieldErrors: Record<string, string>
}

const NO_PROBLEMS: Problems = { message: null, fieldErrors: {} }

/** The filters that name the record, or undefined for a new one. */
function lookupOf(model: ModelDetails, { id, findBy }: RecordFormOptions): Record<string, unknown> | undefined {
  if (findBy !== undefined) return findBy
  if (id === undefined) return undefined
  const [key, ...rest] = model.primaryKey
  if (key === undefined || rest.length > 0) {
    throw new Error(`The "${model.tableName}" key has ${model.primaryKey.length} columns, so one id cannot name a record. Pass findBy with a value for each.`)
  }
  return { [key]: id }
}

function useLoadedRecord(model: ModelDetails, options: RecordFormOptions): Loaded {
  const filter = lookupOf(model, options)
  // Draft and published states attach here: a model that keeps drafts is read with `draft: true` and
  // saved with `publish`. Not part of this release, so the published row is read and written as it is.
  const query = useQuery<AnyDatabase, string, FormValues>(model.tableName, {
    ...(filter !== undefined && { filter }),
    limit: 1,
    enabled: filter !== undefined,
  })
  const row = query.data?.[0]
  if (filter === undefined) return { mode: "create", filter, row: undefined, status: "ready", error: null }
  if (query.error !== null) return { mode: "edit", filter, row, status: "failed", error: query.error }
  if (query.loading) return { mode: "edit", filter, row, status: "loading", error: null }
  return { mode: "edit", filter, row, status: row === undefined ? "missing" : "ready", error: null }
}

/** `value`, or the last value that held the same thing, so an inline object does not look new every render. */
function useSteady<T>(value: T): T {
  const kept = useRef(value)
  if (!sameValue(kept.current, value)) kept.current = value
  return kept.current
}

function useBaseValues(model: ModelDetails, loaded: Loaded, defaults: FormValues, applied: Applied | null): FormValues {
  const { mode, row } = loaded
  return useMemo(() => {
    if (mode === "create") return defaults
    if (row === undefined) return {}
    const fromRow = formValuesOf(model, row)
    return applied?.source === row ? { ...fromRow, ...applied.values } : fromRow
  }, [model, mode, row, defaults, applied])
}

function useProblems(): { problems: Problems; setProblems: (next: Problems) => void; clearField: (name: string) => void } {
  const [problems, setProblems] = useState<Problems>(NO_PROBLEMS)
  const clearField = useCallback((name: string) => {
    setProblems((now) => {
      if (!(name in now.fieldErrors)) return now
      const { [name]: _gone, ...rest } = now.fieldErrors
      return { ...now, fieldErrors: rest }
    })
  }, [])
  return { problems, setProblems, clearField }
}

/** What a form holds of one record: what is typed over what was read, and what a save would send. */
interface Typed {
  values: FormValues
  changed: FormValues
  toWrite: FormValues
  setValue(name: string, value: unknown): void
  forget(): void
}

function useTypedValues(model: ModelDetails, loaded: Loaded, defaults: FormValues, applied: Applied | null): Typed {
  const [edits, setEdits] = useState<FormValues>({})
  const base = useBaseValues(model, loaded, defaults, applied)
  const values = useMemo(() => ({ ...base, ...edits }), [base, edits])
  const changed = useMemo(() => (loaded.mode === "edit" ? changedFields(model, base, values) : edits), [model, loaded.mode, base, values, edits])
  const toWrite = useMemo(() => (loaded.mode === "edit" ? changed : { ...defaults, ...edits }), [loaded.mode, changed, defaults, edits])
  const setValue = useCallback((name: string, value: unknown) => { setEdits((now) => ({ ...now, [name]: value })) }, [])
  const forget = useCallback(() => { setEdits({}) }, [])
  return { values, changed, toWrite, setValue, forget }
}

interface Saving {
  save(): Promise<SaveResult>
  saving: boolean
}

/** The writes of the table, as the signed-in person. */
function useWriters(table: string): Pick<SaveInput, "insert" | "update"> {
  const insert = useMutation<AnyDatabase, string, FormValues>(table, "insert")
  const update = useMutation<AnyDatabase, string, FormValues>(table, "update")
  return useMemo(() => ({ insert: insert.mutate, update: update.mutate }), [insert.mutate, update.mutate])
}

interface SaveWiring {
  model: ModelDetails
  loaded: Loaded
  typed: Typed
  onFailed(failure: SaveFailure | null): void
  onApplied(applied: Applied): void
}

/** Saves the record, and reports what became of it to the state that shows it. */
function useSaving({ model, loaded, typed, onFailed, onApplied }: SaveWiring): Saving {
  const [saving, setSaving] = useState(false)
  const writers = useWriters(model.tableName)
  const { values, toWrite, changed, forget } = typed
  const save = useCallback(async (): Promise<SaveResult> => {
    setSaving(true)
    const filter = (loaded.row === undefined ? undefined : keyFilter(model, loaded.row)) ?? loaded.filter
    const result = await saveRecord({ model, mode: loaded.mode, values, toWrite, filter, ...writers })
    setSaving(false)
    onFailed(result.ok ? null : result.failure)
    if (result.ok && result.sent) {
      forget()
      if (loaded.mode === "edit") onApplied({ source: loaded.row, values: result.record === null ? changed : formValuesOf(model, result.record) })
    }
    return result
  }, [model, loaded, values, toWrite, changed, forget, writers, onFailed, onApplied])
  return { save, saving }
}

/**
 * The values, errors and save of one record of a model, as the signed-in person.
 *
 * `model` is the table name, as `useQuery` takes it. A record that exists is read with `useQuery`
 * and a save sends only the fields that changed, through `useMutation`; a new record sends what was
 * typed beside its `defaultValues`.
 */
export function useRecordForm(model: string, options: RecordFormOptions = {}): RecordForm {
  const details = useModelDetails(model)
  const loaded = useLoadedRecord(details, options)
  const defaults = useSteady(options.defaultValues ?? {})
  const [applied, setApplied] = useState<Applied | null>(null)
  const { problems, setProblems, clearField } = useProblems()
  const typed = useTypedValues(details, loaded, defaults, applied)
  const onFailed = useCallback((failure: SaveFailure | null) => { setProblems(failure ?? NO_PROBLEMS) }, [setProblems])
  const { save, saving } = useSaving({ model: details, loaded, typed, onFailed, onApplied: setApplied })
  const { setValue: typeInto } = typed
  const setValue = useCallback((name: string, value: unknown) => { typeInto(name, value); clearField(name) }, [typeInto, clearField])
  return {
    model: details,
    mode: loaded.mode,
    status: loaded.status,
    loadError: loaded.error,
    recordKey: loaded.row === undefined ? "new" : JSON.stringify(keyFilter(details, loaded.row) ?? loaded.filter),
    values: typed.values,
    setValue,
    errors: problems.fieldErrors,
    message: problems.message,
    changed: typed.changed,
    hasChanges: Object.keys(typed.changed).length > 0,
    saving,
    save,
  }
}
