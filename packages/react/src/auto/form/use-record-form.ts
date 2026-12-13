import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import type { AnyDatabase, MaskedField, SupatypeError } from "@supatype/client"
import { reportThrown } from "@supatype/client/bindings"
import type { ModelDetails } from "@supatype/common/model-details"
import { useModelDetails } from "../use-model-details.js"
import { useMutation } from "../../useMutation.js"
import type { Withheld } from "../lib/withheld.js"
import type { ChildRows } from "./child-form-context.js"
import type { ChildCheck } from "./child-rows.js"
import { formValuesOf, keyFilter, unsetSwitches, type FormMode, type FormValues } from "./record-shape.js"
import { notSaved, saveRecord, type SaveFailure, type SaveInput, type SaveResult, type SaveSuccess, type ValidateRecord, type WriteNested } from "./save-record.js"
import { useChildRows } from "./use-child-rows.js"
import { useCurrentVersion, type CurrentVersion } from "./use-current-version.js"
import { useNestedWrite } from "./use-nested-write.js"
import { NO_VERSION_CHOICE, versionOptionsOf, type VersionChoice } from "./version-choice.js"
import { recordKeyOf, useAdopted, useLoadedRecord, type Held, type Loaded, type RecordSource, type RecordStatus } from "./use-loaded-record.js"
import { useKeyed, useLatest, useSteady } from "./use-keyed.js"
import { useTypedValues, type Derived, type Typed } from "./use-typed-values.js"

export type { RecordStatus }

/** Which record the form is for, what a new one starts with, and who is told how a save went. */
export interface RecordFormOptions extends RecordSource {
  /** Values a new record starts with, and is written with. Not used for a record that exists. */
  defaultValues?: FormValues | undefined
  /**
   * Ask the server for the saved row back. `save()` then resolves with it, `onSuccess` gets it as
   * `record`, and a new record becomes the record being edited instead of starting over. Off by
   * default: asking for the row back is refused for a person who may add a row but not read it.
   */
  returnRecord?: boolean | undefined
  /**
   * The app's own check of the values, run on save after the built-in checks pass and before
   * anything is sent. Give back a message by field name; none, or an empty map, means all is well.
   * The messages show beside their fields, as a server's refusal does, and the save does not happen.
   */
  validate?: ValidateRecord | undefined
  /** Called after a save, with `changed` false when an existing record had nothing to write, and nothing was sent. */
  onSuccess?: ((saved: SaveSuccess) => void) | undefined
  /** Called when a save did not happen: a check failed or the server refused. */
  onFailure?: ((failure: SaveFailure) => void) | undefined
  /**
   * The version of the record the person read, which a save of a versioned model is refused against
   * when the record has moved on (a `VersionConflictError`, shown as the form's message). A label
   * such as `"1.0.1"` for a model that labels its versions, else the integer version.
   */
  expectedVersion?: string | number | undefined
}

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
  /** Put a sentence under a field, or take it away with null. Goes when the field is edited or the next save finishes. Stable. */
  setError(field: string, message: string | null): void
  /** Set the message for the form as a whole, or take it away with null. Goes when the next save finishes. Stable. */
  setMessage(text: string | null): void
  /** What a save would send, by field name: the changed fields of a record, or what was typed in a new one. */
  changed: FormValues
  hasChanges: boolean
  saving: boolean
  /**
   * Check and write the record, then call `onSuccess` or `onFailure`. Never throws. Stable. Called
   * again while a save is under way, or before the form has drawn what it changed, it gives back
   * that save, and writes nothing more. Sends what
   * was set before the call, even when `setValue` ran in the same tick.
   */
  save(): Promise<SaveResult>
  /** For a form's `onSubmit`: stops the page reloading, then saves. Stable. */
  handleSubmit(event?: SubmitEvent): void
  /** The child rows of the relations the model's `children` lets this form edit, and how they are edited. */
  childRows: ChildRows
  /** How the person chose to version the next save: the bump and the change summary. */
  version: VersionChoice
  /** Change the choice. Stable. The choice goes back to its start after a save. */
  setVersion(choice: Partial<VersionChoice>): void
}

interface Problems {
  message: string | null
  fieldErrors: Record<string, string>
}

const NO_PROBLEMS: Problems = { message: null, fieldErrors: {} }

/** Everything a save reads, as it stands when the save starts. */
interface Snapshot extends Pick<SaveInput, "insert" | "update"> {
  model: ModelDetails
  loaded: Loaded
  typed: Typed
  options: RecordFormOptions
  childRows: ChildRows
  nested: WriteNested
  version: VersionChoice
  currentVersion: CurrentVersion
}

