import { useState } from "react"
import type { FieldConfig, ModelConfig } from "../config.js"
import type { PublishingInput } from "../components/PublishBar.js"
import type { RecordForm } from "../components/record-form.js"
import type { RecordDraft } from "../lib/duplicate-record.js"
import { emptyRequiredFields } from "../lib/incomplete-draft.js"
import { recordTitle } from "../lib/record-title.js"
import { unsavedColumns, whyNotSaveable } from "../lib/unsaved.js"
import { useAdminClient } from "./useAdminClient.js"
import { useBooleanStartValues } from "./useBooleanStartValues.js"
import { useJunctionLinks } from "./useJunctionLinks.js"
import { useLocale } from "./useLocale.js"
import { useRecordFields, type RecordFields } from "./useRecordFields.js"
import { useCreateTimestamps, useRecordLoad, type RecordLoad } from "./useRecordLoad.js"
import { useAnnounce, useRecordState, type Announce, type RecordState, type WrittenChange } from "./useRecordState.js"
import { useActMarks, useRecordRemove, useRecordWrites, type ActMarks, type RecordWrites } from "./useRecordWrites.js"
import type { Refusal } from "./useRefusal.js"
import { useSavedForm, type SavedFormState } from "./useSavedForm.js"

export type { WrittenChange } from "./useRecordState.js"

export interface RecordEditorOptions {
  model: ModelConfig
  recordId: string | undefined
  /** A create form's starting values and field messages, such as a copy Duplicate could not save. */
  draft?: RecordDraft | undefined
  /** Save by itself. Only ever a record that exists, and only for someone who can write. */
  autoSave: boolean
  /** A new record was created; `draft` carries links that still have to be saved. */
  onCreated: (id: string, draft?: RecordDraft) => void
  /** Where publishing's "History" and "View changes" go. */
  onNavigate: (path: string) => void
  onWritten?: ((change: WrittenChange) => void) | undefined
}

export interface RecordEditorState extends SavedFormState {
  loading: boolean
  notFound: boolean
  restored: boolean
  /** The record was read: only then is it saved by itself or typed into on its page. */
  read: boolean
  refusal: Refusal
  fields: RecordFields
  values: Record<string, unknown>
  form: RecordForm
  title: string
  dirty: boolean
  saving: boolean
  savedNoticeAt: number | null
  /** The form's Save: asks first about a draft that leaves required fields empty. */
  save: () => void
  /** The required fields that question names, while it is asked. */
  incomplete: FieldConfig[] | null
  saveIncomplete: () => void
  dismissIncomplete: () => void
  /** Delete the record; false when it was refused. */
  remove: () => Promise<boolean>
  publishing: PublishingInput
}

/**
 * One record of a model as the edit view and the site panel work with it: read, changed, checked,
 * saved, published and deleted. It draws nothing, so both show the same record the same way.
 */
export function useRecordEditor(options: RecordEditorOptions): RecordEditorState {
  const { model, recordId, autoSave, onCreated, onWritten } = options
  const isCreate = recordId === undefined
  const state = useRecordState(model, options.draft)
  const { values, valuesRef, baseline, baselineRef, refusal } = state
  const fields = useRecordFields({ model, recordId, values })
  const skip = [...fields.locked, ...(isCreate && fields.keyEntered ? [] : fields.keyColumns)]
  const keptKey = useKeptKey(model, recordId)
  const acts = useActMarks()
  const announce = useAnnounce({ model, recordId, values: valuesRef, onWritten })
  const { links, load } = useRecordRead(options, state, keptKey, (before, after) => {
    announce.written(unsavedColumns(before, after, skip))
    saved.autosave.resume()
  })
  const writes = useRecordWrites({ model, recordId, state, locked: fields.locked, skip, links, announce, acts, onCreated })
  const saved = useSavedForm({
    enabled: autoSave && !isCreate && fields.canWrite && baseline !== null,
    dirty: state.dirty,
    values, valuesRef, baselineRef,
    restore: state.change,
    skip: () => skip,
    check: (now, changed) => whyNotSaveable({ model, values: now, changed, locked: fields.locked }),
    keptKey,
    write: writes.save,
  })
  const saveByHand = (): void => { saved.forgetUndo(); void writes.save() }
  const question = useIncompleteQuestion(model, valuesRef, saveByHand)
  const remove = useRecordRemove({ model, recordId, state, announce, autosave: saved.autosave })
  const publishing = usePublishingInput(options, { state, fields, writes, saved, acts, announce, load, save: question.ask })
  return {
    ...saved,
    loading: load.loading,
    notFound: load.notFound && !isCreate,
    restored: load.restored,
    read: baseline !== null,
    refusal, fields, values,
    form: useRecordForm(options, state, fields),
    title: publishing.record.title,
    dirty: state.dirty,
    saving: writes.saving,
    savedNoticeAt: acts.noticeAt,
    save: question.ask,
    incomplete: question.incomplete,
    saveIncomplete: saveByHand,
    dismissIncomplete: question.dismiss,
    remove,
    publishing,
  }
}

