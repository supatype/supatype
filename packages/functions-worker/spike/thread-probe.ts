// Can an isolate's thread be found and timed without -A? Checks thread names (comm) for named
// workers, and the per-thread CPU APIs node compat might carry: process.threadCpuUsage,
// process.resourceUsage.
import { Worker } from "node:worker_threads"

const src = `
const { parentPort } = require("node:worker_threads")
const out = {}
try { out.threadCpuUsage = process.threadCpuUsage() } catch (e) { out.threadCpuUsage = "throws " + e.message }
try { out.resourceUsage = process.resourceUsage().userCPUTime } catch (e) { out.resourceUsage = "throws " + e.message }
const end = Date.now() + 300; while (Date.now() < end) {}
try { out.threadCpuUsageAfter300msBurn = process.threadCpuUsage() } catch (e) { out.threadCpuUsageAfter300msBurn = "throws " + e.message }
try { out.resourceUsageAfter = process.resourceUsage().userCPUTime } catch (e) { out.resourceUsageAfter = "throws " + e.message }
parentPort.postMessage(out)
parentPort.on("message", () => {})
`
const w = new Worker(src, { eval: true, name: "fn:hello" })
const w2 = new Worker(new URL("data:text/javascript,postMessage(1)"), { type: "module", name: "web:hello" } as never)
console.log("inside worker:", JSON.stringify(await new Promise((r) => w.once("message", r))))
await new Promise((r) => setTimeout(r, 200))
try {
  const names = [...Deno.readDirSync(`/proc/${Deno.pid}/task`)].map((e) => Deno.readTextFileSync(`/proc/${Deno.pid}/task/${e.name}/comm`).trim())
  console.log("thread names (needs -A):", names.join(", "))
} catch (e) {
  console.log("thread names:", (e as Error).message.slice(0, 80))
}
await w.terminate()
Deno.exit(0)
