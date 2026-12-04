/**
 * The limits Supatype Cloud sets on a project's functions, through the real worker:
 * `SUPATYPE_FUNCTION_TIMEOUT_MS` (the whole call), `SUPATYPE_FUNCTION_FIRST_BYTE_MS` (the handler
 * must return its Response by then), and the `/_health` route a liveness probe asks. Every limit is
 * off unless its variable is set, so self-host is unchanged.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { expectEqual, startWorker } from "./worker-harness.ts"
import { plainEnv } from "./isolate-helpers.ts"

const SLEEP_5S = 'export default async () => { await new Promise((r) => setTimeout(r, 5000)); return new Response("late") }\n'

/** A handler that records on globalThis that its request signal aborted; `?seen` reads it back (from the same function: isolates share no globals). */
const WATCHES_SIGNAL =
  'export default (req) => new Promise((resolve) => {\n' +
  '  if (new URL(req.url).searchParams.has("seen")) return resolve(new Response(String(globalThis.aborted === true)))\n' +
  '  req.signal.addEventListener("abort", () => { globalThis.aborted = true })\n' +
  '  setTimeout(() => resolve(new Response("late")), 5000)\n' +
  '})\n'

/** A response that sends a chunk every 50 ms and never ends on its own. */
const ENDLESS_STREAM =
  'export default () => {\n' +
  '  const enc = new TextEncoder()\n' +
  '  const timer = { id: 0 }\n' +
  '  const body = new ReadableStream({\n' +
  '    start(c) { timer.id = setInterval(() => c.enqueue(enc.encode("tick\\n")), 50) },\n' +
  '    cancel() { clearInterval(timer.id) },\n' +
  '  })\n' +
  '  return new Response(body, { headers: { "Content-Type": "text/event-stream" } })\n' +
  '}\n'

const BLOCKS_LOOP = "export default () => { while (true) {} }\n"

function withEnv(extra: Record<string, string>): Record<string, string> {
  return { ...Deno.env.toObject(), ...extra }
}

async function timed(url: string): Promise<{ res: Response; text: string; ms: number }> {
  const start = performance.now()
  const res = await fetch(url, { signal: AbortSignal.timeout(4000) })
  const text = await res.text()
  return { res, text, ms: performance.now() - start }
}

function code(text: string): unknown {
  const body: unknown = JSON.parse(text)
  return typeof body === "object" && body !== null && "code" in body ? body.code : undefined
}

Deno.test("a handler past SUPATYPE_FUNCTION_TIMEOUT_MS answers 504 function_timeout and its signal aborts", async () => {
  const worker = await startWorker({ slow: SLEEP_5S, watch: WATCHES_SIGNAL }, withEnv({ SUPATYPE_FUNCTION_TIMEOUT_MS: "200" }))
  try {
    const slow = await timed(`${worker.origin}/functions/v1/slow`)
    expectEqual(slow.res.status, 504, "status")
    expectEqual(code(slow.text), "function_timeout", "code")
    if (slow.ms > 400) throw new Error(`answered after ${slow.ms} ms, expected under 400`)
    await timed(`${worker.origin}/functions/v1/watch`)
    expectEqual((await timed(`${worker.origin}/functions/v1/watch?seen=1`)).text, "true", "signal aborted")
    if (!worker.lines.some((line) => line.includes("function_timeout"))) throw new Error("the timeout was not logged")
  } finally {
    await worker.stop()
  }
})

Deno.test("with no limit set a slow handler is not cut", async () => {
  const slow = 'export default async () => { await new Promise((r) => setTimeout(r, 600)); return new Response("done") }\n'
  const worker = await startWorker({ slow }, Deno.env.toObject())
  try {
    const result = await timed(`${worker.origin}/functions/v1/slow`)
    expectEqual(result.res.status, 200, "status")
    expectEqual(result.text, "done", "body")
  } finally {
    await worker.stop()
  }
})

