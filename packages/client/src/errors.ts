import { isJsonObject } from "./json.js"
import type { SupatypeErrorFields } from "./types.js"

/**
 * The Supatype SDK's one error family.
 *
 * `SupatypeError` is every error a `{ data, error }` result carries, and the root of the errors the
 * SDK throws, so `error instanceof SupatypeError` holds for all of them. `SupatypeCodedError` is the
 * thrown kind: the same fields with a required machine-readable `code` and a `helpUrl`.
 */

const DOCS_BASE = "https://docs.supatype.com/errors"

/** The fields an error carries beside its message, each kept only when it has a value. */
const ERROR_FIELDS = ["code", "status", "field", "hint", "details"] as const

/**
 * Set `key` as `error`'s own field, enumerable as a plain object's, so JSON and spread keep it. A
 * function rather than a method: a protected member would make two copies of the class (source and
 * build) refuse each other's errors.
 */
function keep(error: Error, key: string, value: unknown): void {
  Object.defineProperty(error, key, { value, enumerable: true, writable: true, configurable: true })
}

/** Give `cls` the `name` its errors print, on the prototype so it is not a key of each error. */
function nameErrors(cls: { prototype: Error }, name: string): void {
  Object.defineProperty(cls.prototype, "name", { value: name, writable: true, configurable: true })
}

/**
 * An error a Supatype result carries, and the base of every error the SDK throws.
 *
 * An `Error`, so `instanceof Error` holds, a stack is kept, and `String(error)` reads
 * `SupatypeError: <message>`. Its own fields are exactly the result's (`message`, then whichever of
 * `code`, `status`, `field`, `hint` and `details` it has), so reading them, spreading the error, or
 * turning it into JSON gives those fields. A failure in transit keeps what was thrown as `cause`.
 */
export class SupatypeError extends Error implements SupatypeErrorFields {
  declare readonly code?: string | undefined
  declare readonly status?: number | undefined
  declare readonly field?: string | undefined
  declare readonly hint?: string | undefined
  declare readonly details?: string | undefined

  constructor(fields: SupatypeErrorFields, options?: { cause?: unknown }) {
    super(fields.message, options)
    keep(this, "message", fields.message)
    for (const key of ERROR_FIELDS) {
      if (fields[key] !== undefined) keep(this, key, fields[key])
    }
  }

  /** The error's fields as a plain object, which is what JSON gets, and nothing else. */
  toJSON(): SupatypeErrorFields {
    const fields: SupatypeErrorFields = { message: this.message }
    for (const key of ERROR_FIELDS) {
      if (this[key] !== undefined) Object.assign(fields, { [key]: this[key] })
    }
    return fields
  }
}
nameErrors(SupatypeError, "SupatypeError")

/**
 * A sign-in the auth server refused and reported back in the redirect URL.
 *
 * `provider` names the OAuth provider this browser started the sign-in with, when the client
 * remembers one, so an app showing one button per provider can put the message by the right one.
 * It is one more own field, so JSON and spread carry it too.
 */
export class AuthRedirectError extends SupatypeError {
  declare readonly provider?: string | undefined

  constructor(fields: SupatypeErrorFields & { provider?: string | undefined }, options?: { cause?: unknown }) {
    super(fields, options)
    if (fields.provider !== undefined) keep(this, "provider", fields.provider)
  }

  override toJSON(): SupatypeErrorFields & { provider?: string } {
    return { ...super.toJSON(), ...(this.provider !== undefined && { provider: this.provider }) }
  }
}
nameErrors(AuthRedirectError, "AuthRedirectError")

/**
 * An error the SDK throws: a `SupatypeError` whose `code` is always there, with a `helpUrl` to the
 * page that explains it. Its HTTP status, when it has one, is `status`, as on every result.
 */
export class SupatypeCodedError extends SupatypeError {
  declare readonly code: string

  constructor(message: string, code: string, status?: number, options?: { cause?: unknown }) {
    super({ message, code, ...(status !== undefined && { status }) }, options)
  }

  /** The documentation for this error's code. */
  get helpUrl(): string {
    return `${DOCS_BASE}#${this.code.toLowerCase()}`
  }
}
nameErrors(SupatypeCodedError, "SupatypeCodedError")

