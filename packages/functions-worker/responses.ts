/**
 * Terminal escape codes. Deno colours a missing module's location in its message, piped or not,
 * and a handler's own error can carry them too.
 */
const TERMINAL_ESCAPES = /\u001b\[[0-9;?]*[A-Za-z]/g

/**
 * What a thrown value says: an Error's message, anything else as a string, without escape codes,
 * since it goes out as JSON and a client has no terminal to colour.
 */
export function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(TERMINAL_ESCAPES, "")
}

/** A JSON error answer, `{ error: code, message, ...extra }`, as every route of the worker gives one. */
export function jsonError(code: string, message: string, status: number, extra: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ error: code, message, ...extra }), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}