Deno.test("a stream that outlives SUPATYPE_FUNCTION_TIMEOUT_MS is ended, not answered 504", async () => {
  const worker = await startWorker({ endless: ENDLESS_STREAM }, withEnv({ SUPATYPE_FUNCTION_TIMEOUT_MS: "500" }))
  try {
    const result = await timed(`${worker.origin}/functions/v1/endless`)
    expectEqual(result.res.status, 200, "status")
    if (!result.text.startsWith("tick")) throw new Error(`no chunks arrived: ${JSON.stringify(result.text)}`)
    if (result.ms > 1500) throw new Error(`the stream ran ${result.ms} ms past a 500 ms limit`)
  } finally {
    await worker.stop()
  }
})

Deno.test("SUPATYPE_FUNCTION_FIRST_BYTE_MS answers 504 when no Response is returned in time", async () => {
  const worker = await startWorker({ slow: SLEEP_5S }, withEnv({ SUPATYPE_FUNCTION_FIRST_BYTE_MS: "200" }))
  try {
    const result = await timed(`${worker.origin}/functions/v1/slow`)
    expectEqual(result.res.status, 504, "status")
    expectEqual(code(result.text), "function_timeout", "code")
    if (result.ms > 400) throw new Error(`answered after ${result.ms} ms, expected under 400`)
  } finally {
    await worker.stop()
  }
})

Deno.test("SUPATYPE_FUNCTION_FIRST_BYTE_MS does not cut a stream that has started", async () => {
  const finite =
    'export default () => { const enc = new TextEncoder(); let n = 0\n' +
    '  return new Response(new ReadableStream({ start(c) { const t = setInterval(() => {\n' +
    '    c.enqueue(enc.encode("x")); if (++n === 8) { clearInterval(t); c.close() } }, 100) } })) }\n'
  const worker = await startWorker({ finite }, withEnv({ SUPATYPE_FUNCTION_FIRST_BYTE_MS: "300" }))
  try {
    const result = await timed(`${worker.origin}/functions/v1/finite`)
    expectEqual(result.res.status, 200, "status")
    expectEqual(result.text, "xxxxxxxx", "body")
  } finally {
    await worker.stop()
  }
})

Deno.test("/_health answers 200 when the worker is idle, at the root and under /functions/v1", async () => {
  const worker = await startWorker({ hello: 'export default () => new Response("hi")\n' }, Deno.env.toObject())
  try {
    for (const path of ["/_health", "/functions/v1/_health"]) {
      const res = await fetch(`${worker.origin}${path}`)
      expectEqual(res.status, 200, `${path} status`)
      await res.body?.cancel()
    }
  } finally {
    await worker.stop()
  }
})

Deno.test("/_health cannot be claimed by a function", async () => {
  const claimed = 'export default () => new Response("claimed", { status: 418 })\n'
  const worker = await startWorker({ "_health/index.ts": claimed, "_health.ts": claimed }, Deno.env.toObject())
  try {
    const res = await fetch(`${worker.origin}/_health`)
    expectEqual(res.status, 200, "status")
    expectEqual((await res.text()).includes("claimed"), false, "body")
  } finally {
    await worker.stop()
  }
})

Deno.test("/_health does not answer while a handler blocks the event loop", async () => {
  const worker = await startWorker({ spin: BLOCKS_LOOP }, plainEnv())
  const spin = new AbortController()
  let spinning: Promise<unknown> = Promise.resolve()
  try {
    spinning = fetch(`${worker.origin}/functions/v1/spin`, { signal: spin.signal }).catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 300))
    const outcome = await fetch(`${worker.origin}/_health`, { signal: AbortSignal.timeout(1000) }).then(
      (res) => `answered ${res.status}`,
      () => "no answer",
    )
    expectEqual(outcome, "no answer", "health during a blocked loop")
  } finally {
    spin.abort()
    await spinning
    await worker.stop("SIGKILL")
  }
})