/** The two values a client cannot send a request without. */
export type ClientValue = "url" | "anonKey"

/**
 * A request made by a client that has no API address or no anon key.
 *
 * Thrown by the request, never by `createClient`: a client created at module scope runs while a
 * framework prerenders a page, which sends nothing and needs neither. It is a setup fault rather
 * than an answer from the server, so no request turns it into `{ data: null, error }`
 * (transportFailure rethrows it): an app that only reads `data` would show an empty page instead.
 */
export class MissingClientValuesError extends SupatypeCodedError {
  /** Which of the two values were still missing when the request was made. */
  readonly missing: readonly ClientValue[]

  constructor(message: string, missing: readonly ClientValue[]) {
    super(message, "MISSING_CLIENT_VALUES")
    this.missing = missing
  }
}
nameErrors(MissingClientValuesError, "MissingClientValuesError")

/**
 * Authentication errors (login failures, token issues, MFA).
 */
export class AuthError extends SupatypeCodedError {
  constructor(message: string, code: string = "AUTH_ERROR", status?: number) {
    super(message, code, status)
  }
}
nameErrors(AuthError, "AuthError")

/** A PostgREST hint or detail line worth keeping: given and not blank. */
function given(text: string | null | undefined): string | undefined {
  return text === null || text === undefined || text === "" ? undefined : text
}

/**
 * PostgREST API errors with structured details. `details` and `hint` are absent when the server
 * gave none, as on every other error.
 */
export class PostgrestError extends SupatypeCodedError {
  constructor(
    message: string,
    code: string = "PGRST000",
    status?: number,
    details?: string | null,
    hint?: string | null,
  ) {
    super(message, code, status)
    const kept = { details: given(details), hint: given(hint) }
    if (kept.details !== undefined) keep(this, "details", kept.details)
    if (kept.hint !== undefined) keep(this, "hint", kept.hint)
  }

  /**
   * Create from a PostgREST error response body.
   */
  static fromResponse(body: {
    message?: string | undefined
    code?: string | undefined
    details?: string | undefined
    hint?: string | undefined
  }, status: number): PostgrestError {
    return new PostgrestError(
      body.message || "PostgREST error",
      body.code || `PGRST${status}`,
      status,
      body.details,
      body.hint,
    )
  }
}
nameErrors(PostgrestError, "PostgrestError")

/**
 * A topic operation the caller is not allowed: SQLSTATE 42501 from `publish`, `claim` or `read`.
 * The caller's token fails the topic's rule, the group is not declared, or the lease has gone.
 */
export class TopicPermissionError extends PostgrestError {
  constructor(message: string, status?: number, details?: string | null, hint?: string | null) {
    super(message, "42501", status, details, hint)
  }
}
nameErrors(TopicPermissionError, "TopicPermissionError")

/** The code of a consumer group another reader holds. */
export const TOPIC_GROUP_BUSY = "TOPIC_GROUP_BUSY"

/**
 * A consumer group that is already being read: another reader holds its lease, or Kafka members are
 * live in it (SQLSTATE `PT409`). Try again once that reader stops or its lease runs out.
 */
export class TopicGroupBusyError extends SupatypeCodedError {
  constructor(message: string, status: number = 409) {
    super(message, TOPIC_GROUP_BUSY, status)
  }
}
nameErrors(TopicGroupBusyError, "TopicGroupBusyError")

/** A topic call's error as the typed error it is: permission refused, group busy, or unchanged. */
export function topicErrorFrom(error: SupatypeError): SupatypeError {
  if (error.code === "42501") return new TopicPermissionError(error.message, error.status, error.details, error.hint)
  if (error.code === "PT409") return new TopicGroupBusyError(error.message, error.status)
  return error
}

/**
 * A queue operation the caller is not allowed: SQLSTATE 42501 from a `queues.*` function. The
 * caller's token fails the queue's `send` or `receive` rule.
 */
export class QueuePermissionError extends PostgrestError {
  constructor(message: string, status?: number, details?: string | null, hint?: string | null) {
    super(message, "42501", status, details, hint)
  }
}
nameErrors(QueuePermissionError, "QueuePermissionError")

/** A queue call's error as the typed error it is: permission refused, or unchanged. */
export function queueErrorFrom(error: SupatypeError): SupatypeError {
  if (error.code !== "42501") return error
  return new QueuePermissionError(error.message, error.status, error.details, error.hint)
}

