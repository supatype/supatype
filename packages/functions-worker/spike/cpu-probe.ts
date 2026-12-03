// Probe (b): can the main thread account CPU per isolate and stop one near 2 s, while a sibling keeps
// serving? Tests, on the pinned Deno:
//   1. which CPU signals exist inside a node:worker_threads Worker (process.cpuUsage, ELU, /proc tid)
//   2. a main-thread watchdog reading /proc/self/task/<tid>/stat, terminating at the budget
//   3. mode "spin": while(true){} in one call; mode "calls": 600 ms of CPU per call, called repeatedly
import { Worker } from "node:worker_threads"
import { threadCpuMs } from "./proc.ts"

const mode = Deno.args[0] ?? "spin"
const budgetMs = Number(Deno.args[1] ?? "2000")
const pollMs = Number(Deno.args[2] ?? "50")

const fn = `
const { parentPort } = require("node:worker_threads")
const tid = Number(Deno.readLinkSync("/proc/thread-self").split("/").pop())
let elu = "absent"
try { elu = JSON.stringify(require("node:perf_hooks").performance.eventLoopUtilization()) } catch (e) { elu = "throws " + e.message }
parentPort.postMessage({ hello: { tid, cpuUsage: process.cpuUsage(), elu } })
parentPort.on("message", (msg) => {
  if (msg.op === "spin") { for (;;) {} }
  if (msg.op === "burn") {
    const end = Date.now() + msg.ms
    let x = 0
    while (Date.now() < end) x++
    parentPort.postMessage({ id: msg.id, done: true, cpuUsage: process.cpuUsage() })
  }
})
`
const echo = `
const { parentPort } = require("node:worker_threads")
parentPort.on("message", (n) => parentPort.postMessage(n))
`

const sibling = new Worker(echo, { eval: true })
let pongs = 0
sibling.on("message", () => pongs++)
const pinger = setInterval(() => sibling.postMessage(1), 10)

const w = new Worker(fn, { eval: true })
const hello = await new Promise<{ tid: number; cpuUsage: unknown; elu: string }>((r) =>
  w.once("message", (m: { hello: { tid: number; cpuUsage: unknown; elu: string } }) => r(m.hello))
)
console.log(`inside worker: tid=${hello.tid} process.cpuUsage=${JSON.stringify(hello.cpuUsage)} eventLoopUtilization=${hello.elu}`)
let mainElu = "absent"
try {
  // deno-lint-ignore no-explicit-any
  mainElu = JSON.stringify((w as any).performance?.eventLoopUtilization?.())
} catch (e) {
  mainElu = `throws ${(e as Error).message}`
}
console.log(`worker.performance.eventLoopUtilization() from main: ${mainElu}`)
const baseCpu = threadCpuMs(hello.tid)
console.log(`main reads worker thread CPU from /proc: ${baseCpu} ms at start`)

const t0 = performance.now()
let killedAt = 0
let cpuAtKill = 0
const exited = new Promise<number>((r) => w.on("exit", r))
const watchdog = setInterval(() => {
  const used = threadCpuMs(hello.tid) - baseCpu
  if (used >= budgetMs && !killedAt) {
    killedAt = performance.now()
    cpuAtKill = used
    w.terminate()
  }
}, pollMs)

const pongsBefore = pongs
if (mode === "spin") {
  w.postMessage({ op: "spin" })
} else {
  let id = 0
  w.on("message", (m: { id?: number; done?: boolean; cpuUsage?: unknown }) => {
    if (!m.done) return
    console.log(`  call ${m.id} finished at ${(performance.now() - t0).toFixed(0)} ms wall, thread CPU ${(threadCpuMs(hello.tid) - baseCpu).toFixed(0)} ms, worker process.cpuUsage ${JSON.stringify(m.cpuUsage)}`)
    w.postMessage({ op: "burn", ms: 600, id: ++id })
  })
  w.postMessage({ op: "burn", ms: 600, id: ++id })
}
const code = await exited
const exitAt = performance.now()
clearInterval(watchdog)
await new Promise((r) => setTimeout(r, 100))
clearInterval(pinger)
console.log(
  `mode=${mode}: watchdog saw ${cpuAtKill.toFixed(0)} ms CPU at ${(killedAt - t0).toFixed(0)} ms wall; terminate() to exit ${(exitAt - killedAt).toFixed(1)} ms; exit code ${code}; sibling answered ${pongs - pongsBefore} pings during the run; thread entry after exit: ${threadCpuMs(hello.tid)}`,
)
await sibling.terminate()
