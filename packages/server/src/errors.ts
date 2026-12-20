/**
 * Errors from Postgres, worded and numbered as PostgREST answers them.
 *
 * Code that moves between the two clients reads `error.code` and `error.status`. PostgREST passes a
 * Postgres error through as `{ code, message, details, hint }` with the SQLSTATE as the code, and
 * picks the HTTP status from the SQLSTATE. Both are copied here, and the body goes through the
 * browser client's own `refusal`, so a unique violation or a row rule refusal is the same
 * `SupatypeError` over either client.
 */
import { SupatypeError, transportFailure } from "@supatype/client"
import { isJsonObject, refusal } from "@supatype/client/internal"
import { RenderError } from "./sql.js"

/** PostgREST's status for a SQLSTATE: exact codes first, then by class (its first two characters). */
const STATUS_BY_CODE: Readonly<Record<string, number>> = {
  "23503": 409, "42501": 403, "23505": 409, "25006": 405, "42883": 404, "42P01": 404, "42P17": 500, "P0001": 400, "54000": 413,
}

const STATUS_BY_CLASS: Readonly<Record<string, number>> = {
  "08": 503, "09": 500, "0L": 403, "0P": 403, "25": 500, "28": 403, "2D": 500, "38": 500, "39": 500, "3B": 500,
  "40": 500, "53": 503, "54": 500, "55": 500, "57": 500, "58": 500, F0: 500, HV: 500, P0: 500, XX: 500,
}

/**
 * The status PostgREST answers `code` with. PostgREST answers a permission refusal (42501) with 401
 * for an anonymous caller, but this client never runs as one: it is the service role or a signed-in user.
 */
export function statusFor(code: string): number {
  return STATUS_BY_CODE[code] ?? STATUS_BY_CLASS[code.slice(0, 2)] ?? 400
}

/** A Postgres error as the driver reports it. */
interface DriverError {
  readonly code: string
  readonly message: string
  readonly detail?: unknown
  readonly hint?: unknown
}

export function isDriverError(value: unknown): value is DriverError {
  return value instanceof Error && isJsonObject(value) && typeof value["code"] === "string" && /^[0-9A-Z]{5}$/.test(value["code"])
}

/** What a failed statement becomes in a `{ data, error }` result. */
export function errorFrom(thrown: unknown): SupatypeError {
  if (thrown instanceof SupatypeError) return thrown
  if (thrown instanceof RenderError) return new SupatypeError({ message: thrown.message, code: thrown.code, status: thrown.status })
  if (!isDriverError(thrown)) return transportFailure(thrown)
  const body: Record<string, unknown> = {
    code: thrown.code,
    message: thrown.message,
    details: typeof thrown.detail === "string" ? thrown.detail : null,
    hint: typeof thrown.hint === "string" ? thrown.hint : null,
  }
  return refusal(body, statusFor(thrown.code))
}

/** Thrown by `transaction()` when a statement inside it failed, so nothing it wrote was kept. */
export class TransactionFailedError extends SupatypeError {
  /** The error of the statement that failed, as that statement's result reported it. */
  readonly failure: SupatypeError

  constructor(failure: SupatypeError) {
    super({
      message: `The transaction was rolled back because a statement in it failed: ${failure.message}`,
      ...(failure.code !== undefined && { code: failure.code }),
      ...(failure.status !== undefined && { status: failure.status }),
    })
    this.name = "TransactionFailedError"
    this.failure = failure
  }
}

/** Thrown by `transaction()` after `tx.rollback()`, which asks for everything to be undone. */
export class TransactionRollbackError extends SupatypeError {
  constructor() {
    super({ message: "The transaction was rolled back by tx.rollback()", code: "transaction_rollback" })
    this.name = "TransactionRollbackError"
  }
}

/** Thrown by `transaction()` when it ran past its timeout. Everything it wrote was rolled back. */
export class TransactionTimeoutError extends SupatypeError {
  constructor(timeoutMs: number) {
    super({ message: `The transaction ran past its ${timeoutMs} ms timeout and was rolled back`, code: "transaction_timeout" })
    this.name = "TransactionTimeoutError"
  }
}

/** Thrown by `asUser(token).transaction()` before any SQL runs, when the token is not a signed-in user's. */
export class InvalidUserTokenError extends SupatypeError {
  constructor(message: string, status = 401) {
    super({ message, code: "invalid_user_token", status })
    this.name = "InvalidUserTokenError"
  }
}
