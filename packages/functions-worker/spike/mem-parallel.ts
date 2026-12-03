// Probe (a), follow-up: N functions hitting their heap limit at the same moment. Shows whether the
// container limit, not the per-isolate limit, decides the outcome when several breach together.
import { Worker } from "node:worker_threads"
import { rssMb } from "./proc.ts"

const n = Number(Deno.args[0] ?? "2")
const limitMb = Number(Deno.args[1] ?? "256")
const hog = `const keep = []; for (;;) { const a = new Array(131072); for (let j = 0; j < a.length; j++) a[j] = { j }; keep.push(a) }`
let peak = 0
const sampler = setInterval(() => (peak = Math.max(peak, rssMb())), 20)
const t0 = performance.now()
await Promise.all(
  Array.from({ length: n }, () =>
    new Promise<void>((resolve) => {
      const w = new Worker(hog, { eval: true, resourceLimits: { maxOldGenerationSizeMb: limitMb } })
      w.on("error", () => {})
      w.on("exit", () => resolve())
    })),
)
clearInterval(sampler)
let cg = "0"
try { cg = Deno.readTextFileSync("/sys/fs/cgroup/memory.peak").trim() } catch { /* cgroup v1 or no peak file */ }
console.log(`${n} hogs at ${limitMb} MB all stopped in ${(performance.now() - t0).toFixed(0)} ms; peak RSS ${peak.toFixed(0)} MB; cgroup memory.peak ${(Number(cg) / 1048576).toFixed(0)} MB; process survived`)
