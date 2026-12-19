/**
 * The query builders of the server client: the browser client's filter methods and result shape,
 * sent as SQL over a direct connection.
 *
 * Each builder extends the browser client's own `FilterBuilder`, so `eq`, `in`, `or` and the rest
 * are the same methods recording the same filters. Each resolves to `{ data, error, count }` and
 * never throws for a refusal, so code moves between the two clients unchanged.
 */
import { SupatypeError, type QueryResult, type SelectRow, type TableDef, type UpsertOptions } from "@supatype/client"
import {
  conflictColumns,
  FilterBuilder,
  readRows,
  refusal,
  registeredDraftModel,
  registeredHookedTable,
  type HookEvent,
} from "@supatype/client/internal"
import { renderCount, renderRead, renderWrite, type OrderTerm, type ReadSpec, type WriteSpec } from "./render.js"
import { writeDrafts, type DraftWrite } from "./drafts.js"
import { bodyOf, failed, send } from "./send.js"
import type { Connection, Executor } from "./session.js"

/** What `select()` takes beyond its columns. A planned or estimated count is counted exactly. */
export interface ServerSelectOptions {
  count?: "exact" | "planned" | "estimated" | undefined
  head?: boolean | undefined
}

/** `single()` without exactly one row, as PostgREST answers it: 406 `PGRST116`, saying how many there were. */
function notOneRow(rows: number): SupatypeError {
  const body = { code: "PGRST116", details: `The result contains ${rows} rows`, hint: null, message: "Cannot coerce the result to a single JSON object" }
  return refusal(body, 406)
}

/** `single()`: the one row of `result`, or `PGRST116` when it has none or several. */
function oneRow<TRow>({ data, error }: QueryResult<TRow[]>): QueryResult<TRow> {
  if (error !== null) return failed(error)
  const row = data?.length === 1 ? data[0] : undefined
  return row === undefined ? failed(notOneRow(data?.length ?? 0)) : { data: row, error: null, count: 1 }
}

/** `maybeSingle()`: the first row of `result`, or null when it has none. */
function firstRow<TRow>({ data, error, count }: QueryResult<TRow[]>): QueryResult<TRow | null> {
  return error !== null ? failed(error) : { data: data?.[0] ?? null, error: null, count }
}

/** Several rows inserted at once must name the same columns, as PostgREST requires: 400 `PGRST102`. */
function mixedKeys(rows: readonly Record<string, unknown>[]): SupatypeError | null {
  const first = Object.keys(rows[0] ?? {})
  const same = (row: Record<string, unknown>): boolean => Object.keys(row).length === first.length && first.every((key) => Object.hasOwn(row, key))
  if (rows.every(same)) return null
  return refusal({ code: "PGRST102", details: null, hint: null, message: "All object keys must match" }, 400)
}

// ─── Reads ────────────────────────────────────────────────────────────────────

export class ServerQuery<TRow> extends FilterBuilder implements PromiseLike<QueryResult<TRow[]>> {
  private columns: string
  private readonly ordering: OrderTerm[] = []
  private rowLimit: number | undefined
  private rowOffset: number | undefined

  constructor(
    private readonly executor: Executor,
    private readonly table: string,
    columns: string | undefined,
    private readonly options: ServerSelectOptions = {},
  ) {
    super()
    this.columns = columns ?? "*"
  }

  select(columns: string): this {
    this.columns = columns
    return this
  }

  order(column: string, opts?: { ascending?: boolean | undefined; nullsFirst?: boolean | undefined } | undefined): this {
    this.ordering.push({ column, ascending: opts?.ascending !== false, nullsFirst: opts?.nullsFirst === true })
    return this
  }

  limit(count: number): this {
    this.rowLimit = count
    return this
  }

  /** Rows `from` to `to`, both inclusive and counted from 0, as the browser client reads them. */
  range(from: number, to: number): this {
    this.rowOffset = from
    this.rowLimit = to - from + 1
    return this
  }