/**
 * Storage service errors (upload/download failures).
 */
export class StorageError extends SupatypeCodedError {
  constructor(message: string, code: string = "STORAGE_ERROR", status?: number) {
    super(message, code, status)
  }
}
nameErrors(StorageError, "StorageError")

/**
 * Realtime/WebSocket errors.
 */
export class RealtimeError extends SupatypeCodedError {
  constructor(message: string, code: string = "REALTIME_ERROR") {
    super(message, code)
  }
}
nameErrors(RealtimeError, "RealtimeError")

/** Why a channel's join was refused, or its access taken away. */
export type RealtimeChannelErrorReason =
  /** The server does not announce private channel support, so a `private: true` join was never sent. */
  | "unsupported_server"
  /** A declaration matched the channel and its `join` rule denied this user. */
  | "join_denied"
  /** The join said `private: true` and no `Channel` declaration matches the name. */
  | "not_declared"
  /** A declaration matches, but the name's parameters do not fit it (`lot:abc` for `lot:{id}`). */
  | "does_not_fit"
  /** The server could not reach the database to check. Retrying may succeed. */
  | "unavailable"
  /** The server is a shared instance, where private channels are not available. */
  | "shared_instance"
  /** A channel the socket held was taken away: the token changed, a re-check ran, or a declaration went. */
  | "withdrawn"
  /** The server refused for a reason this client has no name for; `message` has it. */
  | "refused"

/**
 * A channel the realtime server refused, or took back. Handed to a channel's status callback as the
 * second argument with `CHANNEL_ERROR`: `subscribe((status, err) => ...)`.
 *
 * `reason` says which, so an app can tell a user who may not join from a typo in a channel name,
 * and a withdrawal from either. `retryable` is true only for `unavailable`: every other reason
 * is the server's answer and asking again gets the same one.
 */
export class RealtimeChannelError extends RealtimeError {
  readonly channel: string
  readonly reason: RealtimeChannelErrorReason

  constructor(message: string, channel: string, reason: RealtimeChannelErrorReason) {
    super(message, RealtimeErrorCodes.CHANNEL_ERROR)
    this.channel = channel
    this.reason = reason
  }

  /** Whether asking again can succeed: only when the server could not check. */
  get retryable(): boolean {
    return this.reason === "unavailable"
  }
}
nameErrors(RealtimeChannelError, "RealtimeChannelError")

/**
 * Whether `value` is a `RealtimeChannelError`.
 *
 * By name rather than `instanceof`, so it holds across two copies of this package in one bundle,
 * which a framework binding and an app can easily have.
 */
export function isRealtimeChannelError(value: unknown): value is RealtimeChannelError {
  return value instanceof Error && value.name === "RealtimeChannelError" && "reason" in value && "channel" in value
}

/**
 * Network errors (connection failures, timeouts, DNS).
 */
export class NetworkError extends SupatypeCodedError {
  constructor(message: string, code: string = "NETWORK_ERROR") {
    super(message, code)
  }
}
nameErrors(NetworkError, "NetworkError")

/**
 * Rate limit errors with retry information.
 */
export class RateLimitError extends SupatypeCodedError {
  readonly retryAfterSeconds: number

  constructor(retryAfterSeconds: number) {
    super(`Rate limited. Retry after ${retryAfterSeconds} seconds.`, "RATE_LIMITED", 429)
    this.retryAfterSeconds = retryAfterSeconds
  }
}
nameErrors(RateLimitError, "RateLimitError")

/** The code a refused stale save carries, from REST and from the nested route alike. */
export const VERSION_CONFLICT = "version_conflict"

/**
 * A save refused because the record changed since the version the caller read. Nothing was written.
 *
 * `expected` is the version the write named and `current` the one the record is at now, each as the
 * model labels it (`1.0.1`) or as the integer when it keeps no labels. Read the record again and
 * apply the change to it. Test for it with {@link isVersionConflict}.
 */
export class VersionConflictError extends SupatypeCodedError {
  readonly expected: string | undefined
  readonly current: string | undefined

