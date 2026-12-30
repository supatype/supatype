import { positiveWhole } from "./limits.ts"

/**
 * What each function's isolate is held to. A field that is absent is not limited.
 *
 * The whole value is undefined when none of the three variables is set: the worker then runs
 * functions in its own process, as it always has, which is what a self-hosted stack gets.
 */
export interface IsolateLimits {
  /** Heap and ArrayBuffer memory per function, in megabytes (`SUPATYPE_FUNCTION_MEMORY_MB`). */
  readonly memoryMb?: number
  /** CPU time after which an isolate is retired: new calls go to a fresh one (`SUPATYPE_FUNCTION_CPU_SOFT_MS`). */
  readonly cpuSoftMs?: number
  /** CPU time one call may use before its isolate is stopped and the calls in it answer 546 (`SUPATYPE_FUNCTION_CPU_HARD_MS`). */
  readonly cpuHardMs?: number
}

/**
 * The isolate limits the environment sets, or undefined when it sets none. A value that is not a
 * positive whole number is ignored with a warning, never a reason to stop the worker. A soft limit
 * above the hard one could never be reached, so it is lowered to it.
 */
export function readIsolateLimits(env: (name: string) => string | undefined, warn: (message: string) => void): IsolateLimits | undefined {
  const memoryMb = positiveWhole("SUPATYPE_FUNCTION_MEMORY_MB", env("SUPATYPE_FUNCTION_MEMORY_MB"), "megabytes", warn)
  const cpuHardMs = positiveWhole("SUPATYPE_FUNCTION_CPU_HARD_MS", env("SUPATYPE_FUNCTION_CPU_HARD_MS"), "milliseconds", warn)
  let cpuSoftMs = positiveWhole("SUPATYPE_FUNCTION_CPU_SOFT_MS", env("SUPATYPE_FUNCTION_CPU_SOFT_MS"), "milliseconds", warn)
  if (cpuSoftMs !== undefined && cpuHardMs !== undefined && cpuSoftMs > cpuHardMs) {
    warn(`SUPATYPE_FUNCTION_CPU_SOFT_MS (${cpuSoftMs}) is above SUPATYPE_FUNCTION_CPU_HARD_MS (${cpuHardMs}), so it is lowered to it`)
    cpuSoftMs = cpuHardMs
  }
  if (memoryMb === undefined && cpuSoftMs === undefined && cpuHardMs === undefined) return undefined
  return {
    ...(memoryMb !== undefined && { memoryMb }),
    ...(cpuSoftMs !== undefined && { cpuSoftMs }),
    ...(cpuHardMs !== undefined && { cpuHardMs }),
  }
}
