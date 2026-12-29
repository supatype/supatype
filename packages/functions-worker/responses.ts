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

/** The lines of source Deno puts in a message about a module it cannot parse: `1 | KEY=value` and the marks below. */
const SOURCE_LINES = /\n *\d* *\|[^\n]*/g
/** The start of the text V8 quotes when it is not JSON. */
const QUOTED_JSON = /^Unexpected token .*?, (?:\.\.\.)?"[^]*"(?:\.\.\.)? is not valid JSON/

/**
 * {@link errorText} for an answer: without the source it quotes. Function code can import any file as
 * a module, and the message about one that is no module shows how the file begins.
 */
export function publicErrorText(err: unknown): string {
  return errorText(err).replace(SOURCE_LINES, "").replace(QUOTED_JSON, "Unexpected token: not valid JSON")
}

/** What a function whose module did not load says, in the log and in its answers. */
export const loadFailure = (name: string, why: string): string => `Function "${name}" failed to load: ${why}`

/** A JSON error answer, `{ error: code, message, ...extra }`, as every route of the worker gives one. */
export function jsonError(code: string, message: string, status: number, extra: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ error: code, message, ...extra }), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}
