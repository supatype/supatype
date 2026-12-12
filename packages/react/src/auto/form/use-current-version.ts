import { useCallback, useEffect, useRef, useState } from "react"
import type { AnyDatabase, SupatypeClient } from "@supatype/client"
import type { ModelDetails } from "@supatype/common/model-details"
import { useSupatype } from "../../context.js"
import type { RecordSource } from "./use-loaded-record.js"

/** The version a form reads for the record it edits, for a save to be made against. */
export interface CurrentVersion {
  /** True until the version has been read, so the record is not read before it: a change between the two reads then makes the save refuse as a conflict, never overwrite. */
  waiting: boolean
  /** The version the record is at: the label on a model that labels its versions, else the number. Undefined when it is not asked for or could not be read. */
  read(): Promise<string | number | undefined>
  /** Read the version again, then call `reread` to read the record again: the version always first. Stable per record. */
  refresh(reread: () => void): void
}

/**
 * The record's key as the version functions take it, from what names the record before it is read:
 * the `id`, or a `findBy` that holds the one key column. Undefined for a new record, a row the app
 * handed in (read before the form was, so a version read now would be newer than it), a composite
 * key, or a lookup by other columns.
 */
function recordIdOf(model: ModelDetails, source: RecordSource): string | undefined {
  if (model.versions === undefined || source.record !== undefined) return undefined
  const [column, ...rest] = model.primaryKey
  if (column === undefined || rest.length > 0) return undefined
  const value = source.id ?? source.findBy?.[column]
  return value === undefined || value === null ? undefined : String(value)
}

/** What `current_version` says, as a save names it; undefined when the read is refused or the record has none, so a save goes without the check rather than not at all. */
async function readCurrent(client: SupatypeClient<AnyDatabase>, model: ModelDetails, recordId: string): Promise<string | number | undefined> {
  const { data, error } = await client.versions(model.tableName).current(recordId)
  if (error !== null || data === null) return undefined
  return model.versions?.labels === undefined ? data.version : (data.label ?? data.version)
}

/**
 * Reads the version of the record being edited before the form reads the record, and again before
 * each later read of it. The order is the point: a record read after its version can only be newer
 * than the version, so a save made against that version is refused when the record moved between
 * the reads, where the other order would overwrite the change without a word. A save awaits the
 * read in flight. Reads nothing when the app gave `expectedVersion` (`asked` is false), for a new
 * record, a row the app handed in, a model that keeps no versions or one found by anything but its key.
 */
export function useCurrentVersion(model: ModelDetails, source: RecordSource, asked: boolean): CurrentVersion {
  const client = useSupatype<AnyDatabase>()
  const recordId = asked ? recordIdOf(model, source) : undefined
  const [settledFor, setSettledFor] = useState<string | undefined>(undefined)
  const pending = useRef<Promise<string | number | undefined> | null>(null)

  useEffect(() => {
    if (recordId === undefined) return
    let current = true
    const run = readCurrent(client, model, recordId)
    pending.current = run
    void run.then(() => { if (current) setSettledFor(recordId) })
    return () => { current = false }
  }, [client, model, recordId])

  const refresh = useCallback((reread: () => void) => {
    if (recordId === undefined) return
    const run = readCurrent(client, model, recordId)
    pending.current = run
    void run.then(reread)
  }, [client, model, recordId])
  const read = useCallback(async () => (recordId === undefined ? undefined : pending.current ?? undefined), [recordId])
  return { waiting: recordId !== undefined && settledFor !== recordId, read, refresh }
}