/** What a save sent: the values, and the child rows as they were checked. */
interface Sent extends Derived {
  children: ChildCheck | undefined
}

/** What a finished save changes on the form: given the result, the snapshot it started from, and the values it sent. */
type Settle = (result: SaveResult, started: Snapshot, sent: Sent) => void

/** Run `call` with the value, reporting a callback that throws rather than losing it. */
function tell<T>(where: string, call: ((value: T) => void) | undefined, value: T): void {
  try {
    call?.(value)
  } catch (thrown) {
    reportThrown(`useRecordForm ${where}`, thrown)
  }
}

/** The record a save of a new record gave back, taken up as the one being edited, with what was typed since moved to it. */
function adoptReturned(started: Snapshot, record: FormValues | null, adopt: (record: Held) => void): void {
  const { model, loaded, typed } = started
  const filter = record === null ? undefined : keyFilter(model, record)
  if (loaded.mode !== "create" || record === null || filter === undefined) return
  typed.moveTo(recordKeyOf(model, filter))
  adopt({ row: record, maskedFields: loaded.maskedFields })
}

/** What a save leaves of the child rows: the problems it found, or, once it went through, the rows as saved. */
function settleChildren(result: SaveResult, started: Snapshot, sent: Sent): void {
  if (!result.ok) {
    started.childRows.fail(result.failure.childErrors ?? {})
    return
  }
  if (sent.children?.ok === true && result.children !== undefined) started.childRows.commit({ origins: sent.children.origins, answers: result.children })
}

function useSettle(setProblems: (update: (now: Problems) => Problems) => void, latest: RefObject<Snapshot>, adopt: (record: Held) => void, setVersion: (choice: VersionChoice) => void): Settle {
  return useCallback((result, started, sent) => {
    if (latest.current.loaded.key !== started.loaded.key) return
    setProblems(() => (result.ok ? NO_PROBLEMS : result.failure))
    settleChildren(result, started, sent)
    if (!result.ok || !result.sent) return
    setVersion(NO_VERSION_CHOICE)
    started.currentVersion.refresh(started.loaded.reread)
    started.typed.forget(sent.edits)
    // The stored record is read again by the read already mounted: a write through `useMutation` tells
    // every read of the table. When that read is refused the record on screen stays as it was, and the
    // save still counts as done. A record the app handed in is not read, so it holds what the server
    // stored, or what was written when it did not say; unless the app has since passed a newer row.
    if (started.loaded.supplied && latest.current.loaded.version === started.loaded.version) {
      started.typed.remember(result.record === null ? sent.toWrite : formValuesOf(started.model, result.record))
    }
    adoptReturned(started, result.record, adopt)
  }, [setProblems, latest, adopt, setVersion])
}

/** Tell the app how a save went. */
function report(result: SaveResult, options: RecordFormOptions): void {
  if (result.ok) tell("onSuccess", options.onSuccess, result)
  else tell("onFailure", options.onFailure, result.failure)
}

async function write(started: Snapshot, sent: Sent): Promise<SaveResult> {
  const { model, loaded, options } = started
  const expected = options.expectedVersion ?? (await started.currentVersion.read())
  const filter = (loaded.row === undefined ? undefined : keyFilter(model, loaded.row)) ?? loaded.filter
  return saveRecord({
    model, mode: loaded.mode, values: sent.values, toWrite: sent.toWrite, filter, insert: started.insert, update: started.update,
    validate: options.validate, returnRecord: options.returnRecord,
    children: sent.children, nested: started.nested, // A parent that keeps no versions refuses the three settings (400 not_versioned), so none is sent.
    version: model.versions === undefined ? undefined : versionOptionsOf(started.version, expected),
  })
}

async function perform(latest: RefObject<Snapshot>, settle: Settle): Promise<SaveResult> {
  const started = latest.current
  const sent: Sent = { ...started.typed.now(), children: Object.keys(started.childRows.relations).length === 0 ? undefined : started.childRows.check() }
  const result = started.loaded.status === "ready" ? await write(started, sent) : notSaved("The record is not ready to save.")
  settle(result, started, sent)
  report(result, started.options)
  return result
}

interface Saving {
  save(): Promise<SaveResult>
  handleSubmit(event?: SubmitEvent): void
  saving: boolean
}

/**
 * A save called while one is under way, or after it finished but before the form has drawn what it
 * changed, gets that save back and writes nothing more: the form it would read is not yet the one
 * the save left.
 */