  /** One row, or `PGRST116` when none or several match, as PostgREST answers. */
  async single(): Promise<QueryResult<TRow>> {
    return oneRow(await this.execute())
  }

  /** The first row, or null when none matches. */
  async maybeSingle(): Promise<QueryResult<TRow | null>> {
    return firstRow(await this.execute())
  }

  then<R1 = QueryResult<TRow[]>, R2 = never>(
    onfulfilled?: ((value: QueryResult<TRow[]>) => R1 | PromiseLike<R1>) | null | undefined,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null | undefined,
  ): PromiseLike<R1 | R2> {
    return this.execute().then(onfulfilled, onrejected)
  }

  private spec(): ReadSpec {
    return { table: this.table, select: this.columns, filters: this.filters, order: this.ordering, limit: this.rowLimit, offset: this.rowOffset }
  }

  private execute(): Promise<QueryResult<TRow[]>> {
    return this.executor.use(async (connection) => {
      const count = await this.countRows(connection)
      if (count instanceof SupatypeError) return failed(count)
      if (this.options.head === true) return { data: null, error: null, count }
      const result = await send(connection, (facts) => renderRead(facts, connection.schema, this.spec()))
      if (!result.ok) return failed(result.error)
      return readRows<TRow>(bodyOf(result), this.table, 200, count)
    })
  }

  /** The count asked for, null when none was, or why it could not be had. */
  private async countRows(connection: Connection): Promise<number | null | SupatypeError> {
    if (this.options.count === undefined) return null
    const result = await send(connection, (facts) => renderCount(facts, connection.schema, this.spec()))
    if (!result.ok) return result.error
    return Number(result.rows[0]?.["n"] ?? 0)
  }
}

// ─── Writes ───────────────────────────────────────────────────────────────────

/** The rows a write hands back for `select(columns)`, read from the string as `ServerTable.select` does. */
type ReturnedRow<TRow, TTables, TName extends string, TColumns extends string> =
  [TTables] extends [Record<string, TableDef>] ? SelectRow<TTables, TName, TColumns> : TRow

/** The boundary between what a write resolved to and what its builder is typed to resolve to. See `MutationBuilder`. */
function isWriteResult<TResult>(value: unknown): value is TResult {
  return value === null || Array.isArray(value)
}

/** A write as the table client describes it, before filters and `select()`. */
export type WriteRequest =
  | { readonly kind: "insert"; readonly rows: readonly Record<string, unknown>[]; readonly onConflict: readonly string[] | null }
  | { readonly kind: "update"; readonly values: Record<string, unknown> }
  | { readonly kind: "delete" }

const CHANGE_EVENTS: readonly HookEvent[] = ["beforeChange", "afterChange"]
const DELETE_EVENTS: readonly HookEvent[] = ["beforeDelete", "afterDelete"]

/**
 * Why this client will not make a write the API would have made differently, or null when it will.
 *
 * Hooks and validators run only on a write through the API, and a direct write would skip them
 * without a word. On a model that keeps drafts an upsert is refused, as the API client sends none
 * through the publishing functions: it cannot say whether it creates a record or drafts one.
 */
export function writeRefusal(table: string, request: WriteRequest): SupatypeError | null {
  const { kind } = request
  const hooked = registeredHookedTable(table)
  const events = (hooked?.events ?? []).filter((event) => (kind === "delete" ? DELETE_EVENTS : CHANGE_EVENTS).includes(event))
  const validators = kind !== "delete" && hooked?.validators === true ? ["field validators"] : []
  const skipped = [...events, ...validators]
  if (skipped.length > 0) {
    const message = `${table} runs ${skipped.join(", ")} on a write through the API, and a direct write would skip them. Write it with the API client instead.`
    return new SupatypeError({ message, code: "hooks_not_run" })
  }
  if (request.kind === "insert" && request.onConflict !== null && registeredDraftModel(table) !== undefined) {
    const message = `${table} keeps drafts, and an upsert cannot say whether it creates a record or saves a draft of one. Use insert() or update().`
    return new SupatypeError({ message, code: "drafts_not_supported" })
  }
  return null
}

