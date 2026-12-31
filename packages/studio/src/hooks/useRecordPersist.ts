import { useState } from "react"
import type { SupatypeClient } from "@supatype/client"
import type { ModelConfig } from "../config.js"
import { useAdminClient } from "./useAdminClient.js"
import { contentChanged } from "../lib/content-changes.js"
import { serializeRecordForApi } from "../lib/recordValues.js"
import { keyIsEntered } from "../lib/edit-field-layout.js"
import { keyFields, whereRecord } from "../lib/record-key.js"
import { changedFields } from "../lib/changedFields.js"
import { clearRefusal, passesChecks, reportRefusal, type RefusalReport } from "../lib/write-error.js"
import { createDraft, createRecord, type RecordError } from "../lib/publishing.js"

/** A write's outcome: the record's id, or why it was refused. */
type Written = { id: string; error: null } | { id: null; error: RecordError }

/**
 * The form's values as the API takes them, less the primary key, and less the columns this caller
 * may not send for this record (see `lockedColumns`).
 *
 * The key is sent on create when the editor typed it, and never on an update: a typed key is
 * fixed for the life of the record, and a database-filled one is the database's to set.
 */
function payload(
  model: ModelConfig,
  values: Record<string, unknown>,
  omit: readonly string[],
  creating = false,
): Record<string, unknown> {
  const dropped = new Set(omit)
  if (!(creating && keyIsEntered(model))) for (const field of keyFields(model)) dropped.add(field)
  return Object.fromEntries(Object.entries(serializeRecordForApi(model, values)).filter(([column]) => !dropped.has(column)))
}

/**
 * What an existing record's save sends: the fields that differ from `baseline`, both read the way
 * a write reads them, so a blank and a null are the same value. Everything, when nothing was loaded.
 */
function changes(
  model: ModelConfig,
  baseline: Record<string, unknown> | null,
  body: Record<string, unknown>,
  omit: readonly string[],
): Record<string, unknown> {
  return baseline === null ? body : changedFields(payload(model, baseline, omit), body)
}

/**
 * Write the form: create the record, save a draft of it, or update it in place.
 *
 * An existing record gets only the fields that changed, and nothing at all when none did. A draft
 * is saved the same way: `create_draft` merges what it is given onto the newest version.
 *
 * On a model with drafts saving records a draft and the live row does not move, so an author can
 * save work in progress on a published record without the world seeing it.
 */
async function write(
  client: SupatypeClient,
  model: ModelConfig,
  recordId: string | undefined,
  values: Record<string, unknown>,
  omit: readonly string[],
  baseline: Record<string, unknown> | null,
): Promise<Written> {
  const full = payload(model, values, omit, recordId === undefined)
  if (recordId === undefined) {
    const created = await createRecord(client, model, full)
    return created.error === null && created.id !== null
      ? { id: created.id, error: null }
      : { id: null, error: created.error ?? { message: "No data returned" } }
  }
  const body = changes(model, baseline, full, omit)
  if (Object.keys(body).length === 0) return { id: recordId, error: null }
  if (model.versions?.drafts === true) {
    const drafted = await createDraft(client, model, recordId, body)
    return drafted.error === null ? { id: recordId, error: null } : { id: null, error: { message: drafted.error } }
  }
  const result = await whereRecord(client.from(model.tableName).update(body), model, recordId)
  if (result.error !== null) return { id: null, error: result.error }
  contentChanged()
  return { id: recordId, error: null }
}

/** The form as of one moment: its values and the record they are compared with. */
export interface Snapshot {
  values: Record<string, unknown>
  baseline: Record<string, unknown> | null
}

/**
 * Saving the form, as one call that answers with the record's id.
 *
 * One call rather than a handler per button because three things save: the form's Save, the
 * panel's Save draft, and Publish, which saves unsaved edits before it publishes them.
 *
 * `baseline` is the record as last loaded or saved, which a save is compared with.
 *
 * `locked` names the columns the save leaves alone: they are neither sent nor checked, since the
 * caller can neither see nor change them, and a withheld required column would otherwise read as
 * empty and stop every save.
 */
export function useRecordPersist(
  model: ModelConfig,
  recordId: string | undefined,
  values: Record<string, unknown>,
  report: RefusalReport,
  locked: readonly string[] = [],
  baseline: Record<string, unknown> | null = null,
): { saving: boolean; persist: (now?: Snapshot) => Promise<string | null> } {
  const client = useAdminClient()
  const [saving, setSaving] = useState(false)

  // A save that runs between renders (auto save) says what the form holds now.
  const persist = async (now: Snapshot = { values, baseline }): Promise<string | null> => {
    const { values, baseline } = now
    const checked = model.fields.filter((f) => !locked.includes(f.name))
    if (!passesChecks(report, checked, values, model.constraints ?? [])) return null
    setSaving(true)
    clearRefusal(report)
    try {
      const written = await write(client, model, recordId, values, locked, baseline)
      if (written.error !== null) reportRefusal(report, written.error, model.fields, values)
      return written.id
    } catch (err) {
      report.setError(err instanceof Error ? err.message : "Failed to save")
      return null
    } finally {
      setSaving(false)
    }
  }
  return { saving, persist }
}
