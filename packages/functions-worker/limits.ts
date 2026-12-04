/**
 * The limits a deployment can put on one call, both off unless their variable is set so a
 * self-hosted worker is unchanged.
 *
 * `SUPATYPE_FUNCTION_TIMEOUT_MS` bounds the whole call. `SUPATYPE_FUNCTION_FIRST_BYTE_MS` bounds
 * the wait for the handler to return its Response. When either passes before a Response exists the
 * handler's request signal aborts and the caller gets a 504 `function_timeout`; when a streamed
 * Response has started, the whole-call limit ends the stream instead, since its status has gone out.
 *
 * A timer cannot interrupt code that never yields: a handler stuck in `while (true) {}` holds the
 * event loop, so this module never runs again. That case is the liveness probe's (`/_health`).
 */

export interface Limits {
  /** The whole call, in milliseconds. Undefined: no limit. */
  readonly timeoutMs?: number
  /** Time for the handler to return its Response, in milliseconds. Undefined: no limit. */
  readonly firstByteMs?: number
}

export type LimitKind = "timeout" | "first_byte"

/** A positive whole number of `unit` from `raw`, or undefined when it is unset or not one. */
export function positiveWhole(name: string, raw: string | undefined, unit: string, warn: (message: string) => void): number | undefined {
  const text = (raw ?? "").trim()
  if (text === "") return undefined
  const value = Number(text)
  if (Number.isSafeInteger(value) && value > 0) return value
  warn(`${name} is ignored: "${text}" is not a positive whole number of ${unit}`)
  return undefined
}

const milliseconds = (name: string, raw: string | undefined, warn: (message: string) => void): number | undefined =>
  positiveWhole(name, raw, "milliseconds", warn)

/** The limits the environment sets, read once at start. */
export function readLimits(env: (name: string) => string | undefined, warn: (message: string) => void): Limits {
  const timeoutMs = milliseconds("SUPATYPE_FUNCTION_TIMEOUT_MS", env("SUPATYPE_FUNCTION_TIMEOUT_MS"), warn)
  const firstByteMs = milliseconds("SUPATYPE_FUNCTION_FIRST_BYTE_MS", env("SUPATYPE_FUNCTION_FIRST_BYTE_MS"), warn)
  return {
    ...(timeoutMs !== undefined && { timeoutMs }),
    ...(firstByteMs !== undefined && { firstByteMs }),
  }
}

/** The answer for a call cut before it had a Response: 504, `code` and `error` both `function_timeout`. */
function timeoutResponse(kind: LimitKind, limits: Limits): Response {
  const message =
    kind === "first_byte"
      ? `The function did not return a response within ${limits.firstByteMs} ms`
      : `The function did not finish within ${limits.timeoutMs} ms`
  return new Response(JSON.stringify({ error: "function_timeout", code: "function_timeout", message }), {
    status: 504,
    headers: { "Content-Type": "application/json" },
  })
}

/** `res` with its body passed through `end`, which `done` calls when the body finishes or is cut. */
function endableBody(res: Response, done: () => void): { response: Response; end: () => void } {
  if (res.body === null) return { response: res, end: () => undefined }
  const reader = res.body.getReader()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const chunk = await reader.read()
      if (chunk.done) {
        done()
        controller.close()
      } else {
        controller.enqueue(chunk.value)
      }
    },
    async cancel(reason) {
      done()
      await reader.cancel(reason)
    },
  })
  const response = new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers })
  return { response, end: () => void reader.cancel().catch(() => undefined) }
}

/** Where a limited call is: no Response yet, a body still streaming, or over. */
type Phase = "waiting" | "streaming" | "settled"

/** One call under limits: its timers, its phase, and what each limit does in each phase. */
class LimitedCall {
  private phase: Phase = "waiting"
  private firstByteTimer: ReturnType<typeof setTimeout> | undefined
  private wholeTimer: ReturnType<typeof setTimeout> | undefined
  private endStream: () => void = () => undefined

  constructor(
    private readonly limits: Limits,
    private readonly abort: AbortController,
    private readonly onCut: (kind: LimitKind) => void,
    private readonly answer: (res: Response) => void,
  ) {
    const { timeoutMs, firstByteMs } = limits
    if (timeoutMs !== undefined) this.wholeTimer = setTimeout(() => this.cut("timeout"), timeoutMs)
    if (firstByteMs !== undefined) this.firstByteTimer = setTimeout(() => this.cut("first_byte"), firstByteMs)
  }

  /** A limit passed: a 504 while no Response exists, the end of the stream once one has started. */
  private cut(kind: LimitKind): void {
    const before = this.phase
    if (before === "settled" || (before === "streaming" && kind === "first_byte")) return
    this.abort.abort(new Error("function_timeout"))
    this.onCut(kind)
    if (before === "waiting") this.answer(timeoutResponse(kind, this.limits))
    else this.endStream()
    this.settle()
  }

  settle = (): void => {
    this.phase = "settled"
    clearTimeout(this.firstByteTimer)
    clearTimeout(this.wholeTimer)
  }

  /** The handler returned: hand the Response on unless a limit already answered for it. */
  returned(res: Response): void {
    if (this.phase !== "waiting") return void res.body?.cancel().catch(() => undefined)
    clearTimeout(this.firstByteTimer)
    this.phase = "streaming"
    const bound = endableBody(res, this.settle)
    this.endStream = bound.end
    if (res.body === null) this.settle()
    this.answer(bound.response)
  }

  /** The handler threw: pass it on unless a limit already answered. */
  threw(err: unknown, fail: (err: unknown) => void): void {
    if (this.phase === "settled") return
    this.settle()
    fail(err)
  }
}

/**
 * Runs `run` with `req` under `limits`. `onCut` is told when a limit passed, for the log. With no
 * limit set the handler is called with the request as it came.
 */
export function runWithLimits(
  req: Request,
  limits: Limits,
  run: (req: Request) => Promise<Response>,
  onCut: (kind: LimitKind) => void,
): Promise<Response> {
  if (limits.timeoutMs === undefined && limits.firstByteMs === undefined) return run(req)
  return new Promise<Response>((resolve, reject) => {
    const abort = new AbortController()
    const limited = new Request(req, { signal: AbortSignal.any([req.signal, abort.signal]) })
    const call = new LimitedCall(limits, abort, onCut, resolve)
    run(limited).then((res) => call.returned(res), (err: unknown) => call.threw(err, reject))
  })
}
