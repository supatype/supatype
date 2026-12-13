import { SupatypeCodedError, SupatypeError, transportFailure, versionConflictFrom } from "./errors.js"
import { stringifyWithBigInts } from "./exact-values.js"
import { parseNestedExactly } from "./exact-response.js"
import { isJsonObject, isString, refusalText } from "./json.js"
import { fetchWithOptional401Retry, type HeadersProvider, type UnauthorizedHandler } from "./query.js"
import type { RequestTransport } from "./fetch-with-retry.js"
import type { Deferred } from "./runtime-env.js"
import { settle } from "./runtime-env.js"
import type { SupatypeModels, SupatypeChildren, TableInsert, TableRow, TableUpdate } from "./types.js"
import { versionBodyFields, type VersionOptions } from "./version-options.js"

// ─── Types ────────────────────────────────────────────────────────────────────

/** One declared child relation as `supatype generate` writes it into `SupatypeChildren`. */
export interface ChildEntry {
  /** The child's table. */
  table: string
  kind: "hasMany" | "hasOne"
  /** What the schema's `children` lets a call do with these rows. */
  ops: "create" | "update" | "delete"
  /** The child's link column back to the parent, which a child row never carries: the route fills it. */
  omit: string
}

/** The entry a client with no generated `SupatypeChildren` assumes for any relation: untyped rows. */
interface UntypedChild extends ChildEntry {
  omit: never
}

type Rows = Record<string, unknown>

/** The tables the generated map declares children for, or any table before `supatype generate` has run. */
export type NestedTable = [keyof SupatypeChildren] extends [never] ? string : keyof SupatypeChildren & string

type ChildrenOf<TTable extends string> = TTable extends keyof SupatypeChildren
  ? SupatypeChildren[TTable]
  : Record<string, UntypedChild>

type InsertOf<TTable extends string> = TTable extends keyof SupatypeModels & string ? TableInsert<TTable> : Rows
type UpdateOf<TTable extends string> = TTable extends keyof SupatypeModels & string ? TableUpdate<TTable> : Rows
type RowOf<TTable extends string> = TTable extends keyof SupatypeModels & string ? TableRow<TTable> : Rows

/** A child row to create: the child's insert row without the back reference. */
export type ChildInsert<TEntry extends ChildEntry> = Omit<InsertOf<TEntry["table"]>, TEntry["omit"]>
/** A child row to change: its key and the fields that changed, without the back reference. */
export type ChildUpdate<TEntry extends ChildEntry> = Omit<UpdateOf<TEntry["table"]>, TEntry["omit"]>
/** A child row to remove, named by its key. */
export type ChildKey<TEntry extends ChildEntry> = Partial<RowOf<TEntry["table"]>>

type Allowed<TEntry extends ChildEntry, TOp extends string, TShape> = TOp extends TEntry["ops"] ? TShape : unknown

/** What a call does with a has-many relation: lists of rows to create, change and remove, as far as its `ops` allow. */
type ManyChildren<TEntry extends ChildEntry> = Allowed<TEntry, "create", { create?: ChildInsert<TEntry>[] | undefined }> &
  Allowed<TEntry, "update", { update?: ChildUpdate<TEntry>[] | undefined }> &
  Allowed<TEntry, "delete", { delete?: ChildKey<TEntry>[] | undefined }>

/** What a call does with a has-one relation: one row to create or to change. It is never removed on its own. */
type OneChild<TEntry extends ChildEntry> = Allowed<TEntry, "create", { create?: ChildInsert<TEntry> | undefined }> &
  Allowed<TEntry, "update", { update?: ChildUpdate<TEntry> | undefined }>

/** A relation whose kind the client does not know (no generated map): rows are untyped, a has-one's one row or a list. */
interface UntypedChanges {
  create?: Rows | Rows[] | undefined
  update?: Rows | Rows[] | undefined
  delete?: Rows[] | undefined
}

export type ChildChanges<TEntry extends ChildEntry> = TEntry["kind"] extends "hasOne"
  ? OneChild<TEntry>
  : "hasOne" extends TEntry["kind"]
    ? UntypedChanges
    : ManyChildren<TEntry>

/** The child rows of a call, keyed by relation, typed from the generated `SupatypeChildren`. */
export type NestedChildren<TTable extends string> = {
  [R in keyof ChildrenOf<TTable> & string]?: ChildrenOf<TTable>[R] extends infer TEntry extends ChildEntry
    ? ChildChanges<TEntry> | undefined
    : never
}

