/**
 * Reading the three isolate variables: all off when unset (self-host unchanged), any one turns the
 * isolates on, and a bad value is ignored with a warning rather than stopping the worker.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { readIsolateLimits } from "../isolate-limits.ts"
import { expectEqual } from "./worker-harness.ts"

function read(env: Record<string, string>): { limits: ReturnType<typeof readIsolateLimits>; warnings: string[] } {
  const warnings: string[] = []
  return { limits: readIsolateLimits((name) => env[name], (message) => warnings.push(message)), warnings }
}

Deno.test("nothing set means no isolates", () => {
  expectEqual(read({}).limits, undefined, "limits")
  expectEqual(read({ SUPATYPE_FUNCTION_MEMORY_MB: "  " }).limits, undefined, "blank")
})

Deno.test("all three set", () => {
  const { limits } = read({ SUPATYPE_FUNCTION_MEMORY_MB: "256", SUPATYPE_FUNCTION_CPU_SOFT_MS: "1500", SUPATYPE_FUNCTION_CPU_HARD_MS: "2000" })
  expectEqual(JSON.stringify(limits), JSON.stringify({ memoryMb: 256, cpuSoftMs: 1500, cpuHardMs: 2000 }), "limits")
})

Deno.test("one set turns isolates on and leaves the others unlimited", () => {
  expectEqual(JSON.stringify(read({ SUPATYPE_FUNCTION_CPU_HARD_MS: "2000" }).limits), JSON.stringify({ cpuHardMs: 2000 }), "limits")
})

Deno.test("a bad value is ignored with a warning naming the variable", () => {
  const { limits, warnings } = read({ SUPATYPE_FUNCTION_MEMORY_MB: "lots", SUPATYPE_FUNCTION_CPU_HARD_MS: "0" })
  expectEqual(limits, undefined, "limits")
  expectEqual(warnings.length, 2, "warnings")
  expectEqual(warnings[0]!.includes("SUPATYPE_FUNCTION_MEMORY_MB"), true, "names the variable")
})

Deno.test("a soft limit above the hard limit is lowered to it", () => {
  const { limits, warnings } = read({ SUPATYPE_FUNCTION_CPU_SOFT_MS: "3000", SUPATYPE_FUNCTION_CPU_HARD_MS: "2000" })
  expectEqual(JSON.stringify(limits), JSON.stringify({ cpuSoftMs: 2000, cpuHardMs: 2000 }), "limits")
  expectEqual(warnings.length, 1, "warnings")
})
