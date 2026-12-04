/**
 * Pins the Deno behaviour the memory supervisor works around. On Deno 2.9.8 a heap-limit stop that
 * happens inside a message handler is swallowed: the allocation is cut off, the worker's timers keep
 * firing, but its message port never delivers again. The supervisor detects that silence and kills
 * the isolate as over its memory (isolate-pool.ts, "deaf").
 *
 * When a fixed Deno is pinned this test fails because the worker exits or answers: that is the signal
 * to remove the deaf detection.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { MessageChannel, Worker } from "node:worker_threads"
import { expectEqual } from "./worker-harness.ts"

const SOURCE = `
const { parentPort, workerData } = require("node:worker_threads")
function hog() { const keep = []; for (;;) { const a = new Array(131072); for (let j = 0; j < a.length; j++) a[j] = { j }; keep.push(a) } }
setInterval(() => parentPort.postMessage("beat"), 100)
workerData.port.on("message", (m) => { if (m === "hog") hog(); else workerData.port.postMessage("pong") })
`

Deno.test("a heap-limit hit in a message handler leaves the isolate deaf", async () => {
  const { port1, port2 } = new MessageChannel()
  const worker = new Worker(SOURCE, { eval: true, workerData: { port: port2 }, transferList: [port2], resourceLimits: { maxOldGenerationSizeMb: 256 } })
  let exited = false
  let beats = 0
  worker.on("exit", () => (exited = true))
  worker.on("error", () => undefined)
  worker.on("message", () => beats++)
  const pongs: string[] = []
  port1.on("message", (m: string) => pongs.push(m))
  try {
    await new Promise((resolve) => setTimeout(resolve, 300))
    port1.postMessage("hog")
    await new Promise((resolve) => setTimeout(resolve, 6000))
    const beatsBefore = beats
    port1.postMessage("ping")
    await new Promise((resolve) => setTimeout(resolve, 1000))
    expectEqual(exited, false, "the worker exited (Deno has fixed the swallowed stop)")
    expectEqual(beats > beatsBefore, true, "its timers still fire")
    expectEqual(pongs.length, 0, "its message port answered (Deno has fixed the swallowed stop)")
  } finally {
    await worker.terminate()
    port1.close()
  }
})
