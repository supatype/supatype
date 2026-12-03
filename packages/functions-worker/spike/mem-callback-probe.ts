// Found behind the server: a heap-limit hit inside the request handler did not end the worker. The
// call was dropped, the worker kept running (and beating), and the caller waited forever. This probe
// finds which entry point swallows the termination: the allocation runs from a parentPort message,
// a transferred MessagePort message, a setTimeout callback, or a top-level await of an async function.
import { MessageChannel, Worker } from "node:worker_threads"

const mode = Deno.args[0] ?? "port"
const src = `
const { parentPort, workerData } = require("node:worker_threads")
function hog() { const keep = []; for (;;) { const a = new Array(131072); for (let j = 0; j < a.length; j++) a[j] = { j }; keep.push(a) } }
setInterval(() => parentPort.postMessage("beat"), 200)
const report = (what) => (e) => parentPort.postMessage("SIGNAL " + what + ": " + String(e?.reason ?? e?.error ?? e).slice(0, 80))
process.on("uncaughtException", report("uncaughtException"))
process.on("unhandledRejection", report("unhandledRejection"))
globalThis.addEventListener?.("error", report("error event"))
globalThis.addEventListener?.("unhandledrejection", report("unhandledrejection event"))
const mode = workerData.mode
if (mode === "parent") parentPort.on("message", () => hog())
if (mode === "port") workerData.port.on("message", () => hog())
if (mode === "port-async") workerData.port.on("message", async () => { await null; hog() })
if (mode === "timeout") setTimeout(hog, 10)
if (mode === "port-timeout") workerData.port.on("message", () => setTimeout(hog, 0))
if (mode === "port-try") workerData.port.on("message", () => { try { hog() } catch (e) { parentPort.postMessage("caught " + e) } })
if (mode === "timeout-await-op") workerData.port.on("message", () => setTimeout(async () => { await Deno.stat("/"); hog() }, 0))
if (mode === "timeout-await-timer") workerData.port.on("message", () => setTimeout(async () => { await new Promise((r) => setTimeout(r, 5)); hog() }, 0))
if (mode === "timeout-await-body") workerData.port.on("message", () => setTimeout(async () => { await new Response("x").text(); hog() }, 0))
`
const { port1, port2 } = new MessageChannel()
const t0 = performance.now()
const w = new Worker(src, { eval: true, workerData: { mode, port: port2 }, transferList: [port2], resourceLimits: { maxOldGenerationSizeMb: 256 } })
let beatsAfterHog = 0
let hogStarted = 0
w.on("message", (m: string) => {
  if (m.startsWith("SIGNAL")) console.log(`${mode}: ${m}`)
  else if (hogStarted) beatsAfterHog++
})
w.on("error", (e: Error) => console.log(`${mode}: error event ${e.message} at ${(performance.now() - t0).toFixed(0)} ms`))
w.on("exit", (c: number) => {
  console.log(`${mode}: worker exited (${c}) at ${(performance.now() - t0).toFixed(0)} ms`)
  Deno.exit(0)
})
setTimeout(() => {
  hogStarted = performance.now()
  if (mode === "parent") w.postMessage("go")
  if (mode.startsWith("port")) port1.postMessage("go")
}, 300)
setTimeout(() => {
  console.log(`${mode}: NOT EXITED 15 s later; beats received after the hog started: ${beatsAfterHog}`)
  Deno.exit(0)
}, 15000)
