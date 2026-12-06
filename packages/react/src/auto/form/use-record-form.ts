import { useCallback, useMemo, useRef, useState, type RefObject } from "react"
import type { AnyDatabase, MaskedField, SupatypeError } from "@supatype/client"
import { reportThrown } from "@supatype/client/bindings"
import type { ModelDetails } from "@supatype/common/model-details"
import { useModelDetails } from "../use-model-details.js"
import { useQuery } from "../../useQuery.js"
import { useMutation } from "../../useMutation.js"
import { maskedScopes, type Withheld } from "../lib/withheld.js"
import { changedFields, columnsToRead, formValuesOf, keyFilter, sameValue, withheldFields, type FormMode, type FormValues } from "./record-shape.js"
import { notSaved, saveRecord, type SaveFailure, type SaveInput, type SaveResult, type SaveSuccess } from "./save-record.js"

/** Which record the form is for, what a new one starts with, and who is told how a save went. */
export interface RecordFormOptions {
  /** The key of the record to change. With neither `id` nor `findBy`, the form makes a new record. */
  id?: string | number | undefined
  /** Columns that name the record to change, when it has no single-column key or is found another way. */
  findBy?: Record<string, unknown> | undefined
  /** Values a new record starts with, and is written with. Not used for a record that exists. */
  defaultValues?: FormValues | undefined
  /** Called after a save that wrote the record. Not called when an existing record had nothing to save. */
  onSuccess?: ((saved: SaveSuccess) => void) | undefined
  /** Called when a save did not happen: a check failed or the server refused. */
  onFailure?: ((failure: SaveFailure) => void) | undefined
}

/** Where loading the record stands. A form that makes a new record is always `ready`. */
export type RecordStatus = "loading" | "ready" | "missing" | "failed"

/** What a form's submit is handed: anything that can have its default action stopped. */
export interface SubmitEvent {
  preventDefault(): void
}

export interface RecordForm {
  model: ModelDetails
  mode: FormMode
  status: RecordStatus
  /** Why the record could not be read, when `status` is `failed`. */
  loadError: SupatypeError | null
  /** Names the record being edited, and changes when another is loaded. */
  recordKey: string
  values: FormValues
  /** The columns the server said a field rule may withhold from the signed-in person, as the record was read. */
  maskedFields: readonly MaskedField[]
  /**
   * The fields whose value the server withheld, by field name: a null in a column it named. A form
   * of your own should lock these and show a padlock. A save never sends them, whatever `setValue` was given.
   */
  withheld: Readonly<Record<string, Withheld>>
  /** Stable: the same function on every draw. */
  setValue(name: string, value: unknown): void
  /** The sentence under each field a check or a refusal named, by field name. */
  errors: Record<string, string>
  /** Why the last save failed, for the form as a whole. */
  message: string | null
  /** What a save would send, by field name: the changed fields of a record, or what was typed in a new one. */
  changed: FormValues
  hasChanges: boolean
  saving: boolean
  /**
   * Check and write the record, then call `onSuccess` or `onFailure`. Never throws. Stable. Called
   * again while a save is under way, it gives back that save, and writes nothing more.
   */
  save(): Promise<SaveResult>
  /** For a form's `onSubmit`: stops the page reloading, then saves. Stable. */
  handleSubmit(event?: SubmitEvent): void
}

interface Loaded {
  mode: FormMode
  filter: Record<string, unknown> | undefined
  /** Names the lookup: what is typed belongs to it, and is dropped when it changes. */
  key: string
  row: FormValues | undefined
  /** The columns the read said may be withheld, as of the row. */
  maskedFields: readonly MaskedField[]
  status: RecordStatus
  error: SupatypeError | null
  refetch(): void
}

interface Problems {
  message: string | null
  fieldErrors: Record<string, string>
}

const NO_PROBLEMS: Problems = { message: null, fieldErrors: {} }
const NO_EDITS: FormValues = {}
const NO_MASKED: readonly MaskedField[] = []
const NOTHING_WITHHELD: Readonly<Record<string, Withheld>> = {}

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

/** A record as it was read: the row, and the columns the read said may be withheld. */
interface ReadRecord {
  row: FormValues
  maskedFields: readonly MaskedField[]
}

/** The record last read for `key`, so a read that fails or finds nothing after one that worked does not take the record away. */
function useKeptRead(key: string, row: FormValues | undefined, maskedFields: readonly MaskedField[]): ReadRecord | undefined {
  const kept = useRef<{ key: string; read: ReadRecord } | null>(null)
  const held = kept.current
  if (row !== undefined && (held?.read.row !== row || held.read.maskedFields !== maskedFields || held.key !== key)) {
    kept.current = { key, read: { row, maskedFields } }
  }
  return kept.current?.key === key ? kept.current.read : undefined
}

