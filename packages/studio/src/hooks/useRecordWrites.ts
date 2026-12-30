import { useState } from "react"
import type { ModelConfig } from "../config.js"
import type { RecordDraft } from "../lib/duplicate-record.js"
import { contentChanged, useOnContentChanged } from "../lib/content-changes.js"
import { linkValuesOf } from "../lib/junction-links.js"
import { whereRecord } from "../lib/record-key.js"
import { unsavedColumns } from "../lib/unsaved.js"
import { reportRefusal } from "../lib/write-error.js"
import { useAdminClient } from "./useAdminClient.js"
import type { JunctionLinks } from "./useJunctionLinks.js"
import { useRecordPersist } from "./useRecordPersist.js"
import type { Announce, RecordState } from "./useRecordState.js"
import { useSaveQueue } from "./useSaveQueue.js"

export interface RecordWriting {
  model: ModelConfig
  recordId: string | undefined
  state: RecordState
  /** Columns a save neither sends nor checks, and those never compared. */
  locked: readonly string[]
  skip: readonly string[]
  links: JunctionLinks
  announce: Announce
  acts: ActMarks
  onCreated: (id: string, draft?: RecordDraft) => void
}

export interface RecordWrites {
  saving: boolean
  /** Write what differs: the record's id, or null when it was refused. */
  persist: () => Promise<string | null>
  /** Save the form and say so; false when it was not saved. */
  save: () => Promise<boolean>
}

/** Saving a record: one save at a time, the record first and then its many-to-many links. */
export function useRecordWrites(writing: RecordWriting): RecordWrites {
  const { model, recordId, state, locked, skip, announce, acts, onCreated } = writing
  const queue = useSaveQueue()
  const { saving, persist } = useRecordPersist(model, recordId, state.values, state.refusal, locked, state.baseline)

  const persistAndMark = (): Promise<string | null> => queue(async () => {
    const sent = state.valuesRef.current
    const changed = unsavedColumns(state.baselineRef.current, sent, skip)
    const typedSince = state.edits.mark()
    const id = await persist({ values: sent, baseline: state.baselineRef.current })
    if (id === null) return null
    const linked = await saveLinkChanges(writing, { id, sent, typedSince })
    // The record's own columns are saved even where a link after them was not.
    if (changed.length > 0) announce.written(changed, id)
    return linked ? id : null
  })

  const save = async (): Promise<boolean> => {
    acts.saveStarted()
    const id = await persistAndMark()
    if (id === null) return false
    if (recordId === undefined) onCreated(id)
    else acts.saved()
    return true
  }
  return { saving, persist: persistAndMark, save }
}

/**
 * The links the form holds, written once the record is saved. A write that fails leaves the form
 * dirty for that field, its baseline at what the junction holds, so the next save sends the rest.
 * Answers whether every link was written.
 */
async function saveLinkChanges(
  { model, recordId, state, links, acts, onCreated }: RecordWriting,
  { id, sent, typedSince }: { id: string; sent: Record<string, unknown>; typedSince: () => boolean },
): Promise<boolean> {
  const creating = recordId === undefined
  const { linked, failures, report } = await links.write(id, { values: sent, baseline: state.baselineRef.current, creating })
  state.setBaseline({ ...sent, ...linked })
  // What was typed while the save was on its way is still unsaved.
  state.setDirty(failures.length > 0 || typedSince())
  if (report === null) return true
  // A new record exists now: leave for its own page, carrying the links still to save.
  if (creating) onCreated(id, { values: linkValuesOf(model, sent), fieldErrors: report.fieldErrors })
  else acts.touched()
  return false
}

interface Removal {
  model: ModelConfig
  recordId: string | undefined
  state: RecordState
  announce: Announce
  autosave: { suspend: () => Promise<void>; resume: () => void }
}

/** Delete the record; false when it was refused. Auto save stops first, so nothing is saved after it. */
export function useRecordRemove({ model, recordId, state, announce, autosave }: Removal): () => Promise<boolean> {
  const client = useAdminClient()
  return async () => {
    if (recordId === undefined) return false
    await autosave.suspend()
    try {
      const { error: refused } = await whereRecord(client.from(model.tableName).delete(), model, recordId)
      if (!refused) {
        announce.writtenAll()
        // A deleted record takes its waiting edits with it.
        contentChanged()
        return true
      }
      reportRefusal(state.refusal, refused, model.fields, state.valuesRef.current)
    } catch (err) {
      state.refusal.setError(err instanceof Error ? err.message : "Failed to delete")
    }
    autosave.resume()
    return false
  }
}

export interface ActMarks {
  savedAt: number
  noticeAt: number | null
  draftSaved: boolean
  saveStarted: () => void
  saved: () => void
  changed: () => void
  touched: () => void
}

/** What the publish controls and the "Saved" notice are told about the writes made here. */
export function useActMarks(): ActMarks {
  // Bumped on every successful save, so publishing re-reads the history it summarises. A
  // saved draft changes the status it shows, and nothing else tells it.
  const [savedAt, setSavedAt] = useState(0)
  // When a save from this form last landed. Apart from savedAt, which every act on the record bumps,
  // so publishing does not say Saved.
  const [noticeAt, setNoticeAt] = useState<number | null>(null)
  // A draft was saved here and nothing has published or discarded it since. The panel trusts this
  // over its history read, which a Studio role may not be able to read its own save back from.
  const [draftSaved, setDraftSaved] = useState(false)
  // It may be among many published at once from outside this form, and whoever did that can read the history.
  useOnContentChanged((change) => { if (change === "bulk-publish") setDraftSaved(false) })
  return {
    savedAt, noticeAt, draftSaved,
    saveStarted: () => { setNoticeAt(null) },
    saved: () => {
      setSavedAt(Date.now())
      setDraftSaved(true)
      setNoticeAt(Date.now())
    },
    changed: () => {
      setSavedAt(Date.now())
      setDraftSaved(false)
    },
    touched: () => { setSavedAt(Date.now()) },
  }
}