  constructor(versions: { expected?: string | undefined; current?: string | undefined }, fields: { message?: string | undefined; status?: number | undefined; hint?: string | undefined } = {}) {
    super(fields.message ?? "The record changed since it was read.", VERSION_CONFLICT, fields.status ?? 409)
    this.expected = versions.expected
    this.current = versions.current
    if (fields.hint !== undefined && fields.hint !== "") keep(this, "hint", fields.hint)
  }
}
nameErrors(VersionConflictError, "VersionConflictError")

/**
 * Whether `value` is a `VersionConflictError`.
 *
 * By name rather than `instanceof`, so it holds across two copies of this package in one bundle.
 */
export function isVersionConflict(value: unknown): value is VersionConflictError {
  return value instanceof Error && value.name === "VersionConflictError" && "expected" in value && "current" in value
}

/** A version as the text a caller compares: a label, or an integer sent as a number. */
function versionText(value: unknown): string | undefined {
  if (typeof value === "string" && value !== "") return value
  return typeof value === "number" ? String(value) : undefined
}

/** The versions a conflict names, from a body that is the nested route's or the database's `DETAIL`. */
function conflictVersions(body: Record<string, unknown>): { expected?: string | undefined; current?: string | undefined } {
  return {
    expected: versionText(body["expected_version"] ?? body["expected"]),
    current: versionText(body["current_version"] ?? body["current"]),
  }
}

