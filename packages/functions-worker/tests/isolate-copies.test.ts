/**
 * Several copies of one function: a function whose calls keep one core busy gets another copy, up to
 * one per core and while the worker has the memory, and every call is answered whatever happens to
 * the copies. Each test's function says which copy answered, by an id made when the copy loaded.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { expectEqual, startWorker } from "./worker-harness.ts"
import { answer, isolateEnv, pause, withPool } from "./isolate-helpers.ts"
import type { Served } from "./isolate-helpers.ts"

const ID = "const id = crypto.randomUUID()\n"
const burn = (ms: number): string => `{ const end = performance.now() + ${ms}; while (performance.now() < end) { /* work */ } }`
/** 100 ms of computing a call. */
const BUSY = `${ID}export default () => { ${burn(100)}; return new Response(id) }\n`
/** A call that waits a second and computes nothing. */
const WAITING = `${ID}export default async () => { await new Promise((r) => setTimeout(r, 1000)); return new Response(id) }\n`
/** `?loop` never ends; `?slow` streams for two seconds; anything else computes for 100 ms. */
const MIXED =
  `${ID}export default (req) => {\n` +
  "  const { searchParams } = new URL(req.url)\n" +
  "  if (searchParams.has('loop')) while (true) { /* work */ }\n" +
  "  if (searchParams.has('slow')) {\n" +
  "    let n = 0\n" +
  "    return new Response(new ReadableStream({ async pull(c) {\n" +
  "      await new Promise((r) => setTimeout(r, 200))\n" +
  "      c.enqueue(new TextEncoder().encode(`${n}`))\n" +
  "      if (++n === 10) c.close()\n" +
  "    } }))\n" +
  "  }\n" +
  `  ${burn(100)}\n` +
  "  return new Response(id)\n" +
  "}\n"

const SIZE = { cores: 2, memoryMb: 768 }
/** Memory in use that leaves room for copies, and that leaves none. */
const ROOMY = (): number => 100
const FULL = (): number => 760

/** `callers` callers, each calling `target` again as soon as it is answered, for `ms`. Every answer. */
async function keepCalling({ text }: Served, callers: number, ms: number, target?: string): Promise<string[]> {
  const until = performance.now() + ms
  const answers: string[] = []
  const caller = async (): Promise<void> => {
    while (performance.now() < until) answers.push(await text(target))
  }
  await Promise.all(Array.from({ length: callers }, caller))
  return answers
}

/** Keeps `fn` busy until `copies` copies have answered; the ids of all that did. */
async function growTo(served: Served, copies: number): Promise<string[]> {
  const answers: string[] = []
  const giveUpAt = performance.now() + 20_000
  while (copiesIn(answers) < copies && performance.now() < giveUpAt) answers.push(...(await keepCalling(served, 6, 500)))
  expectEqual(copiesIn(answers), copies, "copies once busy")
  return answers
}

const copiesIn = (answers: string[]): number => new Set(answers).size

/** How many copies the pool started beside a function's first. */
const extrasStarted = ({ events }: Served): number => events.filter((event) => event.includes("another copy")).length

const stoppedForMemory = ({ events }: Served): boolean => events.some((event) => event.includes("short of memory"))

/** Calls `fn` from six callers without a pause for a while, and expects no other copy to be started. */
async function expectOneCopy(served: Served): Promise<void> {
  await keepCalling(served, 6, 3000)
  expectEqual(extrasStarted(served), 0, "copies started")
}

Deno.test("a function that keeps one core busy gets a copy per core and no more", async () => {
  await withPool({ fn: BUSY }, { size: SIZE, usedMb: ROOMY }, async (served) => {
    await growTo(served, 2)
    expectEqual(copiesIn(await keepCalling(served, 6, 2000)), 2, "copies after")
  })
})

Deno.test("a worker with one core, or whose size is not known, keeps to one copy", async () => {
  for (const options of [{ size: { cores: 1, memoryMb: 768 }, usedMb: ROOMY }, {}]) {
    await withPool({ fn: BUSY }, options, expectOneCopy)
  }
})

Deno.test("calls that only wait share one copy, however many", async () => {
  await withPool({ fn: WAITING }, { size: { cores: 4, memoryMb: 768 }, usedMb: ROOMY }, async (served) => {
    await keepCalling(served, 64, 2500)
    expectEqual(extrasStarted(served), 0, "copies started")
  })
})

Deno.test("no copy is added when the worker is short of memory", async () => {
  await withPool({ fn: BUSY }, { size: SIZE, usedMb: FULL }, expectOneCopy)
})

Deno.test("calls are answered by the copy there is while another loads", async () => {
  const slowToLoad = `await new Promise((r) => setTimeout(r, 2000))\n${BUSY}`
  await withPool({ fn: slowToLoad }, { size: SIZE, usedMb: ROOMY }, async (served) => {
    await served.text()
    const start = performance.now()
    await keepCalling(served, 3, 1200)
    const ms = performance.now() - start
    if (ms > 1900) throw new Error(`the last answer took until ${ms.toFixed(0)} ms: a call waited for the new copy`)
    expectEqual(extrasStarted(served), 1, "copies started")
  })
})

Deno.test("a call that never ends holds up its own copy and no other call", async () => {
  await withPool({ fn: MIXED }, { size: SIZE, usedMb: ROOMY, limits: { memoryMb: 256, cpuSoftMs: 60_000, cpuHardMs: 4000 } }, async (served) => {
    await growTo(served, 2)
    const loop = served.text("fn?loop")
    await pause(800)
    const others = await keepCalling(served, 2, 1500)
    expectEqual(copiesIn(others), 1, "copies that answered")
    expectEqual((await loop).includes("cpu limit"), true, "the loop was stopped")
    expectEqual(others.every((text) => text.length === 36), true, "every other call was answered")
  })
})

Deno.test("no call is lost while copies are retired and replaced", async () => {
  await withPool({ fn: BUSY }, { size: { cores: 3, memoryMb: 2000 }, usedMb: ROOMY, limits: { memoryMb: 256, cpuSoftMs: 500, cpuHardMs: 5000 } }, async (served) => {
    const retired = (): number => served.events.filter((event) => event.includes("isolate retired")).length
    const answers: string[] = []
    const giveUpAt = performance.now() + 30_000
    while (retired() < 3 && performance.now() < giveUpAt) answers.push(...(await keepCalling(served, 9, 1000)))
    expectEqual(answers.filter((text) => text.length !== 36).length, 0, "calls lost")
    if (retired() < 3) throw new Error(`only ${retired()} copies were retired`)
  })
})

Deno.test("extra copies stop once idle, one stays, and a body still streaming is finished", async () => {
  await withPool({ fn: MIXED }, { size: SIZE, usedMb: ROOMY, idleMs: 1000 }, async (served) => {
    const before = await growTo(served, 2)
    const streams = await Promise.all([served.text("fn?slow"), served.text("fn?slow")])
    expectEqual(streams.join(" "), "0123456789 0123456789", "bodies")
    await pause(2500)
    expectEqual(served.events.filter((event) => event.includes("idle")).length, 1, "copies stopped")
    expectEqual(before.includes(await served.text()), true, "the copy that stayed answers")
  })
})

Deno.test("extra copies make way when another function starts and memory is short", async () => {
  let used = 100
  await withPool({ fn: BUSY, other: BUSY }, { size: SIZE, usedMb: () => used }, async (served) => {
    await growTo(served, 2)
    used = 600
    expectEqual((await served.text("other")).length, 36, "the other function answers")
    expectEqual(copiesIn(await keepCalling(served, 6, 1500)), 1, "copies after")
  })
})

Deno.test("extra copies stop, with their calls finished, when the worker runs short of memory", async () => {
  let used = 100
  await withPool({ fn: BUSY }, { size: SIZE, usedMb: () => used }, async (served) => {
    await growTo(served, 2)
    used = 700
    // A slow machine can take seconds to hear from every isolate often enough to stop one.
    const during: string[] = []
    const giveUpAt = performance.now() + 20_000
    while (!stoppedForMemory(served) && performance.now() < giveUpAt) during.push(...(await keepCalling(served, 6, 500)))
    expectEqual(stoppedForMemory(served), true, "a copy stopped")
    expectEqual(during.filter((text) => text.length !== 36).length, 0, "calls lost")
    used = 100
    const started = extrasStarted(served)
    expectEqual(copiesIn(await keepCalling(served, 6, 2000)), 1, "copies after")
    expectEqual(extrasStarted(served), started, "copies started as soon as there was room")
  })
})

Deno.test("a function that can only be loaded once is served by one copy, and not tried again and again", async () => {
  const onlyOnce = `const held = Deno.listen({ hostname: "127.0.0.1", port: 18937 })\nglobalThis.held = held\n${BUSY}`
  await withPool({ fn: onlyOnce }, { size: SIZE, usedMb: ROOMY }, async (served) => {
    const answers: string[] = []
    for (let round = 0; round < 20 && extrasStarted(served) === 0; round++) answers.push(...(await keepCalling(served, 6, 500)))
    answers.push(...(await keepCalling(served, 6, 3000)))
    expectEqual(answers.filter((text) => text.length !== 36).length, 0, "calls lost")
    expectEqual(copiesIn(answers), 1, "copies that answered")
    expectEqual(extrasStarted(served), 1, "tries")
  })
})

Deno.test("a function whose first load failed still gets more copies once it has loaded", async () => {
  const failsOnce = "const marker = import.meta.url.slice(7) + '.tried'\n" +
    "try { Deno.statSync(marker) } catch { Deno.writeTextFileSync(marker, ''); throw new Error('not yet') }\n" + BUSY
  await withPool({ fn: failsOnce }, { size: SIZE, usedMb: ROOMY }, async (served) => {
    expectEqual(await served.text(), "not yet", "the first call")
    await growTo(served, 2)
  })
})

const SPIN_OR_HELLO = "export default (req) => { if (new URL(req.url).searchParams.has('loop')) while (true) { /* work */ }\nreturn new Response('ok') }\n"

Deno.test("/_health answers while every core is busy", async () => {
  const cores = navigator.hardwareConcurrency
  const env = isolateEnv({ SUPATYPE_FUNCTIONS_WORKER_CORES: String(cores), SUPATYPE_FUNCTIONS_WORKER_MEMORY_MB: "8192", SUPATYPE_FUNCTION_CPU_SOFT_MS: "8000", SUPATYPE_FUNCTION_CPU_HARD_MS: "10000" })
  const names = Array.from({ length: cores + 1 }, (_, n) => `spin${n}`)
  const worker = await startWorker(Object.fromEntries(names.map((name) => [name, SPIN_OR_HELLO])), env)
  try {
    await Promise.all(names.map((name) => answer(worker.origin, name, 30000)))
    const spinning = Promise.allSettled(names.map((name) => answer(worker.origin, `${name}?loop`, 60000)))
    let slowest = 0
    for (let check = 0; check < 20; check++) {
      const health = await answer(worker.origin, "_health", 5000)
      expectEqual(health.status, 200, "status")
      slowest = Math.max(slowest, health.ms)
      await pause(100)
    }
    console.log(`slowest /_health ${slowest.toFixed(0)} ms with ${cores + 1} functions looping on ${cores} cores`)
    await worker.stop("SIGKILL")
    await spinning
  } finally {
    await worker.stop("SIGKILL").catch(() => undefined)
  }
})

Deno.test({
  name: "a worker told to stop finishes the calls in its isolates",
  ignore: Deno.build.os === "windows",
  fn: async () => {
    const worker = await startWorker({ fn: WAITING }, isolateEnv())
    await answer(worker.origin, "fn")
    const call = answer(worker.origin, "fn")
    await pause(300)
    const stopped = worker.stop("SIGTERM")
    expectEqual((await call).status, 200, "status")
    await stopped
  },
})
