// Worker body for mem-file-probe.ts: allocates JS heap until stopped, reporting heap every 100 ms.
import { parentPort } from "node:worker_threads"
import process from "node:process"

const keep: unknown[] = []
const t = setInterval(() => parentPort!.postMessage(Math.round(process.memoryUsage().heapUsed / 1048576)), 100)
function step(): void {
  for (let i = 0; i < 5; i++) {
    const a = new Array(131072)
    for (let j = 0; j < a.length; j++) a[j] = { j }
    keep.push(a)
  }
  if (keep.length < 400) setTimeout(step, 0)
  else {
    clearInterval(t)
    parentPort!.postMessage(`NOT STOPPED at ${Math.round(process.memoryUsage().heapUsed / 1048576)} MB heap`)
  }
}
step()
