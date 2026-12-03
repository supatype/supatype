// What a process run without -A (as functions-worker is) may read of /proc to find and time threads.
import { Worker } from "node:worker_threads"

function attempt(label: string, f: () => unknown): void {
  try {
    console.log(`${label}: ok ${JSON.stringify(f()).slice(0, 120)}`)
  } catch (e) {
    console.log(`${label}: ${(e as Error).name}: ${(e as Error).message.slice(0, 100)}`)
  }
}
const w = new Worker(`require("node:worker_threads").parentPort.on("message", () => {})`, { eval: true })
await new Promise((r) => setTimeout(r, 300))
const pid = Deno.pid
attempt("readDir /proc/self/task", () => [...Deno.readDirSync("/proc/self/task")].length)
attempt(`readDir /proc/${pid}/task`, () => [...Deno.readDirSync(`/proc/${pid}/task`)].map((e) => e.name))
const tids = [...Deno.readDirSync(`/proc/${pid}/task`)].map((e) => e.name)
attempt("thread names", () => tids.map((t) => `${t}:${Deno.readTextFileSync(`/proc/${pid}/task/${t}/comm`).trim()}`))
attempt(`read /proc/${pid}/task/<tid>/stat`, () => Deno.readTextFileSync(`/proc/${pid}/task/${tids.at(-1)}/stat`).slice(0, 40))
attempt("read /proc/self/task/<tid>/stat", () => Deno.readTextFileSync(`/proc/self/task/${tids.at(-1)}/stat`).slice(0, 40))
await w.terminate()
Deno.exit(0)
