// Probe (c): cold start per isolate (ms to a loaded function) and idle memory per warm isolate, for
// node:worker_threads and Deno Web Workers; then whether terminated workers give their OS threads back.
import { Worker as NodeWorker } from "node:worker_threads"
import { rssMb } from "./proc.ts"

const kind = Deno.args[0] ?? "node"
const n = Number(Deno.args[1] ?? "20")
const fnUrl = new URL("./fns/hello.ts", import.meta.url).href

const nodeSrc = `
const { parentPort, workerData } = require("node:worker_threads")
parentPort.on("message", () => {}) // keeps the isolate alive, as a warm function waiting for requests
import(workerData.fnUrl).then(() => parentPort.postMessage("ready"))
`
const webSrc = `
const { fnUrl } = await new Promise((r) => (self.onmessage = (e) => r(e.data)))
await import(fnUrl)
self.postMessage("ready")
`
const webUrl = `data:application/javascript,${encodeURIComponent(webSrc)}`

interface Handle { stop(): Promise<unknown> }

function startOne(): Promise<Handle> {
  if (kind === "node") {
    return new Promise((resolve) => {
      const w = new NodeWorker(nodeSrc, { eval: true, workerData: { fnUrl }, resourceLimits: { maxOldGenerationSizeMb: 256 } })
      w.once("message", () => resolve({ stop: () => w.terminate() }))
    })
  }
  return new Promise((resolve) => {
    const w = new Worker(webUrl, { type: "module" })
    w.onmessage = () => resolve({ stop: async () => w.terminate() })
    w.postMessage({ fnUrl })
  })
}

const threads = () => [...Deno.readDirSync("/proc/self/task")].length
// Warm the module graph once in the main isolate? No: each isolate compiles on its own, which is the point.
await new Promise((r) => setTimeout(r, 200))
const rss0 = rssMb()
const threads0 = threads()
const times: number[] = []
const handles: Handle[] = []
for (let i = 0; i < n; i++) {
  const t = performance.now()
  handles.push(await startOne())
  times.push(performance.now() - t)
}
await new Promise((r) => setTimeout(r, 1000))
const rss1 = rssMb()
const sorted = [...times].sort((a, b) => a - b)
console.log(
  `${kind}: ${n} isolates; cold start first ${times[0]!.toFixed(1)} ms, median ${sorted[Math.floor(n / 2)]!.toFixed(1)} ms, max ${sorted[n - 1]!.toFixed(1)} ms`,
)
console.log(`${kind}: RSS ${rss0.toFixed(0)} -> ${rss1.toFixed(0)} MB with ${n} warm idle isolates = ${((rss1 - rss0) / n).toFixed(1)} MB each; threads ${threads0} -> ${threads()}`)
await Promise.all(handles.map((h) => h.stop()))
await new Promise((r) => setTimeout(r, 1000))
console.log(`${kind}: after terminate all: threads ${threads()}, RSS ${rssMb().toFixed(0)} MB`)
