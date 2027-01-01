/**
 * What an isolate that answers nothing is charged (silent-cpu.ts), with the process's CPU written out.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { SilentCpu } from "../silent-cpu.ts"
import { expectEqual } from "./worker-harness.ts"

function counted(...readings: number[]): SilentCpu {
  return new SilentCpu(() => readings.shift() ?? 0)
}

Deno.test("the CPU no isolate reported is shared by the silent ones", () => {
  const cpu = counted(100, 300, 340, 340)
  expectEqual(cpu.share(100, 1), 100, "one silent")
  expectEqual(cpu.share(0, 2), 20, "two silent")
  expectEqual(cpu.share(0, 1), 0, "the process used none")
})

Deno.test("CPU reported late takes nothing off what was used before", () => {
  const cpu = counted(100, 150, 200)
  expectEqual(cpu.share(500, 1), 0, "more reported than used")
  expectEqual(cpu.share(0, 1), 50, "the next look")
})

Deno.test("silence is charged whole when the process's CPU cannot be read", () => {
  expectEqual(counted(0, 0).share(0, 1), Infinity, "share")
})

Deno.test("the process's CPU can be read with the permissions the worker has", () => {
  const cpu = new SilentCpu()
  const end = performance.now() + 200
  while (performance.now() < end) { /* work */ }
  const usedMs = cpu.share(0, 1)
  expectEqual(usedMs > 20 && usedMs < 5000, true, `a share that is a number (${usedMs})`)
})
