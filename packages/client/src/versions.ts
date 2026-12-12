import { parseVersionExactly, type ExactParse } from "./exact-response.js"
import { PostgrestError, SupatypeError, transportFailure, versionConflictFrom } from "./errors.js"
import type { RequestTransport } from "./fetch-with-retry.js"
import {
  isArrayOf,
  isJsonObject,
  isNumber,
  isRecordOf,
  isShape,
  isString,
  nullable,
  readJsonObject,
  refusalText,
  type Guard,
} from "./json.js"
import { fetchWithOptional401Retry, type HeadersProvider, type UnauthorizedHandler } from "./query.js"
import type { Deferred } from "./runtime-env.js"
import { settle } from "./runtime-env.js"

// ─── Types ────────────────────────────────────────────────────────────────────

/** A record's key, or a version, as the database functions take it: text. A number is sent as its digits. */
export type VersionRef = string | number

/** One row of a record's history. `label` is `"1.0.2"` on a model with `labels: "semver"`, else null. */
export interface VersionSummary {
  version: number
  label: string | null
  status: "draft" | "published"
  change_summary: string | null
  /** ISO timestamp. */
  created_at: string
  /** Who saved it, or null for a write with no subject. */
  created_by: string | null
}

/** The version a record is at now. */
export interface CurrentVersion {
  version: number
  label: string | null
}

/** A whole version: the record's row as stored, and the rows of each relation the model includes (a has-one's one row or null). */
export interface VersionDetail extends VersionSummary {
  data: Record<string, unknown>
  children: Record<string, Record<string, unknown>[] | Record<string, unknown> | null>
}

/** One column that differs between two versions. */
export interface FieldChange {
  field: string
  from: unknown
  to: unknown
}

/** What changed in one relation's rows, matched by the child table's key. */
export interface ChildChanges {
  added: Record<string, unknown>[]
  removed: Record<string, unknown>[]
  changed: { key: Record<string, unknown>; fields: FieldChange[] }[]
}

/** What differs between two versions of a record: columns and the rows of each included relation. `from` and `to` are labels, or numbers on an unlabelled model. */
export interface VersionDiff {
  record_id: string
  from: string | number
  to: string | number
  fields: FieldChange[]
  children: Record<string, ChildChanges>
}

/** What a restore did: the version restored from. The restore is a new version of its own; read `current` after it. */
export interface RestoreResult {
  record_id: string
  restored: number
  label: string | null
}

/** Resolves to `{ data, error }` as every call does. A version that does not exist or cannot be read is code `02000`, a malformed one `22023`. */
export interface VersionsResponse<TData> {
  data: TData | null
  error: SupatypeError | null
}

// ─── Reading the answers ──────────────────────────────────────────────────────

const isRowObject: Guard<Record<string, unknown>> = isJsonObject
const isLabel = nullable(isString)
const isNumberOrText = (value: unknown): value is string | number => isString(value) || isNumber(value)
const isRows = isArrayOf(isRowObject)
const isFieldChange: Guard<FieldChange> = isShape({ field: isString, from: (_value: unknown): _value is unknown => true, to: (_value: unknown): _value is unknown => true })

const isSummary: Guard<VersionSummary> = isShape({
  version: isNumber,
  label: isLabel,
  status: (value: unknown): value is "draft" | "published" => value === "draft" || value === "published",
  change_summary: nullable(isString),
  created_at: isString,
  created_by: nullable(isString),
})

const isCurrent: Guard<CurrentVersion> = isShape({ version: isNumber, label: isLabel })

const isDetail: Guard<VersionDetail> = (value): value is VersionDetail =>
  isSummary(value) && isShape({ data: isRowObject, children: isRecordOf((child): child is Record<string, unknown> | Record<string, unknown>[] | null => child === null || isRowObject(child) || isRows(child)) })(value)

const isChildChanges: Guard<ChildChanges> = isShape({
  added: isRows,
  removed: isRows,
  changed: isArrayOf(isShape({ key: isRowObject, fields: isArrayOf(isFieldChange) })),
})

const isDiff: Guard<VersionDiff> = isShape({
  record_id: isString,
  from: isNumberOrText,
  to: isNumberOrText,
  fields: isArrayOf(isFieldChange),
  children: isRecordOf(isChildChanges),
})

const isRestore: Guard<RestoreResult> = isShape({ record_id: isString, restored: isNumber, label: isLabel })

// ─── The client ───────────────────────────────────────────────────────────────

/** What a versions client needs of the client that made it. */
export interface VersionsDeps {
  baseUrl: Deferred<string>
  getHeaders: HeadersProvider
  onUnauthorized: UnauthorizedHandler | undefined
  send: RequestTransport
}

const FUNCTIONS_SCHEMA = "supatype"

/** The error a refused call answered with: a stale restore, or the database's own refusal. */
function refusalOf(body: Record<string, unknown>, status: number): SupatypeError {
  const conflict = versionConflictFrom(body, status)
  if (conflict !== null) return conflict
  const text = (key: string): string | undefined => (typeof body[key] === "string" ? body[key] : undefined)
  return PostgrestError.fromResponse({ message: refusalText(body), code: text("code"), details: text("details"), hint: text("hint") }, status)
}

