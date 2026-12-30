import process from "node:process"

const MB = 1048576
/** Room to leave for one more copy when the worker sets no memory limit per function, in megabytes. */
const DEFAULT_COPY_MB = 256
/** Past this share of the container's memory the worker is short of it. */
const SHORT_SHARE = 0.9

/** The memory this process holds, every isolate in it included, in megabytes. */
export const processMemoryMb = (): number => process.memoryUsage().rss / MB

/** The container's memory, read as what this process holds against what the container may use. */
export class WorkerMemory {
  constructor(private readonly limitMb: number, private readonly copyMb = DEFAULT_COPY_MB, private readonly usedMb = processMemoryMb) {}

  /**
   * Whether another copy fits, with room for it to grow to the most one may hold. `loading` copies
   * have not taken their memory yet, so each is left the same room.
   */
  hasRoom(loading: number): boolean {
    const usedMb = this.usedMb()
    return usedMb > 0 && usedMb + (loading + 1) * this.copyMb <= this.limitMb
  }

  get isShort(): boolean {
    return this.usedMb() > this.limitMb * SHORT_SHARE
  }
}
