// Is resourceLimits applied when the Worker is created from a module file URL (as the isolate host
// is), not only from eval'd source (as mem-node-worker.ts does)?
import { Worker } from "node:worker_threads"

const how = Deno.args[0] ?? "url"
const limits = { resourceLimits: { maxOldGenerationSizeMb: 256 } }
const w = how === "url"
  ? new Worker(new URL("./hog-worker.ts", import.meta.url), limits)
  : new Worker(`import(${JSON.stringify(new URL("./hog-worker.ts", import.meta.url).href)})`, { eval: true, ...limits })
let last: unknown = 0
const t0 = performance.now()
w.on("message", (m: unknown) => {
  last = m
  if (typeof m === "string") console.log(m)
})
w.on("error", (e: Error) => console.log(`error: ${e.message}`))
w.on("exit", (c: number) => {
  console.log(`${how}: exit ${c} after ${(performance.now() - t0).toFixed(0)} ms, last heap report ${last} MB`)
  Deno.exit(0)
})