/**
 * An insert, upsert, update or delete. Asks for no rows back and resolves to `data: null` until
 * `select()` asks for them, as the browser client's `MutationBuilder` does.
 */
export class ServerMutation<TRow, TTables = unknown, TName extends string = string, TResult = null>
  extends FilterBuilder
  implements PromiseLike<QueryResult<TResult>> {
  private returning: string | undefined

  constructor(
    private readonly executor: Executor,
    private readonly table: string,
    private readonly request: WriteRequest,
  ) {
    super()
  }

  /** Return the written rows, limited to `columns`. */
  select<TColumns extends string = "*">(
    columns?: TColumns | undefined,
  ): ServerMutation<ReturnedRow<TRow, TTables, TName, TColumns>, TTables, TName, ReturnedRow<TRow, TTables, TName, TColumns>[]>
  /** Return the written rows typed as `TSelected`, for a shape the select string cannot describe. */
  select<TSelected>(columns?: string | undefined): ServerMutation<TSelected, TTables, TName, TSelected[]>
  select(columns?: string | undefined): ServerMutation<unknown, TTables, TName, unknown> {
    this.returning = columns ?? "*"
    return this
  }

  /** The one row written. When the write matched none or several, it is undone and `PGRST116` returned, as PostgREST does. */
  async single(this: ServerMutation<TRow, TTables, TName, TRow[]>): Promise<QueryResult<TRow>> {
    if (this.returning === undefined) return failed(rowNotSelected())
    return oneRow(await this.execute(true))
  }

  async maybeSingle(this: ServerMutation<TRow, TTables, TName, TRow[]>): Promise<QueryResult<TRow | null>> {
    if (this.returning === undefined) return failed(rowNotSelected())
    return firstRow(await this.execute(false))
  }

  then<R1 = QueryResult<TResult>, R2 = never>(
    onfulfilled?: ((value: QueryResult<TResult>) => R1 | PromiseLike<R1>) | null | undefined,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null | undefined,
  ): PromiseLike<R1 | R2> {
    return this.execute(false)
      .then(({ data, ...rest }): QueryResult<TResult> => ({ ...rest, data: isWriteResult<TResult>(data) ? data : null }))
      .then(onfulfilled, onrejected)
  }

  private spec(): WriteSpec {
    const { table, returning: select, request } = this
    if (request.kind === "insert") return { kind: "insert", table, rows: request.rows, onConflict: request.onConflict, select }
    if (request.kind === "update") return { kind: "update", table, values: request.values, filters: this.filters, select }
    return { kind: "delete", table, filters: this.filters, select }
  }

  /** What a write that sent nothing answers: `[]` when rows were asked for, else null. */
  private nothing(): QueryResult<TRow[]> {
    return this.returning === undefined ? { data: null, error: null, count: null } : { data: [], error: null, count: 0 }
  }

  /** What the write answers without sending anything, or null when it is to be sent. */
  private precheck(): QueryResult<TRow[]> | null {
    const { request } = this
    const refused = writeRefusal(this.table, request)
    if (refused !== null) return failed(refused)
    if (request.kind === "insert" && request.rows.length === 0) return this.nothing()
    const mixed = request.kind === "insert" ? mixedKeys(request.rows) : null
    if (mixed !== null) return failed(mixed)
    if (request.kind === "update" && Object.keys(request.values).length === 0) {
      return failed(new SupatypeError({ message: "update needs at least one column to change", code: "PGRST100", status: 400 }))
    }
    return null
  }

  /** Sends the write. `single()` needs one row, so its write runs in a savepoint it can undo. */
  private async execute(exactlyOne: boolean): Promise<QueryResult<TRow[]>> {
    const early = this.precheck()
    if (early !== null) return early
    return this.executor.use(async (connection) =>
      exactlyOne ? connection.undoable(() => this.write(connection, true)) : (await this.write(connection, false)).value,
    )
  }

  /** Sends the write. Asks for it to be undone when `single()` needed one row and it wrote another number. */
  private async write(connection: Connection, exactlyOne: boolean): Promise<{ value: QueryResult<TRow[]>; undo: boolean }> {
    const drafts = this.draftWrite()
    const model = drafts === null ? undefined : registeredDraftModel(this.table)
    const written =
      drafts === null || model === undefined
        ? await this.plainWrite(connection)
        : await writeDrafts<TRow>(connection, this.table, model, drafts, this.returning)
    return { value: written, undo: exactlyOne && written.data !== null && written.data.length !== 1 }
  }

  /** The write as a drafts model takes it, or null for a delete, which removes the record as it is. */
  private draftWrite(): DraftWrite | null {
    const { request } = this
    if (request.kind === "insert") return { kind: "insert", rows: request.rows }
    if (request.kind === "update") return { kind: "update", values: request.values, filters: this.filters }
    return null
  }

  /** The write as one statement against the table itself. */
  private async plainWrite(connection: Connection): Promise<QueryResult<TRow[]>> {
    const result = await send(connection, (facts) => renderWrite(facts, connection.schema, this.spec()))
    if (!result.ok) return failed(result.error)
    if (this.returning === undefined) return this.nothing()
    const rows = readRows<TRow>(bodyOf(result), this.table, 200, null)
    return rows.data === null ? rows : { ...rows, count: rows.data.length }
  }
}

