// Probe (a), external memory: is process.memoryUsage().external read inside a Worker its own isolate's
// ArrayBuffer total, or the whole process's? If it is per isolate, a worker can report it and the main
// thread can enforce a budget on it, for any function that yields to its event loop.
import { Worker } from "node:worker_threads"

const src = `
const { parentPort, workerData } = require("node:worker_threads")
const keep = []
if (workerData.alloc) for (let i = 0; i < 20; i++) keep.push(new Uint8Array(10 * 1024 * 1024).fill(1))
setInterval(() => parentPort.postMessage({ who: workerData.name, ...process.memoryUsage() }), 100)
`
const mb = (n: number) => Math.round(n / 1048576)
const seen = new Map<string, Record<string, number>>()
const ws = [
  new Worker(src, { eval: true, workerData: { name: "allocator", alloc: true } }),
  new Worker(src, { eval: true, workerData: { name: "idle", alloc: false } }),
]
for (const w of ws) w.on("message", (m: Record<string, number> & { who: string }) => seen.set(m.who, m))
await new Promise((r) => setTimeout(r, 1000))
for (const [who, m] of seen) {
  console.log(`${who}: rss ${mb(m.rss!)} heapUsed ${mb(m.heapUsed!)} external ${mb(m.external!)} arrayBuffers ${mb(m.arrayBuffers ?? 0)} MB`)
}
const own = process.memoryUsage()
console.log(`main: rss ${mb(own.rss)} heapUsed ${mb(own.heapUsed)} external ${mb(own.external)} arrayBuffers ${mb(own.arrayBuffers)} MB`)
Deno.exit(0)
