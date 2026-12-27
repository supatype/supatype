/**
 * What has to keep working inside an isolate: the structured console patch and the `_logs` tail,
 * the invocation context, `ctx.env`, and the fact that isolates really are separate (a global one
 * function sets is not there for another).
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { expectEqual, PLATFORM_HEADERS, startWorker } from "./worker-harness.ts"
import { answer, isolateEnv } from "./isolate-helpers.ts"

const LOGGER =
  'export default (_req: Request, ctx: { executionId: string }) => {\n' +
  '  console.log("hello from the isolate")\n' +
  '  console.error("an error line")\n' +
  '  return new Response(ctx.executionId)\n' +
  '}\n'

const SETS_GLOBAL = 'export default () => { globalThis.sharedByAccident = "a"; return new Response("set") }\n'
const READS_GLOBAL = 'export default () => new Response(String(typeof globalThis.sharedByAccident))\n'
const REPORTS_ENV = 'export default (_req: Request, ctx: { env: Record<string, string> }) => Response.json(ctx.env)\n'

function parseLine(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== "object" || parsed === null) throw new Error(`not a log line: ${text}`)
  return Object.fromEntries(Object.entries(parsed))
}

/** The `data:` lines of the `_logs` tail that arrive within `waitMs`, parsed. */
async function tail(origin: string, waitMs: number): Promise<Record<string, unknown>[]> {
  const res = await fetch(`${origin}/functions/v1/_logs`, { headers: PLATFORM_HEADERS, signal: AbortSignal.timeout(waitMs) })
  const lines: Record<string, unknown>[] = []
  let text = ""
  try {
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
    for (let next = await reader.read(); !next.done; next = await reader.read()) text += next.value
  } catch {
    // The tail never ends on its own: the timeout is how this read finishes.
  }
  for (const part of text.split("\n")) if (part.startsWith("data: ")) lines.push(parseLine(part.slice(6)))
  return lines
}

Deno.test("console.log in a function reaches /_logs with its request_id and function", async () => {
  const worker = await startWorker({ logger: LOGGER }, isolateEnv())
  try {
    const call = await answer(worker.origin, "logger")
    const lines = await tail(worker.origin, 600)
    const mine = lines.find((line) => line.message === "hello from the isolate")
    if (!mine) throw new Error(`no log line in the tail: ${JSON.stringify(lines)}`)
    expectEqual(mine.request_id, call.text, "request_id")
    expectEqual(mine.function, "logger", "function")
    expectEqual(mine.level, "info", "level")
    expectEqual(lines.find((line) => line.message === "an error line")?.level, "error", "error level")
    if (!worker.lines.some((line) => line.includes("hello from the isolate"))) throw new Error("the line did not reach stdout")
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("a global one function sets is not visible to another", async () => {
  const worker = await startWorker({ sets: SETS_GLOBAL, reads: READS_GLOBAL }, isolateEnv())
  try {
    await answer(worker.origin, "sets")
    expectEqual((await answer(worker.origin, "reads")).text, "undefined", "the other function's view")
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("ctx.env reaches a function in an isolate, and a change is seen on the next call", async () => {
  const dir = await Deno.makeTempDir()
  const file = `${dir}/function-env.json`
  await Deno.writeTextFile(file, JSON.stringify({ API_KEY: "one" }))
  const worker = await startWorker({ reports: REPORTS_ENV }, isolateEnv({ SUPATYPE_FUNCTION_ENV_FILE: file }))
  try {
    expectEqual((await answer(worker.origin, "reports")).text, JSON.stringify({ API_KEY: "one" }), "first")
    await Deno.writeTextFile(file, JSON.stringify({ API_KEY: "two" }))
    expectEqual((await answer(worker.origin, "reports")).text, JSON.stringify({ API_KEY: "two" }), "second")
  } finally {
    await worker.stop("SIGKILL")
  }
})
