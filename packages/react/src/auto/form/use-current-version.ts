import { useCallback, useEffect, useRef } from "react"
import type { AnyDatabase, SupatypeClient } from "@supatype/client"
import type { ModelDetails } from "@supatype/common/model-details"
import { useSupatype } from "../../context.js"
import { keyFilter } from "./record-shape.js"
import type { Loaded } from "./use-loaded-record.js"

/** The version a form reads for the record it edits, for a save to be made against. */
export interface CurrentVersion {
  /** The version the record is at: the label on a model that labels its versions, else the number. Undefined when it is not asked for or could not be read. */
  read(): Promise<string | number | undefined>
  /** Read it again, as after a save made a version of its own. Stable. */
  refresh(): void
}

/** The record's key as the version functions take it: one column, as text. Undefined for a new record or a composite key. */
function recordIdOf(model: ModelDetails, loaded: Loaded): string | undefined {
  if (loaded.mode !== "edit" || loaded.row === undefined || model.versions === undefined) return undefined
  const filter = keyFilter(model, loaded.row)
  const [column, ...rest] = model.primaryKey
  const value = column === undefined || rest.length > 0 ? undefined : filter?.[column]
  return value === undefined || value === null ? undefined : String(value)
}

/** What `current_version` says, as a save names it; undefined when the read is refused or the record has none, so a save goes without the check rather than not at all. */
async function readCurrent(client: SupatypeClient<AnyDatabase>, model: ModelDetails, recordId: string): Promise<string | number | undefined> {
  const { data, error } = await client.versions(model.tableName).current(recordId)
  if (error !== null || data === null) return undefined
  return model.versions?.labels === undefined ? data.version : (data.label ?? data.version)
}

/**
 * Reads the version of the record being edited when the form loads it, and again after each save.
 * A save awaits the read in flight, so it is made against the version the person saw and never one
 * the form had not yet heard of. Reads nothing when the app gave `expectedVersion` (`asked` is
 * false), for a new record, a model that keeps no versions or one with a composite key.
 */
export function useCurrentVersion(model: ModelDetails, loaded: Loaded, asked: boolean): CurrentVersion {
  const client = useSupatype<AnyDatabase>()
  const recordId = asked ? recordIdOf(model, loaded) : undefined
  const pending = useRef<Promise<string | number | undefined> | null>(null)
  const refresh = useCallback(() => {
    pending.current = recordId === undefined ? null : readCurrent(client, model, recordId)
  }, [client, model, recordId])
  useEffect(() => { refresh() }, [refresh])
  const read = useCallback(async () => {
    if (recordId === undefined) return undefined
    pending.current ??= readCurrent(client, model, recordId)
    return pending.current
  }, [client, model, recordId])
  return { read, refresh }
}
