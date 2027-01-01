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

/** The text of a failed call's log line. The id is in it because the log views show the message alone. */
export const withRequestId = (text: string, requestId: string): string => `${text} (request_id: ${requestId})`

/** A JSON error answer, `{ error: code, message, ...extra }`, as every route of the worker gives one. */
export function jsonError(code: string, message: string, status: number, extra: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ error: code, message, ...extra }), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

/** The two ways a function itself fails a call. */
export type FailureCode = "function_error" | "function_load_failed"

/** What a caller is told in place of the error's own text, which may hold anything the code held. */
const GENERAL_MESSAGES: Record<FailureCode, string> = {
  function_error: "The function failed while handling the request. The function logs have the details.",
  function_load_failed: "The function could not be loaded. The function logs have the details.",
}

/** The 500 for a function that threw or did not load; `why` is its error's text, `requestId` the call's. */
export type FailureAnswer = (code: FailureCode, why: string, requestId: string) => Response

/**
 * The worker's {@link FailureAnswer}. With `details`, for local development, the caller is told
 * `why`; without, a general message and the id the log lines of the call carry.
 */
export const failureAnswers = (details: boolean): FailureAnswer => (code, why, requestId) =>
  details
    ? jsonError(code, why, 500)
    : jsonError(code, GENERAL_MESSAGES[code], 500, { request_id: requestId })
