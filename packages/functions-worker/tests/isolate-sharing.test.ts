/**
 * Every isolate shares one container: its cores, its memory and its fate. Copies of one function must
 * not take what the others need, whatever each of them does later.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { expectEqual } from "./worker-harness.ts"
import { pause, withPool } from "./isolate-helpers.ts"
import type { Served } from "./isolate-helpers.ts"

const spin = (ms: number): string => `{ const end = performance.now() + ${ms}; while (performance.now() < end) { /* work */ } }`
const BUSY = `export default () => { ${spin(60)}; return new Response("ok") }\n`
/** Waits until its request is aborted or for ever, and logs all the while. `?burn` computes for half a second. */
const NEVER =
  "export default (req) => {\n" +
  `  if (new URL(req.url).searchParams.has("burn")) { ${spin(500)}; return new Response("ok") }\n` +
  "  setInterval(() => console.log('still here'), 100)\n" +
  "  return new Promise(() => {})\n" +
  "}\n"

const AMPLE = (): number => 100

/** Six callers for each of `names`, calling again as soon as they are answered, for `ms`. */
async function keepCalling({ text }: Served, names: string[], ms: number): Promise<string[]> {
  const until = performance.now() + ms
  const answers: string[] = []
  const caller = async (name: string): Promise<void> => {
    while (performance.now() < until) answers.push(await text(name))
  }
  await Promise.all(names.flatMap((name) => Array.from({ length: 6 }, () => caller(name))))
  return answers
}

const count = (texts: readonly string[], part: string): number => texts.filter((text) => text.includes(part)).length

Deno.test("copies are started only while every isolate could grow to its limit and still fit", async () => {
  await withPool({ fn: BUSY }, { size: { cores: 4, memoryMb: 768 }, usedMb: () => 150 }, async (served) => {
    await keepCalling(served, ["fn"], 5000)
    expectEqual(count(served.events, "another copy"), 1, "copies started")
  })
})

Deno.test("the isolates of other functions are left room to grow", async () => {
  await withPool({ fn: BUSY, idle: BUSY }, { size: { cores: 4, memoryMb: 768 }, usedMb: () => 150 }, async (served) => {
    await served.text("idle")
    await keepCalling(served, ["fn"], 3000)
    expectEqual(count(served.events, "another copy"), 0, "copies started")
  })
})

/** `?wait` holds the call for three seconds; anything else computes. */
const WAITS_OR_BUSY = `export default async (req) => { if (new URL(req.url).searchParams.has("wait")) await new Promise((r) => setTimeout(r, 3000)); else ${spin(60)}; return new Response("ok") }\n`

/** `?grow` keeps 200 MB and then computes for a while, so that nobody hears of them until it is done. */
const GROWS = `let kept\nexport default (req) => { if (new URL(req.url).searchParams.has("grow")) { kept = new Uint8Array(200 * 1048576).fill(1); ${spin(700)} } ${spin(60)}; return new Response("ok") }\n`

Deno.test("a copy is not stopped for memory that another has taken within its limit and not reported yet", async () => {
  let used = 100
  await withPool({ fn: GROWS }, { size: { cores: 2, memoryMb: 768 }, usedMb: () => used }, async (served) => {
    await keepCalling(served, ["fn"], 3000)
    expectEqual(count(served.events, "another copy"), 1, "copies started")
    const grown = served.text("fn?grow")
    used = 300
    await grown
    await pause(1000)
    expectEqual(count(served.events, "a copy stopped"), 0, "copies stopped")
  })
})

Deno.test("when the container is about to run out the extra copies are stopped at once, and nothing else", async () => {
  let used = 100
  await withPool({ fn: WAITS_OR_BUSY, other: WAITS_OR_BUSY }, { size: { cores: 2, memoryMb: 8000 }, usedMb: () => used }, async (served) => {
    await keepCalling(served, ["fn"], 3000)
    expectEqual(count(served.events, "another copy"), 1, "copies started")
    const calls = ["fn?wait", "fn?wait", "other?wait"].map((target) => served.text(target))
    await pause(300)
    used = 7900
    await pause(1000)
    used = 100
    const answers = await Promise.all(calls)
    expectEqual(answers.slice(0, 2).sort().join(" | "), "function fn was stopped: memory limit | ok", "the function with two copies")
    expectEqual(answers[2], "ok", "the function with one")
    expectEqual(served.stops.length, 1, "isolates stopped")
  })
})

Deno.test("the busy copies of all functions together are no more than the cores", async () => {
  await withPool({ a: BUSY, b: BUSY }, { size: { cores: 2, memoryMb: 8000 }, usedMb: AMPLE }, async (served) => {
    await Promise.all([served.text("a"), served.text("b")])
    await keepCalling(served, ["a", "b"], 4000)
    expectEqual(count(served.events, "another copy"), 0, "copies started")
  })
})

Deno.test("a copy gives its core back when another function comes to need it", async () => {
  await withPool({ a: BUSY, b: BUSY }, { size: { cores: 2, memoryMb: 8000 }, usedMb: AMPLE }, async (served) => {
    await keepCalling(served, ["a"], 4000)
    expectEqual(count(served.events, "another copy"), 1, "copies started")
    const answers = await keepCalling(served, ["a", "b"], 8000)
    expectEqual(answers.filter((text) => text !== "ok").length, 0, "calls lost")
    expectEqual(count(served.events, "need its core"), 1, "copies stopped")
  })
})

Deno.test("waiting for a core is not charged as CPU", async () => {
  // Blocked for the 3 s, so that its thread's own CPU says it had no core, as a crowded machine's would.
  const waits = "export default () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000); return new Response('ok') }\n"
  const third = (): number => 1000 + performance.now() / 3
  await withPool({ fn: waits }, { limits: { cpuHardMs: 1500 }, processCpuMs: third }, async (served) => {
    expectEqual(await served.text(), "ok", "a call that had a third of a core for 3 s")
  })
})

Deno.test("code that blocks and uses no CPU is stopped all the same, only later", async () => {
  const blocks = "export default () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); return new Response('ok') }\n"
  await withPool({ fn: blocks }, { limits: { cpuHardMs: 1000 }, processCpuMs: () => 1000 }, async (served) => {
    const start = performance.now()
    expectEqual(await served.text(), "function fn was stopped: cpu limit", "answer")
    const ms = performance.now() - start
    expectEqual(ms > 4500 && ms < 15_000, true, `stopped after five times the limit (${ms.toFixed(0)} ms)`)
  })
})

/** Whether the function has stopped logging, which it does for as long as its isolate lives. */
async function isGone({ lines }: Served): Promise<boolean> {
  const before = lines.length
  await pause(1000)
  return before > 0 && lines.length === before
}

Deno.test("a retired copy stops soon after the caller of its last call has gone, though the call never settles", async () => {
  await withPool({ fn: NEVER }, { limits: { cpuSoftMs: 300 } }, async (served) => {
    const caller = new AbortController()
    const answer = served.call("fn", { signal: caller.signal }).then((res) => res.status, () => 0)
    await pause(500)
    await served.text("fn?burn")
    await pause(300)
    expectEqual(count(served.events, "isolate retired"), 1, "copies retired")
    expectEqual(await isGone(served), false, "gone with its caller still there")
    caller.abort()
    expectEqual(await Promise.race([answer, pause(8000).then(() => -1)]), 499, "what the call is given")
    expectEqual(await isGone(served), true, "gone")
  })
})

Deno.test("a retired copy stops once every call in it is overdue", async () => {
  await withPool({ fn: NEVER }, { limits: { cpuSoftMs: 300 }, callMs: 500 }, async (served) => {
    void served.text("fn")
    await pause(500)
    await served.text("fn?burn")
    await pause(12_000)
    expectEqual(await isGone(served), true, "gone")
  })
})

Deno.test("a function whose calls only wait does not look busy after the supervisor stalled", async () => {
  const waits = "export default async () => { await new Promise((r) => setTimeout(r, 3000)); return new Response('ok') }\n"
  await withPool({ fn: waits }, { size: { cores: 4, memoryMb: 8000 }, usedMb: AMPLE }, async (served) => {
    const calls = Array.from({ length: 5 }, () => served.text())
    await pause(1000)
    const end = performance.now() + 1500
    while (performance.now() < end) { /* the supervisor is held up */ }
    for (let i = 0; i < 20; i++) {
      calls.push(served.text())
      await pause(20)
    }
    await Promise.all(calls)
    expectEqual(count(served.events, "another copy"), 0, "copies started")
  })
})
