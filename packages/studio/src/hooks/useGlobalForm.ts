import { useCallback, useEffect, useState } from "react"
import type { FieldConfig, GlobalConfig } from "../config.js"
import type { RecordForm } from "../components/record-form.js"
import { contentChanged } from "../lib/content-changes.js"
import { keyIsEntered, readOnlyUnless, splitEditFields } from "../lib/edit-field-layout.js"
import { sameValue, changedFields } from "../lib/changedFields.js"
import { globalConfigAsModel } from "../lib/global-model-config.js"
import { takeEdits } from "../lib/held-edits.js"
import { isJsonObject } from "../lib/json.js"
import { serializeRecordForApi } from "../lib/recordValues.js"
import { fieldsAt, personColumns, unsavedColumns, whyNotSaveable } from "../lib/unsaved.js"
import { clearRefusal, passesChecks, reportRefusal } from "../lib/write-error.js"
import { useAdminClient } from "./useAdminClient.js"
import { useContentWriteOffered } from "./useContentWriteOffered.js"
import { useEditCount } from "./useEditCount.js"
import { useExternalRevisions } from "./useExternalRevisions.js"
import { useLatestState, type Updater } from "./useLatestState.js"
import { useLocale } from "./useLocale.js"
import type { WrittenChange } from "./useRecordEditor.js"
import { useRefusal, type Refusal } from "./useRefusal.js"
import { useSavedForm, type SavedFormState } from "./useSavedForm.js"
import { useSaveQueue } from "./useSaveQueue.js"

const PRIMARY_KEY = "id"
const KEY_COLUMNS = [PRIMARY_KEY]

export interface GlobalFormOptions {
  autoSave: boolean
  onWritten?: ((change: WrittenChange) => void) | undefined
}

export interface GlobalFormState extends SavedFormState {
  form: RecordForm
  metaFields: FieldConfig[]
  problems: Refusal
  loading: boolean
  restored: boolean
  /** The global has its row: only then does anything save by itself. */
  exists: boolean
  canWrite: boolean
  unsaved: boolean
  saving: boolean
  savedAt: number | null
  save: () => void
}

/** The row's key, or undefined before its first save. */
function rowKey(values: Record<string, unknown>): string | undefined {
  const key = values[PRIMARY_KEY]
  return typeof key === "string" && key !== "" ? key : undefined
}

interface Row {
  values: Record<string, unknown>
  setValues: Updater<Record<string, unknown>>
  valuesRef: { current: Record<string, unknown> }
  setBaseline: Updater<Record<string, unknown> | null>
  baselineRef: { current: Record<string, unknown> | null }
  loading: boolean
  restored: boolean
}

