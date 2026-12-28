import { PostgrestError, type SupatypeError } from "./errors.js"

/**
 * The queue errors, apart from `errors.ts` on purpose. Naming a class is a side effect a bundler
 * must keep, so every class in `errors.ts` is in every bundle that reaches it, including the visual
 * editor's script tag bridge, which has a size budget and no use for queues.
 */

/**
 * A queue operation the caller is not allowed: SQLSTATE 42501 from a `queues.*` function. The
 * caller's token fails the queue's `send` or `receive` rule.
 */
export class QueuePermissionError extends PostgrestError {
  constructor(message: string, status?: number, details?: string | null, hint?: string | null) {
    super(message, "42501", status, details, hint)
  }
}
// The name on the prototype, as every error in errors.ts has it: printed, and not a key of each error.
Object.defineProperty(QueuePermissionError.prototype, "name", { value: "QueuePermissionError", writable: true, configurable: true })

/** A queue call's error as the typed error it is: permission refused, or unchanged. */
export function queueErrorFrom(error: SupatypeError): SupatypeError {
  if (error.code !== "42501") return error
  return new QueuePermissionError(error.message, error.status, error.details, error.hint)
}
