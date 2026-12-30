/**
 * A busy machine is not a function over its limit. It can stall the supervisor, which runs on the
 * worker's main thread, so that an isolate's messages queue up unread, and it can make a function slow
 * to load. Neither may stop an isolate.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { IsolatePool } from "../isolate-pool.ts"
import type { IsolateLimits } from "../isolate-limits.ts"
import type { FunctionContext } from "../invocation.ts"
import { expectEqual } from "./worker-harness.ts"

const CTX: FunctionContext = { executionId: "test", functionName: "fn", url: "http://api", publicUrl: "http://api", anonKey: "anon", region: "local", env: {} }
const LIMITS: IsolateLimits = { memoryMb: 256, cpuSoftMs: 1500, cpuHardMs: 2000 }

/** One function served by a pool on this thread, so a test can stall the supervisor itself. */
interface Served {
  call(): Promise<string>
  /** What the pool stopped an isolate for. */
  readonly stops: string[]
}

async function serving(source: string, limits: IsolateLimits, test: (fn: Served) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir()
  await Deno.writeTextFile(`${dir}/fn.ts`, source)
  const stops: string[] = []
  const pool = new IsolatePool({ fn: new URL(`file://${dir}/fn.ts`).href }, {
    limits,
    forwardingSecret: "",
    stackOrigin: null,
    env: {},
    onLog: () => undefined,
    onEvent: (level, message) => level === "error" && stops.push(message),
  })
  try {
    await test({ stops, call: async () => (await pool.fetch("fn", new Request("http://worker/fn"), CTX)).text() })
  } finally {
    pool.close()
    await Deno.remove(dir, { recursive: true })
  }
}

function busyFor(ms: number): string {
  return `{ const end = performance.now() + ${ms}; while (performance.now() < end) { /* busy */ } }`
}

function stallSupervisor(ms: number): void {
  const end = performance.now() + ms
  while (performance.now() < end) { /* the machine gives this thread no time */ }
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

Deno.test("an idle isolate is not stopped for memory after the supervisor stalled", async () => {
  await serving('export default () => new Response("ok")\n', { memoryMb: 256 }, async ({ call, stops }) => {
    await call()
    for (let stall = 0; stall < 40; stall++) {
      stallSupervisor(400)
      await pause(30 + stall)
    }
    expectEqual(stops.length, 0, `stops (${stops[0]})`)
    expectEqual(await call(), "ok", "the isolate still answers")
  })
})

Deno.test("a call that only waits is not stopped for CPU after the supervisor stalled", async () => {
  await serving('export default async () => { await new Promise((r) => setTimeout(r, 3000)); return new Response("ok") }\n', LIMITS, async ({ call, stops }) => {
    const answer = call()
    await pause(1500)
    stallSupervisor(2500)
    expectEqual(await answer.catch((err: Error) => err.message), "ok", `the call (${stops[0]})`)
  })
})

Deno.test("a function that is slow to load is served, not stopped at one call's limit", async () => {
  await serving(`${busyFor(4000)}\nexport default () => new Response("ok")\n`, LIMITS, async ({ call, stops }) => {
    expectEqual(await call().catch((err: Error) => err.message), "ok", `the first call (${stops[0]})`)
  })
})

Deno.test("a function that never finishes loading is stopped", async () => {
  await serving("while (true) { /* loop */ }\nexport default () => new Response()\n", LIMITS, async ({ call, stops }) => {
    const start = performance.now()
    await call().then(() => { throw new Error("it answered") }, () => undefined)
    const ms = performance.now() - start
    expectEqual(stops.length, 1, "stops")
    if (ms < 9000 || ms > 13000) throw new Error(`stopped after ${ms.toFixed(0)} ms, expected about 10000`)
  })
})
