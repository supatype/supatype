import { positiveWhole } from "./limits.ts"

/** The size of the worker's container, which bounds how many copies of a function it may run. */
export interface WorkerSize {
  /** CPU cores the container may use, a part of one counted as a whole one. */
  readonly cores: number
  /** Memory the container may use, in megabytes. */
  readonly memoryMb: number
}

/** The size as the environment spells it (platform-settings.ts). */
export interface WorkerSizeSettings {
  readonly workerCores: string | undefined
  readonly workerMemoryMb: string | undefined
}

export const CORES = "SUPATYPE_FUNCTIONS_WORKER_CORES"
export const MEMORY = "SUPATYPE_FUNCTIONS_WORKER_MEMORY_MB"

/**
 * The size the environment gives, or undefined when it does not give both parts: each function then
 * keeps to one copy. It is told and never guessed: inside a sandbox (gVisor) the machine's cores show
 * and not the container's share of them, and Deno will not read the memory limit without a permission
 * the worker does not have.
 */
export function readWorkerSize(settings: WorkerSizeSettings, warn: (message: string) => void): WorkerSize | undefined {
  const cores = positiveWhole(CORES, settings.workerCores, "CPU cores", warn)
  const memoryMb = positiveWhole(MEMORY, settings.workerMemoryMb, "megabytes", warn)
  if (cores === undefined) return undefined
  if (memoryMb !== undefined) return { cores, memoryMb }
  if (cores > 1) warn(`${CORES} is ignored without ${MEMORY}: each function keeps to one copy`)
  return undefined
}
