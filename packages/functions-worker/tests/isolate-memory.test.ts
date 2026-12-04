/**
 * Per-function isolates, memory: a function that allocates past SUPATYPE_FUNCTION_MEMORY_MB is
 * stopped and its call answers 546 WORKER_LIMIT, while every other function keeps answering. The
 * heap is limited by V8; the swallowed heap-limit stop (see isolate-deno-oom.test.ts) and memory
 * outside the heap (ArrayBuffers) are caught by the supervisor.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { startWorker, expectEqual } from "./worker-harness.ts"
import { answer, HELLO, isolateEnv, limitReason, whileServing } from "./isolate-helpers.ts"

/** 300 MB of arrays of doubles, kept alive, in one synchronous call: cheap in CPU, so memory is what ends it. */
const HEAP_ALLOC =
  'const keep = []\n' +
  'for (let mb = 0; mb < 300; mb += 8) keep.push(new Array(1 << 20).fill(1.5))\n' +
  'return new Response("survived " + keep.length)\n'

const HEAP_HOG = `export default () => {\n${HEAP_ALLOC}}\n`

/** The same allocation after an await: where Deno 2.9.8 swallows the heap-limit stop. */
const HEAP_HOG_AFTER_AWAIT = `export default async () => {\nawait new Promise((r) => setTimeout(r, 20))\n${HEAP_ALLOC}}\n`

/** 300 MB of ArrayBuffers, 10 MB at a time, then held for 1.5 s: memory outside the V8 heap. */
const BUFFER_HOG =
  'export default async () => {\n' +
  '  const keep = []\n' +
  '  for (let i = 0; i < 30; i++) { keep.push(new Uint8Array(10 * 1024 * 1024).fill(1)); await new Promise((r) => setTimeout(r, 10)) }\n' +
  '  await new Promise((r) => setTimeout(r, 1500))\n' +
  '  return new Response("survived holding " + keep.length * 10 + " MB")\n' +
  '}\n'

/** Allocates only when asked, so a test can call it again after it has been stopped. */
const HOG_ON_REQUEST = `export default (req) => {\nif (!new URL(req.url).searchParams.has("hog")) return new Response("small")\n${HEAP_ALLOC}}\n`

async function expectStopped(origin: string, name: string, reason: string): Promise<void> {
  const { result, neighbour } = await whileServing(origin, "hello", answer(origin, name, 12000))
  expectEqual(result.status, 546, `${name} status`)
  expectEqual(limitReason(result.text), reason, `${name} reason`)
  if (result.ms > 4000) throw new Error(`${name} answered 546 after ${result.ms.toFixed(0)} ms, expected under 4000`)
  if (neighbour.ok < 5 || neighbour.failed > 0) throw new Error(`/hello while ${name} was stopped: ${neighbour.ok} ok, ${neighbour.failed} failed`)
  console.log(`${name}: 546 ${reason} after ${result.ms.toFixed(0)} ms, /hello ${neighbour.ok} ok ${neighbour.failed} failed`)
}

Deno.test("a function allocating 300 MB answers 546 WORKER_LIMIT within 4 s and /hello answers throughout", async () => {
  const worker = await startWorker({ hog: HEAP_HOG, hello: HELLO }, isolateEnv())
  try {
    await answer(worker.origin, "hello")
    await expectStopped(worker.origin, "hog", "memory")
    expectEqual((await answer(worker.origin, "hello")).text, "hello ok", "hello after")
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("a heap limit hit after an await answers 546, not a hang", async () => {
  const worker = await startWorker({ hog: HEAP_HOG_AFTER_AWAIT, hello: HELLO }, isolateEnv())
  try {
    await answer(worker.origin, "hello")
    await expectStopped(worker.origin, "hog", "memory")
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("a function holding 300 MB of ArrayBuffers answers 546", async () => {
  const worker = await startWorker({ buffers: BUFFER_HOG, hello: HELLO }, isolateEnv())
  try {
    await answer(worker.origin, "hello")
    await expectStopped(worker.origin, "buffers", "memory")
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("a stopped function serves again on a fresh isolate, and the stop is logged", async () => {
  const worker = await startWorker({ maybe: HOG_ON_REQUEST }, isolateEnv())
  try {
    expectEqual((await answer(worker.origin, "maybe")).text, "small", "before")
    expectEqual((await answer(worker.origin, "maybe?hog=1", 12000)).status, 546, "hog")
    expectEqual((await answer(worker.origin, "maybe")).text, "small", "after")
    if (!worker.lines.some((line) => line.includes("worker_limit") && line.includes("maybe"))) throw new Error("the stop was not logged")
  } finally {
    await worker.stop("SIGKILL")
  }
})
