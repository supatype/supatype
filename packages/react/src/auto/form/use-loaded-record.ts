import { useCallback, useMemo, useRef, useState } from "react"
import type { AnyDatabase, MaskedField, SupatypeError } from "@supatype/client"
import type { ModelDetails } from "@supatype/common/model-details"
import { useQuery } from "../../useQuery.js"
import { columnsToRead, keyFilter, type FormMode, type FormValues } from "./record-shape.js"
import { useLatest, useSteady } from "./use-keyed.js"

/** Where loading the record stands. A form that makes a new record is always `ready`. */
export type RecordStatus = "loading" | "ready" | "missing" | "failed"

/** Which record a form is for. At most one of `id`, `findBy` and `record` is given; with none, the form makes a new record. */
export interface RecordSource {
  /** The key of the record to change. */
  id?: string | number | undefined
  /** Columns that name the record to change, when it has no single-column key or is found another way. */
  findBy?: Record<string, unknown> | undefined
  /**
   * A row you already hold, by column, to edit without reading it again. Its key is taken from the
   * model's key columns, so the row has to hold them. Not to be given with `id` or `findBy`.
   */
  record?: FormValues | undefined
  /**
   * With `record`: the columns a field rule may withhold from this person, as a read of the record
   * gave them in `maskedFields`. Without it a form cannot tell a withheld value from an empty one.
   */
  maskedFields?: readonly MaskedField[] | undefined
}

/** A row the form edits without reading it, and the columns that may be withheld from it. */
export interface Held {
  row: FormValues
  maskedFields: readonly MaskedField[]
}

export interface Loaded {
  mode: FormMode
  filter: Record<string, unknown> | undefined
  /** Names the lookup: what is typed belongs to it, and is dropped when it changes. */
  key: string
  row: FormValues | undefined
  /** The columns the read said may be withheld, as of the row. */
  maskedFields: readonly MaskedField[]
  status: RecordStatus
  error: SupatypeError | null
  /** True when the row was handed in, so no read will refresh it after a save. */
  supplied: boolean
  /** Changes when a row that was handed in holds other values; empty for a row that was read. */
  version: string
  /** Read the record again, as a form does once the version it is saved against has been read. Does nothing for a row that was handed in or a new record. */
  reread(): void
}

const NO_MASKED: readonly MaskedField[] = []

function noop(): void {}

/** The filters that name the record, or undefined for a new one. */
function lookupOf(model: ModelDetails, { id, findBy }: RecordSource): Record<string, unknown> | undefined {
  if (findBy !== undefined) return findBy
  if (id === undefined) return undefined
  const [key, ...rest] = model.primaryKey
  if (key === undefined || rest.length > 0) {
    throw new Error(`The "${model.tableName}" key has ${model.primaryKey.length} columns, so one id cannot name a record. Pass findBy with a value for each.`)
  }
  return { [key]: id }
}

/** The filters that name a row the app holds, by the model's key columns. */
function heldFilter(model: ModelDetails, row: FormValues): Record<string, unknown> {
  const filter = keyFilter(model, row)
  if (filter !== undefined) return filter
  const columns = model.primaryKey.length === 0 ? "has no key columns" : `needs ${model.primaryKey.join(", ")}`
  throw new Error(`The record given to "${model.tableName}" cannot be saved: the table ${columns} and the row does not hold them all.`)
}

/** A record as it was read: the row, and the columns the read said may be withheld. */
function useKeptRead(key: string, row: FormValues | undefined, maskedFields: readonly MaskedField[]): Held | undefined {
  const kept = useRef<{ key: string; read: Held } | null>(null)
  const held = kept.current
  if (row !== undefined && (held?.read.row !== row || held.read.maskedFields !== maskedFields || held.key !== key)) {
    kept.current = { key, read: { row, maskedFields } }
  }
  return kept.current?.key === key ? kept.current.read : undefined
}