/** `single()` or `maybeSingle()` on a write that asked for no rows, refused before anything is sent. */
function rowNotSelected(): SupatypeError {
  return new SupatypeError({ message: "A write returns no rows until select() asks for them: call select() before single() or maybeSingle()" })
}

// ─── Tables ───────────────────────────────────────────────────────────────────

/** One table, typed by its definition and by every table beside it, as the browser client's `from()` is. */
export class ServerTable<TDef extends TableDef, TTables extends Record<string, TableDef>, TName extends string> {
  constructor(
    private readonly executor: Executor,
    private readonly table: TName,
  ) {}

  /** Read rows, typed from the select string, embedded relations included. */
  select<TColumns extends string = "*">(
    columns?: TColumns | undefined,
    options?: ServerSelectOptions | undefined,
  ): ServerQuery<SelectRow<TTables, TName, TColumns>>
  /** Read rows typed as `TResult`, for a shape the select string cannot describe. */
  select<TResult>(columns?: string | undefined, options?: ServerSelectOptions | undefined): ServerQuery<TResult>
  select(columns?: string | undefined, options?: ServerSelectOptions | undefined): ServerQuery<unknown> {
    return new ServerQuery<unknown>(this.executor, this.table, columns, options)
  }

  insert(data: TDef["Insert"] | TDef["Insert"][]): ServerMutation<TDef["Row"], TTables, TName> {
    return new ServerMutation(this.executor, this.table, { kind: "insert", rows: Array.isArray(data) ? data : [data], onConflict: null })
  }

  /** Insert, or update the row a key already names: the primary key, or the columns of `onConflict`. */
  upsert(data: TDef["Insert"] | TDef["Insert"][], options?: UpsertOptions<TDef["Row"]> | undefined): ServerMutation<TDef["Row"], TTables, TName> {
    const onConflict = options?.onConflict === undefined ? [] : conflictColumns(options.onConflict)
    return new ServerMutation(this.executor, this.table, { kind: "insert", rows: Array.isArray(data) ? data : [data], onConflict })
  }

  update(data: TDef["Update"]): ServerMutation<TDef["Row"], TTables, TName> {
    return new ServerMutation(this.executor, this.table, { kind: "update", values: data })
  }

  delete(): ServerMutation<TDef["Row"], TTables, TName> {
    return new ServerMutation(this.executor, this.table, { kind: "delete" })
  }
}