function unexpected(what: string): SupatypeError {
  return new SupatypeError({ message: `The ${what} answered with a shape this client does not know` })
}

/**
 * A record's history, read and restored through the generated `supatype.*` functions, as the signed-in
 * user: the caller sees the versions their access allows and a restore runs under the model's rules.
 *
 * ```typescript
 * const versions = supatype.versions("interface")
 * const { data } = await versions.list(id)
 * const diff = await versions.diff(id, "1.0.0", "1.0.1")
 * await versions.restore(id, "1.0.0", { expected: "1.0.1" })
 * ```
 *
 * A model that keeps drafts restores through `restore_version` and then publishes; `restore` refuses it.
 */
export class VersionsClient {
  private readonly deps: VersionsDeps
  private readonly table: string

  constructor(deps: VersionsDeps, table: string) {
    this.deps = deps
    this.table = table
  }

  /** Every version of the record, newest first. */
  list(id: VersionRef): Promise<VersionsResponse<VersionSummary[]>> {
    return this.call("list_versions", { record_id: String(id) }, { guard: isArrayOf(isSummary), what: "versions list" })
  }

  /** The version the record is at, or null when the caller cannot see it or it has none. */
  current(id: VersionRef): Promise<VersionsResponse<CurrentVersion | null>> {
    return this.call("current_version", { record_id: String(id) }, { guard: nullable(isCurrent), what: "current version" })
  }

  /** One version whole, named by its number or its label. */
  get(id: VersionRef, version: VersionRef): Promise<VersionsResponse<VersionDetail>> {
    return this.call("get_version", { record_id: String(id), version: String(version) }, { guard: isDetail, what: "version", exact: "get" })
  }

  /** What differs between two versions, by number or label. */
  diff(id: VersionRef, from: VersionRef, to: VersionRef): Promise<VersionsResponse<VersionDiff>> {
    const args = { record_id: String(id), from_version: String(from), to_version: String(to) }
    return this.call("diff_versions", args, { guard: isDiff, what: "version diff", exact: "diff" })
  }

  /**
   * Put the record, and each included relation's rows, back as they were in `version`, as a new
   * version. `options.expected` is the version the caller last read: a stale restore is refused with a
   * `VersionConflictError` and nothing changes.
   */
  restore(id: VersionRef, version: VersionRef, options?: { expected?: VersionRef | undefined }): Promise<VersionsResponse<RestoreResult>> {
    const expected = options?.expected
    const args = { record_id: String(id), version: String(version), ...(expected !== undefined && { expected_version: String(expected) }) }
    return this.call("restore_to_version", args, { guard: isRestore, what: "restore" })
  }

  private async call<TData>(fn: string, args: Record<string, string>, reading: Reading<TData>): Promise<VersionsResponse<TData>> {
    const headers: HeadersProvider = async () => ({ ...(await this.deps.getHeaders()), "Content-Profile": FUNCTIONS_SCHEMA })
    const url = `${settle(this.deps.baseUrl)}/rest/v1/rpc/${fn}`
    const init = { method: "POST", body: JSON.stringify({ model_table: this.table, ...args }), idempotent: fn !== "restore_to_version" }
    let res: Response
    try {
      res = await fetchWithOptional401Retry(this.deps.send, url, init, headers, this.deps.onUnauthorized)
    } catch (e) {
      return { data: null, error: transportFailure(e) }
    }
    if (!res.ok) return { data: null, error: refusalOf(await readJsonObject(res), res.status) }
    return this.read(res, reading)
  }

  /** The answer, read from its text so a bigInt or decimal column keeps its digits where `reading.exact` says the answer holds rows. */
  private async read<TData>(res: Response, { guard, what, exact }: Reading<TData>): Promise<VersionsResponse<TData>> {
    const text = await res.text().catch(() => "")
    const parsed = readText(text, this.table, exact)
    if (!parsed.ok) return { data: null, error: parsed.columns.length === 0 ? unexpected(what) : new SupatypeError({ message: parsed.message, status: res.status }) }
    return guard(parsed.value) ? { data: parsed.value, error: null } : { data: null, error: unexpected(what) }
  }
}

/** How an answer is read: the guard its shape must pass, what to call it in a refusal, and whether it holds rows whose exact columns must stay exact. */
interface Reading<TData> {
  guard: Guard<TData>
  what: string
  exact?: "get" | "diff"
}

/** The answer's text parsed, with exact columns kept when `exact` says it holds rows. A body that is not JSON is a failure with no columns. */
function readText(text: string, table: string, exact: "get" | "diff" | undefined): ExactParse {
  try {
    return exact === undefined ? { ok: true, value: JSON.parse(text) } : parseVersionExactly(text, table, exact)
  } catch {
    return { ok: false, columns: [], message: "" }
  }
}
