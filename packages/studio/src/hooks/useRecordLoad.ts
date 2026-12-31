import { useEffect, useRef, useState } from "react"
import type { ModelConfig } from "../config.js"
import { sameValue } from "../lib/changedFields.js"
import { takeEdits } from "../lib/held-edits.js"
import { localTimestamp } from "../lib/local-datetime.js"
import { fetchRecordForEditing } from "../lib/publishing.js"
import { keyFields } from "../lib/record-key.js"
import { withLinkValues } from "../lib/relation-link.js"
import { reportLinkFailures } from "../lib/write-error.js"
import { useAdminClient } from "./useAdminClient.js"
import type { JunctionLinks } from "./useJunctionLinks.js"
import type { Updater } from "./useLatestState.js"
import type { Refusal } from "./useRefusal.js"

export interface RecordLoadTarget {
  model: ModelConfig
  recordId: string | undefined
  refusal: Refusal
  links: Pick<JunctionLinks, "load" | "opened">
  setValues: Updater<Record<string, unknown>>
  setBaseline: Updater<Record<string, unknown> | null>
  setDirty: (dirty: boolean) => void
  keptKey: () => string | null
  /** The record has been read again, after `reload`. */
  reloaded: (before: Record<string, unknown> | null, after: Record<string, unknown>) => void
}

export interface RecordLoad {
  loading: boolean
  /** The id names no record (no row has it, or it is not an id at all): a not-found page, not a form. */
  notFound: boolean
  /** The form holds changes that could not be saved when the record was last left. */
  restored: boolean
  /** Read the values again without the loading screen a first open shows. */
  reload: (before: Record<string, unknown> | null) => void
}

export function useRecordLoad(target: RecordLoadTarget): RecordLoad {
  const { model, recordId, links: { load, opened } } = target
  const client = useAdminClient()
  const [loading, setLoading] = useState(!!recordId)
  const [notFound, setNotFound] = useState(false)
  const [restored, setRestored] = useState(false)
  // Bumped when an act changed the record's values under the form (Discard changes).
  const [nonce, setNonce] = useState(0)
  const quietReload = useRef<{ before: Record<string, unknown> | null } | null>(null)
  const latest = useRef(target)
  latest.current = target

  const show = (read: Record<string, unknown>, linked: Record<string, unknown>): void => {
    const { setValues, setBaseline, setDirty, keptKey } = latest.current
    const saved = { ...withLinkValues(model, read), ...linked }
    const key = keptKey()
    const kept = key === null ? null : takeEdits(key)
    const shown = { ...opened(saved), ...kept }
    setValues(shown)
    setBaseline(saved)
    setDirty(!sameValue(saved, shown))
    setRestored(kept !== null)
  }

  useEffect(() => {
    if (!recordId) return
    const quiet = quietReload.current
    quietReload.current = null
    if (quiet === null) setLoading(true)
    void (async () => {
      const { refusal, reloaded } = latest.current
      try {
        // The pending draft when the model has one, because that is what an editor is editing.
        // The live row is what the world sees, and opening it would show the author their own
        // unsaved-to-the-world content replaced by what they last published.
        // The links are read alongside the record: neither waits for the other.
        const [loaded, links] = await Promise.all([fetchRecordForEditing(client, model, recordId), load(recordId)])
        setNotFound(loaded.notFound)
        if (loaded.notFound) return
        if (loaded.error !== null) refusal.setError(loaded.error)
        else if (loaded.values !== null) {
          show(loaded.values, links.linked)
          reportLinkFailures(refusal, links.failures)
          if (quiet !== null) reloaded(quiet.before, { ...withLinkValues(model, loaded.values), ...links.linked })
        }
      } catch (err) {
        refusal.setError(err instanceof Error ? err.message : "Failed to load record")
      } finally {
        setLoading(false)
      }
    })()
  }, [client, load, opened, model, recordId, nonce])

  const reload = (before: Record<string, unknown> | null): void => {
    quietReload.current = { before }
    setNonce((n) => n + 1)
  }
  return { loading, notFound, restored, reload }
}

/** A new record's date fields that start at "now". */
export function useCreateTimestamps(model: ModelConfig, recordId: string | undefined, setValues: Updater<Record<string, unknown>>): void {
  const applied = useRef(false)
  useEffect(() => {
    if (recordId !== undefined) {
      applied.current = false
      return
    }
    if (applied.current) return
    applied.current = true
    const keys = keyFields(model)
    const fromNow = model.fields.filter((f) =>
      !f.hidden && !f.readOnly && !keys.includes(f.name) &&
      (f.widget === "datetime" || f.widget === "date") && f.options?.["studioTimestampDefault"] === "now")
    if (fromNow.length === 0) return
    setValues((previous) => {
      const unset = fromNow.filter((f) => previous[f.name] === undefined || previous[f.name] === null)
      // With the offset, as the date-time widget saves: a column without a zone keeps the
      // editor's wall time rather than UTC's.
      const now = localTimestamp(new Date())
      return unset.length === 0 ? previous : { ...previous, ...Object.fromEntries(unset.map((f) => [f.name, now])) }
    })
  }, [recordId, model.fields, model.primaryKey, model.primaryKeyColumns])
}