function statusOf(row: FormValues | undefined, query: { loading: boolean; error: SupatypeError | null }): RecordStatus {
  if (row !== undefined) return "ready"
  if (query.error !== null) return "failed"
  return query.loading ? "loading" : "missing"
}

function useLoadedRecord(model: ModelDetails, options: RecordFormOptions): Loaded {
  const filter = lookupOf(model, options)
  const key = JSON.stringify([model.tableName, filter ?? null])
  // Draft and published states attach here: a model that keeps drafts is read with `draft: true` and
  // saved with `publish`. Not part of this release, so the published row is read and written as it is.
  const select = useMemo(() => columnsToRead(model), [model])
  const query = useQuery<AnyDatabase, string, FormValues>(model.tableName, {
    ...(filter !== undefined && { filter }),
    select,
    limit: 1,
    enabled: filter !== undefined,
  })
  // While a read is in flight, `data` is still the answer to the last one, which may be another record.
  const first = query.loading ? undefined : query.data?.[0]
  const kept = useKeptRead(key, first, query.maskedFields)
  const row = kept?.row
  if (filter === undefined) return { mode: "create", filter, key, row: undefined, maskedFields: NO_MASKED, status: "ready", error: null, refetch: query.refetch }
  return { mode: "edit", filter, key, row, maskedFields: kept?.maskedFields ?? NO_MASKED, status: statusOf(row, query), error: row === undefined ? query.error : null, refetch: query.refetch }
}

/** `value`, or the last value that held the same thing, so an inline object does not look new every render. */
function useSteady<T>(value: T): T {
  const kept = useRef(value)
  if (!sameValue(kept.current, value)) kept.current = value
  return kept.current
}

/** The latest value, readable from a function that must not change when it does. */
function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value)
  ref.current = value
  return ref
}

/** State that belongs to one lookup: it reads as `empty` once the lookup changes, so one record's typing is never another's. */
function useKeyed<T>(key: string, empty: T): [T, (update: (now: T) => T) => void] {
  const [kept, setKept] = useState<{ key: string; value: T }>({ key, value: empty })
  const keyRef = useLatest(key)
  const set = useCallback((update: (now: T) => T) => {
    const forKey = keyRef.current
    setKept((now) => ({ key: forKey, value: update(now.key === forKey ? now.value : empty) }))
  }, [keyRef, empty])
  return [kept.key === key ? kept.value : empty, set]
}

function useBaseValues(model: ModelDetails, loaded: Loaded, defaults: FormValues): FormValues {
  const { mode, row } = loaded
  return useMemo(() => {
    if (mode === "create") return defaults
    return row === undefined ? NO_EDITS : formValuesOf(model, row)
  }, [model, mode, row, defaults])
}

/** What a form holds of one record: what is typed over what was read, and what a save would send. */
interface Typed {
  values: FormValues
  withheld: Readonly<Record<string, Withheld>>
  edits: FormValues
  changed: FormValues
  toWrite: FormValues
  setValue(name: string, value: unknown): void
  /** Forgets what was sent, but not what has been typed since. */
  forget(sent: FormValues): void
}

/** `edits` without each entry that still holds what `sent` has for it. */
function withoutSent(edits: FormValues, sent: FormValues): FormValues {
  return Object.fromEntries(Object.entries(edits).filter(([name, value]) => !(name in sent && sameValue(sent[name], value))))
}

function useTypedValues(model: ModelDetails, loaded: Loaded, defaults: FormValues): Typed {
  const [edits, update] = useKeyed<FormValues>(loaded.key, NO_EDITS)
  const base = useBaseValues(model, loaded, defaults)
  const values = useMemo(() => ({ ...base, ...edits }), [base, edits])
  const scopes = useMemo(() => maskedScopes(loaded.maskedFields), [loaded.maskedFields])
  const withheld = useMemo(() => (loaded.mode === "edit" ? withheldFields(model, base, scopes) : NOTHING_WITHHELD), [model, loaded.mode, scopes, base])
  const changed = useMemo(() => (loaded.mode === "edit" ? changedFields(model, base, edits, withheld) : edits), [model, loaded.mode, base, edits, withheld])
  const toWrite = useMemo(() => (loaded.mode === "edit" ? changed : { ...defaults, ...edits }), [loaded.mode, changed, defaults, edits])
  const setValue = useCallback((name: string, value: unknown) => { update((now) => ({ ...now, [name]: value })) }, [update])
  const forget = useCallback((sent: FormValues) => { update((now) => withoutSent(now, sent)) }, [update])
  return { values, withheld, edits, changed, toWrite, setValue, forget }
}

/** Run `call` with the value, reporting a callback that throws rather than losing it. */
function tell<T>(where: string, call: ((value: T) => void) | undefined, value: T): void {
  try {
    call?.(value)
  } catch (thrown) {
    reportThrown(`useRecordForm ${where}`, thrown)
  }
}