function statusOf(row: FormValues | undefined, query: { loading: boolean; error: SupatypeError | null }, waiting: boolean): RecordStatus {
  if (row !== undefined) return "ready"
  if (query.error !== null) return "failed"
  return query.loading || waiting ? "loading" : "missing"
}

/** The row to edit without reading it: the app's `record`, else the row a save gave back. */
function useHeld(source: RecordSource, adopted: Held | null): Held | undefined {
  const record = useSteady(source.record)
  const masked = useSteady(source.maskedFields ?? NO_MASKED)
  return useMemo(() => (record === undefined ? adopted ?? undefined : { row: record, maskedFields: masked }), [record, masked, adopted])
}

/** The name a form gives the lookup of `row`, which a record read or held in hand shares. */
export function recordKeyOf(model: ModelDetails, filter: Record<string, unknown>): string {
  return JSON.stringify([model.tableName, filter])
}

/** A row held in hand: edited as it is, with no read. */
function heldRecord(model: ModelDetails, held: Held, version: string): Loaded {
  const filter = heldFilter(model, held.row)
  const key = recordKeyOf(model, filter)
  return { mode: "edit", filter, key, row: held.row, maskedFields: held.maskedFields, status: "ready", error: null, supplied: true, version, reread: noop }
}

/**
 * The record read for `filter`, or a new record when there is none. `waiting` holds the read back,
 * as while the version it is saved against is read first.
 */
function useReadRecord(model: ModelDetails, filter: Record<string, unknown> | undefined, waiting: boolean): Loaded {
  const key = JSON.stringify([model.tableName, filter ?? null])
  // Draft and published states attach here: a model that keeps drafts is read with `draft: true` and
  // saved with `publish`. Not part of this release, so the published row is read and written as it is.
  const select = useMemo(() => columnsToRead(model), [model])
  const query = useQuery<AnyDatabase, string, FormValues>(model.tableName, {
    ...(filter !== undefined && { filter }),
    select,
    limit: 1,
    enabled: filter !== undefined && !waiting,
  })
  // While a read is in flight, `data` is still the answer to the last one, which may be another record.
  const first = query.loading ? undefined : query.data?.[0]
  const kept = useKeptRead(key, first, query.maskedFields)
  const row = kept?.row
  const base = { filter, key, supplied: false, version: "", reread: query.refetch }
  if (filter === undefined) return { ...base, mode: "create", row: undefined, maskedFields: NO_MASKED, status: "ready", error: null, reread: noop }
  return { ...base, mode: "edit", row, maskedFields: kept?.maskedFields ?? NO_MASKED, status: statusOf(row, query, waiting), error: row === undefined ? query.error : null }
}

export function useLoadedRecord(model: ModelDetails, source: RecordSource, adopted: Held | null, waiting = false): Loaded {
  if (source.record !== undefined && (source.id !== undefined || source.findBy !== undefined)) {
    throw new Error(`Give "${model.tableName}" either a record or an id or findBy to read one by, not both.`)
  }
  const held = useHeld(source, adopted)
  const heldRow = held?.row
  const version = useMemo(() => (heldRow === undefined ? "" : JSON.stringify(heldRow)), [heldRow])
  const read = useReadRecord(model, held === undefined ? lookupOf(model, source) : undefined, waiting)
  return held === undefined ? read : heldRecord(model, held, version)
}

/**
 * The record a save of a new record gave back, to edit from then on instead of starting over. It
 * holds until the app names another record, or none again, which ends it. To make another new
 * record after one was saved, the app mounts the form afresh with a new React `key`.
 */
export function useAdopted(source: RecordSource, table: string): [Held | null, (record: Held) => void] {
  const [adopted, setAdopted] = useState<{ from: string; held: Held } | null>(null)
  const from = JSON.stringify([table, source.id ?? null, source.findBy ?? null, source.record !== undefined])
  const current = useLatest(from)
  if (adopted !== null && adopted.from !== from) setAdopted(null)
  const adopt = useCallback((held: Held) => { setAdopted({ from: current.current, held }) }, [current])
  return [adopted?.from === from ? adopted.held : null, adopt]
}