function useSaving(latest: RefObject<Snapshot>, settle: Settle): Saving {
  const [saving, setSaving] = useState(false)
  const [drawn, setDrawn] = useState(0)
  const inflight = useRef<Promise<SaveResult> | null>(null)
  useLayoutEffect(() => { inflight.current = null }, [drawn])
  const run = useCallback(async (): Promise<SaveResult> => {
    setSaving(true)
    try {
      return await perform(latest, settle)
    } finally {
      setSaving(false)
      setDrawn((n) => n + 1)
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

/** The form's errors and message, and the functions that change them. Each clears as the form's own do. */
function useProblems(key: string, typed: Typed): Pick<RecordForm, "errors" | "message" | "setValue" | "setError" | "setMessage"> & { set: (update: (now: Problems) => Problems) => void } {
  const { value: problems, set } = useKeyed<Problems>(key, NO_PROBLEMS)
  const setTyped = typed.setValue
  const setValue = useCallback((name: string, value: unknown) => {
    setTyped(name, value)
    set((now) => (name in now.fieldErrors ? { ...now, fieldErrors: withoutKey(now.fieldErrors, name) } : now))
  }, [setTyped, set])
  const setError = useCallback((field: string, message: string | null) => {
    set((now) => ({ ...now, fieldErrors: message === null ? withoutKey(now.fieldErrors, field) : { ...now.fieldErrors, [field]: message } }))
  }, [set])
  const setMessage = useCallback((text: string | null) => { set((now) => ({ ...now, message: text })) }, [set])
  return { errors: problems.fieldErrors, message: problems.message, setValue, setError, setMessage, set }
}

/**
 * The values, errors and save of one record of a model, as the signed-in person.
 *
 * `model` is the table name, as `useQuery` takes it. A record that exists is read with `useQuery`
 * (or given as `record`, and not read) and a save sends only the fields that changed, through
 * `useMutation`; a new record sends what was typed beside its `defaultValues`. This hook is enough
 * for a form of your own: `setValue`, `handleSubmit`, `errors` and `message`.
 */
export function useRecordForm(table: string, options: RecordFormOptions = {}): RecordForm {
  const model = useModelDetails(table)
  const [adopted, adopt] = useAdopted(options, table)
  const currentVersion = useCurrentVersion(model, options, options.expectedVersion === undefined)
  const loaded = useLoadedRecord(model, options, adopted, currentVersion.waiting)
  const typed = useTypedValues(model, loaded, useSteady({ ...unsetSwitches(model), ...options.defaultValues }))
  const problems = useProblems(loaded.key, typed)
  const insert = useMutation<AnyDatabase, string, FormValues>(table, "insert").mutate
  const update = useMutation<AnyDatabase, string, FormValues>(table, "update").mutate
  const childRows = useChildRows(model, loaded.key)
  const nested = useNestedWrite(table, childTablesOf(childRows))
  const [version, setVersionState] = useState<VersionChoice>(NO_VERSION_CHOICE)
  const setVersion = useCallback((choice: Partial<VersionChoice>) => { setVersionState((now) => ({ ...now, ...choice })) }, [])
  const resetVersion = useCallback((choice: VersionChoice) => { setVersionState(choice) }, [])
  const latest = useLatest<Snapshot>({ model, loaded, typed, options, insert, update, childRows, nested, version, currentVersion })
  const { save, handleSubmit, saving } = useSaving(latest, useSettle(problems.set, latest, adopt, resetVersion))
  const recordKey = useMemo(() => (loaded.row === undefined ? "new" : JSON.stringify(keyFilter(model, loaded.row)) ?? loaded.key), [model, loaded.row, loaded.key])
  const { errors, message, setValue, setError, setMessage } = problems
  return {
    model, mode: loaded.mode, status: loaded.status, loadError: loaded.error, recordKey,
    values: typed.values, maskedFields: loaded.maskedFields, withheld: typed.withheld, setValue, errors, message, setError, setMessage,
    changed: typed.changed, hasChanges: Object.keys(typed.changed).length > 0 || childRows.changed, saving, save, handleSubmit,
    childRows, version, setVersion,
  }
}

/** The tables of the child rows a form edits, for telling their reads a write changed them. */
function childTablesOf(childRows: ChildRows): string[] {
  return Object.values(childRows.relations).map((relation) => relation.target.tableName)
}

function withoutKey(from: Record<string, string>, name: string): Record<string, string> {
  return Object.fromEntries(Object.entries(from).filter(([key]) => key !== name))
}
