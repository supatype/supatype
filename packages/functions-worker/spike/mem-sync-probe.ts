// Why did fns/hog.ts (300 MB in one synchronous call) not die promptly behind the server? Runs the
// same synchronous allocation of N blocks once in a 256 MB worker and times the outcome.
import { Worker } from "node:worker_threads"

const blocks = Number(Deno.args[0] ?? "75")
const src = `
const { parentPort } = require("node:worker_threads")
const keep = []
const t0 = Date.now()
for (let b = 0; b < ${blocks}; b++) {
  const a = new Array(131072)
  for (let j = 0; j < a.length; j++) a[j] = { j }
  keep.push(a)
}
parentPort.postMessage("completed " + ${blocks} + " blocks in " + (Date.now() - t0) + " ms, heap " + Math.round(process.memoryUsage().heapUsed / 1048576) + " MB")
`
const t0 = performance.now()
const w = new Worker(src, { eval: true, resourceLimits: { maxOldGenerationSizeMb: 256 } })
w.on("message", (m: string) => console.log(m))
w.on("error", (e: Error) => console.log(`error: ${e.message}`))
w.on("exit", (c: number) => {
  console.log(`blocks=${blocks}: exit ${c} after ${(performance.now() - t0).toFixed(0)} ms`)
  Deno.exit(0)
})
setTimeout(() => {
  console.log(`blocks=${blocks}: still running after 30 s; terminate()`)
  const t = performance.now()
  w.terminate().then(() => console.log(`terminate resolved after ${(performance.now() - t).toFixed(0)} ms`))
}, 30000)