/** A nested create: the parent's row, its child rows, and how it is versioned. */
export interface NestedCreate<TTable extends string> {
  record: InsertOf<TTable>
  children: NestedChildren<TTable>
  version?: VersionOptions | undefined
}

/** A nested update: the parent's changed fields (none when only children changed), its child rows, and how it is versioned. */
export interface NestedUpdate<TTable extends string> {
  record?: UpdateOf<TTable> | undefined
  children: NestedChildren<TTable>
  version?: VersionOptions | undefined
}

/** What one relation's rows came to. A deleted row is answered by the key the call named. */
export interface NestedRelationResult {
  created: Rows[]
  updated: Rows[]
  deleted: Rows[]
}

/** The answer of a nested write. `record` is null when no parent field changed. */
export interface NestedResult<TRow> {
  record: TRow | null
  children: Record<string, NestedRelationResult>
}

export interface NestedResponse<TRow> {
  data: NestedResult<TRow> | null
  error: SupatypeError | null
}

// ─── Errors ───────────────────────────────────────────────────────────────────

/** The child row a refusal names: `fields.create[1]` is the second row of `fields` to create. */
export interface ChildRowRef {
  relation: string
  op: "create" | "update" | "delete"
  index: number
}

const ROW_PATH = /^(?<relation>.+)\.(?<op>create|update|delete)\[(?<index>\d+)\]$/

/** The row a path names, or null when it names the parent or nothing. */
export function childRowAt(path: string | undefined): ChildRowRef | null {
  const groups = path === undefined ? undefined : ROW_PATH.exec(path)?.groups
  const relation = groups?.["relation"]
  const op = groups?.["op"]
  const index = groups?.["index"]
  if (relation === undefined || index === undefined || (op !== "create" && op !== "update" && op !== "delete")) return null
  return { relation, op, index: Number(index) }
}

/**
 * The nested route refused the call, and nothing was written. `code` is the route's, and `path` names
 * the row it refused (`fields.create[1]`), which `row` reads into relation, operation and index so a
 * form can mark that row. `field` names the column a validator refused.
 */
export class NestedWriteError extends SupatypeCodedError {
  readonly path: string | undefined
  readonly row: ChildRowRef | null

  constructor(body: Record<string, unknown>, status: number) {
    const code = [body["error"], body["code"]].find(isString) ?? `HTTP_${status}`
    super(refusalText(body) ?? "The nested write was refused", code, status)
    this.path = isString(body["path"]) && body["path"] !== "" ? body["path"] : undefined
    this.row = childRowAt(this.path)
    // A validator names its `field`; `immutable_column`, `inherit_mismatch` and `not_versioned` name the `column`.
    const named = [body["field"], body["column"]].find(isString)
    if (named !== undefined) Object.defineProperty(this, "field", { value: named, enumerable: true, writable: true, configurable: true })
  }
}
Object.defineProperty(NestedWriteError.prototype, "name", { value: "NestedWriteError", writable: true, configurable: true })

/** The error a refused nested call answered with: a stale save, or the route's refusal of one row or of the whole call. */
function refusedWith(body: Record<string, unknown>, status: number): SupatypeError {
  return versionConflictFrom(body, status) ?? new NestedWriteError(body, status)
}

// ─── Request and answer ───────────────────────────────────────────────────────

/** The lists of one relation as the route reads them: a has-one's single row is a list of one. */
function wireLists(changes: Record<string, unknown>): Record<string, unknown[]> {
  const lists: Record<string, unknown[]> = {}
  for (const [op, rows] of Object.entries(changes)) {
    if (rows === undefined) continue
    lists[op] = Array.isArray(rows) ? rows : [rows]
  }
  return lists
}

function wireChildren(children: Record<string, unknown>): Record<string, Record<string, unknown[]>> {
  const out: Record<string, Record<string, unknown[]>> = {}
  for (const [relation, changes] of Object.entries(children)) {
    if (isJsonObject(changes)) out[relation] = wireLists(changes)
  }
  return out
}

/** The rows of one list in an answer; anything else is no rows. */
function rowsIn(value: unknown): Rows[] {
  return Array.isArray(value) ? value.filter(isJsonObject) : []
}

