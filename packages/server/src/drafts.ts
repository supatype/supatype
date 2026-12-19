/**
 * Writes to a model that keeps drafts, made as the API client makes them.
 *
 * On a drafts model the live row changes only by publishing. The API client creates a record
 * through `supatype.create_record` (several through `create_records`), which writes it as version 1,
 * and edits one through `supatype.save_drafts`, which saves a new draft and leaves the live row to
 * publishing. A plain `INSERT` or `UPDATE` would skip the version history, so this client calls the
 * same functions, inside the caller's transaction and as the caller's role. The rows asked back are
 * the new drafts, read from the draft view in the order they were sent.
 */
import { SupatypeError, type QueryResult } from "@supatype/client"
import {
  createCall,
  createdKeys,
  DRAFT_SCHEMA,
  inCreatedOrder,
  keysOfRows,
  readBackColumns,
  readRows,
  recordKeysFilter,
  stringifyWithBigInts,
  wireKey,
  type DraftModel,
  type RecordKey,
  type RowFilter,
} from "@supatype/client/internal"
import { renderRead, type ReadSpec } from "./render.js"
import { bodyOf, failed, isCallerRow, send } from "./send.js"
import type { Connection } from "./session.js"

/** A write to a drafts model: records to create, or values to save as drafts of the rows matched. */
export type DraftWrite =
  | { readonly kind: "insert"; readonly rows: readonly Record<string, unknown>[] }
  | { readonly kind: "update"; readonly values: Record<string, unknown>; readonly filters: readonly RowFilter[] }

type PublishingFunction = "create_record" | "create_records" | "save_drafts"

/** One drafts write: the drafts it made when `select` asked for them, else `data: null`. */
export async function writeDrafts<TRow>(
  connection: Connection,
  table: string,
  model: DraftModel,
  write: DraftWrite,
  select: string | undefined,
): Promise<QueryResult<TRow[]>> {
  const keys = write.kind === "insert" ? await createDrafts(connection, table, model, write.rows) : await saveDrafts(connection, table, model, write)
  if (keys instanceof SupatypeError) return failed(keys)
  if (select === undefined) return { data: null, error: null, count: null }
  if (keys.length === 0) return { data: [], error: null, count: 0 }
  return readDrafts<TRow>(connection, table, model.primaryKeys, keys, select)
}

/** New records through `create_record`, or `create_records` for several, all or none. */
function createDrafts(
  connection: Connection,
  table: string,
  model: DraftModel,
  rows: readonly Record<string, unknown>[],
): Promise<RecordKey[] | SupatypeError> {
  const { fn, data } = createCall(rows)
  return callPublishing(connection, fn, table, [stringifyWithBigInts(data)], model.primaryKeys)
}

/** A new draft of every row the filters match, read as the caller, through `save_drafts`. */
async function saveDrafts(
  connection: Connection,
  table: string,
  model: DraftModel,
  write: DraftWrite & { kind: "update" },
): Promise<RecordKey[] | SupatypeError> {
  const columns = model.primaryKeys
  const matched = await readKeys(connection, { ...spec(table, columns.join(",")), filters: write.filters }, columns)
  if (matched instanceof SupatypeError || matched.length === 0) return matched
  const recordIds = JSON.stringify(matched.map((key) => wireKey(columns, key)))
  return callPublishing(connection, "save_drafts", table, [recordIds, stringifyWithBigInts(write.values)], columns)
}

/** The keys of the rows `read` matches, every key column whole, or why they could not be read. */
async function readKeys(connection: Connection, read: ReadSpec, columns: readonly string[]): Promise<RecordKey[] | SupatypeError> {
  const result = await send(connection, (facts) => renderRead(facts, connection.schema, read))
  if (!result.ok) return result.error
  const rows = readRows<Record<string, unknown>>(bodyOf(result), read.table, 200, null)
  if (rows.error !== null) return rows.error
  const keys = keysOfRows(rows.data ?? [], columns)
  return keys ?? new SupatypeError({ message: `update on ${read.table} could not read its key fields (${columns.join(", ")}) from the matched rows` })
}

/** `keys`' newest drafts from the draft view, with the write's select, in the order the keys came. */
async function readDrafts<TRow>(
  connection: Connection,
  table: string,
  columns: readonly string[],
  keys: readonly RecordKey[],
  select: string,
): Promise<QueryResult<TRow[]>> {
  const filter: RowFilter =
    columns.length === 1
      ? { kind: "compare", column: columns[0] ?? "", operator: "in", operand: keys.map(([value]) => value ?? ""), negated: false }
      : { kind: "logic", text: recordKeysFilter(columns, keys) }
  const read = { ...spec(table, readBackColumns(select, columns, keys.length) ?? "*"), filters: [filter] }
  const result = await send(connection, (facts) => renderRead(facts, DRAFT_SCHEMA, read))
  if (!result.ok) return failed(result.error)
  const rows = readRows<Record<string, unknown>>(bodyOf(result), table, 200, null)
  if (rows.error !== null) return failed(rows.error)
  const ordered = inCreatedOrder(rows.data ?? [], keys, columns).flatMap((row: unknown) => (isCallerRow<TRow>(row) ? [row] : []))
  return { data: ordered, error: null, count: ordered.length }
}

/** A read of `table` with no filters, order or page yet. */
function spec(table: string, select: string): ReadSpec {
  return { table, select, filters: [], order: [], limit: undefined, offset: undefined }
}

/** Calls a publishing function with the table and its JSON arguments: the record keys it answers, in order. */
async function callPublishing(
  connection: Connection,
  fn: PublishingFunction,
  table: string,
  args: readonly string[],
  columns: readonly string[],
): Promise<RecordKey[] | SupatypeError> {
  const placeholders = args.map((_, i) => `, $${i + 2}::jsonb`).join("")
  const result = await connection.statement({ text: `SELECT supatype.${fn}($1${placeholders})::text AS body`, values: [table, ...args] })
  if (!result.ok) return result.error
  return createdKeys(parsed(bodyOf(result)), columns) ?? new SupatypeError({ message: `${fn} answered without the record ids` })
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
