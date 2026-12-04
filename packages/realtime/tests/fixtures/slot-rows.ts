import { SlotRowDecoder } from "../../src/replication.js"
import type { WalChange } from "../../src/types.js"

/**
 * Slot rows as wal2json format 2 writes them, for tests that feed the decoder without a database.
 *
 * The shapes are copied from a real slot on supatype/postgres 17.2.18 read with the options in
 * `SLOT_READ_QUERY`: one row per change, each column an object with its name, declared type and
 * value, and a begin row whose `nextlsn` is where the transaction's commit ends.
 */

/** A column's declared type and its value, keyed by column name. */
export type Columns = Record<string, [type: string, value: unknown]>

interface RowOptions {
  schema?: string
  table?: string
  /** The commit time, in Postgres's text form, as `include-timestamp` writes it on every row. */
  timestamp?: string
}

function columnList(columns: Columns): { name: string; type: string; value: unknown }[] {
  return Object.entries(columns).map(([name, [type, value]]) => ({ name, type, value }))
}

function row(action: string, body: Record<string, unknown>, options: RowOptions): string {
  return JSON.stringify({
    action,
    ...(options.timestamp !== undefined && { timestamp: options.timestamp }),
    schema: options.schema ?? "public",
    table: options.table ?? "t",
    ...body,
  })
}

/** The begin row of a transaction whose commit ends at `nextlsn`. */
export function beginRow(nextlsn: string): string {
  return JSON.stringify({ action: "B", nextlsn })
}

/** The commit row that closes it, carrying the same position. */
export function commitRow(nextlsn: string): string {
  return JSON.stringify({ action: "C", nextlsn })
}

export function insertRow(columns: Columns, options: RowOptions = {}): string {
  return row("I", { columns: columnList(columns) }, options)
}

/** An update: the row as it now is, and the old row as far as the replica identity records it. */
export function updateRow(columns: Columns, identity: Columns, options: RowOptions = {}): string {
  return row("U", { columns: columnList(columns), identity: columnList(identity) }, options)
}

/** A delete, which carries only the old row's identity. */
export function deleteRow(identity: Columns, options: RowOptions = {}): string {
  return row("D", { identity: columnList(identity) }, options)
}

/** Every change in these rows, read in order by one decoder, as one read of the slot does. */
export function changesOf(...rows: string[]): WalChange[] {
  const decoder = new SlotRowDecoder()
  return rows.flatMap((data) => decoder.read(data) ?? [])
}

/** The one change these rows hold; the test fails here, not later, if they hold none. */
export function onlyChange(...rows: string[]): WalChange {
  const [change] = changesOf(...rows)
  if (change === undefined) throw new Error("slot rows held no change")
  return change
}