function relationResult(value: unknown): NestedRelationResult {
  const lists = isJsonObject(value) ? value : {}
  return { created: rowsIn(lists["created"]), updated: rowsIn(lists["updated"]), deleted: rowsIn(lists["deleted"]) }
}

/** Whether a row the route answered is the parent's row type: the generated schema's claim, as for any read. */
function isParentRow<TRow>(value: unknown): value is TRow {
  return isJsonObject(value)
}

function readAnswer<TRow>(body: Record<string, unknown>): NestedResult<TRow> {
  const children: Record<string, NestedRelationResult> = {}
  if (isJsonObject(body["children"])) {
    for (const [relation, value] of Object.entries(body["children"])) children[relation] = relationResult(value)
  }
  const record = body["record"]
  return { record: isParentRow<TRow>(record) ? record : null, children }
}

/** What a nested client needs of the client that made it. */
export interface NestedDeps {
  baseUrl: Deferred<string>
  getHeaders: HeadersProvider
  onUnauthorized: UnauthorizedHandler | undefined
  send: RequestTransport
}

/**
 * Writes one parent row and its child rows in one transaction, as the signed-in user, every row under
 * its own model's rules. Either all of it is written or none.
 *
 * ```typescript
 * const { data, error } = await supatype.nested("interface").create({
 *   record: { name: "Order" },
 *   children: { fields: { create: [{ name: "id", type: "uuid" }] } },
 * })
 * ```
 *
 * Which relations may be written, and with which operations, is the model's `children` in the schema.
 * Resolves to `{ data, error }` as every call does, and never throws for a refusal.
 */
export class NestedClient<TTable extends string> {
  private readonly deps: NestedDeps
  private readonly table: TTable

  constructor(deps: NestedDeps, table: TTable) {
    this.deps = deps
    this.table = table
  }

  /** Create the parent and its child rows. */
  create(call: NestedCreate<TTable>): Promise<NestedResponse<RowOf<TTable>>> {
    return this.post({ op: "create", record: call.record, children: wireChildren(call.children), ...versionBodyFields(call.version) })
  }

  /** Change the parent named by `key`, and add, change and remove its child rows. */
  update(key: Partial<RowOf<TTable>>, call: NestedUpdate<TTable>): Promise<NestedResponse<RowOf<TTable>>> {
    return this.post({
      op: "update",
      key,
      record: call.record ?? {},
      children: wireChildren(call.children),
      ...versionBodyFields(call.version),
    })
  }

  private async post(body: Record<string, unknown>): Promise<NestedResponse<RowOf<TTable>>> {
    const url = `${settle(this.deps.baseUrl)}/nested/v1/${this.table}`
    let res: Response
    try {
      res = await fetchWithOptional401Retry(this.deps.send, url, { method: "POST", body: stringifyWithBigInts(body) }, this.deps.getHeaders, this.deps.onUnauthorized)
    } catch (e) {
      return { data: null, error: transportFailure(e) }
    }
    return this.answerFrom(res)
  }

  /** The answer read from the body's text, so a bigInt or decimal column keeps its digits as it does in a read. */
  private async answerFrom(res: Response): Promise<NestedResponse<RowOf<TTable>>> {
    const text = await res.text().catch(() => "")
    const unreadable = { error: `HTTP_${res.status}`, message: "The nested write answered with no readable body" }
    if (!res.ok) return { data: null, error: refusedWith(objectFromText(text) ?? unreadable, res.status) }
    const parsed = readExact(text, this.table)
    if (!parsed.ok) return { data: null, error: new SupatypeError({ message: parsed.message, status: res.status }) }
    if (!isJsonObject(parsed.value)) return { data: null, error: refusedWith(unreadable, res.status) }
    return { data: readAnswer<RowOf<TTable>>(parsed.value), error: null }
  }
}

/** The JSON object in a body's text, or undefined when it holds none. */
function objectFromText(text: string): Record<string, unknown> | undefined {
  try {
    const body: unknown = JSON.parse(text)
    return isJsonObject(body) ? body : undefined
  } catch {
    return undefined
  }
}

/** A successful answer's body read with its exact columns kept, or the reason it could not be: not JSON counts as a refusal. */
function readExact(text: string, table: string): ReturnType<typeof parseNestedExactly> {
  try {
    return parseNestedExactly(text, table)
  } catch {
    return { ok: false, columns: [], message: "The nested write answered with no readable body" }
  }
}
