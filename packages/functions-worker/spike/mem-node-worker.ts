// Probe (a): does node:worker_threads resourceLimits stop a 300 MB allocation at ~256 MB in Deno 2.9.8,
// with the main thread still serving? Two allocation styles: JS heap (arrays of objects) and
// ArrayBuffer (external memory, outside the V8 old generation).
import { Worker } from "node:worker_threads"
import { rssMb } from "./proc.ts"

const kind = Deno.args[0] ?? "heap"
const limitMb = Number(Deno.args[1] ?? "256")

const code = `
const { parentPort, workerData } = require("node:worker_threads")
const keep = []
let mb = 0
const v8 = require("node:v8")
const t = setInterval(() => parentPort.postMessage({ mb, heap: Math.round(v8.getHeapStatistics().used_heap_size / 1048576), ext: Math.round(process.memoryUsage().external / 1048576) }), 50)
function step() {
  for (let i = 0; i < 10; i++) {
    if (workerData.kind === "heap") {
      // ~1 MB of heap per block: 1 array of 32768 small objects... approximated with strings
      const arr = new Array(131072)
      for (let j = 0; j < arr.length; j++) arr[j] = { j }
      keep.push(arr)
      mb += 4 // ~4 MB per block measured roughly
    } else {
      keep.push(new Uint8Array(10 * 1024 * 1024).fill(1))
      mb += 10
    }
  }
  if (mb < 1200) setTimeout(step, 0); else { parentPort.postMessage({ done: mb }); clearInterval(t) }
}
step()
`

let ticks = 0
const ticker = setInterval(() => ticks++, 10)
const start = performance.now()
const w = new Worker(code, { eval: true, workerData: { kind }, resourceLimits: { maxOldGenerationSizeMb: limitMb } })
let lastMb = 0
let lastHeap = 0
let lastExt = 0
let peakRss = 0
w.on("message", (m: { mb?: number; heap?: number; ext?: number; done?: number }) => {
  if (m.mb !== undefined) { lastMb = m.mb; lastHeap = m.heap ?? 0; lastExt = m.ext ?? 0 }
  if (m.done !== undefined) console.log(`NOT STOPPED: worker allocated ${m.done} MB (limit ${limitMb})`)
  peakRss = Math.max(peakRss, rssMb())
})
w.on("error", (e: Error) => console.log(`worker error event: ${e.name}: ${e.message}`))
w.on("exit", (code: number) => {
  const ms = (performance.now() - start).toFixed(0)
  console.log(`worker exit code=${code} after ${ms} ms; worker-reported alloc ${lastMb} MB, last heap_used ${lastHeap} MB, external ${lastExt} MB; peak RSS ${peakRss.toFixed(0)} MB`)
  const before = ticks
  setTimeout(() => {
    console.log(`main thread alive after worker death: ticks advanced ${ticks - before} in 200 ms; RSS now ${rssMb().toFixed(0)} MB`)
    setTimeout(() => { console.log(`RSS 3 s later ${rssMb().toFixed(0)} MB`); clearInterval(ticker) }, 3000)
  }, 200)
})
