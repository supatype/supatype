/**
 * Many calls to one function share one isolate. The limits stop a call that broke them, never the
 * calls beside it: a burst whose calls each use a little CPU and almost no memory answers 200
 * throughout, and a call that never ends is still stopped soon, whatever else is in flight.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { expectEqual, startWorker } from "./worker-harness.ts"
import type { Worker } from "./worker-harness.ts"
import { answer, CPU_HARD_MS, isolateEnv, limitReason } from "./isolate-helpers.ts"
import type { Answer } from "./isolate-helpers.ts"
import { MAX_SHARERS } from "../shared-cpu.ts"

/** Three spells of 25 ms of CPU with a wait after each, as a tool that reads a database does. */
const BUSY =
  "export default async () => {\n" +
  "  for (let i = 0; i < 3; i++) {\n" +
  "    const end = performance.now() + 25\n" +
  "    while (performance.now() < end) { /* work */ }\n" +
  "    await new Promise((r) => setTimeout(r, 20))\n" +
  "  }\n" +
  "  return new Response('ok')\n" +
  "}\n"

/**
 * Three tasks that each work 300 ms at a time with a timer between: all their timers come due
 * together, so the isolate's beat goes out after one of them and its answer only after all three.
 */
const LONG_SPELLS =
  "const task = async () => {\n" +
  "  for (let i = 0; i < 4; i++) {\n" +
  "    const end = performance.now() + 300\n" +
  "    while (performance.now() < end) { /* work */ }\n" +
  "    await new Promise((r) => setTimeout(r, 1))\n" +
  "  }\n" +
  "}\n" +
  "export default async () => {\n" +
  "  await Promise.all([task(), task(), task()])\n" +
  "  return new Response('ok')\n" +
  "}\n"

/** `?loop` never yields, `?log` logs and never yields, `?yield` works for ever with timers between; anything else waits 30 s. */
const RUNAWAY =
  "export default async (req) => {\n" +
  "  const has = (name) => new URL(req.url).searchParams.has(name)\n" +
  "  if (has('loop')) while (true) { /* work */ }\n" +
  "  if (has('log')) while (true) console.log('still here')\n" +
  "  while (has('yield')) {\n" +
  "    const end = performance.now() + 25\n" +
  "    while (performance.now() < end) { /* work */ }\n" +
  "    await new Promise((r) => setTimeout(r, 5))\n" +
  "  }\n" +
  "  if (!has('short')) await new Promise((r) => setTimeout(r, 30000))\n" +
  "  return new Response('ok')\n" +
  "}\n"

/** The most CPU an isolate may use for the calls in it, with room for a machine that is busy with other tests. */
const STOPPED_WITHIN_MS = MAX_SHARERS * Number(CPU_HARD_MS) + 5000

async function withFunction(source: string, env: Record<string, string>, run: (worker: Worker) => Promise<void>): Promise<void> {
  const worker = await startWorker({ fn: source }, env)
  try {
    await run(worker)
  } finally {
    await worker.stop("SIGKILL")
  }
}

const many = (worker: Worker, path: string, calls: number, timeoutMs = 60000): Promise<Answer>[] =>
  Array.from({ length: calls }, () => answer(worker.origin, path, timeoutMs))

function expectStoppedForCpu(res: Answer): void {
  expectEqual(res.status, 546, "status")
  expectEqual(limitReason(res.text), "cpu", "reason")
  if (res.ms > STOPPED_WITHIN_MS) throw new Error(`stopped after ${res.ms.toFixed(0)} ms, expected under ${STOPPED_WITHIN_MS}`)
  console.log(`stopped after ${res.ms.toFixed(0)} ms`)
}

Deno.test("40 calls at once, 75 ms of CPU each and no memory held, are never stopped", async () => {
  await withFunction(BUSY, isolateEnv(), async (worker) => {
    for (let round = 0; round < 8; round++) {
      const refused = (await Promise.all(many(worker, "fn", 40))).filter((a) => a.status !== 200)
      expectEqual(refused.length, 0, `refused in round ${round + 1}, the first with ${refused[0]?.text}`)
    }
  })
})

Deno.test("a call that works in long spells and holds no memory is never stopped for memory", async () => {
  await withFunction(LONG_SPELLS, isolateEnv({ SUPATYPE_FUNCTION_CPU_SOFT_MS: "", SUPATYPE_FUNCTION_CPU_HARD_MS: "" }), async (worker) => {
    const res = await answer(worker.origin, "fn", 20000)
    expectEqual(res.status, 200, `status (${res.text})`)
  })
})

for (const kind of ["loop", "log", "yield"]) {
  Deno.test(`a runaway call (${kind}) is stopped for CPU with 50 calls waiting beside it`, async () => {
    await withFunction(RUNAWAY, isolateEnv(), async (worker) => {
      await answer(worker.origin, "fn?short")
      const waiting = Promise.allSettled(many(worker, "fn", 50))
      await new Promise((r) => setTimeout(r, 500))
      expectStoppedForCpu(await answer(worker.origin, `fn?${kind}`, 60000))
      await waiting
    })
  })
}

Deno.test("a runaway call is stopped with only a hard limit set, while new calls keep coming", async () => {
  const env = isolateEnv()
  delete env.SUPATYPE_FUNCTION_CPU_SOFT_MS
  await withFunction(RUNAWAY, env, async (worker) => {
    await answer(worker.origin, "fn?short")
    let stopped = false
    const runaway = answer(worker.origin, "fn?loop", 60000).finally(() => (stopped = true))
    const others: Promise<unknown>[] = []
    while (!stopped) {
      others.push(answer(worker.origin, "fn?short", 60000).catch(() => undefined))
      await new Promise((r) => setTimeout(r, 200))
    }
    expectStoppedForCpu(await runaway)
    await Promise.all(others)
  })
})