/** Everything a save reads, as it stands when the save starts. */
interface Snapshot extends Pick<SaveInput, "insert" | "update"> {
  model: ModelDetails
  loaded: Loaded
  typed: Typed
  options: RecordFormOptions
}

/** What a finished save changes on the form. */
type Settle = (result: SaveResult, started: Snapshot) => void

function useSettle(setProblems: (update: (now: Problems) => Problems) => void, latest: RefObject<Snapshot>): Settle {
  return useCallback((result, started) => {
    if (latest.current.loaded.key !== started.loaded.key) return
    setProblems(() => (result.ok ? NO_PROBLEMS : result.failure))
    if (!result.ok || !result.sent) return
    started.typed.forget(started.typed.edits)
    // The stored record is read again, through the read already mounted. When that read is refused the
    // record on screen stays as it was, and the save still counts as done.
    if (started.loaded.mode === "edit") latest.current.loaded.refetch()
  }, [setProblems, latest])
}

async function perform(latest: RefObject<Snapshot>, settle: Settle): Promise<SaveResult> {
  const started = latest.current
  const { model, loaded, typed } = started
  if (loaded.status !== "ready") return notSaved("The record is not ready to save.")
  const filter = (loaded.row === undefined ? undefined : keyFilter(model, loaded.row)) ?? loaded.filter
  const result = await saveRecord({ model, mode: loaded.mode, values: typed.values, toWrite: typed.toWrite, filter, insert: started.insert, update: started.update })
  settle(result, started)
  if (result.ok && result.sent) tell("onSuccess", started.options.onSuccess, result)
  if (!result.ok) tell("onFailure", started.options.onFailure, result.failure)
  return result
}

interface Saving {
  save(): Promise<SaveResult>
  handleSubmit(event?: SubmitEvent): void
  saving: boolean
}

function useSaving(latest: RefObject<Snapshot>, settle: Settle): Saving {
  const [saving, setSaving] = useState(false)
  const inflight = useRef<Promise<SaveResult> | null>(null)
  const run = useCallback(async (): Promise<SaveResult> => {
    setSaving(true)
    try {
      return await perform(latest, settle)
    } finally {
      inflight.current = null
      setSaving(false)
    }
  }, [latest, settle])
  const save = useCallback((): Promise<SaveResult> => {
    inflight.current ??= run()
    return inflight.current
  }, [run])
  const handleSubmit = useCallback((event?: SubmitEvent) => {
    event?.preventDefault()
    void save()
  }, [save])
  return { save, handleSubmit, saving }
}

/**
 * The values, errors and save of one record of a model, as the signed-in person.
 *
 * `model` is the table name, as `useQuery` takes it. A record that exists is read with `useQuery`
 * and a save sends only the fields that changed, through `useMutation`; a new record sends what was
 * typed beside its `defaultValues`. This hook is enough for a form of your own: `setValue`,
 * `handleSubmit`, `errors` and `message`.
 */
export function useRecordForm(table: string, options: RecordFormOptions = {}): RecordForm {
  const model = useModelDetails(table)
  const loaded = useLoadedRecord(model, options)
  const typed = useTypedValues(model, loaded, useSteady(options.defaultValues ?? NO_EDITS))
  const [problems, setProblems] = useKeyed<Problems>(loaded.key, NO_PROBLEMS)
  const insert = useMutation<AnyDatabase, string, FormValues>(table, "insert").mutate
  const update = useMutation<AnyDatabase, string, FormValues>(table, "update").mutate
  const latest = useLatest<Snapshot>({ model, loaded, typed, options, insert, update })
  const { save, handleSubmit, saving } = useSaving(latest, useSettle(setProblems, latest))
  const setTyped = typed.setValue
  const setValue = useCallback((name: string, value: unknown) => {
    setTyped(name, value)
    setProblems((now) => (name in now.fieldErrors ? { ...now, fieldErrors: withoutKey(now.fieldErrors, name) } : now))
  }, [setTyped, setProblems])
  const recordKey = useMemo(() => (loaded.row === undefined ? "new" : JSON.stringify(keyFilter(model, loaded.row)) ?? loaded.key), [model, loaded.row, loaded.key])
  return {
    model, mode: loaded.mode, status: loaded.status, loadError: loaded.error, recordKey,
    values: typed.values, maskedFields: loaded.maskedFields, withheld: typed.withheld, setValue, errors: problems.fieldErrors, message: problems.message,
    changed: typed.changed, hasChanges: Object.keys(typed.changed).length > 0, saving, save, handleSubmit,
  }
}

function withoutKey(from: Record<string, string>, name: string): Record<string, string> {
  return Object.fromEntries(Object.entries(from).filter(([key]) => key !== name))
}
