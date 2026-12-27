/**
 * Per-function isolates and streaming: a body crosses the isolate boundary chunk by chunk, a
 * retired isolate finishes the body it is sending, and a body whose isolate is stopped ends with an
 * error instead of leaving its reader waiting for ever.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { expectEqual, startWorker } from "./worker-harness.ts"
import { isolateEnv } from "./isolate-helpers.ts"

/** Five chunks 80 ms apart, after burning 400 ms of CPU; reports how many calls its isolate has served. */
const SLOW_STREAM =
  'export default () => {\n' +
  '  const end = performance.now() + 400\n' +
  '  while (performance.now() < end) { /* burn */ }\n' +
  '  globalThis.served = (globalThis.served ?? 0) + 1\n' +
  '  const enc = new TextEncoder(); let n = 0\n' +
  '  const body = new ReadableStream({ async pull(c) {\n' +
  '    await new Promise((r) => setTimeout(r, 80))\n' +
  '    c.enqueue(enc.encode(`served-${globalThis.served} chunk-${n}\\n`))\n' +
  '    if (++n === 5) c.close()\n' +
  '  } })\n' +
  '  return new Response(body)\n' +
  '}\n'

/** One chunk, then a loop that never yields: the isolate is stopped with its body half sent. */
const STREAM_THEN_SPIN =
  'export default () => {\n' +
  '  const enc = new TextEncoder()\n' +
  '  const body = new ReadableStream({ start(c) { c.enqueue(enc.encode("first\\n")); setTimeout(() => { while (true) {} }, 100) } })\n' +
  '  return new Response(body)\n' +
  '}\n'

async function chunks(res: Response): Promise<string[]> {
  const out: string[] = []
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  for (let next = await reader.read(); !next.done; next = await reader.read()) out.push(next.value)
  return out
}

Deno.test("a streamed body arrives chunk by chunk", async () => {
  const worker = await startWorker({ stream: SLOW_STREAM }, isolateEnv({ SUPATYPE_FUNCTION_CPU_SOFT_MS: "100000", SUPATYPE_FUNCTION_CPU_HARD_MS: "200000" }))
  try {
    const res = await fetch(`${worker.origin}/functions/v1/stream`)
    const arrivals: number[] = []
    const start = performance.now()
    const reader = res.body!.getReader()
    for (let next = await reader.read(); !next.done; next = await reader.read()) arrivals.push(performance.now() - start)
    const spread = arrivals[arrivals.length - 1]! - arrivals[0]!
    if (arrivals.length < 4 || spread < 200) throw new Error(`the body was buffered: ${arrivals.map((a) => a.toFixed(0)).join(", ")} ms`)
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("a retired isolate finishes its streamed body, and the next call gets a fresh isolate", async () => {
  const worker = await startWorker({ stream: SLOW_STREAM }, isolateEnv({ SUPATYPE_FUNCTION_CPU_SOFT_MS: "300", SUPATYPE_FUNCTION_CPU_HARD_MS: "100000" }))
  try {
    const first = await fetch(`${worker.origin}/functions/v1/stream`)
    const text = (await chunks(first)).join("")
    expectEqual(text.split("\n").filter(Boolean).length, 5, "chunks of the first body")
    expectEqual(text.startsWith("served-1 chunk-0"), true, "first body starts")
    const second = (await chunks(await fetch(`${worker.origin}/functions/v1/stream`))).join("")
    expectEqual(second.startsWith("served-1 chunk-0"), true, "second call served by a fresh isolate")
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("a body cut off by a kill errors instead of hanging", async () => {
  const worker = await startWorker({ cut: STREAM_THEN_SPIN }, isolateEnv({ SUPATYPE_FUNCTION_CPU_HARD_MS: "1000", SUPATYPE_FUNCTION_CPU_SOFT_MS: "800" }))
  try {
    const res = await fetch(`${worker.origin}/functions/v1/cut`, { signal: AbortSignal.timeout(6000) })
    expectEqual(res.status, 200, "status")
    const outcome = await chunks(res).then(
      () => "ended without an error",
      (err: unknown) => (err instanceof DOMException && err.name === "TimeoutError" ? "hung" : "errored"),
    )
    expectEqual(outcome, "errored", "reading the cut body")
    // The line comes over the child's stderr, which can be read after the body has already errored.
    const logged = () => worker.lines.some((line) => line.includes("stopped for cpu"))
    for (let i = 0; i < 100 && !logged(); i++) await new Promise((resolve) => setTimeout(resolve, 20))
    if (!logged()) throw new Error("the stop was not logged as a CPU stop")
  } finally {
    await worker.stop("SIGKILL")
  }
})
