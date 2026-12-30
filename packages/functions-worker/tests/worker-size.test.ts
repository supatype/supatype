/**
 * The container's size (worker-size.ts), and whether another copy fits in its memory (worker-memory.ts).
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { readPlatformSettings } from "../platform-settings.ts"
import { readWorkerSize } from "../worker-size.ts"
import { processMemoryMb, WorkerMemory } from "../worker-memory.ts"
import { expectEqual } from "./worker-harness.ts"

const CORES = "SUPATYPE_FUNCTIONS_WORKER_CORES"
const MEMORY = "SUPATYPE_FUNCTIONS_WORKER_MEMORY_MB"

function read(env: Record<string, string>): { size: string | undefined; warnings: string[] } {
  const warnings: string[] = []
  return { size: JSON.stringify(readWorkerSize(readPlatformSettings((name) => env[name]), (message) => warnings.push(message))), warnings }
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

const memory = (usedMb: number): WorkerMemory => new WorkerMemory(1000, 256, () => usedMb)
const holding = (...heldMb: number[]): { heldMb: number }[] => heldMb.map((mb) => ({ heldMb: mb }))

Deno.test("a copy fits only with room for every isolate to grow to its limit", () => {
  expectEqual(memory(388).hasRoom(holding(0)), true, "one that loads, just fits")
  expectEqual(memory(389).hasRoom(holding(0)), false, "one that loads, just too much")
  expectEqual(memory(644).hasRoom(holding(256)), true, "one at its limit takes no more")
  expectEqual(memory(300).hasRoom(holding(6, 6)), false, "two that hold little yet")
  expectEqual(memory(0).hasRoom([]), false, "memory in use unknown")
})

Deno.test("the worker is short of memory when its isolates may outgrow nine tenths of the container", () => {
  expectEqual(memory(644).isShort(holding(0)), false, "at it")
  expectEqual(memory(645).isShort(holding(0)), true, "past it")
  expectEqual(memory(901).isShort(holding(400)), true, "one past its own limit")
})

Deno.test("the container is in danger past 95% of its memory", () => {
  expectEqual(memory(950).isInDanger, false, "at it")
  expectEqual(memory(951).isInDanger, true, "past it")
})

Deno.test("the memory in use can be read with the permissions the worker has", () => {
  expectEqual(processMemoryMb() > 10, true, "megabytes")
})
