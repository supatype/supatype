import type { AnyClient } from "./index.js"
import type { DraftUpdateOptions, QueryResult } from "./types.js"
import { SupatypeError } from "./errors.js"
import { isRowsOf } from "./caller-types.js"
import { isDeltas } from "./increment.js"
import type { VersionOptions } from "./version-options.js"

export type MutationOperation = "insert" | "update" | "delete" | "upsert" | "increment" | "decrement"

export type MutationRows = Record<string, unknown> | Record<string, unknown>[]

/** The rows to return: `true` for every column, or the columns as `.select()` takes them. */
export type MutationSelect = true | string

/** How a binding's mutation is made beyond its operation and data. */
export interface MutationRequest extends DraftUpdateOptions {
  /** Equality filters for an update or delete. */
  filter?: Record<string, unknown> | undefined
  /**
   * Return the written rows. Without it a write returns none, as the client's own writes do:
   * returning a row needs the right to read it as well as to write it.
   */
  select?: MutationSelect | undefined
  /** An upsert's conflict columns: the unique constraint to resolve on instead of the primary key. */
  onConflict?: string | readonly string[] | undefined
  /** How a write to a versioned model bumps its label, what changed and which version it read. See `.version()`. */
  version?: VersionOptions | undefined
}

export interface MutationOutcome<TRow> {
  data: TRow[] | null
  error: SupatypeError | null
  count: number | null
}

type PendingMutation = PromiseLike<QueryResult<unknown>>
type SelectableMutation = PendingMutation & { select(columns?: string | undefined): PendingMutation }

/** The write, asking for its rows back only when `select` says to. */
function returning(write: SelectableMutation, select: MutationSelect | undefined): PendingMutation {
  if (select === undefined) return write
  return write.select(select === true ? undefined : select)
}

/** The write, saying how it versions the record when the request asks. */
function versioned<TWrite extends { version(options: VersionOptions): TWrite }>(write: TWrite, request: MutationRequest): TWrite {
  return request.version === undefined ? write : write.version(request.version)
}

/**
 * The request `operation` makes, or why it cannot make one: an insert or upsert with nothing to
 * write, or an update that is not one object of changes, used to go out and come back as the
 * server's error.
 *
 * Through the untyped client: the generated Insert and Update types do not survive a table name
 * known only at run time, so `data` goes out as the caller wrote it and PostgREST is what checks it.
 */
function mutationRequest(
  tableClient: ReturnType<AnyClient["from"]>,
  operation: MutationOperation,
  data: MutationRows | undefined,
  request: MutationRequest,
): PendingMutation | string {
  const filter = request.filter ?? {}
  if (operation === "delete") return returning(versioned(tableClient.delete(), request).match(filter), request.select)
  if (operation === "update") {
    if (data === undefined || Array.isArray(data)) return "update needs one object of the changes to make"
    return returning(versioned(tableClient.update(data, request), request).match(filter), request.select)
  }
  if (operation === "increment" || operation === "decrement") {
    if (!isDeltas(data)) return `${operation} needs one object of a number for each column to change`
    return returning(tableClient[operation](data).match(filter), request.select)
  }
  if (data === undefined) return `${operation} needs the row or rows to write`
  const write = operation === "insert" ? tableClient.insert(data) : tableClient.upsert(data, request.onConflict === undefined ? undefined : { onConflict: request.onConflict })
  return returning(versioned(write, request), request.select)
}

/**
 * Run one mutation against `table`. The outcome holds rows only when `request.select` asked for
 * them, typed as the caller's row.
 *
 * `request.publish` is an update's: on a model that keeps drafts, it publishes the drafts it saves
 * in the same call.
 */
export async function runMutation<TRow>(
  client: AnyClient,
  table: string,
  operation: MutationOperation,
  data: MutationRows | undefined,
  request: MutationRequest = {},
): Promise<MutationOutcome<TRow>> {
  const pending = mutationRequest(client.from(table), operation, data, request)
  if (typeof pending === "string") return { data: null, error: new SupatypeError({ message: pending }), count: null }
  const result = await pending
  return { data: isRowsOf<TRow>(result.data) ? result.data : null, error: result.error, count: result.count }
}