/** The global's one row, or an empty form when it has none yet. */
function useGlobalRow(
  globalConfig: GlobalConfig,
  setError: (message: string | null) => void,
  opened: (restored: boolean) => void,
): Row {
  const client = useAdminClient()
  const [values, setValues, valuesRef] = useLatestState<Record<string, unknown>>({})
  const [, setBaseline, baselineRef] = useLatestState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(true)
  const [restored, setRestored] = useState(false)

  useEffect(() => {
    void (async () => {
      setLoading(true)
      try {
        // maybeSingle: no row is an answer, not the 406 a single-object read gets for it.
        const result = await client.from(globalConfig.tableName).select().limit(1).maybeSingle()
        if (result.error) setError(result.error.message)
        else {
          const row = isJsonObject(result.data) ? result.data : {}
          const kept = takeEdits(keptKeyOf(client.url, globalConfig))
          setBaseline(rowKey(row) === undefined ? null : row)
          setValues({ ...row, ...kept })
          setRestored(kept !== null)
          opened(kept !== null)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load")
      } finally {
        setLoading(false)
      }
    })()
  }, [client, globalConfig.tableName, setError])

  return { values, setValues, valuesRef, setBaseline, baselineRef, loading, restored }
}

function keptKeyOf(url: string, globalConfig: GlobalConfig): string {
  return JSON.stringify([url, globalConfig.tableName, "global"])
}

/** What the server answered with, keeping what was typed while the save was on its way. */
function withTyped(row: Record<string, unknown>, current: Record<string, unknown>, sent: Record<string, unknown>): Record<string, unknown> {
  const typed = Object.entries(current).filter(([column, value]) => !sameValue(value, sent[column]))
  return { ...row, ...Object.fromEntries(typed) }
}

interface Writing {
  globalConfig: GlobalConfig
  row: Row
  problems: Refusal
  /** A save landed: `columns` changed, and `typed` says more was typed meanwhile. */
  landed: (columns: string[], typed: boolean) => void
}

/** As the record editor sends a row: blanks as null, slugs filled, relations as their keys. */
function bodyOf(globalConfig: GlobalConfig, values: Record<string, unknown>): Record<string, unknown> {
  const { [PRIMARY_KEY]: _key, ...body } = serializeRecordForApi(globalConfig, values)
  return body
}

/** The request that saves `sent`, or null where nothing differs. */
function sendRow(
  client: ReturnType<typeof useAdminClient>,
  { globalConfig, row }: Writing,
  sent: Record<string, unknown>,
  onlyChanged: boolean,
) {
  const table = client.from(globalConfig.tableName)
  const key = rowKey(sent)
  if (key === undefined) return table.insert(bodyOf(globalConfig, sent)).select().maybeSingle()
  const before = row.baselineRef.current
  const whole = bodyOf(globalConfig, sent)
  const body = onlyChanged && before !== null ? changedFields(bodyOf(globalConfig, before), whole) : whole
  return Object.keys(body).length === 0 ? null : table.update(body).eq(PRIMARY_KEY, key).select().maybeSingle()
}

/**
 * Saving the row: an update of the row there is, and an insert only for the first save. It used to
 * be an upsert every time, which needs INSERT, and a global grants an editor only SELECT and UPDATE,
 * so an editor could not save one (issue 73). A refusal goes under the input it is about where the
 * server's answer allows, the same as the record editor, rather than as the server's raw text.
 *
 * Auto save sends only what changed, so two people's edits of different fields both stand.
 */
function useGlobalWrite(writing: Writing): {
  saving: boolean
  write: (onlyChanged: boolean) => Promise<boolean>
  edited: () => void
} {
  const { globalConfig, row, problems, landed } = writing
  const client = useAdminClient()
  const [saving, setSaving] = useState(false)
  const edits = useEditCount()
  const queue = useSaveQueue()

  const write = (onlyChanged: boolean): Promise<boolean> => queue(async () => {
    const sent = row.valuesRef.current
    if (!passesChecks(problems, globalConfig.fields, sent)) return false
    setSaving(true)
    clearRefusal(problems)
    const columns = unsavedColumns(row.baselineRef.current, sent, KEY_COLUMNS)
    const typedSince = edits.mark()
    try {
      const result = await sendRow(client, writing, sent, onlyChanged)
      if (result?.error) {
        reportRefusal(problems, result.error, globalConfig.fields, sent)
        return false
      }
      const saved = isJsonObject(result?.data) ? result.data : sent
      const typed = typedSince()
      // The created row's key, so the next save updates it rather than inserting a second.
      row.setBaseline(saved)
      row.setValues((current) => (typed ? withTyped(saved, current, sent) : saved))
      landed(columns, typed)
      if (result !== null) contentChanged()
      return true
    } catch (err) {
      problems.setError(err instanceof Error ? err.message : "Failed to save")
      return false
    } finally {
      setSaving(false)
    }
  })
  return { saving, write, edited: edits.edited }
}

interface Editing {
  values: Record<string, unknown>
  unsaved: boolean
  savedAt: number | null
  saving: boolean
  change: (next: Record<string, unknown>) => void
  /** Save the form; with `onlyChanged`, only the columns that differ are sent. */
  save: (onlyChanged: boolean) => Promise<boolean>
}

/** The row's edits and writes: what differs, when it was saved, and who is told. */
function useGlobalEditing(
  globalConfig: GlobalConfig,
  row: Row,
  problems: Refusal,
  { unsaved, setUnsaved, onWritten }: { unsaved: boolean; setUnsaved: (unsaved: boolean) => void; onWritten: GlobalFormOptions["onWritten"] },
): Editing {
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const landed = (columns: string[], typed: boolean): void => {
    setSavedAt(Date.now())
    setUnsaved(typed)
    const names = personColumns(globalConfigAsModel(globalConfig), columns)
    if (names.length === 0) return
    onWritten?.({ recordId: undefined, names, labels: fieldsAt(globalConfig.fields, names).map((f) => f.label), title: globalConfig.label })
  }
  const { saving, write, edited } = useGlobalWrite({ globalConfig, row, problems, landed })
  const { setValues } = row
  const change = useCallback((next: Record<string, unknown>): void => {
    edited()
    setUnsaved(true)
    setValues((previous) => ({ ...previous, ...next }))
  }, [edited, setUnsaved, setValues])
  const save = (onlyChanged: boolean): Promise<boolean> => {
    setSavedAt(null)
    return write(onlyChanged)
  }
  return { values: row.values, unsaved, savedAt, saving, change, save }
}

/** The form as Galley draws it, and the columns about the record beside it. */
function useGlobalSurface(
  globalConfig: GlobalConfig,
  { values, change }: Editing,
  problems: Refusal,
  canWrite: boolean,
): { form: RecordForm; metaFields: FieldConfig[] } {
  const { currentLocale, defaultLocale } = useLocale()
  const changeField = useCallback((fieldName: string, value: unknown): void => { change({ [fieldName]: value }) }, [change])
  const revisions = useExternalRevisions(globalConfig.fields, values)
  // Before the first save there is no row: its key is not a field to fill in.
  const isCreate = rowKey(values) === undefined
  const keyEntered = keyIsEntered(globalConfig)
  const { timestamps } = globalConfigAsModel(globalConfig)
  const split = splitEditFields(globalConfig.fields, { keyColumns: KEY_COLUMNS, isCreate, keyEntered, timestamps })
  const form: RecordForm = {
    fields: readOnlyUnless(canWrite, split.mainFields),
    values,
    onChange: changeField,
    keyColumns: KEY_COLUMNS,
    currentLocale,
    defaultLocale,
    recordSyncKey: "global",
    slugFollowSource: false,
    keyEditable: isCreate && keyEntered,
    fieldErrors: problems.fieldErrors,
    revisions,
  }
  return { form, metaFields: readOnlyUnless(canWrite, split.metaFields) }
}

/** The global's row as the form Galley edits, its columns about the record, and its saving. */
export function useGlobalForm(globalConfig: GlobalConfig, { autoSave, onWritten }: GlobalFormOptions): GlobalFormState {
  const client = useAdminClient()
  const problems = useRefusal()
  const [unsaved, setUnsaved] = useState(false)
  const row = useGlobalRow(globalConfig, problems.setError, setUnsaved)
  const editing = useGlobalEditing(globalConfig, row, problems, { unsaved, setUnsaved, onWritten })
  // A viewer reads the global: every input is read only and no Save is offered.
  const canWrite = useContentWriteOffered()
  const exists = rowKey(row.values) !== undefined
  const model = globalConfigAsModel(globalConfig)
  const saved = useSavedForm({
    enabled: autoSave && exists && canWrite && !row.loading,
    dirty: unsaved,
    values: row.values,
    valuesRef: row.valuesRef,
    baselineRef: row.baselineRef,
    restore: editing.change,
    skip: () => KEY_COLUMNS,
    check: (now, changed) => whyNotSaveable({ model, values: now, changed, locked: [] }),
    keptKey: () => (rowKey(row.valuesRef.current) === undefined ? null : keptKeyOf(client.url, globalConfig)),
    write: () => editing.save(true),
  })
  return {
    ...saved,
    ...useGlobalSurface(globalConfig, editing, problems, canWrite),
    problems,
    loading: row.loading,
    restored: row.restored,
    exists,
    canWrite,
    unsaved,
    saving: editing.saving,
    savedAt: editing.savedAt,
    save: () => { saved.forgetUndo(); void editing.save(false) },
  }
}