/** Where changes to this record are kept if they cannot be saved; null for a record not yet created. */
function useKeptKey(model: ModelConfig, recordId: string | undefined): () => string | null {
  const client = useAdminClient()
  return () => (recordId === undefined ? null : JSON.stringify([client.url, model.tableName, recordId]))
}

/** Reads the record and its links, and gives a new one its starting values. */
function useRecordRead(
  { model, recordId, draft }: RecordEditorOptions,
  state: RecordState,
  keptKey: () => string | null,
  reloaded: (before: Record<string, unknown> | null, after: Record<string, unknown>) => void,
): { links: ReturnType<typeof useJunctionLinks>; load: RecordLoad } {
  const isCreate = recordId === undefined
  const { refusal, setValues, setBaseline, setDirty } = state
  // A create whose links failed to save opens its record with them in the draft, still to be saved.
  const links = useJunctionLinks(model, isCreate ? undefined : draft, refusal)
  useBooleanStartValues(model, isCreate, setValues)
  useCreateTimestamps(model, recordId, setValues)
  const load = useRecordLoad({ model, recordId, refusal, links, setValues, setBaseline, setDirty, keptKey, reloaded })
  return { links, load }
}

/** The record as the form surfaces edit it. */
function useRecordForm({ model, recordId }: RecordEditorOptions, state: RecordState, fields: RecordFields): RecordForm {
  const { currentLocale, defaultLocale } = useLocale()
  const isCreate = recordId === undefined
  const { fieldErrors } = state.refusal
  return {
    fields: fields.mainFields,
    values: state.values,
    onChange: state.changeField,
    keyColumns: fields.keyColumns,
    currentLocale,
    defaultLocale,
    recordSyncKey: recordId ?? "__create__",
    slugFollowSource: isCreate,
    keyEditable: isCreate && fields.keyEntered,
    ...(Object.keys(fieldErrors).length > 0 && { fieldErrors }),
    draftLinks: model.versions?.drafts === true,
    revisions: state.revisions,
  }
}

interface PublishingParts {
  state: RecordState
  fields: RecordFields
  writes: RecordWrites
  saved: SavedFormState
  acts: ActMarks
  announce: Announce
  load: RecordLoad
  save: () => void
}

/** What the publish controls read and write. */
function usePublishingInput({ model, recordId, onCreated, onNavigate }: RecordEditorOptions, parts: PublishingParts): PublishingInput {
  const { state, fields, writes, saved, acts, announce, load, save } = parts
  const { currentLocale, defaultLocale } = useLocale()
  /** A publishing act reached the record: a new one opens as itself, an existing one is read again. */
  const published = (id: string, reloadForm: boolean): void => {
    saved.forgetUndo()
    if (recordId === undefined) {
      onCreated(id)
      return
    }
    acts.changed()
    if (reloadForm) load.reload(state.baselineRef.current)
    else announce.writtenAll()
  }
  return {
    record: { model, recordId, title: recordTitle(model, state.values, currentLocale, defaultLocale) },
    editor: {
      dirty: state.dirty,
      saving: writes.saving,
      savedAt: acts.savedAt,
      savedNoticeAt: acts.noticeAt,
      draftSaved: acts.draftSaved,
      onSave: save,
      persist: writes.persist,
      settle: saved.autosave.suspend,
      resume: saved.autosave.resume,
      onChanged: published,
    },
    seesDrafts: fields.seesDrafts,
    onNavigate,
  }
}

/**
 * A draft may leave a required field empty, but it cannot be published until it is filled, so the
 * editor is asked before such a draft is saved by hand. Without drafts the database refuses the save.
 */
function useIncompleteQuestion(
  model: ModelConfig,
  values: { current: Record<string, unknown> },
  saveNow: () => void,
): { ask: () => void; incomplete: FieldConfig[] | null; dismiss: () => void } {
  const [incomplete, setIncomplete] = useState<FieldConfig[] | null>(null)
  const ask = (): void => {
    const missing = model.versions?.drafts === true ? emptyRequiredFields(model, values.current) : []
    if (missing.length > 0) setIncomplete(missing)
    else saveNow()
  }
  return { ask, incomplete, dismiss: () => { setIncomplete(null) } }
}
