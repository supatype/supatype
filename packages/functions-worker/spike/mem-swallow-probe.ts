// After a swallowed heap-limit termination (see mem-callback-probe.ts), what limit is left? Deno's
// near-heap-limit callback (cli/lib/worker.rs) terminates execution and returns current_limit * 2,
// so each swallowed hit should double the heap the isolate may use. Triggers the hog three times from
// a MessagePort handler and records the largest heap each round reached before it was cut off.
import { MessageChannel, Worker } from "node:worker_threads"

const src = `
const { parentPort, workerData } = require("node:worker_threads")
function hog() {
  const keep = []
  for (let b = 0; ; b++) {
    const a = new Array(131072); for (let j = 0; j < a.length; j++) a[j] = { j }; keep.push(a)
    if (b % 5 === 0) parentPort.postMessage(Math.round(process.memoryUsage().heapUsed / 1048576))
  }
}
workerData.port.on("message", (m) => (m === "ping" ? parentPort.postMessage(-1) : hog()))
setInterval(() => parentPort.postMessage(-2), 1000)
`
const { port1, port2 } = new MessageChannel()
const w = new Worker(src, { eval: true, workerData: { port: port2 }, transferList: [port2], resourceLimits: { maxOldGenerationSizeMb: 256 } })
// deno-lint-ignore no-explicit-any
console.log(`worker.getHeapStatistics on the main side: ${typeof (w as any).getHeapStatistics}`)
let peak = 0
let pongs = 0
let ticks = 0
w.on("message", (mb: number) => {
  if (mb === -1) pongs++
  else if (mb === -2) ticks++
  else peak = Math.max(peak, mb)
})
w.on("exit", (c: number) => {
  console.log(`worker exited (${c}) with peak ${peak} MB`)
  Deno.exit(0)
})
for (let round = 1; round <= 3; round++) {
  peak = 0
  port1.postMessage("go")
  await new Promise((r) => setTimeout(r, 8000))
  pongs = 0
  ticks = 0
  port1.postMessage("ping")
  await new Promise((r) => setTimeout(r, 2000))
  console.log(`round ${round}: heap peaked at ${peak} MB; afterwards the port answered ${pongs} ping(s) and the worker's own timer fired ${ticks} time(s) in 2 s`)
}
Deno.exit(0)