/** The JSON a PostgREST error's `details` holds, when it holds an object. */
function detailsObject(body: Record<string, unknown>): Record<string, unknown> | null {
  if (typeof body["details"] !== "string") return null
  try {
    const parsed: unknown = JSON.parse(body["details"])
    return isJsonObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * A refused request's body as a `VersionConflictError`, or null when it is some other refusal.
 *
 * Decided by the `code` in the body or in the database error's `DETAIL`, not by the SQLSTATE: the
 * `PT409` the database raises is only a 409 where PostgREST honours it. The nested route's body
 * carries the code itself, and the same body is read when a gateway answers a REST write with it.
 */
export function versionConflictFrom(body: Record<string, unknown>, status: number): VersionConflictError | null {
  const detail = detailsObject(body)
  const own = body["code"] === VERSION_CONFLICT || body["error"] === VERSION_CONFLICT || (body["code"] === "PT409" && body["message"] === VERSION_CONFLICT)
  if (!own && detail?.["code"] !== VERSION_CONFLICT) return null
  const hint = typeof body["hint"] === "string" ? body["hint"] : undefined
  const message = typeof body["message"] === "string" && body["message"] !== VERSION_CONFLICT ? body["message"] : undefined
  return new VersionConflictError(conflictVersions(detail?.["code"] === VERSION_CONFLICT ? detail : body), { message, status, hint })
}

/** The codes of the write rules a database refuses a write for, each with SQLSTATE 42501. */
export const WRITE_RULE_CODES = ["immutable_column", "inherit_mismatch", "record_not_visible", "parent_not_visible"] as const

export type WriteRuleCode = (typeof WRITE_RULE_CODES)[number]

function isWriteRuleCode(value: unknown): value is WriteRuleCode {
  return WRITE_RULE_CODES.some((code) => code === value)
}

/**
 * A write refused by a write rule of the model, and nothing was written. `code` is the rule:
 *
 * - `immutable_column`: the column cannot change once the row exists; `field` names it.
 * - `inherit_mismatch`: the column must match the row the link points at; `field` names it.
 * - `parent_not_visible`: the link names a row that does not exist or that the writer cannot read; `field` names the link.
 * - `record_not_visible`: the record does not exist or the writer cannot read it; `key` names it.
 *
 * `table` is the table the rule is on. Test for it with {@link isWriteRuleRefusal}.
 */
export class WriteRuleError extends SupatypeCodedError {
  readonly table: string | undefined
  readonly key: string | undefined

  constructor(rule: { code: WriteRuleCode; table?: string | undefined; column?: string | undefined; key?: string | undefined }, fields: { message?: string | undefined; status?: number | undefined; hint?: string | undefined } = {}) {
    super(fields.message ?? "The write was refused by a rule of the model.", rule.code, fields.status ?? 403)
    this.table = rule.table
    this.key = rule.key
    if (rule.column !== undefined) keep(this, "field", rule.column)
    if (fields.hint !== undefined && fields.hint !== "") keep(this, "hint", fields.hint)
  }
}
nameErrors(WriteRuleError, "WriteRuleError")

/**
 * Whether `value` is a write rule's refusal: a `WriteRuleError`, or a nested route's error that carries
 * one of the rule codes (which also names the child row). By code, so it holds across two copies of this package.
 */
export function isWriteRuleRefusal(value: unknown): value is SupatypeError & { readonly code: WriteRuleCode } {
  return value instanceof SupatypeError && isWriteRuleCode(value.code)
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined
}

/**
 * A refused request's body as a `WriteRuleError`, or null when it is some other refusal. Decided by the
 * rule's `code` in the body (a gateway or the nested route) or in the database error's `DETAIL`, not
 * by the SQLSTATE, which an ordinary permission refusal shares.
 */
export function writeRuleFrom(body: Record<string, unknown>, status: number): WriteRuleError | null {
  const detail = detailsObject(body)
  const source = isWriteRuleCode(body["code"]) ? body : isWriteRuleCode(detail?.["code"]) ? detail : null
  const code = source?.["code"]
  if (source === null || !isWriteRuleCode(code)) return null
  const own = (key: string): string | undefined => text(source[key]) ?? text(body[key])
  const key = source["key"]
  return new WriteRuleError(
    { code, table: own("table"), column: own("column"), key: typeof key === "number" ? String(key) : own("key") },
    { message: text(body["message"]), status, hint: text(body["hint"]) },
  )
}

/** A refusal this client gives its own error: a stale save, or a write rule's. Null for any other. */
export function knownRefusalFrom(body: Record<string, unknown>, status: number): VersionConflictError | WriteRuleError | null {
  return versionConflictFrom(body, status) ?? writeRuleFrom(body, status)
}

// ── Common error codes ────────────────────────────────────────────

/**
 * The `code` an auth error carries, as the auth server sends it in `error_code`.
 *
 * These were `AUTH_INVALID_CREDENTIALS` and the like, which the server never sends, so comparing
 * an error's code with them never matched. The names are unchanged; the values are the server's.
 */
export const AuthErrorCodes = {
  /** Wrong email or password */
  INVALID_CREDENTIALS: "invalid_credentials",
  USER_NOT_FOUND: "user_not_found",
  EMAIL_NOT_CONFIRMED: "email_not_confirmed",
  PHONE_NOT_CONFIRMED: "phone_not_confirmed",
  SESSION_EXPIRED: "session_expired",
  /** The access token could not be verified */
  INVALID_TOKEN: "bad_jwt",
  /** The request needs a session at a higher assurance level: complete an MFA challenge first */
  MFA_REQUIRED: "insufficient_aal",
  MFA_CHALLENGE_EXPIRED: "mfa_challenge_expired",
  MFA_VERIFICATION_FAILED: "mfa_verification_failed",
  WEAK_PASSWORD: "weak_password",
  /** Sign-up with an email that is already registered sends EMAIL_EXISTS */
  USER_ALREADY_EXISTS: "user_already_exists",
  EMAIL_EXISTS: "email_exists",
  OAUTH_CALLBACK_ERROR: "bad_oauth_callback",
  /** An emailed link or one-time code that has expired or was already used */
  MAGIC_LINK_EXPIRED: "otp_expired",
  OTP_EXPIRED: "otp_expired",
  SIGNUP_DISABLED: "signup_disabled",
  SAME_PASSWORD: "same_password",
  OVER_EMAIL_SEND_RATE_LIMIT: "over_email_send_rate_limit",
  OVER_REQUEST_RATE_LIMIT: "over_request_rate_limit",
} as const

/**
 * The `code` of an error the edge functions worker sends itself. A handler may send codes of its
 * own; these are the worker's.
 */
export const FunctionErrorCodes = {
  /** The call passed the project's time limit, or the function did not start answering in time (HTTP 504) */
  FUNCTION_TIMEOUT: "function_timeout",
  /** The worker stopped the function for passing its memory or CPU limit (HTTP 546; the body's `reason` is `memory` or `cpu`) */
  WORKER_LIMIT: "worker_limit",
} as const

export const StorageErrorCodes = {
  OBJECT_NOT_FOUND: "STORAGE_OBJECT_NOT_FOUND",
  BUCKET_NOT_FOUND: "STORAGE_BUCKET_NOT_FOUND",
  FILE_TOO_LARGE: "STORAGE_FILE_TOO_LARGE",
  INVALID_FILE_TYPE: "STORAGE_INVALID_FILE_TYPE",
  QUOTA_EXCEEDED: "STORAGE_QUOTA_EXCEEDED",
  PRESIGNED_URL_EXPIRED: "STORAGE_PRESIGNED_URL_EXPIRED",
} as const

/**
 * The `code` a REST error carries, as PostgREST 14 sends it.
 *
 * PostgREST's own errors are `PGRST` codes. A database error is passed through under its Postgres
 * SQLSTATE, with no prefix: a unique violation is `23505`, never `PGRST23505`.
 */
export const PostgrestErrorCodes = {
  /** The token could not be decoded or verified: a bad signature, a malformed or empty token */
  JWT_INVALID: "PGRST301",
  /** The token's claims were rejected, an expired token among them (`PGRST301` before PostgREST 13) */
  JWT_EXPIRED: "PGRST303",
  /** Row-level security or a missing grant refused the operation */
  PERMISSION_DENIED: "42501",
  /** `.single()` found no row */
  NOT_FOUND: "PGRST116",
  /** `.single()` found more than one row */
  MULTIPLE_ROWS: "PGRST116",
  /** The request named a column the schema cache does not have */
  SCHEMA_CACHE_MISS: "PGRST204",
  /** Foreign key violation */
  FK_VIOLATION: "23503",
  /** Unique constraint violation */
  UNIQUE_VIOLATION: "23505",
  /** Not-null constraint violation */
  NOT_NULL_VIOLATION: "23502",
  /** Check constraint violation */
  CHECK_VIOLATION: "23514",
  /** Invalid input syntax */
  INVALID_INPUT: "22P02",
  /** The table is not in the schema cache (the SQLSTATE `42P01` before PostgREST 13) */
  UNDEFINED_TABLE: "PGRST205",
  /** Undefined column */
  UNDEFINED_COLUMN: "42703",
} as const

export const RealtimeErrorCodes = {
  /** WebSocket connection failed */
  CONNECTION_FAILED: "REALTIME_CONNECTION_FAILED",
  /** Subscription denied by RLS or auth */
  SUBSCRIPTION_DENIED: "REALTIME_SUBSCRIPTION_DENIED",
  /** Channel error from server */
  CHANNEL_ERROR: "REALTIME_CHANNEL_ERROR",
  /** Connection limit exceeded (429-equivalent for WS) */
  CONNECTION_LIMIT: "REALTIME_CONNECTION_LIMIT",
  /** Heartbeat timeout: server unresponsive */
  HEARTBEAT_TIMEOUT: "REALTIME_HEARTBEAT_TIMEOUT",
} as const

export const NetworkErrorCodes = {
  TIMEOUT: "NETWORK_TIMEOUT",
  CONNECTION_REFUSED: "NETWORK_CONNECTION_REFUSED",
  DNS_FAILURE: "NETWORK_DNS_FAILURE",
} as const

/** Union of all error code constant objects for programmatic access. */
export const ErrorCodes = {
  Auth: AuthErrorCodes,
  Postgrest: PostgrestErrorCodes,
  Storage: StorageErrorCodes,
  Functions: FunctionErrorCodes,
  Realtime: RealtimeErrorCodes,
  Network: NetworkErrorCodes,
} as const

/**
 * A request that never got an answer, as a result rather than a throw.
 *
 * The client's fetch throws typed errors (a timeout, a rate limit after the last retry), and their
 * code and status are what lets a caller tell "try again later" from "the server is gone", so one
 * of the family is the result as it is, and `instanceof NetworkError` still names it. Anything else
 * thrown is held as the `cause` of a `SupatypeError` carrying its message.
 *
 * A client with no address or anon key is rethrown instead: that request was never sent, and the
 * fix is in the app's setup, which a result an app may never read would hide.
 */
export function transportFailure(e: unknown): SupatypeError {
  if (e instanceof MissingClientValuesError) throw e
  if (e instanceof SupatypeError) return e
  return new SupatypeError({ message: e instanceof Error ? e.message : "Network error" }, { cause: e })
}
