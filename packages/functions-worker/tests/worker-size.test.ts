/**
 * The container's size (worker-size.ts), and whether another copy fits in its memory (worker-memory.ts).
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { readWorkerSize } from "../worker-size.ts"
import { processMemoryMb, WorkerMemory } from "../worker-memory.ts"
import { expectEqual } from "./worker-harness.ts"

const CORES = "SUPATYPE_FUNCTIONS_WORKER_CORES"
const MEMORY = "SUPATYPE_FUNCTIONS_WORKER_MEMORY_MB"

function read(env: Record<string, string>): { size: string | undefined; warnings: string[] } {
  const warnings: string[] = []
  return { size: JSON.stringify(readWorkerSize((name) => env[name], (message) => warnings.push(message))), warnings }
}

Deno.test("both set give the size", () => {
  expectEqual(read({ [CORES]: "4", [MEMORY]: "768" }).size, JSON.stringify({ cores: 4, memoryMb: 768 }), "size")
})

Deno.test("nothing set gives no size and says nothing", () => {
  const { size, warnings } = read({})
  expectEqual(size, undefined, "size")
  expectEqual(warnings.length, 0, "warnings")
})

Deno.test("cores without the memory limit are ignored with a warning", () => {
  const { size, warnings } = read({ [CORES]: "4" })
  expectEqual(size, undefined, "size")
  expectEqual(warnings.length === 1 && warnings[0]!.includes(MEMORY), true, `a warning naming the variable (${warnings[0]})`)
})

Deno.test("a value that is not a positive whole number is ignored with a warning", () => {
  for (const bad of ["0", "-2", "1.5", "many"]) {
    const { size, warnings } = read({ [CORES]: bad, [MEMORY]: "768" })
    expectEqual(size, undefined, `size for ${bad}`)
    expectEqual(warnings.length, 1, `warnings for ${bad}`)
  }
})

Deno.test("a copy fits only with room for the most it may hold, and for the ones still loading", () => {
  const holding = (usedMb: number): WorkerMemory => new WorkerMemory(768, 256, () => usedMb)
  expectEqual(holding(512).hasRoom(0), true, "just fits")
  expectEqual(holding(513).hasRoom(0), false, "just too much")
  expectEqual(holding(300).hasRoom(1), false, "one is loading")
  expectEqual(holding(0).hasRoom(0), false, "memory in use unknown")
})

Deno.test("the worker is short of memory past nine tenths of its limit", () => {
  expectEqual(new WorkerMemory(1000, 256, () => 900).isShort, false, "at it")
  expectEqual(new WorkerMemory(1000, 256, () => 901).isShort, true, "past it")
})

Deno.test("the memory in use can be read with the permissions the worker has", () => {
  expectEqual(processMemoryMb() > 10, true, "megabytes")
})
