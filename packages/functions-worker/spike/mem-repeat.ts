// Probe (a), follow-up: after a Worker dies at its heap limit, is its memory given back, or does each
// OOM'd isolate leave RSS behind? Runs N workers one after another, each allocating until stopped,
// with a sibling worker answering pings throughout to show other functions keep serving.
import { Worker } from "node:worker_threads"
import { rssMb } from "./proc.ts"

const rounds = Number(Deno.args[0] ?? "6")
const limitMb = Number(Deno.args[1] ?? "256")

const hog = `
const keep = []
for (;;) { const a = new Array(131072); for (let j = 0; j < a.length; j++) a[j] = { j }; keep.push(a) }
`
const echo = `
const { parentPort } = require("node:worker_threads")
parentPort.on("message", (n) => parentPort.postMessage(n))
`

const sibling = new Worker(echo, { eval: true, resourceLimits: { maxOldGenerationSizeMb: 64 } })
let pongs = 0
sibling.on("message", () => pongs++)
const pinger = setInterval(() => sibling.postMessage(1), 10)

console.log(`start RSS ${rssMb().toFixed(0)} MB`)
for (let i = 1; i <= rounds; i++) {
  const t0 = performance.now()
  const before = pongs
  await new Promise<void>((resolve) => {
    const w = new Worker(hog, { eval: true, resourceLimits: { maxOldGenerationSizeMb: limitMb } })
    w.on("error", () => {})
    w.on("exit", () => resolve())
  })
  await new Promise((r) => setTimeout(r, 300))
  console.log(
    `round ${i}: hog died after ${(performance.now() - t0 - 300).toFixed(0)} ms, sibling answered ${pongs - before} pings meanwhile, RSS ${rssMb().toFixed(0)} MB`,
  )
}
clearInterval(pinger)
await sibling.terminate()
