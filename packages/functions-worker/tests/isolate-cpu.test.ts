/**
 * Per-function isolates, CPU: SUPATYPE_FUNCTION_CPU_HARD_MS stops an isolate in which a call has used
 * that much CPU (546, reason cpu); SUPATYPE_FUNCTION_CPU_SOFT_MS retires it, so new calls go to a fresh
 * isolate while the ones in flight finish. The soft limit's CPU accumulates over the isolate's life.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { expectEqual, startWorker } from "./worker-harness.ts"
import { answer, HELLO, isolateEnv, limitReason, whileServing } from "./isolate-helpers.ts"

const SPIN = "export default () => { while (true) {} }\n"

/** 600 ms of CPU a call, and how many calls this isolate has served (a fresh isolate starts at 1). */
const BURN_AND_COUNT =
  'export default () => {\n' +
  '  const end = performance.now() + 600\n' +
  '  while (performance.now() < end) { /* burn */ }\n' +
  '  globalThis.served = (globalThis.served ?? 0) + 1\n' +
  '  return new Response(String(globalThis.served))\n' +
  '}\n'

Deno.test("while(true) answers 546 near 2 s while /hello keeps answering", async () => {
  const worker = await startWorker({ spin: SPIN, hello: HELLO }, isolateEnv())
  try {
    await answer(worker.origin, "hello")
    const { result, neighbour } = await whileServing(worker.origin, "hello", answer(worker.origin, "spin", 10000))
    expectEqual(result.status, 546, "status")
    expectEqual(limitReason(result.text), "cpu", "reason")
    if (result.ms < 1800 || result.ms > 3500) throw new Error(`answered after ${result.ms.toFixed(0)} ms, expected 1800 to 3500`)
    if (neighbour.ok < 20 || neighbour.failed > 0) throw new Error(`/hello meanwhile: ${neighbour.ok} ok, ${neighbour.failed} failed`)
    console.log(`spin: 546 cpu after ${result.ms.toFixed(0)} ms, /hello ${neighbour.ok} ok ${neighbour.failed} failed`)
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("repeated 600 ms calls all answer 200 across a recycle, the isolate replaced once past the soft limit", async () => {
  const worker = await startWorker({ burn: BURN_AND_COUNT }, isolateEnv())
  try {
    const served: number[] = []
    for (let call = 0; call < 6; call++) {
      const res = await answer(worker.origin, "burn", 10000)
      expectEqual(res.status, 200, `call ${call + 1} status`)
      served.push(Number(res.text))
    }
    if (!served.slice(1).includes(1)) throw new Error(`the isolate was never replaced: calls served ${served.join(", ")}`)
    console.log(`burn: isolate call counts ${served.join(", ")}`)
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("a soft limit alone retires the isolate and never answers 546", async () => {
  const env = isolateEnv({ SUPATYPE_FUNCTION_CPU_SOFT_MS: "700" })
  delete env.SUPATYPE_FUNCTION_CPU_HARD_MS
  const worker = await startWorker({ burn: BURN_AND_COUNT }, env)
  try {
    const served: number[] = []
    for (let call = 0; call < 5; call++) {
      const res = await answer(worker.origin, "burn", 10000)
      expectEqual(res.status, 200, `call ${call + 1} status`)
      served.push(Number(res.text))
    }
    if (!served.slice(1).includes(1)) throw new Error(`the isolate was never replaced: calls served ${served.join(", ")}`)
  } finally {
    await worker.stop("SIGKILL")
  }
})
